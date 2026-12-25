# Split Bench: LiveSplit .lss editor

Static web app, no build step. `index.html`, `lss.js` (file logic), `app.js` (UI). Open through any local web server.

## Decisions (don't change without asking)
- Gold sync: the user picks the sources, golds only ever get faster, and there is a preview.
- Duration edits shift later splits (toggle).
- Never export group header rows.
- Attempt history on merge is the user's choice: keep A and renumber B negative, reset, or unchanged.
- Compare lines up differently named splits automatically (`autoLinks` in lss.js) and labels guesses. Gold sync and Add comparison match by name/position only (`match()`), on purpose: a wrong guess there would write bad data.

## Still unverified
- Opening exported files in LiveSplit itself. Earlier merged files parsed but laid out wrong, so ask for that result before changing merge output.
- The real 602 race files (SM64 120 + Sunshine 120 + Galaxy 120 + Galaxy 2 242) and WR splits.

## Testing
Scripted `blur()` doesn't fire in an unfocused browser pane; use real clicks and typing.
