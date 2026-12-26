import { compact, type ListPart } from '../common/culling'
import type { Id, RasterPass, Write } from '../../ir/types'
import {
  buffer,
  cycle,
  extent,
  input,
  lifetime,
  module,
  pass,
  read,
  texture,
  u32,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { gbufferWrites } from '../frame'
import { vertexBuffer } from './draw'

/** Pictures of far objects with depth, as in the octahedral impostors of Brucks 2018. A pixel
 * follows its ray through the depth of the three nearest pictures, so that impostors cross each
 * other and meshes as the objects themselves would. */

/** Pictures along each side of the octahedral map of directions. */
const views = 8
/** Most steps along a ray before the hit is refined. */
const steps = 12
/** Impostors with a smaller diameter on screen use one picture instead of three, px. */
const single = 16

export type ImpostorOptions = Readonly<{
  /** Pairs of a mesh and a surface that get pictures. */
  pairs: number
  /** Width and height of one picture, texel. */
  resolution: number
}>
const list = 'geometry.impostors'
/** Buffers that culling fills, by the names that the host operation `scene.cull` knows. */
export const impostorWrites: readonly Write[] = [
  write(`${list}.visible`, { as: 'impostors' }),
  write(`${list}.draws`, { as: 'impostorDraws' }),
]

/** Declares the pictures, the passes that draw them again after a change, and the list of
 * impostors. */
export function impostors({ pairs, resolution }: ImpostorOptions): Readonly<{
  shared: readonly ListPart[]
  compute: readonly ListPart[]
}> {
  const columns = Math.ceil(Math.sqrt(pairs))
  const rows = Math.ceil(pairs / columns)
  const side = views * resolution
  const atlas = { size: extent.fixed(columns * side, rows * side), lifetime: lifetime.persistent() }
  const bake = 'geometry.impostorBake'
  return {
    shared: [
      texture('geometry.impostorAlbedo', {
        ...atlas,
        description: 'Pictures of impostors: base colour and occlusion.',
        format: 'rgba8unorm-srgb',
        meaning: 'as gbuffer.albedo',
      }),
      texture('geometry.impostorNormal', {
        ...atlas,
        description: 'Pictures of impostors: normal in mesh space, roughness and metallic.',
        format: 'rgba16float',
        meaning: 'as gbuffer.normal, in mesh space',
      }),
      texture('geometry.impostorMaterial', {
        ...atlas,
        description: 'Pictures of impostors: shading model and its parameters.',
        format: 'rgba8unorm',
        meaning: 'as gbuffer.material',
      }),
      texture('geometry.impostorDepth', {
        ...atlas,
        description: 'Pictures of impostors: depth.',
        format: 'depth32float',
        meaning: '1 at the front of the bounding sphere, 0 at its back or without a surface',
      }),
      buffer(`${list}.visible`, {
        description: 'Instances that show an impostor, and their fade in the high byte.',
        struct: 'VisibleInstance',
        fields: { entry: 'u32' },
        count: input('scene.instances.capacity'),
        lifetime: lifetime.transient(),
      }),
      buffer(`${list}.draws`, {
        description: 'The one indirect record that draws all impostors.',
        struct: 'ImpostorDraw',
        fields: {
          vertexCount: 'u32',
          instanceCount: 'u32',
          firstVertex: 'u32',
          firstInstance: 'u32',
        },
        count: 1,
        lifetime: lifetime.transient(),
        usage: ['indirect', 'storage'],
      }),
      buffer(bake, {
        description: 'Indirect records parallel to scene.batches that draw all pictures.',
        struct: 'VisibleDraw',
        fields: {
          indexCount: 'u32',
          instanceCount: 'u32',
          firstIndex: 'u32',
          baseVertex: 'u32',
          firstInstance: 'u32',
        },
        count: input('scene.batches.capacity'),
        lifetime: lifetime.transient(),
        usage: ['indirect', 'storage'],
      }),
      module('geometry.impostorFrames', {
        description: 'The directions from which impostors were drawn, and where their pictures are.',
        uses: ['math.octahedral'],
        code: wgsl`
          /** Depth by which neighbouring texels of one surface may differ. */
          const IMPOSTOR_GAP: f32 = 0.06;
          const IMPOSTOR_VIEWS: u32 = ${views}u;
          /** Last texel of a picture. */
          const IMPOSTOR_LAST: f32 = ${resolution - 1}.0;
          /** Rows of a rotation from mesh space: right, up and towards the viewer. */
          struct ImpostorFrame { right: vec3f, up: vec3f, toward: vec3f }
          fn impostor_frame(view_at: vec2u) -> ImpostorFrame {
            let e = vec2f(view_at) / f32(IMPOSTOR_VIEWS - 1u) * 2.0 - 1.0;
            let toward = octahedral_decode(e);
            let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(toward.y) > 0.99);
            let right = normalize(cross(helper, toward));
            return ImpostorFrame(right, cross(toward, right), toward);
          }
          /** First texel of a picture. */
          fn impostor_tile(pair: u32, view_at: vec2u) -> vec2u {
            let block = vec2u(pair % ${columns}u, pair / ${columns}u);
            return (block * IMPOSTOR_VIEWS + view_at) * ${resolution}u;
          }
          /** Texel inside a picture. xy is in units of the bounding sphere, y up. */
          fn impostor_texel(xy: vec2f) -> vec2f {
            // One texel stays empty on each side, so that pictures do not touch.
            return (xy * vec2f(0.5, -0.5) * ${(1 - 2 / resolution).toFixed(6)} + 0.5) * ${resolution}.0;
          }
        `,
      }),
      cycle('geometry.impostors', { update: update.onChange('scene.impostors.revision') }),
      pass.host('geometry.impostorDraws', {
        description: 'Lists the meshes whose pictures are drawn.',
        cycle: 'geometry.impostors',
        operation: 'scene.impostorDraws',
        reads: [
          read('scene.impostors', { as: 'pairs' }),
          read('scene.batches', { as: 'batches' }),
          read('scene.draws', { as: 'source' }),
        ],
        writes: [write(bake, { as: 'draws' })],
        uniforms: { views: u32(views * views), capacity: u32(pairs) },
      }),
      pass.raster('geometry.impostorBake', {
        description: 'Draws every mesh with an impostor from all directions.',
        cycle: 'geometry.impostors',
        materials: 'opaque',
        reads: [
          read('scene.impostors', { as: 'pairs' }),
          read('scene.instances', { as: 'drawn_instances' }),
        ],
        writes: (['Albedo', 'Normal', 'Material'] as const).map((name) =>
          write(`geometry.impostor${name}`, { as: name.toLowerCase(), clear: [0, 0, 0, 0] }),
        ),
        depth: { resource: 'geometry.impostorDepth', clear: 0 },
        // Mirrored instances have their own indices, whose triangles turn the other way here.
        cull: 'none',
        vertices: vertexBuffer,
        indices: 'scene.indices',
        draw: { kind: 'indirect', args: bake, count: input('scene.draws.count') },
        program: {
          uses: [
            'geometry.impostorFrames',
            'scene.batching',
            'scene.directions',
            'surface.types',
            'surface.input',
            'surface.gbuffer',
            'material.surface',
          ],
          code: wgsl`
            struct Vertex {
              @builtin(position) position: vec4f,
              @location(0) place: vec3f,
              @location(1) normal: vec3f,
              @location(2) tangent: vec4f,
              @location(3) uv: vec2f,
              @location(4) color: vec4f,
              @location(5) @interpolate(flat) surface: u32,
              @location(6) @interpolate(flat) instance: u32,
              @location(7) @interpolate(flat) mirrored: u32,
            }
            @vertex
            fn vertex(
              @location(0) p: vec3f,
              @location(1) color_bits: u32,
              @location(2) normal_bits: u32,
              @location(3) tangent_bits: u32,
              @location(4) uv: vec2f,
              @builtin(instance_index) index: u32,
            ) -> Vertex {
              // The pairs of a batch are neighbours.
              var pair = 0u;
              while (pair < ${pairs - 1}u && pairs[pair].batch != draw.index) { pair++; }
              pair += index / (IMPOSTOR_VIEWS * IMPOSTOR_VIEWS);
              let number = index % (IMPOSTOR_VIEWS * IMPOSTOR_VIEWS);
              let view_at = vec2u(number % IMPOSTOR_VIEWS, number / IMPOSTOR_VIEWS);
              let frame = impostor_frame(view_at);
              let q = (p - pairs[pair].center) / pairs[pair].radius;
              let texel = vec2f(impostor_tile(pair, view_at))
                + impostor_texel(vec2f(dot(q, frame.right), dot(q, frame.up)));
              let ndc = texel / vec2f(${columns * side}.0, ${rows * side}.0) * 2.0 - 1.0;
              // Any instance of the batch stands in for all of them.
              let id = scene_member(draw.index, 0u);
              let x = drawn_instances[id].rowX;
              let turned = dot(x, cross(drawn_instances[id].rowY, drawn_instances[id].rowZ));
              return Vertex(
                vec4f(ndc.x, -ndc.y, dot(q, frame.toward) * 0.499 + 0.5, 1.0),
                p, scene_direction(normal_bits), scene_tangent(tangent_bits), uv, scene_color(color_bits),
                pairs[pair].surface, id, select(0u, 1u, turned < 0.0),
              );
            }
            @fragment
            fn fragment(in: Vertex, @builtin(front_facing) front: bool) -> Out {
              let surface = material_surface(surface_input(
                in.place, in.normal, in.tangent, in.uv, in.color, in.surface, in.instance,
                front != (in.mirrored == 1u)));
              if (surface.alpha < 0.5) { discard; }
              return Out(
                surface_pack_albedo(surface), surface_pack_normal(surface), surface_pack_material(surface));
            }
          `,
        },
      }),
    ],
    compute: compact(list, {
      over: 'instances',
      uses: ['culling.levels'],
      reads: [read('geometry.seen.selection', { as: 'selection' })],
      entry: wgsl`
        fn entry_of(i: u32) -> vec2u {
          let bits = selection[i].bits;
          let fade = culling_fade(bits, LEVEL_IMPOSTOR);
          let drawn = (bits >> 31u) == 1u && fade != FADE_ABSENT;
          return vec2u(select(0u, 1u, drawn), i | (fade << 24u));
        }
      `,
      writes: [write(`${list}.draws`, { as: 'draws', clear: 0 })],
      place: wgsl`
        if (i + 1u == u.count) {
          draws[0].vertexCount = 6u;
          draws[0].instanceCount = end;
        }
      `,
    }),
  }
}

/** Draws the listed impostors with depth. Without a hit in more than half of the
 * weight of its pictures a pixel stays empty. */
export function drawImpostors(
  id: Id,
  options: Readonly<{
    writes: readonly Write[]
    depth: NonNullable<RasterPass['depth']>
    fades: boolean
    /** Expressions for the outputs, in order. */
    outputs: readonly string[]
    reads?: RasterPass['reads']
    uses?: readonly Id[]
  }>,
): RasterPass {
  const { writes, depth, fades, outputs, reads = [], uses = [] } = options
  return pass.raster(id, {
    description: 'Follows the ray of each pixel through the pictures of an impostor.',
    writes,
    depth,
    cull: 'none',
    draw: { kind: 'indirectVertices', args: `${list}.draws`, count: 1 },
    reads: [
      read(`${list}.visible`, { as: 'visible' }),
      read('scene.impostors', { as: 'pairs' }),
      read('geometry.impostorAlbedo', { as: 'picture_albedo' }),
      read('geometry.impostorNormal', { as: 'picture_normal' }),
      read('geometry.impostorMaterial', { as: 'picture_material' }),
      read('geometry.impostorDepth', { as: 'picture_depth' }),
      ...reads,
    ],
    program: {
      uses: [
        'geometry.impostorFrames',
        'culling.bounds',
        'culling.dither',
        'scene.transforms',
        'gbuffer.codec',
        ...uses,
      ],
      code: wgsl`
        struct Vertex {
          @invariant @builtin(position) position: vec4f,
          /** The far end of the ray from the camera, m. */
          @location(0) place: vec3f,
          /** The ray in mesh space, in units of the bounding sphere. */
          @location(1) along: vec3f,
          @location(2) @interpolate(flat) start: vec3f,
          @location(3) @interpolate(flat) weights: vec3f,
          /** Three pictures, four bits for each coordinate. */
          @location(4) @interpolate(flat) views_at: u32,
          @location(5) @interpolate(flat) entry: u32,
          @location(6) @interpolate(flat) pair: u32,
          @location(7) @interpolate(flat) steps: u32,
        }
        @vertex
        fn vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> Vertex {
          let entry = visible[index].entry;
          let id = entry & 0xffffffu;
          let c = culling_center(id);
          let radius = culling_instances[id].radius;
          let away = max(length(c), radius * 1.01);
          let toward = -c / away;
          let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(toward.y) > 0.99);
          let right = normalize(cross(helper, toward));
          // The outline of a sphere is a little larger than its middle.
          let reach = radius * away / sqrt(away * away - radius * radius);
          let x = select(-1.0, 1.0, corner == 1u || corner == 2u || corner == 4u);
          let y = select(-1.0, 1.0, corner == 2u || corner >= 4u);
          let place = c + (right * x + cross(toward, right) * y) * reach;

          // The inverse of a rotation times a scale.
          let axes = transpose(mat3x3f(
            culling_instances[id].rowX, culling_instances[id].rowY, culling_instances[id].rowZ));
          let pair = culling_instances[id].impostor - 1u;
          let shrink = 1.0 / (pairs[pair].radius
            * vec3f(dot(axes[0], axes[0]), dot(axes[1], axes[1]), dot(axes[2], axes[2])));
          let start = (-c * axes) * shrink;

          // The three pictures around the direction, with weights as in a triangle.
          let e = (octahedral_encode(normalize(start)) * 0.5 + 0.5) * f32(IMPOSTOR_VIEWS - 1u);
          let cell = min(vec2u(e), vec2u(IMPOSTOR_VIEWS - 2u));
          let part = e - vec2f(cell);
          let far_half = part.x + part.y > 1.0;
          let first = cell + select(vec2u(0u), vec2u(1u), far_half);
          let second = cell + vec2u(1u, 0u);
          let third = cell + vec2u(0u, 1u);
          var weights = vec3f(abs(1.0 - part.x - part.y), part.x, part.y);
          if (far_half) { weights = vec3f(weights.x, 1.0 - part.y, 1.0 - part.x); }
          // One picture is enough where the others would move edges by less than a pixel.
          let pixels = 2.0 * radius / (away * view.pixelAngle);
          if (pixels < ${single}.0) {
            let most = max(weights.x, max(weights.y, weights.z));
            weights = select(
              select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), weights.y == most),
              vec3f(1.0, 0.0, 0.0), weights.x == most);
          }
          return Vertex(
            view.viewProjection * vec4f(place, 1.0), place, (place * axes) * shrink, start, weights,
            first.x | (first.y << 4u) | (second.x << 8u) | (second.y << 12u)
              | (third.x << 16u) | (third.y << 20u),
            entry, pair, u32(clamp(pixels * 0.25, 4.0, ${steps}.0)));
        }

        struct Hit { t: f32, texel: vec2i, found: bool }
        fn picture_height(tile: vec2u, xy: vec2f) -> f32 {
          return textureLoad(picture_depth, picture_at(tile, xy), 0);
        }
        fn picture_at(tile: vec2u, xy: vec2f) -> vec2i {
          return vec2i(tile + vec2u(clamp(impostor_texel(xy), vec2f(0.0), vec2f(IMPOSTOR_LAST))));
        }
        /** Follows a ray from first to last through one picture. */
        fn follow(
          origin: vec3f, ray: vec3f, first: f32, last: f32, count: u32, pair: u32, view_at: vec2u,
        ) -> Hit {
          let frame = impostor_frame(view_at);
          let tile = impostor_tile(pair, view_at);
          let start = vec3f(dot(origin, frame.right), dot(origin, frame.up), dot(origin, frame.toward));
          let along = vec3f(dot(ray, frame.right), dot(ray, frame.up), dot(ray, frame.toward));
          var before = first;
          for (var i = 1u; i <= count; i++) {
            let t = mix(first, last, f32(i) / f32(count));
            let p = start + along * t;
            let height = picture_height(tile, p.xy);
            if (height > 0.0 && p.z * 0.499 + 0.5 <= height) {
              var low = before;
              var high = t;
              for (var k = 0u; k < 5u; k++) {
                let middle = (low + high) * 0.5;
                let q = start + along * middle;
                let there = picture_height(tile, q.xy);
                if (there > 0.0 && q.z * 0.499 + 0.5 <= there) { high = middle; } else { low = middle; }
              }
              let q = start + along * high;
              // A ray that is far below at once passed an edge or went through a hole.
              if (picture_height(tile, q.xy) - (q.z * 0.499 + 0.5) < IMPOSTOR_GAP) {
                return Hit(high, picture_at(tile, q.xy), true);
              }
            }
            before = t;
          }
          return Hit(0.0, vec2i(0), false);
        }

        struct Pixel {
          ${writes.map((_, i) => `@location(${i}) out${i}: vec4f,`).join('\n          ')}
          @builtin(frag_depth) depth: f32,
        }
        @fragment
        fn fragment(in: Vertex) -> Pixel {
          let id = in.entry & 0xffffffu;
          ${fades ? 'if (dither_hides(in.entry >> 24u, in.position.xy)) { discard; }' : ''}
          // Where the ray enters and leaves the sphere.
          let a = dot(in.along, in.along);
          let middle = -dot(in.start, in.along) / a;
          let nearest = in.start + in.along * middle;
          let inside = 1.0 - dot(nearest, nearest);
          if (inside <= 0.0) { discard; }
          let half = sqrt(inside / a);

          var sum = 0.0;
          var t = 0.0;
          var albedo = vec4f(0.0);
          var normal = vec3f(0.0);
          var rough = vec2f(0.0);
          var material = vec4f(0.0);
          var most = 0.0;
          for (var i = 0u; i < 3u; i++) {
            let weight = in.weights[i];
            if (weight < 0.001) { continue; }
            let view_at = vec2u(in.views_at >> (i * 8u), in.views_at >> (i * 8u + 4u)) & vec2u(15u);
            let hit = follow(nearest, in.along, -half, half, in.steps, in.pair, view_at);
            if (!hit.found) { continue; }
            let shape = textureLoad(picture_normal, hit.texel, 0);
            sum += weight;
            t += weight * hit.t;
            albedo += weight * textureLoad(picture_albedo, hit.texel, 0);
            normal += weight * octahedral_decode(shape.xy);
            rough += weight * shape.zw;
            // The number of a shading model has no average.
            if (weight > most) {
              most = weight;
              material = textureLoad(picture_material, hit.texel, 0);
            }
          }
          if (sum < 0.5) { discard; }
          albedo /= sum;
          rough /= sum;
          t /= sum;
          let place = in.place * (middle + t);
          let mesh_place = (nearest + in.along * t) * pairs[in.pair].radius + pairs[in.pair].center;
          let world_normal = scene_normal(id, normalize(normal + vec3f(0.0, 1e-5, 0.0)));
          let clip = view.viewProjection * vec4f(place, 1.0);
          let now = view.stableViewProjection * vec4f(place, 1.0);
          let before = view.previousViewProjection * vec4f(scene_previous_position(id, mesh_place), 1.0);
          let motion = (now.xy / now.w - before.xy / before.w) * vec2f(0.5, -0.5);
          return Pixel(${[...outputs, 'clip.z / clip.w'].join(', ')});
        }
      `,
    },
  })
}

/** Fills the G-buffer with impostors. */
export const drawImpostorGbuffer = (fades: boolean): RasterPass =>
  drawImpostors('geometry.drawImpostors', {
    fades,
    writes: gbufferWrites(),
    depth: { resource: 'scene.depth', stage: 'opaque' },
    outputs: [
      'albedo',
      'gbuffer_pack_normal(world_normal, rough.x, rough.y)',
      'material',
      'vec4f(motion, 0.0, 0.0)',
    ],
  })
