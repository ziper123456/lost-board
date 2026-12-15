//! Local lyric romanization for the Cinema / Spotify lyric views.
//!
//! Japanese uses yomikata (lindera + IPADIC, MIT/Apache) for particle-aware
//! reader-facing Hepburn; Korean uses a small Revised Romanization pass with the
//! common final-consonant moves/nasalisation. No network or LLM is involved.

const KO_INITIALS: [&str; 19] = [
    "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p",
    "h",
];
const KO_MEDIALS: [&str; 21] = [
    "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we",
    "wi", "yu", "eu", "ui", "i",
];
const KO_FINALS: [&str; 28] = [
    "", "k", "k", "ks", "n", "nj", "nh", "t", "l", "lk", "lm", "lb", "ls", "lt", "lp", "lh", "m",
    "p", "ps", "t", "t", "ng", "t", "t", "k", "t", "p", "h",
];
/// A final consonant when it moves into the next syllable's initial position.
const KO_FINAL_INITIAL: [&str; 28] = [
    "", "g", "kk", "ks", "n", "nj", "nh", "d", "r", "lg", "lm", "lb", "ls", "lt", "lp", "r", "m",
    "b", "ps", "s", "ss", "ng", "j", "ch", "k", "t", "p", "h",
];

fn decompose_hangul(ch: char) -> Option<(usize, usize, usize)> {
    let code = ch as u32;
    if !(0xAC00..=0xD7A3).contains(&code) {
        return None;
    }
    let s = (code - 0xAC00) as usize;
    Some((s / (21 * 28), (s % (21 * 28)) / 28, s % 28))
}

/// Simple Revised Romanization with the common final+ㅇ carry and nasalisation
/// (합니다 → hamnida, 한국어 → hangugeo). It is deliberately not a full
/// pronunciation dictionary; names and rare clusters can still be approximate.
pub fn romanize_korean(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() * 2);
    let mut pending_initial: Option<&'static str> = None;
    for (i, ch) in chars.iter().enumerate() {
        let Some((initial, medial, fin)) = decompose_hangul(*ch) else {
            // Pending a final across whitespace/punctuation would be wrong.
            pending_initial = None;
            out.push(*ch);
            continue;
        };
        let next = chars.get(i + 1).and_then(|c| decompose_hangul(*c));
        let ini = pending_initial.take().unwrap_or(KO_INITIALS[initial]);
        let next_ini = next.map(|(n, _, _)| n);
        let mut final_sound = KO_FINALS[fin];

        if fin != 0 {
            match next_ini {
                // Final moves into a following silent ㅇ (한국어 → 한구거).
                Some(11) => match fin {
                    27 => final_sound = "", // ㅎ is silent before a vowel (좋아 → joa)
                    6 => final_sound = "n", // ㄶ keeps the ㄴ (괜찮아 → gwaenchana)
                    _ => {
                        final_sound = "";
                        pending_initial = Some(KO_FINAL_INITIAL[fin]);
                    }
                },
                // Common nasalisation before ㄴ/ㅁ (initial indexes 2/6).
                Some(2) | Some(6) => {
                    final_sound = match fin {
                        1 | 2 | 24 => "ng",
                        7 | 19 | 20 | 22 | 23 | 25 | 27 => "n",
                        17 | 26 => "m",
                        _ => final_sound,
                    }
                }
                _ => {}
            }
        }
        out.push_str(ini);
        out.push_str(KO_MEDIALS[medial]);
        out.push_str(final_sound);
    }
    out
}

/// Standard Hepburn uses macrons for long vowels; the Cinema shows plain ASCII
/// (tōkyō → toukyou) so it is easier to read/sing.
fn plain_ascii(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            'ā' | 'Ā' => out.push_str(if ch == 'Ā' { "Aa" } else { "aa" }),
            'ī' | 'Ī' => out.push_str(if ch == 'Ī' { "Ii" } else { "ii" }),
            'ū' | 'Ū' => out.push_str(if ch == 'Ū' { "Uu" } else { "uu" }),
            'ē' | 'Ē' => out.push_str(if ch == 'Ē' { "Ee" } else { "ee" }),
            'ō' | 'Ō' => out.push_str(if ch == 'Ō' { "Ou" } else { "ou" }),
            _ => out.push(ch),
        }
    }
    out
}

fn romanize_japanese_line(line: &str) -> String {
    let romaji = yomikata::romaji(line);
    let romaji = yomikata::display_romaji(&romaji);
    plain_ascii(&romaji)
}

fn romanize_lines(lines: &[String], lang: &str) -> Vec<String> {
    match lang.to_ascii_lowercase().as_str() {
        "ja" | "japanese" => {
            // One dictionary/morphology pass for the whole track preserves
            // cross-line context and avoids paying the tokenizer setup per line.
            let joined = lines.join("\n");
            let romanized = plain_ascii(&yomikata::display_romaji(&yomikata::romaji(&joined)));
            let aligned: Vec<&str> = romanized.split('\n').collect();
            if aligned.len() == lines.len() {
                lines
                    .iter()
                    .zip(aligned)
                    .map(|(original, next)| {
                        let next = next.trim().to_string();
                        if next.is_empty() && !original.trim().is_empty() {
                            original.clone()
                        } else {
                            next
                        }
                    })
                    .collect()
            } else {
                lines
                    .iter()
                    .map(|line| {
                        let next = romanize_japanese_line(line).trim().to_string();
                        if next.is_empty() && !line.trim().is_empty() {
                            line.clone()
                        } else {
                            next
                        }
                    })
                    .collect()
            }
        }
        "ko" | "korean" => lines
            .iter()
            .map(|line| {
                let next = romanize_korean(line).trim().to_string();
                if next.is_empty() && !line.trim().is_empty() {
                    line.clone()
                } else {
                    next
                }
            })
            .collect(),
        _ => lines.to_vec(),
    }
}

/// Romanize lyric lines for a detected language. Returns the original lines for
/// any other language; the front-end only calls this for Japanese/Korean.
#[tauri::command]
pub async fn lyrics_romanize(lines: Vec<String>, lang: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || romanize_lines(&lines, &lang))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn korean_revised_romanization_moves_finals_and_nasalizes() {
        for (input, expected) in [
            ("안녕하세요", "annyeonghaseyo"),
            ("사랑해", "saranghae"),
            ("한국어", "hangugeo"),
            ("감사합니다", "gamsahamnida"),
            ("좋아요", "joayo"),
            ("괜찮아", "gwaenchana"),
            ("싫어", "sireo"),
            ("앉아", "anja"),
            ("핥아", "halta"),
            ("읽어", "ilgeo"),
            ("많아", "mana"),
            ("밟아", "balba"),
            ("오늘도", "oneuldo"),
            ("너의 모든 순간", "neoui modeun sungan"),
        ] {
            assert_eq!(romanize_korean(input), expected, "{input}");
        }
    }

    #[test]
    fn japanese_uses_particle_aware_plain_ascii() {
        let lines = vec![
            "こんにちは".to_string(),
            "君の名前は".to_string(),
            "東京へ行こう".to_string(),
            "コーヒーを飲もう".to_string(),
        ];
        let out = romanize_lines(&lines, "ja");
        assert_eq!(out.len(), lines.len());
        assert_eq!(out[0], "konnichiwa");
        assert_eq!(out[1], "kimi no namae wa");
        assert_eq!(out[2], "toukyou e ikou");
        assert_eq!(out[3], "koohii o nomou");
    }

    #[test]
    fn unknown_language_is_untouched() {
        let lines = vec!["Hello".to_string()];
        assert_eq!(romanize_lines(&lines, "en"), lines);
    }
}
