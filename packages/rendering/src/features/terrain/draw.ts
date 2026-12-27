import {
  buffer,
  debugView,
  f32,
  i32,
  input,
  lifetime,
  mat4x4f,
  module,
  pass,
  read,
  sampler,
  texture,
  uniformArray,
  vec2f,
  vec2i,
  vec3f,
  vec3i,
  wgsl,
  write,
} from '../../ir/build'
import type { FeaturePart } from '../../ir/compose'
import type { Id, Input, Module, RasterPass, Uniforms, Value } from '../../ir/types'
import { rasterModuleId } from '../field/operators'
import { gbufferWrites } from '../frame'
import { slide } from './levels'
import { heightsId, type TerrainFilter } from './resources'

/** The buffers that the host fills. */
export const gridParts = (quads: number, patches: number): readonly FeaturePart[] => [
  buffer('terrain.grid', {
    description: 'Triangles of a patch. The vertex number tells the place in it.',
    struct: 'TerrainIndex',
    fields: { vertex: 'u32' },
    count: quads * quads * 6,
    lifetime: lifetime.external(),
    usage: ['index'],
  }),
  buffer('terrain.patches', {
    description: 'Patches that cover the terrain in this frame, seen or not.',
    struct: 'TerrainPatch',
    fields: {
      /** Distances up to which the level is used at the corners, m. */
      ranges: 'vec4f',
      /** Place in patches of the level. */
      place: 'vec2i',
      /** Steps of the finest lattice between two vertices, as a power of two. */
      shift: 'u32',
    },
    count: patches,
    lifetime: lifetime.external(),
  }),
  pass.host('terrain.grid', {
    description: 'Writes the triangles of a patch once.',
    operation: 'terrain.grid',
    writes: [write('terrain.grid')],
  }),
]

/** Patches that some view draws. */
export type PatchList = Readonly<{ draws: Id; visible: Id; parts: readonly FeaturePart[] }>
/** Lists the patches of this frame that planes let through. */
export function patchList(
  id: Id,
  patches: number,
  options: Readonly<{ planes: Value | Input; when?: Input }>,
): PatchList {
  const [visible, draws] = [`${id}.visible`, `${id}.draws`]
  return {
    visible,
    draws,
    parts: [
      buffer(visible, {
        description: 'Elements of terrain.patches to draw.',
        struct: 'TerrainVisible',
        fields: { tile: 'u32' },
        count: patches,
        lifetime: lifetime.external(),
      }),
      buffer(draws, {
        description: 'One indirect record that draws them all.',
        struct: 'TerrainDraw',
        fields: {
          indexCount: 'u32',
          instanceCount: 'u32',
          firstIndex: 'u32',
          baseVertex: 'u32',
          firstInstance: 'u32',
        },
        count: 1,
        lifetime: lifetime.external(),
        usage: ['indirect'],
      }),
      pass.host(`${id}.cull`, {
        description: 'Leaves out patches beyond the planes.',
        operation: 'terrain.cull',
        reads: [read('terrain.patches', { as: 'patches' })],
        writes: [write(visible, { as: 'visible' }), write(draws, { as: 'draws' })],
        uniforms: { planes: uniformArray('vec4f', 6, options.planes) },
        ...(options.when && { when: options.when }),
      }),
    ],
  }
}

const place = (what: string) => input(`${rasterModuleId(heightsId)}.${what}`)
/** The shape of the terrain for vertex stages. Camera and shadows call it, so they agree. */
export const shapeModule = (quads: number, refinement: number, filter: TerrainFilter): Module =>
  module('terrain.shape', {
    description: 'Finds the vertices of a patch, with the slide into the next level.',
    uses: ['spatial.point', rasterModuleId(heightsId), 'terrain.detail', 'surface.deformation'],
    reads: [
      read(heightsId, { as: 'terrain_samples' }),
      read('terrain.patches', { as: 'terrain_patches' }),
    ],
    uniforms: {
      terrain_cell: vec2i(place('cell')),
      terrain_local: vec2f(place('local'), 'm'),
      terrain_step: f32(input('terrain.step'), 'm'),
      terrain_eye: vec2f(input('terrain.eye'), 'm'),
      terrain_protected: vec3f(input('terrain.protected'), 'm'),
      terrain_clearance: f32(input('terrain.clearance'), 'm'),
      terrain_close: f32(input('terrain.closeDistance'), 'm'),
      terrain_top: i32(input('terrain.top')),
    },
    code: wgsl`
      struct TerrainVertex {
        /** Relative to the camera, m. */
        position: vec3f,
        /** From the first sample, m. */
        place: vec2f,
        /** How far the vertex went towards the next level. */
        slide: f32,
      }
      fn terrain_distance(place: vec2f) -> f32 {
        let camera = max(length(place - u.terrain_eye), u.terrain_clearance);
        if (u.terrain_protected.z < 0.0) { return camera; }
        let held = max(0.0, length(place - u.terrain_protected.xy) - u.terrain_protected.z);
        return min(camera, held);
      }
      /** How much of what is finer than the samples shows at a distance. */
      fn terrain_closeness(distance: f32) -> f32 {
        ${refinement > 0 ? `return 1.0 - smoothstep(0.5, ${(1 - slide).toFixed(3)}, distance / u.terrain_close);` : 'return 0.0;'}
      }
      /** A point of the surface, from its number on the finest lattice alone. Whoever asks for the
       * same number gets the same bits. */
      fn terrain_point(v: vec2i) -> vec3f {
        let place = vec2f(v) * u.terrain_step;
        let inside = u.terrain_local + place;
        let xz = vec2f(u.terrain_cell - view.cell.xz) * 1024.0 + (inside - view.origin.xz);
        var height: f32;
        if (all((v & vec2i(${(1 << refinement) - 1})) == vec2i(0))) {
          height = textureLoad(terrain_samples, v >> vec2u(${refinement}u), 0).x;
        } else {
          let at = SpatialPoint(
            vec3i(u.terrain_cell.x, 0, u.terrain_cell.y), vec3f(inside.x, 0.0, inside.y), 0.0);
          height = raster_terrain_heights_${filter}(at).x;
        }
        let near = terrain_closeness(terrain_distance(place));
        if (near > 0.0) { height += near * (terrain_detail(xz) + surface_deformation(xz).x); }
        return vec3f(xz.x, height - f32(view.cell.y) * 1024.0 - view.origin.y, xz.y);
      }
      fn terrain_vertex(tile: u32, index: u32) -> TerrainVertex {
        let own = terrain_patches[tile];
        let grid = vec2i(i32(index % ${quads + 1}u), i32(index / ${quads + 1}u));
        let v = (own.place * ${quads} + grid) << vec2u(own.shift);
        let odd = grid & vec2i(1);
        let place = vec2f(v) * u.terrain_step;
        var out = TerrainVertex(terrain_point(v), place, 0.0);
        if (i32(own.shift) == u.terrain_top) { return out; }
        let f = vec2f(grid) / ${quads}.0;
        // Written out, so that it is exact in the corners and on edges.
        let far = (own.ranges.x * (1.0 - f.x) + own.ranges.y * f.x) * (1.0 - f.y)
          + (own.ranges.z * (1.0 - f.x) + own.ranges.w * f.x) * f.y;
        // It ends a little early, for the rounding of the distance.
        let k = saturate(
          (terrain_distance(place) / far - ${(1 - slide).toFixed(3)}) / ${(slide - 0.01).toFixed(3)});
        out.slide = k;
        if (k <= 0.0 || all(odd == vec2i(0))) { return out; }
        let even = v - (odd << vec2u(own.shift));
        let target_point = terrain_point(even);
        let target_place = vec2f(even) * u.terrain_step;
        if (k >= 1.0) { return TerrainVertex(target_point, target_place, k); }
        out.position += (target_point - out.position) * k;
        out.place += (target_place - out.place) * k;
        return out;
      }
    `,
  })

/** Normals for pixels. Far ones take the mean slope of all ground that they cover. */
export const normalModule = (samples: readonly [number, number]): Module =>
  module('terrain.slope', {
    description: 'Finds the slope of the ground under a pixel. Fragment stage only.',
    uses: ['terrain.shape', 'terrain.detail', 'surface.deformation'],
    reads: [read('terrain.slopes', { as: 'terrain_slopes' })],
    samplers: { terrain_filter: sampler({ anisotropy: 8 }) },
    uniforms: { terrain_scale: f32(place('scale'), '1/m') },
    code: wgsl`
      struct TerrainPixel {
        normal: vec3f,
        /** Way on the ground from one pixel to the next, along x and y of the screen, m. */
        dx: vec3f,
        dy: vec3f,
        /** The longer one of them, m. */
        width: f32,
      }
      fn terrain_relief(p: vec2f) -> f32 { return terrain_detail(p) + surface_deformation(p).x; }
      fn terrain_upright(slope: vec2f) -> vec3f {
        return normalize(vec3f(-slope.x, 1.0, -slope.y));
      }
      /** Moves a point on a plane as the ray through the next pixel does. */
      fn terrain_next(p: vec3f, n: vec3f, away: vec3f) -> vec3f {
        // A plane that is seen from its edge would stretch the step without end.
        let facing = min(dot(n, p), -0.03 * length(p));
        return away - p * (dot(n, away) / facing);
      }
      /** place is counted from the first sample, p from the camera, m. The steps to other pixels come
       * from the plane of the ground and not from derivatives, which jump at the edges of triangles
       * and are not the same in equal frames on every GPU. */
      fn terrain_pixel(place: vec2f, p: vec3f) -> TerrainPixel {
        let whole = vec2f(${samples.map((n) => (n - 1).toFixed(1)).join(', ')}) / u.terrain_scale;
        let uv = place / whole;
        let pixel = dot(p, view.forward) * view.pixelAngle;
        let level = max(log2(pixel * u.terrain_scale), 0.0);
        let n = terrain_upright(textureSampleLevel(terrain_slopes, terrain_filter, uv, level).xy);
        let side = vec3f(view.view[0].x, view.view[1].x, view.view[2].x);
        let up = vec3f(view.view[0].y, view.view[1].y, view.view[2].y);
        let dx = terrain_next(p, n, side * pixel);
        let dy = terrain_next(p, n, up * -pixel);
        var slope =
          textureSampleGrad(terrain_slopes, terrain_filter, uv, dx.xz / whole, dy.xz / whole).xy;
        let width = max(length(dx), length(dy));
        let near = terrain_closeness(terrain_distance(place));
        if (near > 0.0) {
          let step = max(width, 0.02);
          slope += near * vec2f(
            terrain_relief(p.xz + vec2f(step, 0.0)) - terrain_relief(p.xz - vec2f(step, 0.0)),
            terrain_relief(p.xz + vec2f(0.0, step)) - terrain_relief(p.xz - vec2f(0.0, step)))
            / (2.0 * step);
        }
        return TerrainPixel(terrain_upright(slope), dx, dy, width);
      }
    `,
  })

/** Draws the patches that the camera sees into the G-buffer, with the material of the set
 * `terrain`. */
export const drawTerrain = (list: PatchList): RasterPass =>
  pass.raster('terrain.draw', {
    description: 'The ground with its material.',
    materials: 'terrain',
    reads: [read(list.visible, { as: 'visible' })],
    writes: gbufferWrites(),
    depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
    indices: 'terrain.grid',
    draw: { kind: 'indirect', args: list.draws, count: 1 },
    program: {
      uses: [
        'terrain.shape',
        'terrain.slope',
        'surface.types',
        'surface.gbuffer',
        'material.surface',
        'frame.motion',
      ],
      code: wgsl`
        struct Vertex {
          @invariant @builtin(position) position: vec4f,
          @location(0) at: vec3f,
          @location(1) place: vec2f,
          @location(2) now: vec3f,
          @location(3) before: vec3f,
        }
        @vertex
        fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Vertex {
          let v = terrain_vertex(visible[i].tile, index);
          let p = vec4f(v.position, 1.0);
          return Vertex(
            view.viewProjection * p, v.position, v.place,
            (view.stableViewProjection * p).xyw, (view.previousViewProjection * p).xyw);
        }
        @fragment
        fn fragment(in: Vertex) -> Out {
          let ground = terrain_pixel(in.place, in.at);
          let n = ground.normal;
          let along = vec4f(normalize(vec3f(n.y, -n.x, 0.0)), -1.0);
          let surface = material_surface(SurfaceInput(
            in.at, n, along, in.place, vec4f(1.0), 0u, 0u, true,
            ground.dx.xz, ground.dy.xz, ground.width));
          let movement = frame_motion(in.now, in.before);
          var packed = surface_pack_material(surface);
          packed.a = max(packed.a, movement.z);
          return Out(
            surface_pack_albedo(surface),
            surface_pack_normal(surface),
            packed,
            vec4f(movement.xy, 0.0, 0.0),
          );
        }
      `,
    },
  })

/** Shows the levels of detail: one colour each, brighter while it slides into the next one, with the
 * edges of its squares. Nobody pays for it but the debug view. */
export const inspectTerrain = (list: PatchList): readonly FeaturePart[] => [
  texture('terrain.levels', {
    description: 'Levels of detail of the ground in display colours.',
    format: 'rgba8unorm',
  }),
  pass.raster('terrain.levels', {
    description: 'Colours the levels of detail.',
    reads: [read(list.visible, { as: 'visible' })],
    writes: [write('terrain.levels', { as: 'shown' })],
    depth: { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' },
    indices: 'terrain.grid',
    draw: { kind: 'indirect', args: list.draws, count: 1 },
    program: {
      uses: ['terrain.shape'],
      code: wgsl`
        struct Vertex {
          @invariant @builtin(position) position: vec4f,
          @location(0) grid: vec2f,
          @location(1) slide: f32,
          @location(2) @interpolate(flat) level: u32,
        }
        @vertex
        fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Vertex {
          let tile = visible[i].tile;
          let v = terrain_vertex(tile, index);
          let level = terrain_patches[tile].shift;
          return Vertex(view.viewProjection * vec4f(v.position, 1.0),
            v.place / (u.terrain_step * f32(1u << level)), v.slide, level);
        }
        @fragment
        fn fragment(in: Vertex) -> Out {
          let hue = fract(f32(in.level) * 0.381966) * 6.2831853;
          let color = 0.45 + 0.35 * cos(vec3f(hue, hue - 2.0944, hue + 2.0944));
          let edge = min(fract(in.grid), 1.0 - fract(in.grid)) / max(fwidth(in.grid), vec2f(1e-6));
          let line = saturate(min(edge.x, edge.y));
          return Out(vec4f(color * (0.7 + 0.6 * in.slide) * mix(0.5, 1.0, line), 1.0));
        }
      `,
    },
  }),
  debugView('terrain.levels', {
    description: 'Levels of detail of the ground, brighter while they change, with their squares.',
    resource: 'terrain.levels',
    show: 'value.rgb',
  }),
]

/** Draws the patches of a list into a depth map from an anchor in the world, as shadow maps need it.
 * Nothing of it depends on the camera but the levels. */
export function drawDepth(
  id: Id,
  options: Readonly<{
    list: PatchList
    depth: NonNullable<RasterPass['depth']>
    matrix: Input
    cell: Input
    origin: Input
    when?: Input
  }>,
): RasterPass {
  const { list, depth, matrix, cell, origin, when } = options
  const uniforms: Uniforms = {
    map_matrix: mat4x4f(matrix),
    map_cell: vec3i(cell),
    map_origin: vec3f(origin, 'm'),
  }
  return pass.raster(id, {
    description: 'The ground as a caster of shadows.',
    reads: [read(list.visible, { as: 'visible' })],
    depth,
    uniforms,
    ...(when && { when }),
    cull: 'none',
    indices: 'terrain.grid',
    draw: { kind: 'indirect', args: list.draws, count: 1 },
    program: {
      uses: ['terrain.shape'],
      code: wgsl`
        @vertex
        fn vertex(
          @builtin(vertex_index) index: u32, @builtin(instance_index) i: u32,
        ) -> @builtin(position) vec4f {
          let p = terrain_vertex(visible[i].tile, index).position;
          let place = p + vec3f(view.cell - u.map_cell) * 1024.0 + (view.origin - u.map_origin);
          var clip = u.map_matrix * vec4f(place, 1.0);
          // Ground beyond the depth of the map still throws its shadow.
          clip.z = min(clip.z, 1.0);
          return clip;
        }
      `,
    },
  })
}
