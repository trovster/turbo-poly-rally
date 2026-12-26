![Turbo Poly Rally: Low-poly, full throttle.](public/assets/img/og-image.jpg)

# Turbo Poly Rally

> **Low-poly, full throttle.**

[![Play Turbo Poly Rally](play-the-game.svg)](https://turbo-poly-rally.games.trovster.com)
<br>
[Find out more](https://games.trovster.com/turbo-poly-rally/)

Turbo Poly Rally is a Babylon.js arcade racer through colourful low-poly worlds. Run `npm ci` and `npm run dev` with Node 24 (`.nvmrc`). `npm test` checks gameplay regressions; `npm run build` runs TypeScript and produces `dist/`.

Arrow keys / WASD drive, Space is the handbrake, H sounds the horn, L toggles headlights, F holds brighter beams, and P pauses. Sound is on by default. Switch all sounds on or off in Options or at the bottom of the pause menu; the preference is saved between visits.

The Options screen includes traffic, damage, Crazy mode, clear/rain/fog/snow weather and day/night. Snow falls over snow-covered fields, hedges and tree canopies, including scenery streamed in later. Crazy mode adds boost pads, take-off ramps and loops to endless roads and circuits. Cars rise off the ramps and land back on the road. In the track designer, tap a straight to cycle through jump, loop and plain road. Repair crosses restore 35% health. Cyan Ghost pickups let you pass through other vehicles for eight seconds, with a countdown beside the speed display. Roadside barriers and their damage remain active. The pickup is toughest, followed by the sports car, racing car and motorbike. Checkpoint levels advance every three gates.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` builds the game and deploys it to GitHub Pages. Set the repository's Pages source to **GitHub Actions**. A push to `main`, or a manual workflow run, builds and deploys `dist/`. No server or secret API key is needed. The workflow obtains the site's base path and public URL from GitHub, so both repository sites and custom domains work. For a local production preview use `npm run build` and `npm run preview`.

To build for a particular URL manually:

```sh
VITE_SITE_URL=https://example.com/tpr/ npm run build -- --base=/tpr/
```

`VITE_SITE_URL` supplies the absolute social-sharing URLs and defaults to `https://trovster.github.io/tpr/`. GitHub Actions supplies the actual Pages URL automatically. Set `VITE_SITE_URL` and `--base` for a different repository path or domain. Saved preferences, records and custom tracks use the `tpr` storage namespace.

## Assets

Vite copies `public/` into `dist/`. The world-picker illustrations are therefore required production assets, rather than development leftovers.
Production files are organised as:

- `assets/img/`: world illustrations and the social card.
- `assets/ui/`: app/UI JavaScript, favicon and touch icon.
- `assets/css/`: stylesheets.
- `assets/engine/`: Babylon engine code and loaders.
- `assets/render/`: shader code.
- `assets/startup/`: iOS launch images, generated (not committed) by `scripts/startup-images.py`. CI runs it before the build; locally use `pip install pillow && npm run startup`.
- `assets/sound/`: synthesised game-audio code; there are no audio recordings to download.

Artwork generation notes and prompts are in `docs/artwork.md`.
