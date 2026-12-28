import type { ListPart } from '../common/culling'
import type { Uniforms } from '../../ir/types'
import { buffer, f32, input, lifetime, pass, read, u32, wgsl, write } from '../../ir/build'
import { fadeSteps } from '../../scene/cull'
import { instanceFlag } from '../../scene/layout'

export type LevelLimits = Readonly<{
  virtual?: boolean
  pixelError: number
  hysteresis: number
  minimumPixels: number
  maximumDistance: number
  impostorPixels: number
  impostors: number
  transition: number
}>

const levels = buffer('geometry.lod', {
  description: 'The level of detail of every instance for the camera of the view.',
  struct: 'InstanceLevel',
  /** Level and the level it comes from, 4 bits each, and the step of the transition, 7 bits.
   * `culling.levels` decodes it. */
  fields: { selection: 'u32' },
  count: input('scene.instances.capacity'),
  lifetime: lifetime.persistent(),
})

/** Chooses the level of every instance, also of those that nobody sees, so that culling can never
 * change which one is shown. `scene/cull.ts` takes the same steps on the CPU. */
export function levelSelection(limits: LevelLimits): Readonly<{
  shared: readonly ListPart[]
  compute: readonly ListPart[]
  host: readonly ListPart[]
}> {
  const uniforms: Uniforms = {
    pixel_error: f32(limits.pixelError, 'px'),
    hysteresis: f32(limits.hysteresis),
    minimum_pixels: f32(limits.minimumPixels, 'px'),
    maximum_distance: f32(limits.maximumDistance, 'm'),
    impostor_pixels: f32(limits.impostorPixels, 'px'),
    impostor_count: u32(limits.impostors),
    fade_rate: f32(limits.transition > 0 ? 1 / limits.transition : 0, '1/s'),
  }
  return {
    shared: [levels],
    compute: [
      buffer('geometry.lodState', {
        description: 'How far the transition of every instance is, and whose it is.',
        struct: 'InstanceLevelState',
        fields: { progress: 'f32', identity: 'u32' },
        count: input('scene.instances.capacity'),
        lifetime: lifetime.persistent(),
      }),
      pass.compute('geometry.lod', {
        reads: [
          read('scene.meshes', { as: 'meshes' }),
          ...(limits.virtual ? [read('geometry.virtual.active', { as: 'virtual_pages' })] : []),
        ],
        writes: [
          write('geometry.lod', { as: 'lods', mode: 'modify' }),
          write('geometry.lodState', { as: 'states', mode: 'modify' }),
        ],
        uniforms: { ...uniforms, count: u32(input('scene.instances.count')) },
        workgroups: [input('scene.instances.workgroups'), 1, 1],
        program: {
          uses: ['culling.levels', 'culling.bounds'],
          code: wgsl`
            /** The coarsest level that will do when every limit is scaled by k. */
            fn wanted(i: u32, distance2: f32, k: f32) -> u32 {
              let reach = k * view.pixelAngle;
              let radius = culling_instances[i].radius;
              let size = 4.0 * radius * radius;
              let edge = u.maximum_distance + radius;
              if (k * k * distance2 > edge * edge) { return LEVEL_NONE; }
              let ortho = view.projection[3][3] == 1.0;
              let squared = select(distance2, 1.0, ortho);
              let least = u.minimum_pixels * reach;
              if (size < least * least * squared) { return LEVEL_NONE; }
              let picture = u.impostor_pixels * reach;
              let impostor = culling_instances[i].impostor;
              if (impostor > 0u && impostor <= u.impostor_count
                && size < picture * picture * squared) { return LEVEL_IMPOSTOR; }
              // The error is seen from the nearest point of the bounds: error / (d - r) <= t.
              let t = u.pixel_error * reach;
              let mesh = culling_instances[i].mesh;
              for (var level = min(meshes[mesh].levels - 1u, LEVEL_COARSEST); level > 0u; level--) {
                let side = meshes[mesh + level].error * culling_instances[i].scale + select(t * radius, 0.0, ortho);
                if (side * side <= t * t * squared) { return level; }
              }
              return 0u;
            }
            @compute @workgroup_size(256)
            fn main(@builtin(global_invocation_id) id: vec3u) {
              let i = id.x;
              if (i >= u.count) { return; }
              const needed = ${instanceFlag.alive | instanceFlag.resident}u;
              if ((culling_instances[i].flags & needed) != needed) {
                lods[i].selection = LEVEL_NONE | (LEVEL_NONE << 4u);
                states[i].identity = 0u;
                return;
              }
              ${
                limits.virtual
                  ? wgsl`
                // GPU selection is authoritative: never fine-tune a page independently of its group.
                let page_state = virtual_pages[i].state;
                if (page_state != 0u) {
                  lods[i].selection = select(LEVEL_NONE | (LEVEL_NONE << 4u), 0u, page_state == 2u);
                  states[i].identity = 0u;
                  return;
                }
              `
                  : ''
              }
              let c = culling_center(i);
              let squared = c.x * c.x + c.y * c.y + c.z * c.z;
              // A slot that another instance took over must not fade from the level of the old one.
              let identity =
                max(bitcast<u32>(culling_instances[i].random) ^ culling_instances[i].mesh, 1u);
              let step = view.delta * u.fade_rate;
              var level = lods[i].selection & 15u;
              var before = (lods[i].selection >> 4u) & 15u;
              var progress = states[i].progress;
              if (view.historyValid == 0u || states[i].identity != identity) {
                level = wanted(i, squared, 1.0);
                before = level;
                progress = 1.0;
              } else if (progress < 1.0) {
                progress += step;
              } else {
                let next =
                  clamp(level, wanted(i, squared, 1.0 - u.hysteresis), wanted(i, squared, 1.0));
                if (next != level) {
                  before = level;
                  level = next;
                  progress = select(1.0, step, u.fade_rate > 0.0);
                }
              }
              if (progress >= 1.0) {
                progress = 1.0;
                before = level;
              }
              let fade = clamp(u32(progress * ${fadeSteps}.0), 1u, ${fadeSteps - 1}u);
              lods[i].selection = level | (before << 4u) | select(fade << 8u, 0u, before == level);
              states[i].progress = progress;
              states[i].identity = identity;
            }
          `,
        },
      }),
    ],
    host: [
      pass.host('geometry.lod', {
        operation: 'scene.selectLevels',
        reads: [read('scene.meshes', { as: 'meshes' }), read('scene.instances', { as: 'instances' })],
        writes: [write('geometry.lod', { as: 'lods', mode: 'modify' })],
        uniforms,
      }),
    ],
  }
}
