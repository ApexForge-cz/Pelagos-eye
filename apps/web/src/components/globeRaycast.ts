import type { Intersection, Object3D } from 'three'

// On a unit-radius (R=1.0) globe, Three.js's default Line/Points raycast threshold of 1.0
// spans the entire planet radius and lets high-altitude orbit lines steal clicks from surface markers.
export const GLOBE_LINE_HIT_THRESHOLD = 0.014
export const GLOBE_POINTS_HIT_THRESHOLD = 0.018
export const EARTH_OCCLUSION_MARGIN = 0.06

export function hasSelectableUserData(object: Object3D): boolean {
  const data = object.userData
  return Boolean(
    data.selection ||
    data.vessel ||
    data.flight ||
    data.hazard ||
    data.fintrafficVessel ||
    data.corridor ||
    data.voyage ||
    data.satellite ||
    data.eonet ||
    data.buoy,
  )
}

function hitPriorityTier(object: Object3D): number {
  const typed = object as Object3D & { isMesh?: boolean; isSprite?: boolean }
  if (typed.isMesh || object.type === 'Mesh') return 0
  if (typed.isSprite || object.type === 'Sprite') return 1
  return 2
}

/**
 * Pick the most accurate visible selectable hit on the 3D globe:
 * 1. Rejects markers/lines hidden behind the opaque Earth sphere (back hemisphere).
 * 2. Prioritizes direct point markers (Mesh > Sprite halo) over thin background lines
 *    (such as orbital rings, corridors, or flight arcs passing overhead).
 * 3. Breaks ties within the same tier by camera distance (nearest wins).
 */
export function isEffectivelyVisible(object: Object3D): boolean {
  let current: Object3D | null = object
  while (current) {
    if (!current.visible) return false
    current = current.parent
  }
  return true
}

export function pickBestSelectableHit(
  intersections: ReadonlyArray<Pick<Intersection<Object3D>, 'object' | 'distance'>>,
  earthHitDistance: number | null,
): Object3D | undefined {
  const maxDistance =
    earthHitDistance !== null ? earthHitDistance + EARTH_OCCLUSION_MARGIN : Number.POSITIVE_INFINITY

  let bestObject: Object3D | undefined
  let bestTier = Number.POSITIVE_INFINITY
  let bestDistance = Number.POSITIVE_INFINITY

  for (const hit of intersections) {
    if (!isEffectivelyVisible(hit.object)) continue
    if (!hasSelectableUserData(hit.object)) continue
    if (hit.distance > maxDistance) continue

    const tier = hitPriorityTier(hit.object)
    if (tier < bestTier || (tier === bestTier && hit.distance < bestDistance)) {
      bestTier = tier
      bestDistance = hit.distance
      bestObject = hit.object
    }
  }

  return bestObject
}
