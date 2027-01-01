# Scene performance

Run `pnpm benchmark:scenes` for all presets or pass IDs such as `domino-effect bottle-pyramid`. The [production browser runner](../scripts/benchmark-scenes.mjs) measures from contact until the ram stops or the nine-second limit. Check [individual objects and crowds](object-performance.md) separately.

## Where to investigate

Simulation speed on an M2 Pro in Chromium with High quality. The last full run used `2de2e51`, with individual runs for later presets. Repeat on the same machine before comparing changes.

| Preset | Speed | Next check |
| --- | ---: | --- |
| House of Cards | 74% | Find where the stroke drops to 37%. Roughly 700 shards are under the plate by the end. |
| Bottle Pyramid | 69% | Track active bodies after roughly 500 shards fall. Check sleep after release. |
| Disco Inferno | 80–87% | Repeat runs and compare the final gap. Debris changes where the ram stalls. |

For visible hitches, inspect the longest frame too. After the [fracture rendering changes](object-performance.md#fracture-rendering), Disco Inferno went from 13.8 to 7.2 ms at p95 and Safe Parking from 5.6 to 4.5 ms. Recheck both with `pnpm benchmark:scenes disco-inferno safe-parking`.

## Individual preset measurements

One production run per setup on an M2 Pro with Chromium 160 at 1440 × 840 and 2× pixel density. All listed setups finished within the nine-second limit. Speed measures simulated time relative to elapsed time after contact. The low column covers the slowest half second. Reset and rebound are outside the measurement.

| Preset ID | Speed | Low | FPS | p95 tick (ms) |
| --- | ---: | ---: | ---: | ---: |
| `bubble-wrap` | 92% | 78% | 56 | 7.3 |
| `color-bomb` | 81% | 80% | 58 | 8.9 |
| `rainbow-waterfall` | 100% | 100% | 60 | 2.1 |
| `worst-jenga` | 100% | 99% | 60 | 3 |
| `gumball-machine` | 98% | 89% | 59 | 4.4 |
| `glass-castle` | 99% | 93% | 60 | 5 |
| `parking-garage` | 100% | 97% | 60 | 2 |
| `trampoline` | 86% | 60% | 59 | 7.4 |
| `domino-effect` | 99% | 99% | 52 | 1.4 |
| `mission-impossible` | 98% | 93% | 59 | 1.3 |

The original 16-bulb grid ran at 53% speed and timed out. Nine staggered bulbs keep the individual pops distinct.

## Clay stacks

With at least three clay blocks below 0.75× over the bed, the flat head uses a wider internal lattice spacing (0.62 instead of 0.55 before scaling). This keeps the 224 surface triangles and all solver passes. In a stack of three 0.55× blocks each block started with 56 internal particles, down from 81. Only intact, stationary pieces can switch meshes. Fewer blocks keep the full lattice. Two fractured bricks around a clay block count toward the existing threshold of 100 fragments across multiple piles for shorter contact prediction.

## Crowded sandbox scenes

After changing cans, PET bottles or toothpaste tubes, run `pnpm benchmark --shells`. Four stacked cans and three bottles reached 97–100% speed on both strokes. Also run [press head tests](../tests/pressHeads.test.ts) to catch sidewall penetration on enlarged bottles.

Run `pnpm benchmark:scenes mint-condition` for four compact toothpaste tubes. The preset reached 100% speed with a p95 tick time of 4.2 ms, up from 87% speed at 6.6 ms.
