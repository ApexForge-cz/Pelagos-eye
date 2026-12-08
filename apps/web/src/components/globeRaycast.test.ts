import {
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'
import { describe, expect, it } from 'vitest'

import { GLOBE_LINE_HIT_THRESHOLD, pickBestSelectableHit } from './globeRaycast'

describe('globeRaycast (TEST DATA)', () => {
  it('uses a tight line hit threshold suited to a unit-radius 3D globe', () => {
    expect(GLOBE_LINE_HIT_THRESHOLD).toBeGreaterThan(0)
    expect(GLOBE_LINE_HIT_THRESHOLD).toBeLessThan(0.05)
  })

  it('prefers an earthquake Mesh/Sprite over a closer overhead satellite orbit Line', () => {
    const orbitLine = new Line(
      new BufferGeometry().setFromPoints([new Vector3(0, 0, 1.2), new Vector3(0, 0.2, 1.2)]),
      new LineBasicMaterial(),
    )
    orbitLine.userData.satellite = { norad_id: 54234, object_name: 'NOAA 21 (TEST DATA)' }

    const eqSelection = { kind: 'earthquake', record: { event_id: 'TEST-EQ-1' } }
    const quakeDot = new Mesh(new SphereGeometry(0.02, 8, 6), new MeshBasicMaterial())
    quakeDot.userData.selection = eqSelection

    const quakeHalo = new Sprite(new SpriteMaterial())
    quakeHalo.userData.selection = eqSelection

    // Three.js sorts intersections by distance ascending: the overhead orbit line is closer (2.02)
    // than the surface earthquake marker (2.18), yet the click on the red dot must pick the earthquake.
    const picked = pickBestSelectableHit(
      [
        { object: orbitLine, distance: 2.02 },
        { object: quakeHalo, distance: 2.17 },
        { object: quakeDot, distance: 2.18 },
      ],
      2.2,
    )

    expect(picked).toBe(quakeDot)
  })

  it('rejects markers and orbit lines occluded behind the opaque Earth hemisphere', () => {
    const backSideQuake = new Mesh(new SphereGeometry(0.02, 8, 6), new MeshBasicMaterial())
    backSideQuake.userData.selection = { kind: 'earthquake', record: { event_id: 'BACK-EQ' } }

    const frontOrbitLine = new Line(
      new BufferGeometry().setFromPoints([new Vector3(0, 0, 1.2), new Vector3(0.1, 0, 1.2)]),
      new LineBasicMaterial(),
    )
    frontOrbitLine.userData.satellite = { norad_id: 48274, object_name: 'CSS (TEST DATA)' }

    const picked = pickBestSelectableHit(
      [
        { object: frontOrbitLine, distance: 2.05 },
        { object: backSideQuake, distance: 4.18 },
      ],
      2.2,
    )

    expect(picked).toBe(frontOrbitLine)
  })

  it('allows selecting satellites in outer space outside the Earth silhouette', () => {
    const craftMesh = new Mesh(new SphereGeometry(0.014, 8, 6), new MeshBasicMaterial())
    craftMesh.userData.satellite = { norad_id: 48274, object_name: 'CSS (TEST DATA)' }

    const picked = pickBestSelectableHit([{ object: craftMesh, distance: 3.1 }], null)
    expect(picked).toBe(craftMesh)
  })

  it('ignores hidden selectable objects and objects inside hidden parent groups', () => {
    const hiddenGroup = new Group()
    hiddenGroup.visible = false
    const hiddenDot = new Mesh(new SphereGeometry(0.02, 8, 6), new MeshBasicMaterial())
    hiddenDot.userData.selection = { kind: 'port', record: { id: 'hidden-port' } }
    hiddenGroup.add(hiddenDot)

    const visibleDot = new Mesh(new SphereGeometry(0.02, 8, 6), new MeshBasicMaterial())
    visibleDot.userData.selection = { kind: 'port', record: { id: 'visible-port' } }

    const picked = pickBestSelectableHit(
      [
        { object: hiddenDot, distance: 1.9 },
        { object: visibleDot, distance: 2.1 },
      ],
      2.2,
    )
    expect(picked).toBe(visibleDot)
  })
})
