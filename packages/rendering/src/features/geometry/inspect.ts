import type { ListPart, InstanceList } from '../common/culling'
import type { DebugView, Read, Write } from '../../ir/types'
import { tileVertex } from './raster'
import {
  buffer,
  debugView,
  input,
  lifetime,
  module,
  pass,
  read,
  texture,
  u32,
  wgsl,
  write,
} from '../../ir/build'
import { instanceFlag } from '../../scene/layout'
import { drawInstances } from './draw'
import { drawImpostors } from './impostors'

const counters = 'geometry.counters'
/** The buffer that the host operation `scene.cull` calls `counters`. */
export const counterWrite: Write = write(counters, { as: 'counters', clear: 0 })
/** Numbers about the camera. Their order is that of `countCulling` in `scene/cull.ts`. */
export const counterBuffer = buffer(counters, {
  description: 'What culling did for the camera. The metrics render.geometry.counters.* show it.',
  struct: 'GeometryCounters',
  fields: {
    alive: 'u32',
    /** Too small or too far away. */
    vanished: 'u32',
    /** Inside the view. */
    inside: 'u32',
    /** Drawn. */
    seen: 'u32',
    /** Drawn after the second occlusion test. */
    late: 'u32',
    occluded: 'u32',
    /** In a transition between two levels. */
    fading: 'u32',
    impostors: 'u32',
    /** Of meshes, before the GPU clips them. */
    triangles: 'u32',
  },
  count: 1,
  lifetime: lifetime.frame(),
})

/** Counts on the GPU and reports the numbers some frames later. */
export const countOnGpu = (occlusion: boolean, software = false): readonly ListPart[] => [
  pass.compute('geometry.count', {
    reads: [
      read('geometry.seen.selection', { as: 'selection' }),
      ...(software ? [read('geometry.virtual.route', { as: 'routes' })] : []),
      read('geometry.lod', { as: 'lods' }),
      read('scene.meshes', { as: 'meshes' }),
      ...(occlusion ? [read('geometry.early.selection', { as: 'guesses' })] : []),
    ],
    writes: [counterWrite],
    uniforms: { count: u32(input('scene.instances.count')) },
    workgroups: [input('scene.instances.workgroups'), 1, 1],
    program: {
      uses: ['culling.bounds', 'culling.levels'],
      code: wgsl`
        fn count_level(i: u32, level: u32) {
          if (level == LEVEL_IMPOSTOR) { atomicAdd(&counters[0].impostors, 1u); }
          if (level < LEVEL_IMPOSTOR) {
            let mesh = culling_instances[i].mesh + level;
            atomicAdd(&counters[0].triangles, meshes[mesh].indexCount / 3u);
          }
        }
        @compute @workgroup_size(256)
        fn main(@builtin(global_invocation_id) id: vec3u) {
          let i = id.x;
          const needed = ${instanceFlag.alive | instanceFlag.resident}u;
          if (i >= u.count || (culling_instances[i].flags & needed) != needed) { return; }
          atomicAdd(&counters[0].alive, 1u);
          if ((lods[i].selection & 255u) == (LEVEL_NONE | (LEVEL_NONE << 4u))) {
            atomicAdd(&counters[0].vanished, 1u);
            return;
          }
          ${
            software
              ? wgsl`
          // Compute clusters skip both hardware lists. Count each submitted triangle
          // once, independently of the depth and ownership workgroups that visit it.
          if (routes[i].soft != 0u) {
            atomicAdd(&counters[0].seen, 1u);
            atomicAdd(&counters[0].inside, 1u);
            count_level(i, 0u);
            return;
          }
          `
              : ''
          }
          let bits = selection[i].bits;
          let seen = (bits >> 31u) == 1u;
          ${
            occlusion
              ? wgsl`
                  let waited = (guesses[i].bits & 0x40000000u) != 0u;
                  if (waited && seen) { atomicAdd(&counters[0].late, 1u); }
                  if (waited && !seen) { atomicAdd(&counters[0].occluded, 1u); }
                  if (waited || seen) { atomicAdd(&counters[0].inside, 1u); }`
              : 'if (seen) { atomicAdd(&counters[0].inside, 1u); }'
          }
          if (!seen) { return; }
          atomicAdd(&counters[0].seen, 1u);
          count_level(i, bits & 15u);
          if ((bits & 0x7f00u) != 0u) {
            atomicAdd(&counters[0].fading, 1u);
            count_level(i, (bits >> 4u) & 15u);
          }
        }
      `,
    },
  }),
  pass.readback('geometry.readCounters', { from: counters, to: counters }),
  pass.host('geometry.reportCounters', {
    description: 'Adds the counters to the metrics of the frame.',
    operation: 'scene.measure',
    reads: [read(counters, { as: 'counters' })],
    effect: true,
  }),
]

/** Offers pictures of levels, instances and culling. Nothing is drawn for them until one is shown. */
export function geometryViews(
  list: InstanceList,
  options: Readonly<{ occlusion: boolean; impostors: boolean; software?: boolean }>,
): readonly (ListPart | DebugView)[] {
  const { occlusion, impostors, software } = options
  const target = [write('geometry.marks', { as: 'marks', commutes: true, clear: [0, 0, 0, 0] })]
  const depth = { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' } as const
  const reads: Read[] = [
    read('geometry.lod', { as: 'lods' }),
    ...(occlusion ? [read('geometry.early.selection', { as: 'guesses' })] : []),
  ]
  const uses = ['geometry.marking']
  const late = (id: string) => (occlusion ? `(guesses[${id}].bits & 0x40000000u) != 0u` : 'false')
  const mark = (id: string, fade: string) =>
    `geometry_mark(${id}, lods[${id}].selection, ${fade}, ${late(id)})`
  return [
    texture('geometry.marks', {
      description: 'For debug views: which instance and level a pixel shows, and why.',
      format: 'rgba8unorm',
      lifetime: lifetime.frame(),
      meaning: 'r (level + 1) / 255, g hue of the instance, b 1 when drawn late, a 1 in a transition',
    }),
    module('geometry.marking', {
      description: 'Encodes what the debug views of geometry show.',
      code: wgsl`
        fn geometry_mark(instance: u32, selection: u32, fade: u32, late: bool) -> vec4f {
          let level = select(selection, selection >> 4u, fade >= 128u) & 15u;
          return vec4f(
            f32(level + 1u) / 255.0, fract(f32(instance) * 0.61803399),
            select(0.0, 1.0, late), select(0.0, 1.0, fade > 0u));
        }
        fn geometry_hue(h: f32) -> vec3f {
          return saturate(abs(fract(h + vec3f(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0);
        }
        fn geometry_level_color(marks: vec4f) -> vec3f {
          let level = round(marks.r * 255.0);
          if (level == 0.0) { return vec3f(0.0); }
          if (level == 15.0) { return vec3f(1.0); }
          return geometry_hue(0.35 - (level - 1.0) * 0.13) * 0.9;
        }
        fn geometry_culling_color(marks: vec4f) -> vec3f {
          if (marks.r == 0.0) { return vec3f(0.0); }
          let seen = mix(vec3f(0.1, 0.6, 0.2), vec3f(0.95, 0.2, 0.1), marks.b);
          return mix(seen, vec3f(1.0, 0.85, 0.1), marks.a) * (0.6 + 0.4 * marks.g);
        }
      `,
    }),
    drawInstances('geometry.marks', {
      list,
      set: 'opaque',
      depth,
      writes: target,
      reads,
      uses,
      fades: false,
      cut: false,
      shade: `return Out(${mark('in.instance', 'in.fade')});`,
      description: 'Marks each pixel with the instance that it shows.',
    }),
    ...(impostors
      ? [
          drawImpostors('geometry.markImpostors', {
            depth,
            writes: target,
            reads,
            uses,
            fades: false,
            outputs: [mark('id', '(in.entry >> 24u)')],
          }),
        ]
      : []),
    // Software clusters leave the hardware draw lists. Test their elected depth
    // against the final scene so a nearer hardware surface keeps its own mark.
    ...(software
      ? [
          pass.raster('geometry.virtual.mark', {
            description: 'Marks visible software instances in geometry debug views.',
            depth,
            writes: target,
            reads: [
              read('geometry.virtual.visibility', { as: 'virtual_pixels' }),
              read('geometry.virtual.tiles', { as: 'virtual_tiles' }),
              read('geometry.lod', { as: 'lods' }),
            ],
            draw: { kind: 'indirectVertices', args: 'geometry.virtual.tileDraw', count: 1 },
            cull: 'none',
            program: {
              uses,
              code: wgsl`
                ${tileVertex}
                struct VirtualMark {
                  @location(0) marks: vec4f,
                  @builtin(frag_depth) depth: f32,
                }
                @fragment
                fn fragment(in: TileVertex) -> VirtualMark {
                  let pixel = vec2u(in.position.xy);
                  let hit = virtual_pixels[in.offset + (pixel.y & 15u) * 16u + (pixel.x & 15u)];
                  if (hit.owner == 0u) { discard; }
                  let slot = hit.owner >> 16u;
                  var marks = geometry_mark(slot, lods[slot].selection, 0u, false);
                  // Software coverage is independent of both hardware culling phases.
                  marks.b = 0.5;
                  return VirtualMark(marks, bitcast<f32>(hit.depthBits));
                }
              `,
            },
          }),
        ]
      : []),
    debugView('lod', {
      description:
        'Level of detail: green is the finest, then yellow, red, violet. Impostors are white.',
      resource: 'geometry.marks',
      uses,
      show: 'geometry_level_color(value)',
    }),
    debugView('instances', {
      description: 'A colour for every instance.',
      resource: 'geometry.marks',
      uses,
      show: 'select(vec3f(0.0), geometry_hue(value.g) * 0.8 + 0.1, value.r > 0.0)',
    }),
    debugView('culling', {
      description:
        'Green was visible by the depth of the previous frame, red only by that of this frame, and yellow is in a transition.' +
        (software ? ' Cyan is software coverage.' : ''),
      resource: 'geometry.marks',
      uses,
      show: software
        ? 'select(geometry_culling_color(value), vec3f(0.1, 0.8, 0.95) * (0.6 + 0.4 * value.g), abs(value.b - 0.5) < 0.01)'
        : 'geometry_culling_color(value)',
    }),
    ...(occlusion
      ? [
          debugView('occluders', {
            description: 'Farthest depth of blocks of 16 pixels. What lies behind is not drawn.',
            resource: 'geometry.pyramid',
            mip: 3,
            show: 'vec3f(value.x / (value.x + view.near * 0.1))',
          }),
        ]
      : []),
  ]
}
