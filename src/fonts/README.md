# Cinema display fonts

Bundled OFL fonts used by the LyricalCinema **Typeface** setting. Downloaded from
Google Fonts with the `latin`, `latin-ext` and `vietnamese` subsets, so Spanish,
German and Vietnamese (including the precomposed tone marks) render from a single
family instead of mixing system fallbacks.

| File prefix | Family | Axes / weights | Google Fonts source |
|---|---|---|---|
| `BeVietnamPro-*` | Be Vietnam Pro | 400, 700 (static) | https://fonts.google.com/specimen/Be+Vietnam+Pro |
| `PlayfairDisplay-*` | Playfair Display | 400–900, normal + italic (variable) | https://fonts.google.com/specimen/Playfair+Display |
| `Oswald-*` | Oswald | 200–700 (variable) | https://fonts.google.com/specimen/Oswald |
| `Anton-*` | Anton | 400 (static) | https://fonts.google.com/specimen/Anton |
| `RobotoMono-*` | Roboto Mono | 100–700 (variable) | https://fonts.google.com/specimen/Roboto+Mono |

`src/cinema-fonts.css` contains the `@font-face` rules and the
`[data-cinema-face="…"]` overrides used by the app. The original Google Fonts
CSS was generated on 2026-12-14; re-run the download if the upstream files move.

All families are licensed under the SIL Open Font License 1.1. The original
license text for each family is in `licenses/`.
