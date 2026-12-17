import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import { BufferAttribute, BufferGeometry } from 'three'
import { createServer } from 'vite'
import { fixedStep, plateHalfHeight } from '../src/simulation/rig.mjs'
import { measureShell } from './shell-diagnostics.mjs'

await RAPIER.init()

const server = await createServer({
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
})
try {
  const { workpieceDefinitions } = await server.ssrLoadModule('/src/objects/workpieceDefinitions.ts')
  const { WorkpieceInstance } = await server.ssrLoadModule('/src/objects/WorkpieceInstance.ts')
  const { createWorkpieceRig } = await server.ssrLoadModule('/src/simulation/trial.ts')

  function trial(objectName, definition) {
    const { world, plate, joint } = createWorkpieceRig(definition)
    const geometry = new BufferGeometry()
    const shell = definition.representation === 'thin-shell'
    try {
      const workpiece = WorkpieceInstance.spawn(world, definition)
      workpiece.activate()
      const { body, mesh: skin } = workpiece.physics
      const indices = body.meshIndices(skin)
      geometry.setIndex(new BufferAttribute(indices, 1))
      geometry.setAttribute('position', new BufferAttribute(body.meshVertices(skin), 3))

      function sample(phase, steps, velocity) {
        joint.configureMotorVelocity(velocity, 100_000)
        const started = performance.now()
        for (let i = 0; i < steps; i++) {
          world.step()
          // As PressSimulation does each step: a folding can softens once it buckles.
          workpiece.updateBuckling()
        }
        const averageSolverMs = (performance.now() - started) / steps
        const vertices = body.meshVertices(skin)
        assert(vertices.every(Number.isFinite), `${objectName} has non-finite vertices`)
        geometry.attributes.position.array.set(vertices)
        geometry.attributes.position.needsUpdate = true
        geometry.computeVertexNormals()
        assert(geometry.attributes.normal.array.every(Number.isFinite), 'Three.js produced non-finite normals')
        geometry.computeBoundingBox()
        const { min, max } = geometry.boundingBox
        return {
          phase,
          plateGap: plate.translation().y - plateHalfHeight,
          bottom: min.y,
          top: max.y,
          height: max.y - min.y,
          width: max.x - min.x,
          averageSolverMs,
          ...(shell ? measureShell(vertices, indices) : {}),
        }
      }

      const initial = sample('Settled', 120, 0)
      const compressed = sample('Loaded', shell ? 350 : 300, -0.55)
      const recovered = sample('Unloaded', shell ? 480 : 400, 0.6)
      const { maxPlasticStrain: residualEdgeStrain } = workpiece.damage

      console.log(`\n${objectName}`, {
        cells: body.numCells(),
        meshVertices: geometry.attributes.position.count,
        residualEdgeStrain,
      })
      console.table([initial, compressed, recovered].map(({ phase, ...metrics }) => ({
        phase,
        ...Object.fromEntries(Object.entries(metrics).map(([name, value]) => [name, +value.toFixed(3)])),
      })))
      return { initial, compressed, recovered, residualEdgeStrain }
    } finally {
      geometry.dispose()
      world.free()
    }
  }

  console.log(`Rapier ${RAPIER.version()} at ${1 / fixedStep} Hz`)
  const ball = trial('Volumetric rubber sphere', workpieceDefinitions.ball)
  assert(ball.compressed.height < ball.initial.height * 0.8, 'The ball did not compress by 20%')
  assert(ball.compressed.width > ball.initial.width, 'The ball did not bulge sideways')
  assert(ball.compressed.bottom >= -0.02 && ball.compressed.top <= ball.compressed.plateGap + 0.02,
    'The ball penetrated a plate by more than 0.02 units in the loaded sample')
  assert(ball.recovered.height >= ball.initial.height * 0.95, 'The ball recovered less than 95% of its height')

  const can = trial('Aluminium can with self-contact', workpieceDefinitions.can)
  const control = trial('Aluminium can without self-contact', { ...workpieceDefinitions.can, selfContacts: false })
  assert(can.compressed.creases > can.initial.creases + 20, 'The can did not buckle')
  assert(can.residualEdgeStrain > 0.02, 'The can has no meaningful permanent change in edge rest lengths')
  assert(can.recovered.height < can.initial.height * 0.55, 'The released can rebounded beyond 55% of its initial height')
  assert(can.recovered.plateGap > can.recovered.top + 0.25, 'The can still touches the raised platen')
  assert(can.compressed.crossings + can.recovered.crossings < control.compressed.crossings + control.recovered.crossings,
    'Self-contact did not reduce wall crossings in the sampled shell')

  console.log('\nFeasibility assertions passed.')
} finally {
  await server.close()
}
