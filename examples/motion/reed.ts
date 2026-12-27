/** Portable plant recipe shared by headless consumers and authoring. */
import { z } from 'zod'
import {
  animationCall,
  animationOperation,
  animationRecipe,
  animationRefSchema as ref,
  type AnimationProvider,
  type AnimationRef,
} from 'everlight-engine/animation'
import { quat } from 'everlight-engine/spatial'
import { type Geometry } from 'everlight-engine/geometry'
import { skeleton, type Skeleton } from '@everlight/articulation'
import { pose, type LocalPose, type ResolvedPose } from '@everlight/pose'
import { skin, type Binding } from '@everlight/skinning'

const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
function socket(ref: AnimationRef, kind: string, ...path: string[]) {
  return { ref, path, expect: { kind } }
}
const revision = '1'
export const garden: AnimationProvider = {
  library: 'garden@1',
  inputs: {
    plant: {
      declaration: { asset: 'reedModel', revision: 7, output: 'stem' },
      port: { kind: 'geometry', geometry: 'reedModel/7/stem' },
      validate: (value) => (value as Geometry)?.key === 'stem' && (value as Geometry).revision === 7,
    },
    angle: {
      declaration: { source: 'windBend', unit: 'deg', clock: 'growth' },
      port: { kind: 'scalar', unit: 'deg', clock: 'growth' },
      validate: (x) => typeof x === 'number' && x >= 0 && x <= 90,
    },
  },
  operations: {
    'plant.chain@1': animationOperation(z.strictObject({ id, segments: z.literal(2) }), {
      revision,
      sockets: () => ({}),
      outputs: (o) => ({ skeleton: { kind: 'skeleton', skeleton: o.id } }),
      evaluate: (o) => ({
        skeleton: skeleton.define(
          'plant',
          [skeleton.joint('Root', null), skeleton.joint('Stem', 'Root')],
          o.id,
        ),
      }),
    }),
    'pose.drive@1': animationOperation(
      z.strictObject({ id, skeleton: ref, channels: z.strictObject({ bend: ref }) }),
      {
        revision,
        sockets: (o) => ({
          skeleton: socket(o.skeleton, 'skeleton', 'skeleton'),
          bend: {
            ref: o.channels.bend,
            path: ['channels', 'bend'],
            expect: { kind: 'scalar', unit: 'deg', clock: 'growth' },
          },
        }),
        outputs: (_, p) => ({ local: { ...p.skeleton, kind: 'local' } }),
        evaluate: (_, p) => {
          const s = p.skeleton as Skeleton
          const patch = pose.patchOf(s, {
            Stem: { rotation: quat.fromAxisAngle([0, 0, 1], (Number(p.bend) * Math.PI) / 180) },
          })
          return { local: pose.layer({ Stem: 1 }, patch, 1, pose.rest(s)) }
        },
      },
    ),
    'pose.forward@1': animationOperation(z.strictObject({ id, pose: ref }), {
      revision,
      sockets: (o) => ({ pose: socket(o.pose, 'local', 'pose') }),
      outputs: (_, p) => ({ resolved: { ...p.pose, kind: 'resolved' } }),
      evaluate: (_, p) => ({ resolved: pose.forward(p.pose as LocalPose) }),
    }),
    'skin.bind@1': animationOperation(
      z.strictObject({
        id,
        geometry: ref,
        skeleton: ref,
        weights: z.literal('stemWeights'),
        bindPose: z.literal('rest'),
      }),
      {
        revision,
        sockets: (o) => ({
          geometry: socket(o.geometry, 'geometry', 'geometry'),
          skeleton: socket(o.skeleton, 'skeleton', 'skeleton'),
        }),
        outputs: (_, p) => ({ binding: { ...p.geometry, ...p.skeleton, kind: 'binding' } }),
        evaluate: (_, p) => {
          const g = p.geometry as Geometry,
            s = p.skeleton as Skeleton
          const rows = g.pointKeys.flatMap((vertexKey, i) => {
            const u = g.positions[i][0] / 2
            return [
              { vertexKey, jointKey: 'Root', weight: 1 - u },
              { vertexKey, jointKey: 'Stem', weight: u },
            ]
          })
          return {
            binding: skin.bind(g, s.keys, rows, {
              skeleton: s.signature,
              inverseBind: skin.inverseBind(pose.forward(pose.rest(s)).globals, undefined, [...s.keys]),
            }),
          }
        },
      },
    ),
    'deform.skin@1': animationOperation(z.strictObject({ id, geometry: ref, binding: ref, pose: ref }), {
      revision,
      sockets: (o) => ({
        geometry: socket(o.geometry, 'geometry', 'geometry'),
        binding: socket(o.binding, 'binding', 'binding'),
        pose: socket(o.pose, 'resolved', 'pose'),
      }),
      outputs: (_, p) => {
        if (p.binding.skeleton !== p.pose.skeleton || p.binding.geometry !== p.geometry.geometry)
          throw Error('Incompatible skin binding')
        return { geometry: p.geometry }
      },
      evaluate: (_, p) => ({
        geometry: skin.apply(
          p.binding as Binding,
          (p.pose as ResolvedPose).globals,
          'lbs',
          p.geometry as Geometry,
        ),
      }),
    }),
  },
}
export function reedRecipe() {
  const axis = animationCall('plant.chain@1', { id: 'axis', segments: 2 }, 'skeleton')
  const local = animationCall(
    'pose.drive@1',
    { id: 'bent', skeleton: axis.ref, channels: { bend: { input: 'angle' } } },
    'local',
    axis,
  )
  const sockets = animationCall('pose.forward@1', { id: 'placed', pose: local.ref }, 'resolved', local)
  const binding = animationCall(
    'skin.bind@1',
    {
      id: 'binding',
      geometry: { input: 'plant' },
      skeleton: axis.ref,
      weights: 'stemWeights',
      bindPose: 'rest',
    },
    'binding',
    axis,
  )
  const stem = animationCall(
    'deform.skin@1',
    { id: 'flex', geometry: { input: 'plant' }, binding: binding.ref, pose: sockets.ref },
    'geometry',
    sockets,
    binding,
  )
  return animationRecipe({ stem, sockets })
}
