import RAPIER, { type RigidBody, type World } from '@dimforge/rapier3d-compat'
import { Box3, Vector3 } from 'three'

/**
 * Fixtures bolt onto the bed under the press. Each one is a fixed body whose contacts also load the
 * fracture checks from below; concentration scales them as a head's does from above.
 */
export const bedFixtures = {
  none: {
    name: 'Bed', description: 'Plain bed: a flat steel support',
    halfWidth: 0, halfLength: 0, top: 0, concentration: 1,
  },
  vblock: {
    name: 'V‑block', description: 'V-block: cradles round objects and squeezes them from both sides',
    // The groove runs front to back with 45° faces.
    halfWidth: 0.6, halfLength: 0.8, top: 0.3, grooveHalfWidth: 0.25, concentration: 1,
  },
  ring: {
    name: 'Ring', description: 'Ring die: holds the rim while a narrow head punches through the middle',
    halfWidth: 0.6, halfLength: 0.6, top: 0.25, inner: 0.28, segments: 24, concentration: 1,
  },
  spikes: {
    name: 'Spikes', description: 'Spike bed: pierces from below and breaks brittle objects at a third of the force',
    halfWidth: 0.8, halfLength: 0.8, top: 0.2, base: 0.05, radius: 0.05, spacing: 0.32, concentration: 3,
  },
}

export type BedFixture = keyof typeof bedFixtures
export const bedFixtureIds = Object.keys(bedFixtures) as BedFixture[]

const { vblock, ring, spikes } = bedFixtures
const grooveBottom = vblock.top - vblock.grooveHalfWidth

/** The space a fixture fills, for placing objects on top of it. */
export function fixtureBounds(fixture: BedFixture): Box3[] {
  const { halfWidth, halfLength, top } = bedFixtures[fixture]
  return top ? [new Box3(new Vector3(-halfWidth, 0, -halfLength), new Vector3(halfWidth, top, halfLength))] : []
}

/** The lowest a tool with this centred footprint can reach before it meets the fixture. */
export function fixtureFloor(fixture: BedFixture, halfX: number, halfZ: number) {
  switch (fixture) {
    case 'none': return 0
    case 'vblock': return halfX < vblock.grooveHalfWidth ? grooveBottom + halfX : vblock.top
    case 'ring': return Math.hypot(halfX, halfZ) < ring.inner * Math.cos(Math.PI / ring.segments) ? 0 : ring.top
    case 'spikes': return spikes.top
  }
}

function hull(points: number[]) {
  return RAPIER.ColliderDesc.convexHull(new Float32Array(points))!
}

function colliders(fixture: BedFixture): RAPIER.ColliderDesc[] {
  switch (fixture) {
    case 'none': return []
    case 'vblock': {
      const { halfWidth: w, halfLength: l, top, grooveHalfWidth: g } = vblock
      // Each side is a prism whose inner face slopes from the groove's floor to its rim.
      const profile = [[0, 0], [0, grooveBottom], [g, top], [w, top], [w, 0]]
      return [-1, 1].map(side => hull(profile.flatMap(([x, y]) => [side * x, y, -l, side * x, y, l])))
    }
    case 'ring': {
      const { inner, halfWidth: outer, top, segments } = ring
      return Array.from({ length: segments }, (_, i) => {
        const points: number[] = []
        for (const angle of [i, i + 1].map(step => step * 2 * Math.PI / segments)) {
          for (const radius of [inner, outer]) {
            for (const y of [0, top]) points.push(radius * Math.cos(angle), y, radius * Math.sin(angle))
          }
        }
        return hull(points)
      })
    }
    case 'spikes': {
      const { halfWidth, halfLength, top, base, radius } = spikes
      const height = top - base
      // Rounded tips keep soft-body particles from snagging on a mathematically sharp point.
      const border = 0.008
      const descs = [RAPIER.ColliderDesc.cuboid(halfWidth, base / 2, halfLength).setTranslation(0, base / 2, 0)]
      for (const [x, z] of spikePositions()) {
        descs.push(RAPIER.ColliderDesc.roundCone(height / 2 - border, radius - border, border)
          .setTranslation(x, base + height / 2, z))
      }
      return descs
    }
  }
}

export function spikePositions() {
  const { spacing } = spikes
  const positions: [number, number][] = []
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) positions.push([i * spacing, j * spacing])
  return positions
}

/** Bolt a fixture to the bed. The plain bed adds nothing. */
export function createFixtureBody(world: World, fixture: BedFixture): RigidBody | undefined {
  const descs = colliders(fixture)
  if (!descs.length) return
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  for (const desc of descs) {
    world.createCollider(desc.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0), body)
  }
  return body
}
