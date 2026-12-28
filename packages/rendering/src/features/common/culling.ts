import type { FeaturePart } from '../../ir/compose'
import type { Id, Input, Pass, Uniforms, Value } from '../../ir/types'
import {
  buffer,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  slot,
  u32,
  uniformArray,
  wgsl,
  write,
} from '../../ir/build'
import { coarsestLevel, fadeSteps, levelCode } from '../../scene/cull'
import { instanceFlag } from '../../scene/layout'
import { temporalSlots } from './temporal'

/** What a list consists of: resources, modules and passes. */
export type ListPart = Extract<FeaturePart, { kind: unknown }>
/** A list of instances that some view draws, in the order and the batches of the scene. */
export type InstanceList = Readonly<{
  /** Indirect records parallel to `scene.batches`, for
   * `draw: { kind: 'indirect', args: list.draws, count: input('scene.draws.count') }` or for a
   * raster pass with `materials`. */
  draws: Id
  /** Module that finds the instance of a vertex. List it in `uses` of the raster pass. */
  module: Id
  /** `fn <instance>(record: u32, index: u32) -> u32` takes `draw.index` and the
   * `@builtin(instance_index)` and returns an element of scene.instances. */
  instance: string
  /** `fn <fade>(record: u32, index: u32) -> u32` returns the transition for `dither_hides`. */
  fade: string
  /** Declarations that every implementation needs. Add `cullingModules` once to the feature. */
  shared: readonly ListPart[]
  /** Passes for devices with compute, and passes for all others. Put each into its own
   * `implementation`. Both make equal lists. */
  compute: readonly ListPart[]
  host: readonly ListPart[]
}>

const identifier = (id: Id) => id.replaceAll('.', '_')

/** Compute passes add up counts in groups of this many list elements. */
const block = 256
const count = (name: string) => input(`scene.${name}.count`)
const groups = (name: string) => input(`scene.${name}.workgroups`)

/** The WGSL that both culling and drawing need to know about levels. */
export const cullingModules: readonly ListPart[] = [
  ...temporalSlots,
  slot('culling.page', {
    description: 'Include ordinary instances and the active virtual cut even in finest-level views.',
    signature: 'fn culling_page(i: u32) -> bool',
    fallback: 'return true;',
  }),
  module('culling.levels', {
    description: 'Decodes geometry.lod: which levels of a mesh an instance shows.',
    code: wgsl`
      const LEVEL_IMPOSTOR: u32 = ${levelCode.impostor}u;
      const LEVEL_NONE: u32 = ${levelCode.none}u;
      const LEVEL_COARSEST: u32 = ${coarsestLevel}u;
      /** Returned for a level that the instance does not show. */
      const FADE_ABSENT: u32 = 256u;
      /** How a level takes part: 0 fully, up to 127 while it appears, 128 more while it goes. */
      fn culling_fade(selection: u32, level: u32) -> u32 {
        let fade = (selection >> 8u) & 127u;
        if ((selection & 15u) == level) { return fade; }
        let leaves = fade > 0u && ((selection >> 4u) & 15u) == level;
        return select(FADE_ABSENT, fade + ${fadeSteps}u, leaves);
      }
      /** The selection for a view without impostors, which show the coarsest of levels instead. */
      fn culling_solid(selection: u32, levels: u32) -> u32 {
        if ((selection & 255u) == 255u) { return selection; }
        let coarsest = min(levels - 1u, LEVEL_COARSEST);
        let level = select(selection & 15u, coarsest, (selection & 15u) == LEVEL_IMPOSTOR);
        let before = (selection >> 4u) & 15u;
        let other = select(before, coarsest, before == LEVEL_IMPOSTOR);
        return level | (other << 4u) | select(selection & 0x7f00u, 0u, level == other);
      }
    `,
  }),
  module('culling.bounds', {
    description: 'Tests the bounds of instances against planes.',
    reads: [read('scene.instances', { as: 'culling_instances' })],
    code: wgsl`
      /** Middle of the bounds relative to the camera, m. */
      fn culling_center(i: u32) -> vec3f {
        let cell = vec3f(culling_instances[i].cell - view.cell) * 1024.0;
        return cell + (culling_instances[i].center - view.origin);
      }
      /** Whether bounds that grow by slack may touch the inside of a normalised plane. */
      fn culling_inside(plane: vec4f, c: vec3f, e: vec3f, radius: f32, slack: f32) -> bool {
        // Written out, because the order of the terms of dot() is not defined.
        let distance = plane.x * c.x + plane.y * c.y + plane.z * c.z + plane.w;
        let n = abs(plane.xyz);
        let reach = n.x * e.x + n.y * e.y + n.z * e.z;
        return distance + min(reach, radius) + slack >= 0.0;
      }
    `,
  }),
  module('culling.dither', {
    description: 'Shares the pixels of a transition between the level that comes and the one that goes.',
    uses: ['temporal.phase'],
    code: wgsl`
      /** Whether the pixel belongs to the other level. The two never both hide it. */
      fn dither_hides(fade: u32, pixel: vec2f) -> bool {
        if (fade == 0u) { return false; }
        // Interleaved gradient noise, Jimenez 2014. Moved by frame, so that a mean of frames fades.
        let at = floor(pixel) + 5.588238 * f32(temporal_phase() % 64u);
        let noise = fract(52.9829189 * fract(dot(at, vec2f(0.06711056, 0.00583715))));
        let comes = noise * ${fadeSteps}.0 < f32(fade & 127u);
        return comes == (fade >= ${fadeSteps}u);
      }
    `,
  }),
]

/** Buffers of a list and the module that reads it. */
function listParts(id: Id, last: ReturnType<typeof lifetime.transient>) {
  const name = identifier(id)
  return {
    draws: `${id}.draws`,
    module: `${id}.list`,
    instance: `${name}_instance`,
    fade: `${name}_fade`,
    parts: [
      buffer(`${id}.visible`, {
        description: 'Instances to draw: the element of scene.instances and, in the high byte, a fade.',
        struct: 'VisibleInstance',
        fields: { entry: 'u32' },
        count: input('scene.members.capacity'),
        lifetime: last,
      }),
      buffer(`${id}.ranges`, {
        description: `The part of ${id}.visible that belongs to each element of scene.batches.`,
        struct: 'VisibleRange',
        fields: { start: 'u32', end: 'u32' },
        count: input('scene.batches.capacity'),
        lifetime: last,
      }),
      buffer(`${id}.draws`, {
        description: 'Indirect records parallel to scene.batches that draw the list.',
        struct: 'VisibleDraw',
        fields: {
          indexCount: 'u32',
          instanceCount: 'u32',
          firstIndex: 'u32',
          baseVertex: 'u32',
          firstInstance: 'u32',
        },
        count: input('scene.batches.capacity'),
        lifetime: last,
        usage: ['indirect', 'storage'],
      }),
      module(`${id}.list`, {
        description: `Finds the instance that a draw of ${id}.draws is about.`,
        reads: [
          read(`${id}.visible`, { as: `${name}_visible` }),
          read(`${id}.ranges`, { as: `${name}_ranges` }),
        ],
        code: wgsl`
          fn ${name}_entry(record: u32, index: u32) -> u32 {
            return ${name}_visible[${name}_ranges[record].start + index].entry;
          }
          fn ${name}_instance(record: u32, index: u32) -> u32 {
            return ${name}_entry(record, index) & 0xffffffu;
          }
          fn ${name}_fade(record: u32, index: u32) -> u32 {
            return ${name}_entry(record, index) >> 24u;
          }
        `,
      }),
    ] as readonly ListPart[],
  }
}
type Common = Partial<Pick<Pass, 'cycle' | 'when'>>
const selectionBuffer = (id: Id, last: ReturnType<typeof lifetime.transient>) =>
  buffer(`${id}.selection`, {
    description: 'Per instance: levels as in geometry.lod, and bit 31 when it is in the list.',
    struct: 'ListSelection',
    fields: { bits: 'u32' },
    count: input('scene.instances.capacity'),
    lifetime: last,
  })

type Compaction = Common &
  Readonly<{
    /** The table whose elements may enter the list. */
    over: 'members' | 'instances'
    reads: NonNullable<Pass['reads']>
    uses: readonly Id[]
    /** WGSL of `fn entry_of(i: u32) -> vec2u`. x: 1 when the element enters the list, y: its entry. */
    entry: string
    /** What the last pass writes besides `<id>.visible`, and the WGSL for it. That runs for every
     * element `i` with `own` from `entry_of`, `start` and `end` of its part of the list. */
    writes: NonNullable<Pass['writes']>
    place: string
  }>
/** Makes the compute passes that fill `<id>.visible`. A prefix sum keeps the order of the table, so
 * that equal frames make equal lists; an atomic append would not. */
export function compact(id: Id, options: Compaction): ListPart[] {
  const { over, reads, uses, entry, writes, place, cycle, when } = options
  const common: Common = { ...(cycle !== undefined && { cycle }), ...(when && { when }) }
  const uniforms: Uniforms = { count: u32(count(over)) }
  return [
    ...(['counts', 'sums'] as const).map((name) =>
      buffer(`${id}.${name}`, {
        description:
          name === 'counts'
            ? `List elements in each block of ${block} elements of scene.${over}.`
            : 'List elements before each block.',
        struct: 'BlockSum',
        fields: { value: 'u32' },
        count: input(`scene.${over}.workgroupCapacity`),
        lifetime: lifetime.transient(),
      }),
    ),
    pass.compute(`${id}.count`, {
      ...common,
      reads,
      writes: [write(`${id}.counts`, { as: 'counts' })],
      uniforms,
      workgroups: [groups(over), 1, 1],
      program: {
        uses,
        code: wgsl`
          ${entry}
          var<workgroup> found: atomic<u32>;
          @compute @workgroup_size(${block})
          fn main(
            @builtin(global_invocation_id) id: vec3u,
            @builtin(workgroup_id) group: vec3u,
            @builtin(local_invocation_index) local: u32,
          ) {
            if (id.x < u.count) { atomicAdd(&found, entry_of(id.x).x); }
            workgroupBarrier();
            if (local == 0u) { counts[group.x].value = atomicLoad(&found); }
          }
        `,
      },
    }),
    // One group is enough: each of its threads takes an equal share of the blocks.
    pass.compute(`${id}.sum`, {
      ...common,
      reads: [read(`${id}.counts`, { as: 'counts' })],
      writes: [write(`${id}.sums`, { as: 'sums' })],
      uniforms: { blocks: u32(groups(over)) },
      workgroups: [1, 1, 1],
      program: wgsl`
        var<workgroup> shares: array<u32, ${block}>;
        @compute @workgroup_size(${block})
        fn main(@builtin(local_invocation_index) local: u32) {
          let share = (u.blocks + ${block - 1}u) / ${block}u;
          let first = local * share;
          let end = min(first + share, u.blocks);
          var sum = 0u;
          for (var i = first; i < end; i++) { sum += counts[i].value; }
          shares[local] = sum;
          workgroupBarrier();
          if (local == 0u) {
            var before = 0u;
            for (var i = 0u; i < ${block}u; i++) {
              let own = shares[i];
              shares[i] = before;
              before += own;
            }
          }
          workgroupBarrier();
          var before = shares[local];
          for (var i = first; i < end; i++) {
            let own = counts[i].value;
            sums[i].value = before;
            before += own;
          }
        }
      `,
    }),
    pass.compute(`${id}.place`, {
      ...common,
      reads: [...reads, read(`${id}.sums`, { as: 'sums' })],
      writes: [write(`${id}.visible`, { as: 'visible' }), ...writes],
      uniforms,
      workgroups: [groups(over), 1, 1],
      program: {
        uses,
        code: wgsl`
          ${entry}
          var<workgroup> upto: array<u32, ${block}>;
          @compute @workgroup_size(${block})
          fn main(
            @builtin(global_invocation_id) id: vec3u,
            @builtin(workgroup_id) group: vec3u,
            @builtin(local_invocation_index) local: u32,
          ) {
            var own = vec2u(0u);
            if (id.x < u.count) { own = entry_of(id.x); }
            upto[local] = own.x;
            // Sklansky 1960: each round adds the last sum of the lower half to the upper one.
            for (var bit = 0u; bit < 8u; bit++) {
              workgroupBarrier();
              if (((local >> bit) & 1u) == 1u) { upto[local] += upto[((local >> bit) << bit) - 1u]; }
            }
            workgroupBarrier();
            if (id.x >= u.count) { return; }
            let end = sums[group.x].value + upto[local];
            let start = end - own.x;
            if (own.x == 1u) { visible[start].entry = own.y; }
            let i = id.x;
            ${place}
          }
        `,
      },
    }),
  ]
}

/** Compute passes that turn `<id>.selection` into a list and its indirect records. */
function compaction(id: Id, last: ReturnType<typeof lifetime.transient>, common: Common): ListPart[] {
  return [
    selectionBuffer(id, last),
    ...compact(id, {
      ...common,
      over: 'members',
      uses: ['culling.levels'],
      reads: [
        read('scene.members', { as: 'members' }),
        read('scene.batches', { as: 'batches' }),
        read(`${id}.selection`, { as: 'selection' }),
      ],
      entry: wgsl`
        fn entry_of(i: u32) -> vec2u {
          let instance = members[i].instance;
          let bits = selection[instance].bits;
          let level = batches[members[i].batch].level;
          let fade = culling_fade(bits, level);
          // Codes for impostors and for nothing are above the levels that can be chosen.
          let drawn = (bits >> 31u) == 1u && level <= LEVEL_COARSEST && fade != FADE_ABSENT;
          return vec2u(select(0u, 1u, drawn), instance | (fade << 24u));
        }
      `,
      writes: [write(`${id}.ranges`, { as: 'ranges', clear: 0 })],
      place: wgsl`
        let batch = members[i].batch;
        if (i == batches[batch].first) { ranges[batch].start = start; }
        if (i + 1u == batches[batch].first + batches[batch].count) { ranges[batch].end = end; }
      `,
    }),
    pass.compute(`${id}.draw`, {
      ...common,
      reads: [read('scene.draws', { as: 'source' }), read(`${id}.ranges`, { as: 'ranges' })],
      writes: [write(`${id}.draws`, { as: 'draws', clear: 0 })],
      uniforms: { count: u32(count('batches')) },
      workgroups: [groups('batches'), 1, 1],
      program: wgsl`
        @compute @workgroup_size(${block})
        fn main(@builtin(global_invocation_id) id: vec3u) {
          let i = id.x;
          if (i >= u.count) { return; }
          draws[i].indexCount = source[i].indexCount;
          draws[i].instanceCount = ranges[i].end - ranges[i].start;
          draws[i].firstIndex = source[i].firstIndex;
        }
      `,
    }),
  ]
}

/** Makes the compute passes and resources of a list whose `<id>.selection` another pass writes. It
 * has no passes for devices without compute. */
export function listOfSelection(id: Id, options: Common = {}): InstanceList {
  const last = lifetime.transient()
  const { parts, ...names } = listParts(id, last)
  return {
    ...names,
    shared: parts,
    compute: compaction(id, last, options),
    host: [],
  }
}

export type CullingOptions = Readonly<{
  /** Prefix of all resources, passes and functions, e.g. `shadow.cascade0`. */
  id: Id
  /** Normalised planes `(n, d)`, four numbers each, relative to the camera: inside,
   * `dot(n, p) + d >= 0`. `frustumPlanes` makes them from a matrix. */
  planes: Value | Input
  /** How many planes there are. Default 6. A plane (0, 0, 0, 1) lets everything through. */
  planeCount?: number
  /** `camera` draws the levels that the geometry feature chose for the camera, so that a shadow
   * fits its object, and the coarsest mesh where the camera sees an impostor. Without that feature
   * it is the same as `finest`, the default. `shown` leaves impostors out, for whoever draws them
   * in another way. */
  levels?: 'finest' | 'camera' | 'shown'
  /** Main camera only: ownership transfers to the compute visibility pass. */
  virtualRaster?: boolean
  /** Metres that the planes move outward per metre of distance from the camera. Default 0. */
  margin?: number | Input
  /** Metres that the bounds grow, for vertices that a material moves. Default 0. */
  pad?: number | Input
  /** Leaves out instances whose bounding sphere is smaller, m. Default 0. */
  minimumRadius?: number | Input
  /** Bits of `instanceFlag` that an instance needs, e.g. `castShadow`. Default: none. */
  flags?: number | Input
  /** Bits of `instanceFlag` that an instance must not have, e.g. `dynamic`. Default: none. */
  without?: number | Input
}> &
  Common

/** Lists the instances of the scene that some planes let through: for shadow cascades, reflections
 * and probes. The result is parts for a feature; see `InstanceList`. */
export function cullInstances(options: CullingOptions): InstanceList {
  const { id, planes, planeCount = 6, levels = 'finest', cycle, when } = options
  const common: Common = { ...(cycle !== undefined && { cycle }), ...(when && { when }) }
  const last = lifetime.transient()
  const { parts, ...names } = listParts(id, last)
  const camera = levels !== 'finest'
  const solid = levels === 'camera'
  const uniforms: Uniforms = {
    planes: uniformArray('vec4f', planeCount, planes),
    margin: f32(options.margin ?? 0),
    pad: f32(options.pad ?? 0, 'm'),
    minimum_radius: f32(options.minimumRadius ?? 0, 'm'),
    flags: u32(options.flags ?? 0),
    without: u32(options.without ?? 0),
  }
  const lod = camera ? [read('geometry.lod', { as: 'lods', optional: true })] : []
  const meshes = solid ? [read('scene.meshes', { as: 'meshes' })] : []
  return {
    ...names,
    shared: parts,
    compute: [
      pass.compute(`${id}.cull`, {
        ...common,
        reads: [
          ...lod,
          ...meshes,
          ...(options.virtualRaster ? [read('geometry.virtual.route', { as: 'raster_routes' })] : []),
        ],
        writes: [write(`${id}.selection`, { as: 'selection' })],
        uniforms: { ...uniforms, count: u32(count('instances')) },
        workgroups: [groups('instances'), 1, 1],
        program: {
          uses: ['culling.bounds', 'culling.levels', ...(!camera ? ['culling.page'] : [])],
          code: wgsl`
            fn passes(i: u32) -> bool {
              ${options.virtualRaster ? 'if (raster_routes[i].soft != 0u) { return false; }' : ''}
              ${!camera ? 'if (!culling_page(i)) { return false; }' : ''}
              let flags = culling_instances[i].flags;
              let needed = u.flags | ${instanceFlag.alive | instanceFlag.resident}u;
              if ((flags & needed) != needed || (flags & u.without) != 0u) { return false; }
              let radius = culling_instances[i].radius;
              if (radius < u.minimum_radius) { return false; }
              let c = culling_center(i);
              let e = culling_instances[i].extent;
              let slack = u.margin * (abs(c.x) + abs(c.y) + abs(c.z) + radius) + u.pad;
              for (var p = 0u; p < ${planeCount}u; p++) {
                if (!culling_inside(u.planes[p], c, e, radius, slack)) { return false; }
              }
              return true;
            }
            @compute @workgroup_size(${block})
            fn main(@builtin(global_invocation_id) id: vec3u) {
              if (id.x >= u.count) { return; }
              var bits = 0u;
              ${camera ? 'if (has_lods) { bits = lods[id.x].selection; }' : ''}
              ${solid ? 'bits = culling_solid(bits, meshes[culling_instances[id.x].mesh].levels);' : ''}
              selection[id.x].bits = bits | select(0u, 0x80000000u, passes(id.x));
            }
          `,
        },
      }),
      ...compaction(id, last, common),
    ],
    host: [
      pass.host(`${id}.cull`, {
        ...common,
        operation: 'scene.cull',
        reads: [
          read('scene.instances', { as: 'instances' }),
          read('scene.batches', { as: 'batches' }),
          read('scene.members', { as: 'members' }),
          read('scene.draws', { as: 'source' }),
          ...lod,
          ...meshes,
        ],
        writes: [
          write(`${id}.visible`, { as: 'visible' }),
          write(`${id}.ranges`, { as: 'ranges' }),
          write(`${id}.draws`, { as: 'draws' }),
        ],
        uniforms: { ...uniforms, camera_levels: u32(solid ? 2 : camera ? 1 : 0) },
      }),
    ],
  }
}
