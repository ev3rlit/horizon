import type { ListPart } from '../common/culling'
import type { Uniforms } from '../../ir/types'
import { f32, input, pass, read, u32, uniformArray, wgsl, write } from '../../ir/build'
import { instanceFlag } from '../../scene/layout'
import { listOfSelection, type InstanceList } from '../common/culling'
import { depthPyramid, hiddenBy } from './pyramid'

/** Bit of a selection whose instance waits for the second test. */
const waits = 0x40000000
const drawn = 0x80000000

const perInstance = (id: string, options: Omit<Parameters<typeof pass.compute>[1], 'workgroups'>) =>
  pass.compute(id, { ...options, workgroups: [input('scene.instances.workgroups'), 1, 1] })
const count = { count: u32(input('scene.instances.count')) }

/** Lists what the camera may see in two steps, as Haar and Aaltonen 2015 do. What was visible by
 * the depth of the previous frame is drawn first. The rest is tested again, against the depth that
 * this just made, so a wrong guess costs time and never a hole. */
export function twoPhaseCulling(
  frustum: Uniforms,
  virtualRaster = false,
): Readonly<{
  early: InstanceList
  late: InstanceList
  seen: InstanceList
  parts: readonly ListPart[]
}> {
  const [early, late, seen] = ['geometry.early', 'geometry.late', 'geometry.seen'].map((id) =>
    listOfSelection(id),
  )
  return {
    early,
    late,
    seen,
    parts: [
      ...depthPyramid(),
      ...[early, late, seen].flatMap((list) => [...list.shared, ...list.compute]),
      perInstance('geometry.early.cull', {
        reads: [
          read('geometry.lod', { as: 'lods' }),
          ...(virtualRaster ? [read('geometry.virtual.route', { as: 'raster_routes' })] : []),
          read('geometry.pyramid', { as: 'before', previous: 1 }),
        ],
        writes: [write('geometry.early.selection', { as: 'selection' })],
        uniforms: { ...frustum, ...count },
        program: {
          uses: ['culling.bounds', 'culling.levels', 'geometry.footprint'],
          code: wgsl`
            ${hiddenBy('hidden_before', 'before')}
            @compute @workgroup_size(256)
            fn main(@builtin(global_invocation_id) id: vec3u) {
              let i = id.x;
              if (i >= u.count) { return; }
              selection[i].bits = 0u;
              ${virtualRaster ? 'if (raster_routes[i].soft != 0u) { return; }' : ''}
              const needed = ${instanceFlag.alive | instanceFlag.resident}u;
              if ((culling_instances[i].flags & needed) != needed) { return; }
              let bits = lods[i].selection;
              if ((bits & 255u) == (LEVEL_NONE | (LEVEL_NONE << 4u))) { return; }
              let c = culling_center(i);
              let e = culling_instances[i].extent;
              let radius = culling_instances[i].radius;
              let slack = u.margin * (abs(c.x) + abs(c.y) + abs(c.z) + radius) + u.pad;
              for (var p = 0u; p < 6u; p++) {
                if (!culling_inside(u.planes[p], c, e, radius, slack)) { return; }
              }
              var hidden = false;
              if (valid_before) {
                // A guess: turning is left out, and the camera shake of antialiasing as well.
                let cells = culling_instances[i].previousCell - culling_instances[i].cell;
                let moved = vec3f(cells) * 1024.0
                  + (culling_instances[i].previousPosition - culling_instances[i].position);
                hidden = hidden_before(footprint_of(
                  c + moved, e + u.pad, view.previousViewProjection, textureDimensions(before, 0)));
              }
              selection[i].bits = bits | select(${drawn}u, ${waits}u, hidden);
            }
          `,
        },
      }),
      perInstance('geometry.late.cull', {
        reads: [
          read('geometry.early.selection', { as: 'guesses' }),
          read('geometry.pyramid', { as: 'pyramid' }),
        ],
        writes: [
          write('geometry.late.selection', { as: 'selection' }),
          write('geometry.seen.selection', { as: 'all_seen' }),
        ],
        uniforms: { pad: frustum.pad, ...count },
        program: {
          uses: ['culling.bounds', 'geometry.footprint'],
          code: wgsl`
            ${hiddenBy('hidden_now', 'pyramid')}
            @compute @workgroup_size(256)
            fn main(@builtin(global_invocation_id) id: vec3u) {
              let i = id.x;
              if (i >= u.count) { return; }
              let guess = guesses[i].bits;
              var bits = 0u;
              if ((guess & ${waits}u) != 0u) {
                let e = culling_instances[i].extent + u.pad;
                let f = footprint_of(
                  culling_center(i), e, view.viewProjection, textureDimensions(pyramid, 0));
                if (!hidden_now(f)) { bits = (guess & 0xffffu) | ${drawn}u; }
              }
              selection[i].bits = bits;
              all_seen[i].bits = select(bits, guess, (guess & ${drawn}u) != 0u);
            }
          `,
        },
      }),
    ],
  }
}

/** The planes of the camera. The view is moved by up to half a pixel for antialiasing, and rounding
 * may move a vertex by less than a millimetre. */
export const cameraFrustum = (displacement: number): Uniforms => ({
  planes: uniformArray('vec4f', 6, input('camera.frustum')),
  margin: f32(input('camera.pixelAngle')),
  pad: f32(displacement + 0.001, 'm'),
})
