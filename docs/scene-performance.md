# Scene performance

Run `pnpm benchmark:scenes` for all presets or pass IDs such as `rainbow-sandwich the-weakest-link`. The [production browser runner](../scripts/benchmark-scenes.mjs) measures from contact until the ram stops or the nine-second limit. Check [individual objects and crowds](object-performance.md) separately.

## Where to investigate

Simulation speed on an M2 Pro in Chromium with High quality. The last full run used `2de2e51`, with the two clay results updated below. Repeat on the same machine before comparing changes.

| Preset | Speed | Next check |
| --- | ---: | --- |
| The Weakest Link | 76–79% | Profile the solver once both bricks break. |
| Rainbow Sandwich | 93–97% | Check the deepest part of the stroke against the 6 ms tick budget. |
| Bottle Pyramid | 69% | Track active bodies after roughly 500 shards fall. Check sleep after release. |
| Disco Inferno | 80–87% | Repeat runs and compare the final gap. Debris changes where the ram stalls. |

For visible hitches, inspect the longest frame too. After the [fracture rendering changes](object-performance.md#fracture-rendering), Wax Factory’s p95 outside ticks fell from 26.7 to 13.5 ms, and its longest callback from 83.4 to 39.8 ms. Disco Inferno went from 13.8 to 7.2 ms at p95 and Safe Parking from 5.6 to 4.5 ms. Recheck all three with `pnpm benchmark:scenes wax-factory disco-inferno safe-parking`.

## Clay stacks

Compared with `4be1a62` on the same machine, both presets finished within nine seconds at 60 FPS in two runs each. The baseline for The Weakest Link timed out, so its tick measurements cover only part of the stroke.

| Preset | Simulation speed | Median tick (ms) | Tick p95 (ms) | Last gap (mm) |
| --- | ---: | ---: | ---: | ---: |
| Rainbow Sandwich | 68% → 93–97% | 5.1 → 3.9–4.0 | 9.5 → 5.9–6.1 | 320 → 327–330 |
| The Weakest Link | 63% → 76–79% | 7.0 → 5.2–5.3 | 8.2 → 6.9–7.0 | 197 → 187 |

With at least three clay blocks below 0.75× over the bed, the flat head uses a wider internal lattice spacing (0.62 instead of 0.55 before scaling). This keeps the 224 surface triangles and all solver passes. In Rainbow Sandwich each block started with 56 internal particles, down from 81. Only intact, stationary pieces can switch meshes. The Weakest Link keeps the full lattice. Its two fractured bricks now count toward the existing threshold of 100 fragments across multiple piles for shorter contact prediction.

## Crowded sandbox scenes

After changing cans, PET bottles or toothpaste tubes, run `pnpm benchmark --shells`. Four stacked cans and three bottles reached 97–100% speed on both strokes. Neither Accordion nor Glass vs Plastic exercises the lighter mesh used for three or more shells. Also run [press head tests](../tests/pressHeads.test.ts) to catch sidewall penetration on enlarged bottles.

Run `pnpm benchmark:scenes mint-condition` for four compact toothpaste tubes. The preset reached 100% speed with a p95 tick time of 4.2 ms, up from 87% speed at 6.6 ms.
