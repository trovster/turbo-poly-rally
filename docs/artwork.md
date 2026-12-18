# Turbo Poly Rally artwork

Turbo Poly Rally (TPR) uses the tagline **Low-poly, full throttle.**

The social card was refined with the built-in imagegen tool, retaining the existing low-poly racing illustration. Its generated original remains in the tool's output directory; the production copy is resized and compressed into `public/assets/img/og-image.jpg` (1200 × 630). The tagline stands alone beneath the title. The favicon mark sits over the bottom-right grass with its outer purple tile removed.

## Social card edit prompt

Use case: compositing.
Asset type: finished Open Graph social sharing image, landscape 1200 x 630.
Image 1 is the edit target: the current Turbo Poly Rally social card.
Image 2 is the supporting insert: the exact existing favicon mark with its outer purple tile already removed.

Make only these three changes to Image 1:
1. Replace the ribbon tagline with the exact sentence "Low-poly, full throttle." Use that exact comma, lowercase "full", and final period. Keep the existing cream italic lettering and purple ribbon style.
2. Remove the separate orange-bordered purple "TPR" badge at the right end of that ribbon. Restore the underlying scene and finish the ribbon neatly after the tagline. There must be no acronym badge beside the tagline.
3. Place an exact copy of the mark from Image 2 in the bottom-right corner, over the foreground hedge/grass. The mark should be about 130 pixels wide in the final 1200-pixel-wide image, inset about 25 pixels from the right and bottom. Preserve its cream TPR letter shapes, pink slanted plate and yellow speed underline exactly. It must have no purple square, no purple background tile, no additional border and no added shadow. The grass must remain visible around the mark and in its transparent areas. Keep the icon fully visible inside the image.

Keep everything else unchanged: the large "TURBO POLY RALLY" title at upper left, title styling and placement, pink sports car, blue pickup, orange motorbike, chequered arch, winding road, sheep, flowers, town, Dock Tower, hedges and warm sunset palette. Preserve the composition and low-poly illustration style. Do not add other text or watermarks.

## Logo

`public/assets/ui/logo.webp` is the title lockup lifted from the social card (colour-keyed off the sky, 1157 × 553, transparent). `logo-blank.webp` is the same with the tagline painted out of the ribbon. The loading screen (`#splash` in `index.html`) and the iOS launch images use the blank one, with the progress bar drawn in the ribbon; the rotate screen uses the full one.

## App icons

The pink sports car from the social card, cut out on a plain `#3b2a6b` background. Square and full-bleed: iOS and Android apply their own corner masks.

- `public/assets/ui/favicon-32.png`: browser favicon.
- `public/assets/ui/icon-192.png`: app icon.
- `public/assets/ui/icon-512.png`: large app icon.
- `public/assets/ui/apple-touch-icon.png`: 180 × 180 touch icon.

`public/site.webmanifest` provides the full name, TPR short name, tagline and app-icon references.

## World illustrations

The text-free world illustrations are retained:

- `public/assets/img/city.webp`: Coastal scenery (960 × 720).
- `public/assets/img/countryside.webp`: Fields and village scenery (960 × 720).

Both were created with the built-in imagegen tool in the game's low-poly sunset palette. Their artwork contains no previous game name.
