# Object performance

Run `pnpm benchmark:scenes --objects` to refresh the catalogue. See [performance checks](adding-objects.md#performance-checks) for individual cases and [scene performance](scene-performance.md) for mixed stacks.

## Next targets

- **Magnetic cubes and disco balls** ran at 54% and 57% speed with four copies. Rapier took 81% and 93% of tick time after spawning over 800 pieces per group. Measure active contacts and time to sleep first.
- **PET bottles and toothpaste** reached 75–76% with four copies. Check the [shell benchmark](scene-performance.md#crowded-sandbox-scenes) before changing bottle contacts.
- **Crayons, lava lamps and toy cars** spent 40, 26 and 16 ms at p95 outside physics with four copies. Profile mesh updates at fracture.

## Reference runs

Production Chromium on an M2 Pro, High quality. Targets above come from the catalogue survey at `2de2e51`. Below are follow-up measurements at 0.75× and a separate half-size stress test. Tick times are medians in milliseconds. Speed is simulated time divided by wall time.

| Object | One tick, 1 copy | One tick, 4 copies | Speed, 4 copies | Speed, 4 at 0.5× |
| --- | ---: | ---: | ---: | ---: |
| Shiba | 1.3–1.5 | 3.5–3.6 | 100% | 86–87% |
| Rainbow clay | 1.5–1.7 | 4.6–4.7 | 99–100% | 50% |
| Cardboard box | 1.2–1.4 | 4.1–4.2 | 100% | 100% |
| Rubber ball | 1.7–2.0 | 4.3 | 96–100% | 54% |

Half-size balls and clay still exceed the 6 ms tick budget in groups. With eight stacked half-size balls, loaded frame p95 fell from 25.2 to 14.7 ms, but initial settling p95 rose from 9.7 to 11.7 ms. Recheck both phases with `pnpm benchmark --eight-balls`.
