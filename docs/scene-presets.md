# Maintaining scene presets

Edit [the catalogue](../src/presets/catalogue.ts) for placements and press settings. Capture the matching thumbnail with the game renderer and check it at gallery size.

After changing a soft-body setup, its physics or Rapier, run `pnpm bake:presets` and commit the affected `src/presets/*.bin` snapshots. Loading and restarting use these settled worlds. Shared links start from placements, so test both paths.

Run `pnpm vitest run tests/presets.test.ts` for challenge outcomes and link round-trips, then `pnpm exec playwright test tests/sandbox.browser.ts` for gallery and restart controls. [Benchmark affected presets](scene-performance.md) after physics changes.
