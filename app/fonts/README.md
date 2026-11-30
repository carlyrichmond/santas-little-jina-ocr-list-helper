# Bundled fonts

The app's fonts are stored here, so `npm run build` and the running app never need to reach Google Fonts. They are
loaded in `app/layout.tsx` with `next/font/local`.

| File                          | Font                                | Used for                  | Source                                                                                  |
| ----------------------------- | ----------------------------------- | ------------------------- | --------------------------------------------------------------------------------------- |
| `inter-latin-variable.woff2`  | Inter, variable weight (100 to 900) | Paragraphs and the UI     | `https://fonts.gstatic.com/s/inter/v20/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7W0Q5nw.woff2`  |
| `space-mono-latin-400.woff2`  | Space Mono, regular (400)           | Machine-read text         | `https://fonts.gstatic.com/s/spacemono/v17/i7dPIFZifjKcF5UAWdDRYEF8RXi4EwQ.woff2`        |

These are the same files Google Fonts serves for the `latin` subset, downloaded on 2026-11-30.

## Licence

Both fonts are licensed under the SIL Open Font License 1.1, which allows bundling and redistributing them with
software provided the licence text travels with them. The licences are here: [`Inter-OFL.txt`](Inter-OFL.txt) and
[`SpaceMono-OFL.txt`](SpaceMono-OFL.txt).

## Only the `latin` subset is bundled

The `latin` subset covers Basic Latin and Latin-1 Supplement (U+0000 to U+00FF) plus common punctuation and symbols.
That includes the accented letters of English, French, Spanish, Italian and Portuguese, which are the languages of the
sample lists. Characters outside it, such as Latin Extended letters (Polish, Czech, Turkish, Romanian), Greek, Cyrillic,
Vietnamese and Devanagari, are drawn in the fallback font from the stack in `app/globals.css`. Nothing is lost, but
those characters will not be in Inter or Space Mono.

To add a subset, download its file from the same Google Fonts CSS and declare it with its `unicode-range` (a second
`localFont` call with `declarations`, or an `@font-face` rule), because `next/font/local` can't pick a file by
character on its own.

## Updating a font

Fetch the CSS from `https://fonts.googleapis.com/css2?family=Inter:wght@100..900` (or `Space+Mono:wght@400`) with a
current browser `User-Agent`, copy the `woff2` URL listed under `/* latin */`, replace the file, and update the table
above.
