import { deform, morph, type EdgeSample } from '@everlight/deformation'
import * as animation from 'everlight-engine/animation'
import { geometry, type Geometry } from 'everlight-engine/geometry'
import { unwrap } from './hose'

/** Eight samples around a unit pipe, in the same order at both ends. */
export function ring(y: number): EdgeSample[] {
  return Array.from({ length: 8 }, (_, k) => {
    const x = Math.cos((k * Math.PI) / 4)
    const z = Math.sin((k * Math.PI) / 4)
    return { point: [x, y, z], normal: [x, 0, z] }
  })
}

export function cap(key: string, edge: EdgeSample[]) {
  const corners = Array.from({ length: edge.length - 2 }, (_, i) => [0, i + 1, i + 2]).flat()
  return geometry.create({
    key,
    positions: edge.map((sample) => sample.point),
    corners,
    normals: corners.map((i) => edge[i].normal),
  })
}

const loop = (cap: Geometry) => ({ points: [...cap.pointKeys], cutFaces: [...cap.faceKeys] })
const steps = 4
const handles: [number, number] = [1 / 3, 1 / 3]

/** Declare a sleeve between two open ends. Only the new surface is requested. */
export function sleeveSource(bottom: Geometry, top: Geometry): animation.AnimationSource {
  const options = {
    id: 'sleeve',
    lowerLoop: loop(bottom),
    upperLoop: loop(top),
    inset: [],
    steps,
    handles,
    flip: false,
  }
  const joint = morph.bridge(options, { input: 'bottom' }, { input: 'top' })
  const input = { contract: 'surface.bind@1', clock: 'pose' }
  return {
    kind: 'animation.source',
    version: 1,
    id: 'pipe',
    library: 'morph@1',
    inputs: { bottom: { ...input, source: 'bottom' }, top: { ...input, source: 'top' } },
    ...animation.animationRecipe({ joint }),
  }
}

/** Compare a declared sleeve with its packed mesh, then bend the middle without moving either rim. */
export function sleeve(bow = 0.15) {
  const lower = ring(0)
  const upper = ring(1)
  const bottom = cap('bottom', lower)
  const top = cap('top', upper)
  const plan = unwrap(morph.compile(sleeveSource(bottom, top)))
  const session = unwrap(plan.open())
  try {
    const frame = unwrap(session.evaluate({ bottom, top }))
    const joint = frame.values.joint as Geometry
    const bridge = deform.bindBridge(lower.length, 0, steps, handles)
    const straight = bridge.evaluate(lower, upper)
    const bent = deform.mapVertices(straight, (x, y, z) => [x + bow * 16 * y ** 2 * (1 - y) ** 2, y, z])
    return { joint, straight, bent, indices: bridge.indices, contributors: bridge.contributors }
  } finally {
    session.dispose()
  }
}
