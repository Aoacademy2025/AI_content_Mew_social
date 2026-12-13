# Remotion font assets

Each directory contains unmodified WOFF2 files and the accompanying license from the npm package `@fontsource/<directory-name>@5.3.1`. The normal weights match the original renderer styles. Keep all supplied unicode ranges for each weight. The CSS in `../render-fonts.css` is imported by the Remotion entry only. Webpack copies the assets into each bundle even when its public directory is empty.

To update a family, extract the pinned package with `npm pack --ignore-scripts`, copy its LICENSE and the WOFF2 files referenced in each selected weight's CSS, and retain the corresponding family, weight and unicode ranges. Changes to CSS and font files invalidate both the worker and preview bundle caches. Run `npm run verify:render-font-stability` to check the decoded export.
