# Press Lab

- Do not add "Co-Authored-By" to commit messages

## Compatibility

This project does not maintain backward compatibility. Remove obsolete code, assets, and tests when replacing a feature. Do not add migration paths, aliases, or fallback definitions for older saved scenes.

## Architecture

[docs/architecture.md](docs/architecture.md) explains which module owns what, the order of a tick, and the coordinate spaces and how to convert between them.

## Checks

While a feature is still changing, run `pnpm exec tsc --noEmit`, look at the result in the game and run only the unit tests for the code you touched. Don't run the full checks every turn. Keep the other tests and scripts in step with the UI, and say what you didn't run.

Before you call a feature ready or commit it, run all of these and fix what fails:

- `pnpm test` and `pnpm test:browser`
- `pnpm benchmark:startup`, which also builds for production
- `pnpm test:performance` for solver times
- `pnpm test:soak` for leaks over a long session
- `pnpm calibrate` for changes in how objects crush. Accept new numbers with `--update` only when the change was intended.
- `pnpm benchmark:scenes`, and `pnpm benchmark:render --against <commit before the feature>`

Run them one at a time. They compete for the processor and GPU, which skews the timings. If one fails, check whether it also fails on the commit before the feature.

## Adding objects

For the Press Lab object workflow, see [docs/adding-objects.md](docs/adding-objects.md). The [tracker](docs/feature-tracker.md) lists planned objects and features and describes how they should work.
