# Repository Guidelines

## Project Structure & Module Organization

The application is a build-free, browser-only photo collage editor. `index.html` defines the interface and loads `css/style.css` plus the scripts in `js/`. Keep the script order `core.js` → `layout.js` → `render.js` → `interact.js` → `ui.js`: these files share browser globals intentionally so the app works from `file://`. Layout algorithms belong in `js/layout.js`; canvas drawing belongs in `js/render.js`; pointer and keyboard behavior belongs in `js/interact.js`.

`docs/` contains the screenshot, demo GIF, and handoff notes. `tests/regression.test.js` contains zero-dependency Node regression tests. `remotion/` is a separate React/TypeScript utility that renders `docs/demo.gif`. `_test/` holds ignored local image fixtures and must not contain committed personal photos.

## Build, Test, and Development Commands

- Open `index.html` directly in Chrome or Edge for the normal zero-build workflow.
- `python -m http.server 8000` serves the repository at `http://localhost:8000` when HTTP behavior or mobile-device access is useful.
- `node --test tests/regression.test.js` runs layout, import-order, history, and pointer-mode regressions.
- `cd remotion && npm ci` installs the locked Remotion dependencies.
- `cd remotion && npm run render` regenerates `docs/demo.gif`; run this only when the documented animation changes.

The main application has no package installation or production build step.

## Coding Style & Naming Conventions

Use two-space indentation, semicolons, double-quoted JavaScript strings, and the existing compact DOM style. Use `camelCase` for functions and variables, `UPPER_SNAKE_CASE` for fixed collections such as `LAYOUTS`, and short IDs only where established by the canvas code. Preserve `"use strict"` and avoid ES modules or new runtime dependencies in the main app. Put reusable colors and dimensions in `css/style.css` under `:root`. There is no configured formatter or linter, so match surrounding code and keep changes surgical.

## Testing Guidelines

Tests use Node's built-in test runner; no coverage threshold is configured. Add focused cases to `tests/regression.test.js`, then manually test current Chrome or Edge with landscape, portrait, square, and panoramic images. Verify import, affected layouts, dragging/cropping, undo/redo, and export. For interaction or CSS changes, also test a narrow viewport. Never commit user photos as fixtures.

## Commit & Pull Request Guidelines

History uses short, outcome-focused subjects, usually in Chinese, such as `自由拼图：纯前端照片拼图工具`. Keep each commit to one coherent change. Pull requests should explain the user-visible result, list manual checks, link any relevant issue, and include a screenshot or GIF for visual changes. Call out changes to export quality, privacy, script order, or the layer geometry invariant (`w/h == sw/sh`).
