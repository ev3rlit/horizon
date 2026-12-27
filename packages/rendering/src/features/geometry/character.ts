import { buffer, input, lifetime, module, pass, read, wgsl, write } from '../../ir/build'
import { extend } from '../../ir/compose'
import { geometry } from './index'

/** Replace geometry() with this composition for worlds prepared by deformWorld.
 * A single module supplies the depth, material and shadow vertex stages. */
export function characterGeometry(
  options: Parameters<typeof geometry>[0] = {},
  path: 'cpu' | 'vertex' | 'auto' = 'auto',
) {
  const split = path === 'vertex'
  const rows = split ? 'vertex_rows' : 'deformation_rows'
  const vertex =
    path === 'cpu'
      ? 'if (channel >= 2u) { return p; } return vec4f(p.xyz, header.w);'
      : wgsl`
          if (abs(header.w) < 2.0) {
            if (channel >= 2u) { return p; }
            return vec4f(p.xyz, header.w);
          }
          let start = u32(abs(header.w)) - 2u;
          let source = ${rows}[start].value;
          let indices = ${rows}[start + 1u].value;
          let weights = ${rows}[start + 2u].value;
          // Low three bits are the morph count. Bit 3 marks authored directions.
          let targets = u32(source.w) & 7u;
          if (channel >= 2u && source.w < 8.0) { return p; }
          var local = source.xyz;
          for (var i = 0u; i < targets; i++) {
            let delta = ${rows}[start + 3u + i].value;
            local += delta.xyz * delta.w;
          }
          var row_x = vec4f(0.0);
          var row_y = vec4f(0.0);
          var row_z = vec4f(0.0);
          for (var i = 0u; i < 4u; i++) {
            if (weights[i] > 0.0) {
              let at = u32(indices[i]);
              row_x += weights[i] * ${rows}[at].value;
              row_y += weights[i] * ${rows}[at + 1u].value;
              row_z += weights[i] * ${rows}[at + 2u].value;
            }
          }
          if (channel == 0u) {
            let q = vec4f(local, 1.0);
            return vec4f(dot(row_x, q), dot(row_y, q), dot(row_z, q), sign(header.w));
          }
          let basis = start + 3u + targets;
          let n = ${rows}[basis].value.xyz;
          let t = ${rows}[basis + 1u].value;
          let x = row_x.xyz;
          let y = row_y.xyz;
          let z = row_z.xyz;
          let side = sign(dot(x, cross(y, z)));
          let normal = normalize(vec3f(dot(cross(y, z), n), dot(cross(z, x), n),
            dot(cross(x, y), n)) * side);
          if (channel == 2u) { return vec4f(normal, 0.0); }
          if (t.w == 0.0) { return p; }
          let v = vec3f(dot(x, t.xyz), dot(y, t.xyz), dot(z, t.xyz));
          return vec4f(normalize(v - normal * dot(v, normal)), side * t.w);
  `

  return extend(
    geometry(options),
    buffer('scene.deformations', {
      struct: 'DeformationEntry',
      fields: { value: 'vec4f' },
      count: input('scene.deformations.capacity'),
      lifetime: lifetime.external('view'),
      usage: ['storage'],
    }),
    ...(split
      ? [
          buffer('scene.vertexOperands', {
            struct: 'VertexOperand',
            fields: { value: 'vec4f' },
            count: input('scene.vertexOperands.capacity'),
            lifetime: lifetime.external('view'),
            usage: ['storage'],
          }),
        ]
      : []),
    pass.host('scene.deformUpload', {
      operation: 'scene.deformUpload',
      writes: [
        write('scene.deformations', { mode: 'modify' }),
        ...(split ? [write('scene.vertexOperands', { mode: 'modify' })] : []),
      ],
    }),
    module('scene.deformationReader.' + path, {
      description: 'View-local accepted positions and optional morph and affine skin operands.',
      fills: 'scene.deform',
      reads: [
        read('scene.deformations', { as: 'deformation_rows' }),
        ...(split ? [read('scene.vertexOperands', { as: 'vertex_rows' })] : []),
      ],
      code: wgsl`
        fn scene_deform(vertex: u32, p: vec4f, channel: u32) -> vec4f {
          let header = deformation_rows[vertex].value;
          if (channel == 1u) { return header; }
          ${vertex}
        }
      `,
    }),
  )
}
