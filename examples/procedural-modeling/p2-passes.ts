import {
  extent,
  feature,
  input,
  lifetime,
  pass,
  read,
  texture,
  u32,
  wgsl,
  write,
} from '../../packages/rendering/src/index'
import type { Mesh } from '../../packages/rendering/src/host'
import { marks } from './p2-marks'

// One private copy per *mesh* when inspecting. WebGL 2 has no portable fragment
// primitive index. Give each corner the source triangle number as flat bytes.
// The workshop materials use surface tint and leave the vertex colour unused.
export function markTriangles(mesh: Mesh): Mesh {
  if (mesh.colors || mesh.levels || mesh.indices.length / 3 >= 2 ** 24)
    throw Error('Inspection needs an uncoloured, full-detail workshop mesh')
  const expand = (a: Float32Array, dim: number) =>
    Float32Array.from(
      { length: mesh.indices.length * dim },
      (_, i) => a[mesh.indices[Math.floor(i / dim)] * dim + (i % dim)],
    )
  const colors = new Float32Array(mesh.indices.length * 4)
  for (let i = 0; i < mesh.indices.length; i++) {
    const tag = Math.floor(i / 3) + 1
    colors.set([(tag & 255) / 255, ((tag >> 8) & 255) / 255, ((tag >> 16) & 255) / 255, 1], 4 * i)
  }
  return {
    ...mesh,
    positions: expand(mesh.positions, 3),
    normals: expand(mesh.normals, 3),
    ...(mesh.uvs && { uvs: expand(mesh.uvs, 2) }),
    ...(mesh.tangents && { tangents: expand(mesh.tangents, 4) }),
    indices: Uint32Array.from(mesh.indices, (_, i) => i),
    colors,
  }
}

// Only the addresses enter the shader. Neither the expected values nor the CPU
// samples cross this boundary. The two fan triangles are 012 and 023.
const addresses = marks
  .map(([, u, v], row) => {
    const positive = u > v
    const weights = positive ? [1 - u, u - v, v] : [1 - v, u, v - u]
    return `if(id.y == ${row}u){ weights = vec3f(${weights.join(', ')}); triangle = ${positive ? 0 : 1}u; }`
  })
  .join('\n')

export const samplePasses = feature(
  'workshop.probes',
  {
    category: 'debug',
    description: 'Exact chart samples and depth-tested triangle identities.',
  },
  texture('workshop.linear', {
    format: 'rgba32float',
    size: extent.fixed(8, 4),
    lifetime: lifetime.frame(),
  }),
  pass.image('workshop.linear', {
    effect: true,
    reads: [
      read('scene.meshes', { as: 'meshes' }),
      read('scene.vertices', { as: 'vertices' }),
      read('scene.indices', { as: 'indices' }),
      read('scene.surfaces', { as: 'coats' }),
    ],
    writes: [write('workshop.linear', { as: 'linear', clear: [-1, -1, -1, -1] })],
    uniforms: { count: u32(input('scene.instances.count')) },
    program: {
      uses: ['scene.transforms', 'sample.scratch', 'surface.wear'],
      code: wgsl`
    fn kernel(id:vec3u) -> Out {
      var weights = vec3f(0.0);
      var triangle = 0u;
      ${addresses}
      var found = 0u;
      var value = vec4f(-1.0);
      for(var i=0u; i<u.count; i++){
        let owner = scene_instances[i];
        let tag = coats[owner.surface].extra1;
        if((owner.flags & 1u) == 0u || tag.y != f32(id.x+1u)){ continue; }
        found++;
        let mesh = meshes[owner.mesh];
        let offset = 3u * (u32(tag.z) + triangle);
        if(offset+2u >= mesh.indexCount){ return Out(vec4f(-1.0)); }
        let k = mesh.firstIndex + offset;
        let a = vertices[indices[k].vertex];
        let b = vertices[indices[k+1u].vertex];
        let c = vertices[indices[k+2u].vertex];
        let uv = weights.x*a.uv + weights.y*b.uv + weights.z*c.uv;
        let p = weights.x*a.position + weights.y*b.position + weights.z*c.position;
        value = vec4f(surface_wear(scene_position(i,p)), local_scratch(uv), uv);
      }
      return Out(select(vec4f(-1.0),value,found==1u));
    }
  `,
    },
  }),
  ...visibility(),
)

// Instrument the same depth-tested draw. Editing reads the submitted colour and placement
// directly, while the original corridor probe carries a texture chart and stamp.
export function visibility(editing = false) {
  return [
    texture('workshop.visible', { format: 'rgba32float', lifetime: lifetime.frame() }),
    pass.raster('workshop.visible', {
      effect: true,
      depth: { resource: 'scene.depth', stage: 'opaque', compare: 'equal', write: false },
      reads: [read('scene.surfaces', { as: 'coats' })],
      writes: [write('workshop.visible', { as: 'identity', clear: [0, 0, 0, 0] })],
      vertices: [
        {
          buffer: 'scene.vertices',
          attributes: [
            { location: 0, field: 'position' },
            { location: 1, field: 'color' },
            { location: 2, field: 'normal' },
            { location: 4, field: 'uv' },
          ],
        },
      ],
      indices: 'scene.indices',
      draw: { kind: 'indirect', args: 'geometry.seen.draws', count: input('scene.draws.count') },
      program: {
        uses: ['geometry.place', 'geometry.instance', 'scene.directions', 'scene.transforms'],
        code: wgsl`
    struct Hit {
      @invariant @builtin(position) position: vec4f,
      @location(0) @interpolate(flat) owner: vec4f,
    }
    @vertex fn vertex(
      @location(0) p:vec3f, @location(1) color: u32, @location(2) n: u32,
      @location(4) uv:vec2f, @builtin(instance_index) index:u32,
      @builtin(vertex_index) vertex_id:u32,
    ) -> Hit {
      let i = geometry_instance(draw.index,index);
      let at = geometry_place(i,vertex_id,p,n,uv,scene_color(color));
      let tag = coats[scene_instances[i].surface].extra1;
      var out: Hit;
      out.position = view.viewProjection * vec4f(at.now,1.0);
      out.owner = vec4f(tag.x,f32(color & 0xffffffu),${editing ? 'coats[scene_instances[i].surface].baseColor.r,scene_position(i,vec3f(0.0)).x' : 'tag.y,tag.w'});
      return out;
    }
    @fragment fn fragment(hit: Hit) -> Out { return Out(hit.owner); }
  `,
      },
    }),
  ] as const
}
