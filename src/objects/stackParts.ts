import { Quaternion, Vector3 } from 'three'
import { scaledWorkpiece, workpieceDefinitions, type WorkpieceDefinition, type WorkpiecePose } from './workpieceDefinitions'

// Use the same small registration errors in the ghost, thumbnail and physical stack.
export function stackParts(stack: WorkpieceDefinition, pose: WorkpiecePose) {
  const definition = scaledWorkpiece(workpieceDefinitions[stack.id], stack.size?.factor ?? 1)
  const { height, width } = definition.dimensions
  const rotation = new Quaternion().copy(pose.orientation)
  const count = stack.stackCount!
  return Array.from({ length: count }, (_, i) => {
    const angle = (i - count + 1) * 2.4 + 0.6
    const position = new Vector3(
      Math.sin(angle) * width * 0.012, (i - (count - 1) / 2) * height, Math.cos(angle) * width * 0.012,
    ).applyQuaternion(rotation).add(pose.position)
    const orientation = rotation.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle))
    return { definition, pose: { position, orientation } }
  })
}
