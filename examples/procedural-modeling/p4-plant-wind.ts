import {
  blendAt,
  blendTree,
  channel,
  clip,
  drive,
  joint,
  keyframe,
  offset,
  rig,
  skeleton,
  space,
  track,
  turn,
} from '../../packages/engine/src/animation/index.js'
import { seconds } from '../../packages/engine/src/composition/index.js'
import type {
  ModelPoseInput,
  ModelSkin,
  Solid,
  VertexWeights,
  XYZ,
} from '../../packages/engine/src/modeling/index.js'
import { quantity } from '../../packages/engine/src/units/index.js'

/** Two constant clips make the input speed the only source of the bend. */
export function windRig(height = 1, maximum = Math.PI / 6, restAngle = 0) {
  const body = skeleton(
    space('Plant', 'm'),
    joint(
      'Child',
      'Root',
      offset('m', 0, height, 0),
      turn('z', quantity('rad', restAngle)),
      turn('z', drive('bend', 'rad')),
    ),
    joint('Root', null),
  )
  const flat = (angle: number) =>
    clip(
      channel(
        'bend',
        track(
          'rad',
          keyframe(seconds(0), quantity('rad', angle)),
          keyframe(seconds(1), quantity('rad', angle)),
        ),
      ),
    )
  return rig(
    body,
    blendTree('m/s', blendAt(quantity('m/s', 0), flat(0)), blendAt(quantity('m/s', 2), flat(maximum))),
  )
}

export function windSkin(id: string, input: string, asset: string): ModelSkin {
  return {
    id,
    input,
    rig: { asset: 'plantRig', version: '1' },
    weights: { asset, version: '1' },
    driver: { id: 'wind', unit: 'm/s', clock: 'tick' },
  }
}
export function windWeights(solid: Solid, child: (p: XYZ) => number): VertexWeights[] {
  return solid.vertexKeys!.map((vertex, i) => {
    const weight = child(solid.vertices[i])
    return {
      vertex,
      influences: [
        { joint: 'Root', weight: 1 - weight },
        { joint: 'Child', weight },
      ],
    }
  })
}
export function windSample(tick: number, speed = tick): ModelPoseInput {
  return { tick, time: tick / 60, drivers: { wind: { unit: 'm/s', value: speed, tick } } }
}
