// Crushes every object the same way, then again with one condition changed at a time, and compares what
// happened with tests/calibration.json. The same code gives the same numbers, so any change comes from an edit.
//   pnpm calibrate              list what moved since the baseline, and fail if anything did
//   pnpm calibrate --update     accept the new numbers as the baseline
//   pnpm calibrate brick can    only these objects
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { init } from '@dimforge/rapier3d-compat'
import { createServer } from 'vite'
import { fixedStep } from '../src/simulation/rig.mjs'

const baselineFile = new URL('../tests/calibration.json', import.meta.url)

/** What each run changes from the catalogue size, dropped in the middle of the plain bed under the flat head at 0.6 m/s and 2,500 N. */
const conditions = {
  standard: {},
  'size 0.5': { scale: 0.5 }, 'size 0.75': { scale: 0.75 }, 'size 1': { scale: 1 }, 'size 1.5': { scale: 1.5 }, 'size 2': { scale: 2 },
  slow: { speed: 0.3 }, fast: { speed: 0.85 },
  'weak 600 N': { force: 600 }, 'weak 1200 N': { force: 1200 },
  point: { head: 'point' }, wedge: { head: 'wedge' }, cylinder: { head: 'cylinder' },
  'V-block': { fixture: 'vblock' }, spikes: { fixture: 'spikes' },
  'on its side': { side: true },
  'off centre': { x: 0.3, z: 0.15 }, 'off centre wedge': { x: 0.2, z: 0.15, head: 'wedge' },
  // Brittle objects only: the limit climbs until one breaks, which tells how much it really takes.
  'rising force': { rising: true }, 'rising wedge': { rising: true, head: 'wedge' }, 'rising wedge on the rim': { rising: true, head: 'wedge', rim: true },
}

/** What each run measures, and how far it may move before it counts as a change: an absolute margin and a share of the baseline. */
const measures = {
  height: { what: 'height at rest (m)', margin: 0.002 },
  sink: { what: 'how deep it rests in its support (m)', margin: 0.002 },
  contact: { what: 'gap at first contact (m)', margin: 0.01 },
  damage: { what: 'gap at first damage (m)', margin: 0.01 },
  fracture: { what: 'gap at first fracture (m)', margin: 0.01 },
  load: { what: 'force at first fracture (N)', margin: 50, share: 0.1 },
  peak: { what: 'peak force over the first half of its height (N)', margin: 50, share: 0.1 },
  work: { what: 'energy put in (J)', margin: 20, share: 0.1 },
  lowest: { what: 'lowest gap (m)', margin: 0.01 },
  recovered: { what: 'height left after release (share)', margin: 0.05 },
  strain: { what: 'permanent strain', margin: 5, share: 0.15 },
  pieces: { what: 'pieces', margin: 4, share: 0.15 },
  ejected: { what: 'fastest piece (m/s)', margin: 1, share: 0.25 },
  spread: { what: 'farthest piece from the middle (m)', margin: 0.2, share: 0.25 },
  settle: { what: 'time to rest after release (s)', margin: 1, share: 0.5 },
}

async function measure(modules, simulation, id, { scale, speed = 0.6, force = 2500, head = 'flat', fixture = 'none', side, rising, rim, x = 0, z = 0 }) {
  const { catalogue, stackParts, scaledWorkpiece, createPlacementDraft, validatePlacement, placedBounds, occupiedBounds, fixtureBounds, defaultCatalogueScale } = modules
  const base = catalogue.find(object => object.id === id)
  const definition = scaledWorkpiece(base, scale ?? base.catalogueScale ?? defaultCatalogueScale)
  if (rising && !definition.material.fracture) return
  if (rim) z = definition.dimensions.depth / 2
  const factor = definition.size?.factor ?? 1
  const quarter = Math.SQRT1_2
  const start = { position: { x, y: 0, z }, orientation: side ? { x: 0, y: 0, z: quarter, w: quarter } : definition.defaultPose.orientation }
  const support = fixtureBounds(fixture)[0]?.max.y ?? 0
  const draft = createPlacementDraft(definition, start)
  const authored = placedBounds(draft, start)
  // A stack's draft only holds one of its pieces.
  if (definition.stackCount && side) return
  const pose = definition.stackCount ? { ...start, position: { x, y: support + definition.dimensions.height / 2, z } }
    : { ...start, position: { x, y: support + 0.002 - authored.min.y, z } }

  simulation.resetExperiment()
  simulation.setFixture(fixture)
  simulation.setHead(head)
  // Too tall for the open press, or wide enough to touch its frame.
  if (definition.stackCount ? support + definition.dimensions.height > simulation.press.maxGap - 0.01 : !validatePlacement(draft, pose, simulation.press, [])) return
  const pieces = definition.stackCount ? stackParts(definition, pose).map(part => ({ id: part.definition.id, scale: factor, pose: part.pose })) : [{ id, scale: factor, pose }]
  simulation.loadSharedScene({ head, fixture, speed, force: rising ? 100 : force, pieces })

  const items = [...simulation.workpieces.values()]
  const bounds = () => items.map(item => occupiedBounds(item)).reduce((all, box) => all.union(box))
  const ticks = seconds => Math.round(seconds / fixedStep)
  const step = () => simulation.advance(fixedStep)
  for (let i = 0; i < ticks(4) && (i < ticks(0.5) || simulation.running); i++) step()

  const rest = bounds()
  const height = rest.max.y - rest.min.y
  const result = { height, sink: support - rest.min.y, peak: 0, work: 0, ejected: 0 }
  const { press } = simulation
  simulation.move('lower')
  let stuck = 0
  for (let i = 0; i < ticks(rising ? 9 : 2.2 / speed + 1.5) && press.command === 'lower' && (rising ? !result.fracture : stuck < ticks(0.75)); i++) {
    const before = press.gap
    if (result.contact !== undefined && rising) simulation.setMaxForce(press.maxForce + 400 * fixedStep)
    step()
    const { gap, thrust } = press
    // The ram needs its full force to get going.
    if (result.contact === undefined && (i < 10 || thrust < 3)) continue
    result.contact ??= before
    stuck = before - gap < 1e-4 ? stuck + 1 : 0
    if (gap > rest.max.y - height / 2) result.peak = Math.max(result.peak, thrust)
    result.work += thrust * Math.max(0, before - gap)
    if (result.damage === undefined && items.some(item => item.damaged)) result.damage = gap
    if (result.fracture === undefined && items.some(item => item.fragments)) {
      result.fracture = gap
      result.load = thrust
    }
    result.ejected = Math.max(result.ejected, ...items.flatMap(item => item.fragments ?? []).map(({ body }) => {
      const { x, y, z } = body.linvel()
      return Math.hypot(x, y, z)
    }))
  }
  result.lowest = press.gap
  simulation.resetPress()
  let settle = 0
  for (; settle < ticks(12) && simulation.running; settle++) step()
  result.settle = settle * fixedStep

  const loose = items.flatMap(item => item.fragments ?? [])
  if (loose.length) {
    result.pieces = loose.length
    result.spread = Math.max(...loose.map(({ body }) => Math.hypot(body.translation().x - x, body.translation().z - z)))
  } else {
    const after = bounds()
    result.recovered = (after.max.y - after.min.y) / height
    result.strain = items.reduce((sum, item) => sum + (item.damage?.totalPlasticStrain ?? 0), 0) || undefined
    result.ejected = undefined
  }
  for (const item of items) {
    const mass = item.fragments?.reduce((sum, { body }) => sum + body.mass(), 0) ?? item.definition.mass
    if (Math.abs(mass - item.definition.mass) > 0.001 * item.definition.mass) throw new Error(`${id} lost mass: ${mass} kg of ${item.definition.mass} kg`)
  }
  return Object.fromEntries(Object.keys(measures).filter(key => result[key] !== undefined).map(key => {
    if (!Number.isFinite(result[key])) throw new Error(`${id} measured ${key} as ${result[key]}`)
    return [key, +result[key].toFixed(measures[key].margin < 1 ? 3 : 1)]
  }))
}

async function loadModules() {
  await init()
  const server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true }, logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  })
  const [simulation, definitions, stacks, drafts, placement, fixtures] = await Promise.all([
    'simulation/PressSimulation', 'objects/workpieceDefinitions', 'objects/stackParts', 'simulation/placementDraft', 'simulation/placement', 'simulation/bedFixtures',
  ].map(path => server.ssrLoadModule(`/src/${path}.ts`)))
  return { server, ...simulation, ...definitions, ...stacks, ...drafts, ...placement, ...fixtures, catalogue: definitions.workpieceCatalogue }
}

async function work() {
  const modules = await loadModules()
  const simulation = new modules.PressSimulation('empty')
  parentPort.on('message', async job => {
    if (!job) {
      simulation.dispose()
      await modules.server.close()
      process.exit()
    }
    const started = performance.now()
    let result
    let error
    try {
      result = await measure(modules, simulation, job.id, conditions[job.condition])
    } catch (thrown) {
      error = String(thrown.stack ?? thrown)
    }
    parentPort.postMessage({ ...job, result, error, seconds: (performance.now() - started) / 1000 })
  })
  parentPort.postMessage({})
}

async function runAll(ids) {
  const jobs = ids.flatMap(id => Object.keys(conditions).map(condition => ({ id, condition })))
  const results = Object.fromEntries(ids.map(id => [id, {}]))
  const errors = []
  let seconds = 0
  // Leaves some of the machine free. Nothing here is timed, so sharing cores cannot change a result.
  const workers = Math.min(8, Math.max(1, availableParallelism() - 2))
  await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url))
    worker.on('error', reject)
    worker.on('exit', resolve)
    worker.on('message', ({ id, condition, result, error, seconds: spent = 0 }) => {
      seconds += spent
      if (error) errors.push(`${id}, ${condition}: ${error}`)
      if (result) results[id][condition] = result
      worker.postMessage(jobs.shift())
    })
  })))
  console.log(`${Math.round(seconds)} s of simulation on ${workers} workers`)
  // Workers finish in any order.
  for (const id of ids) results[id] = Object.fromEntries(Object.keys(conditions).filter(name => results[id][name]).map(name => [name, results[id][name]]))
  return { results, errors }
}

function changes(before = {}, after = {}) {
  return Object.entries(measures).flatMap(([key, { margin, share = 0 }]) => {
    const [from, to] = [before[key], after[key]]
    if (from === to || (from !== undefined && to !== undefined && Math.abs(to - from) <= Math.max(margin, share * Math.abs(from)))) return []
    return [`${key} ${from ?? 'none'} → ${to ?? 'none'}`]
  })
}

async function main() {
  const args = process.argv.slice(2)
  const modules = await loadModules()
  const all = modules.catalogue.map(({ id }) => id)
  await modules.server.close()
  const named = args.filter(arg => !arg.startsWith('--'))
  const unknown = named.filter(id => !all.includes(id))
  if (unknown.length) throw new Error(`Unknown objects: ${unknown.join(', ')}`)
  const ids = named.length ? named : all
  const { results, errors } = await runAll(ids)

  console.table(Object.fromEntries(ids.map(id => [id, results[id].standard])))
  for (const [key, { what }] of Object.entries(measures)) console.log(`${key}: ${what}`)
  const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : {}
  let moved = 0
  for (const id of ids) {
    for (const name of Object.keys(conditions)) {
      const list = changes(baseline[id]?.[name], results[id][name])
      if (!list.length) continue
      moved++
      console.log(`${id}, ${name}: ${list.join(', ')}`)
    }
  }
  console.log(moved ? `${moved} runs moved from the baseline` : 'Everything matches the baseline')
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
  else if (args.includes('--update')) {
    const merged = { ...baseline, ...results }
    // One line for each run keeps the diff readable.
    const lines = all.filter(id => merged[id]).map(id => `  "${id}": {\n${
      Object.entries(merged[id]).map(([name, result]) => `    "${name}": ${JSON.stringify(result)}`).join(',\n')}\n  }`)
    writeFileSync(baselineFile, `{\n${lines.join(',\n')}\n}\n`)
  } else if (moved) process.exitCode = 1
}

await (isMainThread ? main() : work())
