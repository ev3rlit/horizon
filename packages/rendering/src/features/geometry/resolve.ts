import { tileVertex } from './raster'
import { pass, read, wgsl } from '../../ir/build'
import type { ListPart } from '../common/culling'
import { gbufferWrites } from '../frame/resources'

/** Shade the nearest software-rasterized triangle once. Hardware geometry competes with
 * its original reversed depth, so the two paths share lighting and temporal history. */
export const virtualResolve = (): readonly ListPart[] => [
  pass.raster('geometry.virtual.resolve', {
    description: 'Reconstructs a rigid opaque surface from the triangle visible at each pixel.',
    reads: [
      read('geometry.virtual.visibility', { as: 'virtual_pixels' }),
      read('geometry.virtual.tiles', { as: 'virtual_tiles' }),
      read('scene.meshes', { as: 'virtual_meshes' }),
      read('scene.indices', { as: 'virtual_indices' }),
      read('scene.vertices', { as: 'virtual_vertices' }),
    ],
    draw: { kind: 'indirectVertices', args: 'geometry.virtual.tileDraw', count: 1 },
    cull: 'none',
    // Geometry already initializes depth. A second clear here would discard early occluders.
    depth: { resource: 'scene.depth', stage: 'opaque' },
    writes: gbufferWrites(),
    program: {
      uses: [
        'scene.transforms',
        'scene.directions',
        'surface.types',
        'surface.standard',
        'surface.normals',
        'surface.gbuffer',
        'temporal.detail',
        'frame.motion',
      ],
      code: wgsl`
        ${tileVertex}
        struct VirtualHit {
          @location(0) albedo: vec4f,
          @location(1) normal: vec4f,
          @location(2) material: vec4f,
          @location(3) motion: vec4f,
          @builtin(frag_depth) depth: f32,
        }

        /** Displacement from the pixel centre in framebuffer pixels, and reciprocal clip w. */
        fn virtual_project(p: vec3f, pixel: vec2f) -> vec3f {
          let clip = view.viewProjection * vec4f(p, 1.0);
          let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
          return vec3f(uv * view.renderSize - pixel, 1.0 / clip.w);
        }
        fn virtual_edge(a: vec2f, b: vec2f) -> f32 {
          return a.x * b.y - a.y * b.x;
        }

        struct VirtualSample {
          surface: Surface,
          movement: vec3f,
        }
        fn virtual_shade(owner: u32, pixel: vec2f) -> VirtualSample {
          let slot = owner >> 16u;
          let triangle = (owner & 0xffffu) - 1u;
          let first = virtual_meshes[scene_instances[slot].mesh].firstIndex + 3u * triangle;
          let a = virtual_vertices[virtual_indices[first].vertex];
          let b = virtual_vertices[virtual_indices[first + 1u].vertex];
          let c = virtual_vertices[virtual_indices[first + 2u].vertex];
          let pa = scene_position(slot, a.position);
          let pb = scene_position(slot, b.position);
          let pc = scene_position(slot, c.position);
          let p = virtual_project(pa, pixel);
          let q = virtual_project(pb, pixel);
          let r = virtual_project(pc, pixel);

          // Perspective weights are edge functions divided by clip w, then normalized.
          // Differentiate that quotient within this triangle. Neighbouring pixels can be
          // misses or have unrelated UVs, so quad derivatives would select incorrect mips.
          let inv_w = vec3f(p.z, q.z, r.z);
          let edges = vec3f(virtual_edge(q.xy, r.xy), virtual_edge(r.xy, p.xy),
                            virtual_edge(p.xy, q.xy)) * inv_w;
          let sum = edges.x + edges.y + edges.z;
          if (sum == 0.0) { var empty: VirtualSample; return empty; }
          let weights = edges / sum;
          let scale = inv_w * (temporal_detail() / sum);
          let ex = vec3f(q.y - r.y, r.y - p.y, p.y - q.y) * scale;
          let ey = vec3f(r.x - q.x, p.x - r.x, q.x - p.x) * scale;
          let dx = ex.yz - weights.yz * (ex.x + ex.y + ex.z);
          let dy = ey.yz - weights.yz * (ey.x + ey.y + ey.z);
          let uv_ab = b.uv - a.uv;
          let uv_ac = c.uv - a.uv;
          let uv = a.uv + uv_ab * weights.y + uv_ac * weights.z;
          let place = pa + (pb - pa) * weights.y + (pc - pa) * weights.z;
          let across = max(length((pb - pa) * dx.x + (pc - pa) * dx.y),
                           length((pb - pa) * dy.x + (pc - pa) * dy.y));

          // Match the mesh vertex stage even for non-uniform scale and mirrored instances.
          let n = normalize(scene_normal(slot, scene_direction(a.normal)) * weights.x
                          + scene_normal(slot, scene_direction(b.normal)) * weights.y
                          + scene_normal(slot, scene_direction(c.normal)) * weights.z);
          let tangent = scene_world_tangent(slot, scene_tangent(a.tangent)) * weights.x
                      + scene_world_tangent(slot, scene_tangent(b.tangent)) * weights.y
                      + scene_world_tangent(slot, scene_tangent(c.tangent)) * weights.z;
          let along = tangent.xyz - n * dot(n, tangent.xyz);
          let t = along * inverseSqrt(max(dot(along, along), 1e-12));
          let color = scene_color(a.color) * weights.x + scene_color(b.color) * weights.y
                    + scene_color(c.color) * weights.z;
          let surface = surface_standard(SurfaceInput(
            place, n, vec4f(t, select(-1.0, 1.0, tangent.w >= 0.0)), uv, color,
            scene_instances[slot].surface, slot, true,
            uv_ab * dx.x + uv_ac * dx.y, uv_ab * dy.x + uv_ac * dy.y, across,
          ));

          let local = a.position * weights.x + b.position * weights.y + c.position * weights.z;
          let before = scene_previous_position(slot, local);
          let movement = frame_motion((view.stableViewProjection * vec4f(place, 1.0)).xyw,
                                      (view.previousViewProjection * vec4f(before, 1.0)).xyw);
          // Opaque standardMaterial forces alpha to one, even with an RGBA base map.
          var opaque = surface;
          opaque.alpha = 1.0;
          return VirtualSample(opaque, movement);
        }

        @fragment
        fn fragment(in: TileVertex) -> VirtualHit {
          let pixel = vec2u(in.position.xy);
          let hit = virtual_pixels[in.offset + (pixel.y & 15u) * 16u + (pixel.x & 15u)];
          var visible: VirtualSample;
          if (hit.owner != 0u) {
            visible = virtual_shade(hit.owner, in.position.xy);
          }
          // As in standardMaterial, widen the specular lobe by normal variation. All
          // lanes must reach the derivatives, including uncovered neighbours.
          var surface = visible.surface;
          let filtered = surface_antialias(surface.roughness, surface.normal);
          // Zero-initialized misses have no normal. Their jump to an opaque surface
          // measures coverage, not sub-pixel roughness.
          surface.roughness = select(filtered, surface.roughness, fwidth(surface.alpha) > 0.0);
          if (hit.owner == 0u || surface.alpha == 0.0) { discard; }
          var packed = surface_pack_material(surface);
          packed.a = max(packed.a, visible.movement.z);
          return VirtualHit(surface_pack_albedo(surface), surface_pack_normal(surface), packed,
                            vec4f(visible.movement.xy, 0.0, 0.0), bitcast<f32>(hit.depthBits));
        }
      `,
    },
  }),
]
