//! Live system-audio spectrum for LyricalCinema.
//!
//! WASAPI render-loopback -> mono -> FFT -> 64 log bands + RMS, emitted at
//! roughly 30 Hz while the Cinema tab is visible. This is the data source for
//! bass/kick/drop-driven colour and motion; it never records audio.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use rustfft::{num_complex::Complex, FftPlanner};
use serde::Serialize;
use tauri::Emitter;
use wasapi::{
    initialize_mta, DeviceEnumerator, Direction, SampleType, StreamMode, WaveFormat,
};

const SAMPLE_RATE: u32 = 44_100;
const FFT_SIZE: usize = 1024;
const BANDS: usize = 64;

static RUNNING: AtomicBool = AtomicBool::new(false);
static HANDLE: OnceLock<Mutex<Option<JoinHandle<()>>>> = OnceLock::new();

#[derive(Clone, Serialize, Default)]
pub struct Spectrum {
    pub rms: f32,
    pub low: f32,
    pub mid: f32,
    pub high: f32,
    pub bands: Vec<f32>,
}

fn handle() -> &'static Mutex<Option<JoinHandle<()>>> {
    HANDLE.get_or_init(|| Mutex::new(None))
}

fn capture_loop(app: tauri::AppHandle, stop: std::sync::Arc<AtomicBool>) {
    let _ = initialize_mta();
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(FFT_SIZE);
    let hann: Vec<f32> = (0..FFT_SIZE)
        .map(|i| {
            let x = std::f32::consts::PI * 2.0 * i as f32 / (FFT_SIZE as f32 - 1.0);
            0.5 - 0.5 * x.cos()
        })
        .collect();
    let mut buf = vec![Complex::new(0.0f32, 0.0); FFT_SIZE];
    let mut mono = VecDeque::<f32>::with_capacity(FFT_SIZE * 2);

    // Band edges (log-spaced), computed once.
    let mut edges = [0f32; BANDS + 1];
    let fmin = 30.0f32;
    let fmax = (SAMPLE_RATE as f32) * 0.45;
    for (i, e) in edges.iter_mut().enumerate() {
        let t = i as f32 / BANDS as f32;
        *e = fmin * (fmax / fmin).powf(t);
    }

    while !stop.load(Ordering::SeqCst) {
        let Some(device) = DeviceEnumerator::new()
            .ok()
            .and_then(|en| en.get_default_device(&Direction::Render).ok())
        else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        let Ok(mut client) = device.get_iaudioclient() else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        let desired = WaveFormat::new(16, 16, &SampleType::Int, SAMPLE_RATE as usize, 2, None);
        let Ok((_, min_time)) = client.get_device_period() else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        let mode = StreamMode::EventsShared {
            autoconvert: true,
            buffer_duration_hns: min_time,
        };
        if client
            .initialize_client(&desired, &Direction::Capture, &mode)
            .is_err()
        {
            thread::sleep(Duration::from_millis(500));
            continue;
        }
        let Ok(event) = client.set_get_eventhandle() else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        let Ok(capture) = client.get_audiocaptureclient() else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        if client.start_stream().is_err() {
            thread::sleep(Duration::from_millis(500));
            continue;
        }

        let mut bytes: VecDeque<u8> = VecDeque::with_capacity(SAMPLE_RATE as usize);
        let mut last_emit = std::time::Instant::now();

        while !stop.load(Ordering::SeqCst) {
            if capture.read_from_device_to_deque(&mut bytes).is_err() {
                break;
            }
            while bytes.len() >= 4 {
                let l = i16::from_le_bytes([bytes.pop_front().unwrap(), bytes.pop_front().unwrap()]);
                let r = i16::from_le_bytes([bytes.pop_front().unwrap(), bytes.pop_front().unwrap()]);
                mono.push_back((l as f32 + r as f32) / 65536.0);
            }
            while mono.len() > FFT_SIZE * 4 {
                mono.pop_front();
            }
            if mono.len() >= FFT_SIZE && last_emit.elapsed() >= Duration::from_millis(30) {
                last_emit = std::time::Instant::now();
                let mut sum = 0.0f32;
                for (i, c) in buf.iter_mut().enumerate() {
                    let s = mono.pop_front().unwrap_or(0.0);
                    sum += s * s;
                    *c = Complex::new(s * hann[i], 0.0);
                }
                fft.process(&mut buf);
                let rms = (sum / FFT_SIZE as f32).sqrt();
                let mut bands = vec![0f32; BANDS];
                let bin_hz = SAMPLE_RATE as f32 / FFT_SIZE as f32;
                for b in 0..BANDS {
                    let start = (edges[b] / bin_hz).floor().max(1.0) as usize;
                    let end = (edges[b + 1] / bin_hz).ceil().max(start as f32) as usize;
                    let end = end.min(FFT_SIZE / 2);
                    let mut peak = 0f32;
                    for k in start..=end.min(FFT_SIZE / 2) {
                        peak = peak.max(buf[k].norm() / (FFT_SIZE as f32 * 0.5));
                    }
                    bands[b] = (peak * 4.0).min(1.0);
                }
                let low = bands.iter().take(10).sum::<f32>() / 10.0;
                let mid = bands.iter().skip(10).take(24).sum::<f32>() / 24.0;
                let high = bands.iter().skip(34).sum::<f32>() / (BANDS - 34) as f32;
                let _ = app.emit(
                    "cinema-spectrum",
                    Spectrum {
                        rms: rms.min(1.0),
                        low: low.min(1.0),
                        mid: mid.min(1.0),
                        high: high.min(1.0),
                        bands,
                    },
                );
            }
            let _ = event.wait_for_event(50);
        }
        let _ = client.stop_stream();
    }
}

#[tauri::command]
pub async fn cinema_audio_start(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || start_audio_sync(app))
        .await
        .map_err(|e| e.to_string())?
}

fn start_audio_sync(app: tauri::AppHandle) -> Result<(), String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let stop = std::sync::Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let join = thread::spawn(move || {
        capture_loop(app, stop_thread);
        RUNNING.store(false, Ordering::SeqCst);
    });
    *handle().lock().unwrap() = Some(join);
    Ok(())
}

#[tauri::command]
pub async fn cinema_audio_stop() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(stop_audio_sync)
        .await
        .map_err(|e| e.to_string())?
}

fn stop_audio_sync() -> Result<(), String> {
    RUNNING.store(false, Ordering::SeqCst);
    if let Some(h) = handle().lock().unwrap().take() {
        let _ = h.join();
    }
    Ok(())
}
