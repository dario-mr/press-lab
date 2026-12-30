# Object performance

Run `pnpm benchmark:scenes --objects` to refresh the catalogue. See [performance checks](adding-objects.md#performance-checks) for individual cases and [scene performance](scene-performance.md) for mixed stacks.

## Next targets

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

## Magnetic cubes and disco balls

Run `pnpm benchmark:scenes --objects magnets-1 magnets-4 disco-1 disco-4` and repeat with `--half-size`. With four copies at 0.75×, the shorter prediction distance reduced speculative contacts. The magnet sweep also skips distant strips of the bed while preserving pair order.

| Four copies | Median tick (ms) | p95 tick (ms) | Speed | Speed at 0.5× |
| --- | ---: | ---: | ---: | ---: |
| Magnetic cubes | 6.8 → 5.1–5.2 | 8.5 → 7.4 | 57% → 76% | 52% → 56% |
| Disco balls | 8.0 → 5.5–5.7 | 16.3 → 12.5–12.7 | 60% → 70% | 47% → 56% |

Single copies ran at 99% speed for magnets and 100% for disco balls. All four objects fractured in each group run. The final gap stayed within 1 mm of baseline. At 0.75× the cubes produced 864 balls in both runs. The disco balls produced 784 pieces, down from 807 because the last band can stay attached.

In a separate four-copy run, 100 ticks after the group first reached 100 fragments, solver contacts fell from 3,433 to 2,646 for magnets and from 12,527 to 7,310 for disco balls. Contacts carrying a positive impulse changed from 1,845 to 1,901 and from 4,799 to 4,524 respectively.

The plate rose 150 ticks after the group reached 100 fragments. All disco fragments slept within two simulated seconds of release. Previously 738 were still awake when the simulation stopped after 4.5 seconds. Most magnets stayed awake in both runs. The debris monitor stopped requesting frames after 7.3 seconds, down from 10 seconds. Half-size groups of both objects still exceed the 6 ms median tick budget.
