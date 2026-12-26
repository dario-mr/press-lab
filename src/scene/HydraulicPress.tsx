import { useFrame } from '@react-three/fiber'
import { use, useRef } from 'react'
import { MathUtils, type Group } from 'three'
import { platenHeight } from '../rendering/plateShade'
import { loadPress } from '../rendering/pressModel'
import { pressHeadIds } from '../simulation/pressHeads'
import { pressSettings } from '../simulation/PressController'
import type { PressSimulation } from '../simulation/PressSimulation'
import { openPlateY, plateHalfHeight } from '../simulation/rig.mjs'

/** The dial runs clockwise from 0 to 400 bar over 270°, starting at the lower left. The ram's piston is 1 cm², so 10 N make a bar. */
const needleAngle = (force: number) => MathUtils.degToRad(225 - 270 * force / 10 / 400)

export function HydraulicPress({ simulation }: { simulation: PressSimulation }) {
  const press = use(loadPress())
  const moving = useRef<Group>(null)
  const force = useRef(0)

  useFrame(({ invalidate }, delta) => {
    const { head, headDepth, thrust, command, minGap } = simulation.press
    // Pump ripple travels through the loaded rod and its head. Leave the bed,
    // colliders and camera still, and stop at the mechanical travel limit.
    const loaded = command === 'lower' && simulation.plateY > minGap + plateHalfHeight + 0.002
    const load = loaded ? Math.min(thrust, force.current) / pressSettings.force.max : 0
    const phase = simulation.elapsedSeconds * 2 * Math.PI * 12
    const ripple = load ? load * (Math.sin(phase) + 0.22 * Math.sin(2 * phase)) : 0
    const y = simulation.plateY + 0.0016 * ripple
    platenHeight.value = head === 'flat' ? y - plateHalfHeight : 0
    if (moving.current) moving.current.position.y = y
    for (const id of pressHeadIds) press[id].visible = id === head
    // The same rod passes through both seals. Longer heads hang lower on it.
    press.ram.position.y = headDepth
    // The needle has a little weight, and keeps moving after the solver has come to rest.
    force.current = Math.abs(thrust - force.current) < 1 ? thrust : MathUtils.damp(force.current, thrust, 14, delta)
    press.needle.rotation.z = needleAngle(force.current + 12 * ripple)
    if (force.current !== thrust) invalidate()
  })

  return (
    <group>
      <primitive object={press.frame} />
      <primitive object={press.bed} />
      <primitive object={press.needle} />
      {/* The flat plate comes with its carriage; any other head replaces both on the ram's end. */}
      <group ref={moving} position={[0, openPlateY, 0]}>
        <primitive object={press.ram} />
        {pressHeadIds.map(id => <primitive key={id} object={press[id]} />)}
      </group>
    </group>
  )
}

/** Each fixture matches its collider in bedFixtures, standing on the bed. */
export function BedFixture({ simulation }: { simulation: PressSimulation }) {
  const { vblock, ring, spikes } = use(loadPress())

  useFrame(() => {
    for (const fixture of [vblock, ring, spikes]) fixture.visible = fixture.name === simulation.press.fixture
  })

  return (
    <group>
      <primitive object={vblock} />
      <primitive object={ring} />
      <primitive object={spikes} />
    </group>
  )
}
