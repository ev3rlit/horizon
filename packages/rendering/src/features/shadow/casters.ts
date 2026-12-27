import type { Id, Input, Module, Pass, Uniforms } from '../../ir/types'
import { input, mat4x4f, module, pass, vec3f, vec3i, wgsl } from '../../ir/build'
import type { InstanceList } from '../common/culling'

/** How casters get into a shadow map. The sun and local lights draw them in the same way. */

/** Makes the module `<id>` for the vertex stage of shadow maps. Places are taken from a fixed point near the map instead of the
 * camera: then a map that was drawn earlier is equal to one that is drawn now, bit by bit. */
export const casterModule = (id: string): Module =>
  module(id, {
    description: 'Places a vertex of a shadow caster relative to the anchor of its map.',
    uses: ['scene.transforms', 'scene.directions', 'surface.types', 'material.offset', 'scene.deform'],
    code: wgsl`
    fn shadow_place(
      instance: u32, vertex: u32, bind: vec3f, normal: vec3f, uv: vec2f, color: vec4f, cell: vec3i, origin: vec3f,
    ) -> vec3f {
      let point = scene_deform(vertex, vec4f(bind, 0.0), 0u);
      let p = point.xyz;
      let base = vec3f(scene_instances[instance].cell - cell) * 1024.0
        + (scene_instances[instance].position - origin);
      let place = base + vec3f(
        dot(scene_instances[instance].rowX, p),
        dot(scene_instances[instance].rowY, p),
        dot(scene_instances[instance].rowZ, p),
      );
      if (point.w != 0.0) { return place; }
      return place + material_offset(
        VertexInput(scene_position(instance, p), normal, uv, color, instance), view.time);
    }
  `,
  })

export type CasterOptions = Readonly<{
  id: Id
  /** From `casterModule`. */
  module: Id
  list: InstanceList
  depth: Readonly<{ resource: Id; stage?: string; layer?: number; clear?: number }>
  /** Prefix of the inputs `matrix`, `cell` and `origin` of the map. */
  inputs: string
  when: Input
  viewport?: Input
  /** The projection is parallel, so what lies before the near plane is moved onto it. */
  parallel: boolean
}>

/** Makes the two raster passes that draw a list of instances into a shadow map. Solid materials
 * need no fragment stage; masked ones are cut out by `material.surface`. */
export function drawCasters(options: CasterOptions): Pass[] {
  const { id, module: caster, list, depth, inputs, when, viewport, parallel } = options
  const uniforms: Uniforms = {
    caster_matrix: mat4x4f(input(`${inputs}.matrix`)),
    caster_cell: vec3i(input(`${inputs}.cell`)),
    caster_origin: vec3f(input(`${inputs}.origin`), 'm'),
  }
  // A caster beyond the depth of the map still throws its shadow (pancaking, as in Unity). This moves
  // corners, not pixels, and tilts a triangle that crosses the near plane, so the plane lies far away.
  const flat = parallel ? 'clip.z = min(clip.z, 1.0);' : ''
  const common = {
    depth,
    uniforms,
    when,
    ...(viewport && { viewport }),
    // Sheets that are seen from behind by the light cast shadows too.
    cull: 'none',
    indices: 'scene.indices',
    draw: { kind: 'indirect', args: list.draws, count: input('scene.draws.count') },
  } as const
  const start = wgsl`
    let id = ${list.instance}(draw.index, i);
    let n = scene_normal(id, scene_deform(vertex_id, vec4f(scene_direction(normal), 0.0), 2u).xyz);
    let tint = scene_color(color);
    let place = shadow_place(id, vertex_id, p, n, uv, tint, u.caster_cell, u.caster_origin);
    var clip = u.caster_matrix * vec4f(place, 1.0);
    ${flat}
  `
  const attributes = [
    { location: 0, field: 'position' },
    { location: 1, field: 'normal' },
    { location: 2, field: 'uv' },
    { location: 3, field: 'color' },
  ]
  const uses = [caster, 'scene.deform', 'scene.transforms', 'scene.directions', list.module]
  return [
    pass.raster(`${id}.solid`, {
      ...common,
      description: 'Draws casters without holes.',
      materials: 'solid',
      vertices: [{ buffer: 'scene.vertices', attributes }],
      program: {
        uses,
        code: wgsl`
          @vertex
          fn vertex(
            @location(0) p: vec3f,
            @location(1) normal: u32,
            @location(2) uv: vec2f,
            @location(3) color: u32,
            @builtin(instance_index) i: u32,
            @builtin(vertex_index) vertex_id: u32,
          ) -> @builtin(position) vec4f {
            ${start}
            return clip;
          }
        `,
      },
    }),
    pass.raster(`${id}.masked`, {
      ...common,
      description: 'Draws casters whose material cuts holes.',
      materials: 'masked',
      vertices: [
        {
          buffer: 'scene.vertices',
          attributes: [...attributes, { location: 4, field: 'tangent' }],
        },
      ],
      program: {
        uses: [...uses, 'surface.input', 'surface.types', 'material.surface'],
        code: wgsl`
          struct Vertex {
            @builtin(position) position: vec4f,
            @location(0) place: vec3f,
            @location(1) normal: vec3f,
            @location(2) tangent: vec4f,
            @location(3) uv: vec2f,
            @location(4) color: vec4f,
            @location(5) @interpolate(flat) instance: u32,
          }
          @vertex
          fn vertex(
            @location(0) p: vec3f,
            @location(1) normal: u32,
            @location(2) uv: vec2f,
            @location(3) color: u32,
            @location(4) tangent: u32,
            @builtin(instance_index) i: u32,
            @builtin(vertex_index) vertex_id: u32,
          ) -> Vertex {
            ${start}
            let t = scene_deform(vertex_id, scene_tangent(tangent), 3u);
            let anchor = vec3f(u.caster_cell - view.cell) * 1024.0 + (u.caster_origin - view.origin);
            return Vertex(
              clip, anchor + place, n, scene_world_tangent(id, t), uv, tint, id);
          }
          @fragment
          fn fragment(in: Vertex, @builtin(front_facing) front: bool) {
            let surface = material_surface(surface_input(
              in.place, in.normal, in.tangent, in.uv, in.color,
              scene_instances[in.instance].surface, in.instance, front));
            if (surface.alpha < 0.5) { discard; }
          }
        `,
      },
    }),
  ]
}
