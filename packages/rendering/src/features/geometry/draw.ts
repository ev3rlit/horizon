import type { Id, Module, RasterPass, Read, Write } from '../../ir/types'
import { f32, input, module, pass, wgsl, write } from '../../ir/build'
import type { InstanceList } from '../common/culling'
import { gbufferWrites } from '../frame'

type Depth = NonNullable<RasterPass['depth']>

/** The vertex stage of all instanced passes. They all compute the same position, to the last bit,
 * so that a later pass can test for equal depth. */
export const placeModule = (displacement: number): Module =>
  module('geometry.place', {
    description: 'Places a vertex of an instance, now and in the previous frame.',
    uses: ['scene.transforms', 'scene.directions', 'surface.types', 'material.offset', 'scene.deform'],
    uniforms: { geometry_displacement: f32(displacement, 'm') },
    code: wgsl`
      struct Placed {
        /** Relative to the camera of this frame, m. */
        now: vec3f,
        before: vec3f,
        normal: vec3f,
        history: f32,
      }
      /** Culling relies on this limit, whatever a material answers. */
      fn geometry_limit(offset: vec3f) -> vec3f {
        return offset * min(1.0, u.geometry_displacement / max(length(offset), 1e-6));
      }
      fn geometry_place(instance: u32, vertex: u32, p: vec3f, normal: u32, uv: vec2f, color: vec4f) -> Placed {
        let n = scene_normal(instance, scene_deform(vertex, vec4f(scene_direction(normal), 0.0), 2u).xyz);
        let point = scene_deform(vertex, vec4f(p, 0.0), 0u);
        let now = scene_position(instance, point.xyz);
        if (point.w != 0.0) {
          return Placed(now, scene_deform(vertex, vec4f(p, 0.0), 1u).xyz, n, point.w);
        }
        let before = scene_previous_position(instance, p);
        return Placed(
          now + geometry_limit(material_offset(VertexInput(now, n, uv, color, instance), view.time)),
          before + geometry_limit(
            material_offset(VertexInput(before, n, uv, color, instance), view.time - view.delta)),
          n, 0.0,
        );
      }
    `,
  })

export const vertexBuffer: NonNullable<RasterPass['vertices']> = [
  {
    buffer: 'scene.vertices',
    attributes: [
      { location: 0, field: 'position' },
      { location: 1, field: 'color' },
      { location: 2, field: 'normal' },
      { location: 3, field: 'tangent' },
      { location: 4, field: 'uv' },
    ],
  },
]
/** What `shade` may call: the material at this pixel, and what the vertex stage found. */
type DrawOptions = Readonly<{
  set: 'opaque' | 'solid' | 'masked' | 'emissive' | 'transparent'
  list: InstanceList
  depth: Depth
  writes?: readonly Write[]
  reads?: readonly Read[]
  uses?: readonly Id[]
  /** Leaves out pixels that belong to the other level of a transition. */
  fades: boolean
  /** Body of the fragment stage with `in`, `surface` and `motion`. Without it only depth is drawn. */
  shade?: string
  /** Whether the pass decides which pixels a masked material covers. */
  cut: boolean
  description: string
}>

/** Draws the instances of a list, with one pipeline per material of a set. */
export function drawInstances(id: Id, options: DrawOptions): RasterPass {
  const { set, list, depth, writes, reads = [], uses = [], fades, shade, cut, description } = options
  const surface = cut || shade !== undefined
  return pass.raster(id, {
    description,
    materials: set,
    ...(writes && { writes }),
    depth,
    vertices: vertexBuffer,
    indices: 'scene.indices',
    draw: { kind: 'indirect', args: list.draws, count: input('scene.draws.count') },
    program: {
      uses: [
        list.module,
        'scene.deform',
        'geometry.place',
        'scene.directions',
        'scene.transforms',
        'surface.types',
        'surface.input',
        'material.surface',
        'culling.dither',
        ...uses,
      ],
      code: wgsl`
        struct Vertex {
          @invariant @builtin(position) position: vec4f,
          @location(0) @interpolate(flat) fade: u32,
          ${
            surface
              ? wgsl`
                  @location(1) place: vec3f,
                  @location(2) normal: vec3f,
                  @location(3) tangent: vec4f,
                  @location(4) uv: vec2f,
                  @location(5) color: vec4f,
                  @location(6) now: vec3f,
                  @location(7) before: vec4f,
                  @location(8) @interpolate(flat) instance: u32,`
              : ''
          }
        }
        @vertex
        fn vertex(
          @location(0) p: vec3f,
          @location(1) color_bits: u32,
          @location(2) normal_bits: u32,
          @location(3) tangent_bits: u32,
          @location(4) uv: vec2f,
          @builtin(instance_index) index: u32,
          @builtin(vertex_index) vertex_id: u32,
        ) -> Vertex {
          let id = ${list.instance}(draw.index, index);
          let color = scene_color(color_bits);
          let at = geometry_place(id, vertex_id, p, normal_bits, uv, color);
          var out: Vertex;
          out.position = view.viewProjection * vec4f(at.now, 1.0);
          out.fade = ${list.fade}(draw.index, index);
          ${
            surface
              ? wgsl`
                  let t = scene_deform(vertex_id, scene_tangent(tangent_bits), 3u);
                  out.place = at.now;
                  out.normal = at.normal;
                  out.tangent = scene_world_tangent(id, t);
                  out.uv = uv;
                  out.color = color;
                  out.now = (view.stableViewProjection * vec4f(at.now, 1.0)).xyw;
                  out.before = vec4f((view.previousViewProjection * vec4f(at.before, 1.0)).xyw, at.history);
                  out.instance = id;`
              : ''
          }
          return out;
        }
        ${
          surface || fades
            ? wgsl`
                @fragment
                fn fragment(in: Vertex${surface ? ', @builtin(front_facing) front: bool' : ''})${shade ? ' -> Out' : ''} {
                  ${
                    surface
                      ? wgsl`
                          let surface = material_surface(surface_input(
                            in.place, in.normal, in.tangent, in.uv, in.color,
                            drawn_instances[in.instance].surface, in.instance, front));`
                      : ''
                  }
                  ${cut ? 'if (surface.alpha < 0.5) { discard; }' : ''}
                  ${fades ? 'if (dither_hides(in.fade, in.position.xy)) { discard; }' : ''}
                  ${shade ?? ''}
                }`
            : ''
        }
      `,
    },
    ...(surface && { reads: [{ resource: 'scene.instances', as: 'drawn_instances' }, ...reads] }),
  })
}

/** Fills the G-buffer. */
export const drawGbuffer = (
  id: Id,
  options: Pick<DrawOptions, 'list' | 'depth' | 'fades' | 'cut' | 'description'>,
): RasterPass =>
  drawInstances(id, {
    ...options,
    set: 'opaque',
    writes: gbufferWrites(),
    uses: ['surface.gbuffer'],
    shade: wgsl`
      let invalid = in.before.w < 0.0 || (in.before.w > 0.0 && in.before.z <= 0.0);
      let motion = select((in.now.xy / in.now.z - in.before.xy / select(in.before.z, 1.0, invalid)) * vec2f(0.5, -0.5), vec2f(0.0), invalid);
      var material = surface_pack_material(surface);
      if (invalid) { material.a = 1.0; }
      return Out(
        surface_pack_albedo(surface),
        surface_pack_normal(surface),
        material,
        vec4f(motion, 0.0, 0.0),
      );
    `,
  })

/** Draws depth alone. Only masked materials have to be evaluated for it. */
export const drawDepth = (
  id: Id,
  options: Pick<DrawOptions, 'list' | 'depth' | 'fades'>,
): readonly RasterPass[] => [
  drawInstances(`${id}.solid`, {
    ...options,
    set: 'solid',
    cut: false,
    description: 'Depth of materials without holes.',
  }),
  drawInstances(`${id}.masked`, {
    ...options,
    set: 'masked',
    cut: true,
    description: 'Depth of materials with holes.',
  }),
]

/** Adds the light that surfaces give off, where they are the nearest thing. The depth of cut and
 * fading pixels belongs to something else, so equal depth already leaves them out. */
export const drawEmission = (list: InstanceList): RasterPass =>
  drawInstances('geometry.emission', {
    list,
    set: 'emissive',
    depth: { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' },
    // It covers what is there: two levels in a transition can share a surface.
    writes: [write('scene.color', { as: 'color', stage: 'emissive', clear: [0, 0, 0, 0] })],
    fades: false,
    cut: false,
    shade: 'return Out(vec4f(surface.emissive, 1.0));',
    description: 'Light that surfaces give off, cd/m^2.',
  })
