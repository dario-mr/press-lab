# Crowded crush lag: findings

Investigated 2026-12-19 on main at `9ec1171` (Apple M2 Pro, Node 26, Rapier `@dimforge/rapier3d-compat` 0.21.0 from npm). No code was changed.

## Follow-up on the crowded crush

The original investigation below tested a smaller prediction distance globally. The app now uses 5 mm (one tick of nominal platen travel) while a scene contains multiple thin shells and at least one is within 30 mm of platen height. It restores Rapier’s 20 mm default outside that condition. This keeps the original meshes, self-contact, recovery, solver iterations and fixed step. The distance affects **all** contacts in the world during that interval, so folds and fracture paths can change.

With the eight-piece layout below, the same 1,200 lowering ticks and 240 additional ticks gave these measurements in Node 26.

| Measurement | Original | Conditional margin |
|---|---:|---:|
| Lowering p50 | 14.44 ms | 9.05 ms |
| Lowering p95 | 17.98 ms | 10.88 ms |
| Additional ticks p50 | 14.28 ms | 8.67 ms |
| Peak fragments | 193 | 191 |

In headless Chromium at 1440 × 840, sampling frames below a 0.40 m gap during 475 lowering frames, forcing the original margin gave 48 fps and 16.6 ms of physics per frame. Two runs with the conditional margin gave 57–60 fps and 8.8–8.9 ms. The press still ran at roughly half real time. At those costs the 12 ms frame budget usually allows only one 1/120 s tick per frame.

The profiling script’s one-time `PARAMS` override for `normalizedPredictionDistance` is superseded by the app when the contact mode changes. To measure the original baseline, run the script on `9ec1171`.

## Symptom

A bed packed with catalogue objects (concrete block with a tile on top, brick with an egg on top, can, melon, box, glass, bottle, mug, apple) lags badly once the platen reaches the objects and crushes them all at once.

## Reproduction

The user's own scene lives in their browser's IndexedDB and was not exported. I rebuilt it approximately with catalogue-sized pieces (0.65 scale for the can and 0.75 for everything else, the same as `beginCataloguePlacement`). The mug, box and apple did not fit in my layout, so the real scene is probably a bit heavier.

### In the app (dev server, 120 Hz display, flat head, 0.6 m/s, 2,500 N)

| Seconds after Lower | fps | Physics ms/frame | Fragments | Gap (m) |
|---|---|---|---|---|
| 0 | 120 | 0.1 | 0 | 1.39 |
| 1 | 108 | 1.2 | 56 | 0.84 |
| 2 | 66 | 9.5 | 77 | 0.54 |
| 3–6 | 41–45 | 15.5–17.9 | 110–192 | 0.40–0.22 |

Rendering and everything else besides `PressSimulation.advance` took about 6 ms per frame. Frame time is dominated by physics.

How the slowdown shows up: `SimulationClock` has a 12 ms solver budget per frame (`solverFrameBudgetMs`), and the fixed step is 1/120 s. Once a tick costs more than about 8 ms, the simulation can't keep up with real time. At about 15 ms per tick, each frame runs one tick and drops the rest. The result is about 45 fps **and** a crush that plays at roughly ⅓ speed.

There is also one ~50 ms hitch at each fracture burst (4 per crush). Only ~10 ms of each is physics. The rest is render-side work for the new fragments, which I did not profile further. On the very first crush in a cold browser session I also saw single frames of 300–500 ms, probably shader compilation or asset loading. They did not recur after a reload.

### Headless (Node, one 1/120 s tick per call)

Script below. ms per tick during the crush:

| Scene | p50 | p95 |
|---|---|---|
| Full approximate layout (block, tile, brick, egg, can, melon, glass, bottle) | 14.7 | 18.1 |
| Same layout **without** the shells (can, box, bottle) | 1.6 | 2.2 |
| Shells and light rigid pieces only (mug, can, box, apple, bottle) | 18.9 | 20.1 |

Single shells, crushed alone (ms per 1/60 s frame, so two ticks): can ~6.5, box ~8, bottle ~12. Each shell has only ~240–270 particles (can 262, bottle 271, box 242).

## Where the time goes

- A CPU profile of the crush puts **~97% of the time inside `World.step` (Rapier WASM)**. App-side JS (`stepCompression`, `transmittedImpulse`, `synchronise`, the debris and sound monitors) is negligible.
  - `snapshot()` → `canFitHead`/`headTip`/`occupiedBounds` cost ~1 ms when called every frame. The app calls it only every 120 ms, so this is not an issue in practice.
- **Thin-shell soft bodies (`representation: 'thin-shell'`) are ~85–90% of the physics cost.** ~195 rigid fragments cost only ~1.6 ms per tick.
- Within a shell, **self-contacts are ~⅔ of its cost**. With `setSelfContacts(false)`: bottle alone went from 12 to 4 ms per frame, and the three shells together from 30 to 10.7. But self-contacts are what keep folds from passing through each other, so turning them off is not acceptable.
- `crossingRecovery` (via `setCrossingRecovery`) has no measurable cost.

## What I tried (all reverted)

Integration parameters set in `createRig` (`src/simulation/rig.mjs`), with the full `pnpm test` run each time. The baseline is 205/205 passing.

| Change | Per-tick cost, crowded layout | Tests |
|---|---|---|
| `normalizedPredictionDistance` 0.02 → 0.01 | 14.7 → 8.4 ms (−43%) | 3 fail: shell crossings 17 (limit 12), bottle recovers too little, can crunch sound repeats |
| `normalizedPredictionDistance` → 0.015 | 14.7 → 11.5 ms (−22%) | 2 fail: bottle over-recovers, can crunch sound |
| `softBodiesMaxExtraSubsteps` 4 → 0 | −5–15% (browser crush phase 16.1 → 13.4 ms) | 3 fail: **53** shell crossings |
| `numSolverIterations` 4 → 2 | −25% on the shell-only layout | not tested: it changes stiffness everywhere |
| Recovery flags (`selfCrossingDetection`, `overlapConstraints`, `crossBodyDetection`, `detectionMotionGating` off) | no gain, or slightly worse | not tested |

The shell tuning and its tests (`tests/cataloguePhysics.test.ts`, `tests/soundEvents.test.ts`) are calibrated to the default contact margin. Every global knob that helps changes shell behaviour.

Gotcha for anyone tuning: `World.takeSnapshot()` / `restoreSnapshot()` keep the integration parameters. Saved scenes and undo history therefore restore with whatever values were in effect when they were saved, unless `restoreScene` applies the values again.

## Conclusion

With this engine, the lag is mostly inherent. The cost is Rapier's thin-shell self-contact handling, which is a published npm build and outside this repo. The JS side has nothing significant to trim.

## Options not yet explored

1. **Run the simulation in a Web Worker.** The camera, orbit controls and UI would stay at display rate. The crush would still play at about ⅓ speed in this scene, and shell or fragment updates would arrive at the solver rate. This is a large refactor: `PressSimulation`, `WorkpieceInstance` surfaces and fragments, `SandboxInteraction` picking and placement, and sound events are all read synchronously from the main thread.
2. **Per-body levers instead of world-wide ones.** The soft-body API has per-body `setAdditionalSolverIterations` / `setAdditionalPgsIterations` and per-mesh `SoftMeshBinding.setSelfContacts`. I did not check whether any of them can lower self-contact cost for one shell, for example only when several shells are loaded at once.
3. **Lower shell resolution or larger particle radius** for the can, box and bottle. This changes the look and the folds, so the shell tests would need re-tuning.
4. **Fracture-burst hitches (~40 ms of render work, 4 per crush).** Possibly prebuild fragment geometry or materials, or warm shaders with `gl.compile` at load. This is a small win compared with the sustained cost.
5. Something inside Rapier itself, such as a faster self-contact broad phase. That would need an upstream or forked build.

## Not checked

- The user's exact scene. It can be exported from the browser console: read IndexedDB `press-lab` → store `scenes`, and base64 the `bytes` field.
- A GPU or render profile beyond the frame-time split above.
- Other press heads, fixtures, ram speeds or forces.

## Profiling script

Save it anywhere and run it from the repo root: `LAYOUT=1 node crowd.mjs`.

- `SKIP=can,carton,bottle`: drop pieces from the layout.
- `IDS=bottle` (without `LAYOUT`): auto-place a list of pieces instead.
- `CATALOGUE=1`: use catalogue scaling for `IDS` pieces.
- `PARAMS='{"normalizedPredictionDistance":0.01}'` or `PARAMS='{"rec":{"overlapConstraints":false}}'`: override integration parameters.
- `node --cpu-prof crowd.mjs`: CPU profile.

```js
const root = process.cwd()
const { init } = await import(root + '/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs')
const { createServer } = await import(root + '/node_modules/vite/dist/node/index.js')
await init()
const server = await createServer({ root, configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null } })
const { PressSimulation } = await server.ssrLoadModule('/src/simulation/PressSimulation.ts')
const { findPlacement } = await server.ssrLoadModule('/src/simulation/placement.ts')
const sim = new PressSimulation()
sim.resetExperiment()

const ids = (process.env.IDS ?? '').split(',').filter(Boolean)
if (process.env.LAYOUT) {
  // Approximates the reported scene: [id, x, z] or [id, id to stack on].
  const skip = (process.env.SKIP ?? '').split(',')
  const layout = [['concrete',0.1,0.55],['tile','concrete'],['brick',-0.3,-0.05],['egg','brick'],['mug',-0.6,0.55],['can',-0.45,-0.6],['melon',0.1,-0.6],['carton',0.65,-0.55],['apple',0.3,0.0],['glass',0.75,0.05],['bottle',0.75,0.6]]
  const placed = {}
  for (const [id, a, b] of layout) {
    if (skip.includes(id)) continue
    const draft = sim.beginCataloguePlacement(id)
    let pose
    if (typeof a === 'string') pose = placed[a] !== undefined && findPlacement(draft.definition, sim.workpieces, sim.press.gap, sim.bed, { stackOn: placed[a] })
    else for (let r = 0; r < 12 && !pose; r++) for (let k = 0; k < 16 && !pose; k++) {
      const ang = k * Math.PI / 8, x = a + Math.cos(ang) * r * 0.04, z = b + Math.sin(ang) * r * 0.04
      if (Math.abs(x) > 0.95 || Math.abs(z) > 0.95) continue
      pose = findPlacement(draft.definition, sim.workpieces, sim.press.gap, sim.bed, { x, z })
    }
    const inst = pose && sim.applyPlacement(draft, pose)
    if (!inst) { sim.cancelPlacement(draft); console.log('could not place', id) } else placed[id] = inst.id
  }
}
for (const id of ids) {
  if (!process.env.CATALOGUE) { if (!sim.spawn(id)) console.log('could not place', id); continue }
  const draft = sim.beginCataloguePlacement(id)
  const pose = findPlacement(draft.definition, sim.workpieces, sim.press.gap, sim.bed)
  if (!pose || !sim.applyPlacement(draft, pose)) { console.log('could not place', id); sim.cancelPlacement(draft) }
}

const world = sim['trial'].world
if (process.env.PARAMS) {
  const ip = world.integrationParameters
  for (const [k, v] of Object.entries(JSON.parse(process.env.PARAMS))) {
    if (k === 'rec') { const r = ip.softBodiesRecovery; Object.assign(r, v); ip.softBodiesRecovery = r } else ip[k] = v
  }
  world.integrationParameters = ip
}

// One 1/120 s tick per call, so the clock's frame budget never drops ticks.
const ticks = (n, out) => { for (let i = 0; i < n; i++) { const t = performance.now(); sim.advance(1 / 120); out.push(performance.now() - t) } }
ticks(180, [])
console.log('pieces', [...sim.workpieces.values()].map(p => `${p.definition.id}:${p.definition.representation}`).join(' '))
sim.move('lower')
const lowering = []
let maxFragments = 0
for (let f = 0; f < 1200 && !sim.press.atBottom; f++) {
  ticks(1, lowering)
  const fragments = sim.snapshot().fragmentCount
  maxFragments = Math.max(maxFragments, fragments)
  if (f % 60 === 0) console.log(f, 'gap', sim.press.gap.toFixed(3), 'ms', lowering.at(-1).toFixed(1), 'fragments', fragments, 'bodies', world.bodies.len())
}
const holding = []
ticks(240, holding)
const pct = (a, q) => a.toSorted((x, y) => x - y)[Math.ceil(a.length * q) - 1]?.toFixed(2)
console.table({
  lowering: { ticks: lowering.length, p50: pct(lowering, .5), p95: pct(lowering, .95), max: pct(lowering, 1) },
  holding: { ticks: holding.length, p50: pct(holding, .5), p95: pct(holding, .95), max: pct(holding, 1) },
})
console.log('max fragments', maxFragments)
sim.dispose()
await server.close()
```
