# VoucherGen

A browser-only gift voucher editor built with Astro, Tailwind CSS, and PixiJS.
No account, server, or external image/font service is required.

## Development

Use the current Node.js LTS release.

```sh
npm ci
npm run dev
```

Open `http://localhost:4321`. The development server fails explicitly if the selected
port is occupied; choose another with `npm run dev -- --port 4322`.

```sh
npm run check          # Astro and TypeScript
npm run lint
npm test              # Unit regressions
npx playwright install chromium
npm run test:browser   # Real Chromium rendering and downloaded-artifact checks
npm run build
npm run preview
```

On Linux, Playwright may also need system dependencies:
`npx playwright install --with-deps chromium`. Browser tests use an isolated
server on an available loopback port and Chromium's SwiftShader software WebGL
renderer, including in CI. The production site is written to `dist/`.

## Design a voucher

- Choose 16:9, 3:2, 1:1, 2:3, 9:16, or a custom width:height ratio between 1:4
  and 4:1. Preview and exports use the same adaptive layout.
- Set a title, subtitle, recipient, value, message, address, expiry, and code.
  Blank fields are omitted. Value is display text (for example, `$50` or
  `a massage`), not an amount with financial calculations.
- Choose classic centered, left-aligned, or minimal layout; customize background,
  text/accent colors, card opacity, and background blur.
- Upload a background up to 10 MB and 24 megapixels. It is center-cropped to
  cover the selected shape. Change ratios to change the crop, or remove the
  image to use the chosen background color.
- Text wraps and scales down to a minimum size. If content still cannot fit,
  the editor identifies fields to shorten and blocks export instead of cropping.

The initial voucher code is random. Edit it or explicitly regenerate it;
downloading never changes it. Codes are identifiers only: there is no redemption
database, globally enforced uniqueness, balance tracking, or fraud prevention.

## Download and print

PNG is the default, initially 2400×1350 at 16:9. JPEG uses an opaque background.
Set the longest output edge; the other edge is derived from the ratio. Images
are limited to 4096 pixels per edge and 12 megapixels total. Invalid sizes are
reported rather than silently reduced.

PDF uses exact-size voucher pages, with one high-resolution raster image per
page. Set the physical longest edge in millimeters; the other edge follows the
ratio. The default 160 mm gives a 160×90 mm landscape voucher. Rasterization
targets 300 DPI within the same pixel limits, so very large print sizes are
rejected. Print at **actual size / 100%**, not “fit to page”. These are RGB PDFs,
not vector/CMYK artwork with bleed, crop marks, or A4/Letter sheet imposition.

Batch mode creates 2–100 copies of the same design with separate unique codes.
Generate and review the list first. Re-exporting or switching formats preserves
that list; explicit regeneration replaces it, and changing the count clears it.
The single-voucher code is unchanged. Images download in a ZIP archive; PDF
downloads as one multipage document. There is no CSV or per-recipient import.
Batch codes are unique within that list, not globally registered.

Batch rendering is sequential and cancellable; cancellation does not download
partial output. Encoded images/PDF pages remain in browser memory until the
download is ready, so large batches can still be demanding. If an export fails,
reduce its resolution or batch size.

## Local drafts and privacy

One versioned draft is saved automatically to this browser's local storage:
content, single code, aspect ratio, design, and export settings. **Background
images and batch codes are not saved.** Re-upload your image after reopening,
and download batches before leaving the page.

Reset confirms before clearing the saved draft, background, and batch list;
it restores defaults with a new single-voucher code. Further edits save a new
draft. Storage/restore failures are shown explicitly, and editing/downloads
remain available. A corrupt draft is not overwritten until you reset it.
On shared devices, reset your design when finished.

WebGL and modern browser font/image APIs are required. Initialization, upload,
layout, and export errors appear in the editor; failed uploads retain the previous
valid background. Fonts are bundled locally.
