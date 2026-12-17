# PicklePager — marketing site

A 90s-themed marketing site for **PicklePager**, a demo app where people post pickleball games and other players find open spots to join.

It's plain static HTML, CSS and JavaScript with no build step, so it runs on GitHub Pages as-is.

## Files

- `index.html` — the whole page: hero, how it works, features, mock screenshots, FAQ, sign-up and footer
- `styles.css` — the 90s look (bevelled Win95 buttons, tiled starfield, marquee, visitor counter, 88×31 badges), plus mobile layout
- `script.js` — small demo touches: the fun visitor counter, clickable Join buttons and the Post game form in the mock screens (nothing is sent or saved)
- `assets/` — original SVG favicon and background tile
- `.nojekyll` — tells GitHub Pages to serve the files exactly as they are

## FastTrack sign-up demo

- `fasttrack.html` — a 3-step FastTrack sign-up demo, with Save and finish later on step 2 and Review
- `fasttrack-drafts.js` — the draft service behind Save and finish later: one-time 7-day links, the ZIP check, and deleting drafts. On this static site it runs in the browser tab with an in-memory store, and the email is shown on the page instead of being sent
- `tests/` — run with `node --test tests/*.test.js` (Node 18 or newer, no install needed)

## Publish on GitHub Pages

1. In this repo on GitHub, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Pick branch **main** and folder **/ (root)**, then **Save**.
4. After a minute or two the site is live at https://gnmsilvern.github.io/demo-product-site/.

## Before you publish

- The sign-up button emails `hello@example.com`. Search `index.html` for that address and swap in your own.

## Preview locally

Open `index.html` in a browser, or run `python3 -m http.server` in this folder and visit http://localhost:8000.

## Credits

All graphics are original SVG/CSS. Fonts are [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P) and [VT323](https://fonts.google.com/specimen/VT323) from Google Fonts (SIL Open Font License).
