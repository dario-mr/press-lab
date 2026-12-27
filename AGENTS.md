# Press Lab

- Do not add "Co-Authored-By" to commit messages

## Compatibility

This project does not maintain backward compatibility. Remove obsolete code, assets, and tests when replacing a feature. Do not add migration paths, aliases, or fallback definitions for older saved scenes.

## Architecture

[docs/architecture.md](docs/architecture.md) explains which module owns what, the order of a tick, and the coordinate spaces and how to convert between them.

## Adding objects

For the Press Lab object workflow, see [docs/adding-objects.md](docs/adding-objects.md). The [tracker](docs/feature-tracker.md) lists planned objects and features and describes how they should work.
