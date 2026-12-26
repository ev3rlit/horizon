/** What the scenes of the shadow tests share: geometry and light without any other feature, and a
 * grid of points in the world that asks for the visibility of the sun wherever the camera is. */
import {
  bilinearResolve,
  frame,
  frameDebug,
  gbufferWrites,
  lightingSlots,
  present,
  shadowHost,
  simpleToneMap,
  surfaces,
} from '../../src/features'
import { cullingModules } from '../../src/features/common/culling'
import { sceneData, sceneHost, type HostModule } from '../../src/host'
import { splitPosition } from '../../src/scene/math'
import {
  extent,
  feature,
  input,
  lifetime,
  material,
  module,
  pass,
  read,
  render,
  texture,
  vec3f,
  vec3i,
  wgsl,
  write,
  type Feature,
} from '../../src/index'

const draw = feature(
  'test.geometry',
  { category: 'geometry', description: 'Draws the world into the G-buffer.' },
  ...cullingModules,
  pass.raster('test.geometry', {
    materials: 'opaque',
    writes: gbufferWrites(),
    depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
    vertices: [
      {
        buffer: 'scene.vertices',
        attributes: ['position', 'normal', 'tangent', 'uv', 'color'].map((field, location) => ({
          location,
          field,
        })),
      },
    ],
    indices: 'scene.indices',
    draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
    program: {
      uses: [
        'scene.transforms',
        'scene.batching',
        'scene.directions',
        'surface.input',
        'surface.gbuffer',
        'surface.types',
        'material.surface',
        'test.table',
      ],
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
          @location(0) p: vec3f, @location(1) n: u32, @location(2) t: u32, @location(3) uv: vec2f,
          @location(4) color: u32, @builtin(instance_index) i: u32,
        ) -> Vertex {
          let id = scene_member(draw.index, i);
          let place = scene_position(id, p);
          let tangent = scene_tangent(t);
          return Vertex(
            view.viewProjection * vec4f(place, 1.0), place, scene_normal(id, scene_direction(n)),
            vec4f(scene_rotate(id, tangent.xyz), tangent.w), uv, scene_color(color), id);
        }
        @fragment
        fn fragment(in: Vertex, @builtin(front_facing) front: bool) -> Out {
          let surface = material_surface(surface_input(
            in.place, in.normal, in.tangent, in.uv, in.color, test_surface(in.instance), in.instance,
            front));
          if (surface.alpha < 0.5) { discard; }
          return Out(surface_pack_albedo(surface), surface_pack_normal(surface),
            surface_pack_material(surface), vec4f(0.0));
        }
      `,
    },
  }),
  module('test.table', {
    description: 'Finds the surface of an instance.',
    reads: [read('scene.instances', { as: 'test_instances' })],
    code: 'fn test_surface(i: u32) -> u32 { return test_instances[i].surface; }\n',
  }),
)

const shade = feature(
  'test.shade',
  { category: 'lighting', description: 'Matte surfaces under the sun and an even sky.' },
  pass.image('test.shade', {
    reads: [
      read('scene.depth', { as: 'depth' }),
      read('lighting.shadow', { as: 'shadow', optional: true }),
    ],
    writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
    program: {
      uses: [
        ...['gbuffer.surface', 'sun.light', 'frame.position', 'light.visibility', 'test.lights'],
        'sun.visibility',
      ],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let texel = vec2i(id.xy);
          let d = textureLoad(depth, texel, 0);
          if (d == 0.0) { return Out(vec4f(2500.0, 4200.0, 7000.0, 1.0)); }
          let surface = gbuffer_load(texel);
          var light = vec3f(9000.0, 12000.0, 16000.0) * (0.6 + 0.4 * surface.normal.y);
          let p = frame_position((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy), d);
          var lit = 1.0;
          if (has_shadow) {
            let mask = textureLoad(shadow, texel, 0);
            lit = mask.r * mask.g;
          } else { lit = sun_visibility(p, surface.normal); }
          light += sun_unattenuated() * max(dot(surface.normal, sun_toward()), 0.0) * lit;
          for (var i = 0u; i < test_light_count(); i++) {
            let sample = scene_light(i, p);
            let facing = max(dot(surface.normal, sample.direction), 0.0);
            if (facing > 0.0) {
              light += sample.illuminance * facing * light_visibility(i, p, surface.normal);
            }
          }
          return Out(vec4f(surface.albedo * light / 3.14159265, 1.0));
        }
      `,
    },
  }),
  module('test.lights', {
    description: 'Counts the lights.',
    uses: ['scene.lightSamples'],
    code: 'fn test_light_count() -> u32 { return u.scene_light_count; }\n',
  }),
)

/** Side of the square grid of points. */
export const probeSize = 128
/** Asks for the visibility at a grid of points of the world, x and y along two axes: r the sun, g the
 * cascade, b its weight, a the first local light. */
const probeOf = (cascades: boolean) =>
  feature(
    'test.probe',
    { category: 'debug', description: 'Visibility of the sun and of the first light at fixed places.' },
    texture('test.probe', {
      format: 'rgba32float',
      size: extent.fixed(probeSize, probeSize),
      lifetime: lifetime.frame(),
    }),
    pass.image('test.probe', {
      effect: true,
      writes: [write('test.probe', { as: 'seen' })],
      uniforms: {
        cell: vec3i(input('probe.cell')),
        origin: vec3f(input('probe.origin')),
        across: vec3f(input('probe.across')),
        along: vec3f(input('probe.along')),
      },
      program: {
        uses: ['sun.visibility', 'light.visibility', ...(cascades ? ['shadow.cascadeLookup'] : [])],
        code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let at = (vec2f(id.xy) + 0.5) / ${probeSize}.0 - 0.5;
          let p = vec3f(u.cell - view.cell) * 1024.0 + (u.origin - view.origin)
            + u.across * at.x + u.along * at.y;
          let n = normalize(cross(u.along, u.across));
          var seen = vec4f(sun_visibility(p, n), 0.0, 0.0, light_visibility(0u, p, n));
          ${
            cascades
              ? wgsl`
                let cascade = shadow_cascade(p);
                seen.g = f32(cascade);
                seen.b = shadow_weight(min(cascade, SHADOW_CASCADES - 1u), p);
              `
              : ''
          }
          return Out(seen);
        }
      `,
      },
    }),
  )
export const probe = probeOf(true)
/** For documents without cascades. */
export const lampProbe = probeOf(false)
/** Supplies the grid from `probe.center`, `probe.across` and `probe.along` of the world. */
const probeHost: HostModule = {
  id: 'probe',
  inputs: {
    'probe.cell': ({ world }) => splitPosition(world.environment['probe.center'] as never).cell,
    'probe.origin': ({ world }) => splitPosition(world.environment['probe.center'] as never).local,
  },
}
export const modules = [sceneHost(), shadowHost(), probeHost]

const standard = (id: string, set: 'solid' | 'masked') =>
  material(id, {
    sets: ['opaque', set],
    ...(set === 'masked' && { doubleSided: true }),
    modules: [
      module(`${id}.surface`, {
        description: 'The row of scene.surfaces.',
        fills: 'material.surface',
        uses: ['surface.standard', 'surface.types'],
        code: 'fn material_surface(input: SurfaceInput) -> Surface { return surface_standard(input); }\n',
      }),
    ],
  })

/** A whole document around the features under test. */
export const shadowDocument = (id: string, ...parts: readonly Feature[]) =>
  render.define(
    id,
    sceneData({ textureSize: 256 }),
    frame(),
    surfaces(),
    lightingSlots(),
    draw,
    shade,
    ...parts,
    bilinearResolve(),
    simpleToneMap(),
    present(),
    frameDebug(),
    standard('stone', 'solid'),
    standard('leaf', 'masked'),
  )
