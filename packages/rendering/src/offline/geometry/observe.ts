import { buffer, input, pass, read, texture, wgsl, write } from '../../ir/build'
import { defineFeature } from '../../ir/feature'
import { fail } from '../../ir/fault'
import { same } from '../../ir/data'
import { render } from '../../render'
import type { HostModule, RenderScene } from '../../host/types'
import { projectTriangles } from './project'

const records = 'observation.planes'
const ranges = 'observation.ranges'
const commands = 'observation.draws'
const quad = 'observation.corners'
const z = 'observation.depth'
const upload = 'observation.upload'
const feature = defineFeature({
  id: 'observation.center',
  category: 'geometry',
  description: 'Analytic pixel-centre coverage, source index and ray distance for a rigid triangle cut.',
  parameters: {},
  build: () => [
    buffer(records, {
      description: 'Candidate box, homogeneous edges and texture coordinates.',
      struct: 'ObservationPlane',
      fields: { bounds: 'vec4f', a: 'vec4f', b: 'vec4f', c: 'vec4f', u: 'vec4f', v: 'vec4f' },
      count: input('observation.count'),
    }),
    buffer(ranges, {
      description: 'First candidate per draw record.',
      struct: 'ObservationBase',
      fields: { first: 'u32' },
      count: input('scene.draws.count'),
    }),
    buffer(quad, {
      description: 'Two triangles covering the candidate box.',
      struct: 'ObservationIndex',
      fields: { corner: 'u32' },
      usage: ['index', 'storage'],
      count: 6,
    }),
    buffer(commands, {
      description: 'Procedural draw records, grouped by the original material program.',
      struct: 'ObservationDraw',
      fields: {
        indexCount: 'u32',
        instanceCount: 'u32',
        firstIndex: 'u32',
        baseVertex: 'u32',
        firstInstance: 'u32',
      },
      usage: ['indirect', 'storage'],
      count: input('scene.draws.count'),
    }),
    texture(z, { description: 'Analytic reversed depth of pixel centres.', format: 'depth32float' }),
    texture('observation.order', {
      description: 'Reverse source slot to break coplanar draw ties.',
      format: 'depth32float',
    }),
    texture('observation.front', {
      description: 'Maximum reversed depth before the coplanar tie break.',
      format: 'rgba32float',
    }),
    texture('observation.hit', {
      description: 'Instance plus one and distance along the camera ray.',
      format: 'rgba32float',
    }),
    pass.host(upload, {
      description: 'Load clipped triangle plane coefficients.',
      operation: upload,
      writes: [write(records), write(ranges), write(commands), write(quad)],
    }),
    // Material groups may be registered in either order. Compare exact projected depth
    // first, then resolve the lowest source index only among surfaces at that depth.
    ...[false, true].map((resolve) =>
      pass.raster(resolve ? 'observation.resolve' : 'observation.nearest', {
        description: 'Evaluate coverage, UV cutouts and visibility at unquantized camera rays.',
        effect: true,
        materials: 'opaque',
        cull: 'none',
        indices: quad,
        draw: { kind: 'indirect', args: commands, count: input('scene.draws.count') },
        reads: [
          read(records, { as: 'planes' }),
          read(ranges, { as: 'starts' }),
          ...(resolve ? [read('observation.front', { as: 'front_depth' })] : []),
        ],
        depth: { resource: resolve ? 'observation.order' : z, compare: 'greater', clear: 0 },
        writes: [write(resolve ? 'observation.hit' : 'observation.front', { clear: [0, 0, 0, 0] })],
        program: {
          uses: ['scene.transforms', 'surface.types', 'surface.input', 'material.surface'],
          code: wgsl`
        struct Candidate {
          @builtin(position) position: vec4f,
          @location(0) @interpolate(flat) index: u32,
        }
        @vertex fn vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) i: u32) -> Candidate {
          let index = starts[draw.index].first + i;
          let bounds = planes[index].bounds;
          let xy = mix(bounds.xy, bounds.zw, vec2f(f32(corner & 1u), f32(corner >> 1u)));
          return Candidate(vec4f(xy / view.renderSize * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.5, 1.0), index);
        }
        struct Observation {
          @location(0) sample_data: vec4f,
          @builtin(frag_depth) depth: f32,
        }
        @fragment fn fragment(in: Candidate) -> Observation {
          let p = planes[in.index];
          let delta = vec3f(in.position.xy - (p.bounds.xy + p.bounds.zw) * 0.5, 1.0);
          let w = vec3f(dot(p.a.xyz,delta),dot(p.b.xyz,delta),dot(p.c.xyz,delta));
          let inverse_z = dot(vec3f(p.c.w,p.u.w,p.v.w),delta);
          let uv = vec2f(dot(p.u.xyz,delta),dot(p.v.xyz,delta)) / max(1e-12,inverse_z);
          let ndc = in.position.xy / view.renderSize * vec2f(2.0,-2.0) + vec2f(-1.0,1.0);
          let dir = normalize((view.inverseViewProjection * vec4f(ndc,1.0,1.0)).xyz);
          let distance = 1.0 / max(1e-12,inverse_z * dot(dir,view.forward));
          let slot = u32(p.a.w);
          let position = dir * distance;
          let across = dpdx(position);
          let plane = cross(dpdy(position),across);
          let normal = plane * inverseSqrt(max(dot(plane,plane),1e-30));
          let material = material_surface(surface_input(position,normal,
            vec4f(normalize(across),1.0),uv,vec4f(1.0),scene_instances[slot].surface,slot,p.b.w > 0.0));
          let depth = inverse_z * view.near;
          if (min(w.x,min(w.y,w.z)) < 0.0 || depth > 1.0 || depth <= 0.0 || material.alpha < 0.5) { discard; }
          ${
            resolve
              ? wgsl`
            if (textureLoad(front_depth,vec2i(in.position.xy),0).x != depth) { discard; }
            return Observation(vec4f(p.a.w+1.0,distance,uv),1.0 - p.a.w * (1.0 / 16777216.0));
          `
              : wgsl`return Observation(vec4f(depth,0.0,0.0,1.0),depth);`
          }
        }
      `,
        },
      }),
    ),
  ],
})

/** Attach an unjittered diagnostic to one prepared perspective view. Triangles retain their
 * original coordinates. The GPU resolves the clipped boxes, centres, UV masks and depth.
 * This inspection is for rigid opaque surfaces and UV cutouts only. */
export function observeCenters(scene: RenderScene & { size: readonly [number, number] }) {
  if (scene.world.instances.length > 0x1000000)
    fail('op.unsupported', ['observation'], 'Source slots must fit exactly in an f32')
  const data = projectTriangles(scene)
  const { world } = scene
  const camera = structuredClone(scene.camera)
  const [width, height] = scene.size
  const module: HostModule = {
    id: 'observation',
    inputs: { 'observation.count': () => Math.max(1, data.count) },
    operations: {
      [upload]: (ctx) => {
        if (ctx.world !== world)
          fail('frame.world', ['observation'], 'Rebuild plane equations for the new world')
        if (ctx.renderSize[0] !== width || ctx.renderSize[1] !== height || !same(ctx.camera, camera))
          fail('frame.camera', ['observation'], 'Rebuild plane equations for the new camera')
        ctx.writeBuffer(quad, 0, Uint32Array.of(0, 1, 2, 2, 1, 3))
        if (data.planes.length) ctx.writeBuffer(records, 0, data.planes)
        if (data.ranges.length) ctx.writeBuffer(ranges, 0, data.ranges)
        if (data.draws.length) ctx.writeBuffer(commands, 0, data.draws)
      },
    },
  }
  return {
    document: render.define('observation', scene.document, feature()),
    module,
    triangles: data.count,
  }
}
