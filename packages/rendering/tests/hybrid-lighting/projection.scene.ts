/** Deterministic radiance and first-hit inputs to the real projection/receiver passes.
 * The receiver sits at z=2 m. Cases 4 and 5 put an opaque, infinitely thin wall at z=0.5 m.
 * No screen image is downsampled here. The small textures are world-space measurements. */
import { render } from '../../src/index'
import * as features from '../../src/features'
import * as lighting from '../../src/lighting/policy'
import { hitProjection } from '../../src/lighting/projection'
import type { HostContext, RenderScene } from '../../src/host'

export const cases = [
  'sky',
  'axis',
  'open',
  'darkOpen',
  'wall',
  'darkWall',
  'missing',
  'mixed',
  'hdr',
  'coverage',
  'invalid',
  'split',
] as const
const capture = render.feature(
  'fixture.faces',
  {
    category: 'lighting',
    description: 'Six raster layers of known radial depth and incident light.',
  },
  render.texture('lighting.faces', {
    shape: '2d-array',
    format: 'rgba16float',
    size: render.extent.fixed(16, 16, 6),
    lifetime: render.lifetime.persistent('world'),
  }),
  ...Array.from({ length: 6 }, (_, face) =>
    render.pass.raster('fixture.capture' + face, {
      when: render.input('lighting.project'),
      writes: [render.write('lighting.faces', { as: 'color', layer: face })],
      uniforms: { row_id: render.uniform('u32', render.input('lighting.index')) },
      program: {
        uses: ['lighting.cube'],
        code: render.wgsl`
     @fragment fn fragment(in: Screen) -> Out {
       let at = vec2u(in.position.xy);
       let d = cube_direction(vec3u(at,${face}u),16.0);
       let k = u.row_id;
       // Open directions ignore the intentionally bright invalid sky placeholder.
       if (k == 0u) { return Out(vec4f(127.0,127.0,127.0,1.0)); }
       if (k == 1u) {
         let centre = all(at >= vec2u(7u)) && all(at <= vec2u(8u));
         let level = select(0.0,0.25 / cube_angle(at,16.0),centre && ${face}u == 2u);
         return Out(vec4f(vec3f(level),0.75));
       }
       if (k <= 5u) {
         let switched = k == 2u || k == 4u;
         if (k >= 4u && d.z > 0.5/3.0) {
           return Out(vec4f(0.0,0.0,0.0,0.5 / (d.z * 4.0)));
         }
         return Out(vec4f(vec3f(select(0.0,1.0,switched)),0.75));
       }
       if (k == 6u) { return Out(vec4f(32.0,32.0,32.0,-1.0)); }
       if (k == 7u) {
         return Out(vec4f(1.0,1.0,1.0,select(0.125,0.75,at.x % 2u == 0u)));
       }
       if (k == 8u) { return Out(vec4f(64000.0,64000.0,64000.0,0.9)); }
       if (k == 9u) {
         let bin = ${face}u * 16u + (at.y / 4u) * 4u + at.x / 4u;
         let rank = (at.y % 4u)*4u + at.x % 4u;
         let n = (bin*7u + ${face}u) % 17u;
         return Out(vec4f(1.0,1.0,1.0,select(-1.0,0.75,rank < n)));
       }
       if (k == 11u) {
         // Equal solid angles. Upper hemisphere sees the sky, lower sees a
         // surface of known radiance. Contaminating the sky RGB tests masking.
         if (d.y > 0.0) { return Out(vec4f(127.0,127.0,127.0,1.0)); }
         return Out(vec4f(3.0,1.0,2.0,0.75));
       }
       return Out(vec4f(0.0,0.0,0.0,1.5));
     }
   `,
      },
    }),
  ),
  ...hitProjection(),
  render.texture('fixture.result', {
    format: 'rgba32float',
    size: render.extent.fixed(96, cases.length),
    lifetime: render.lifetime.frame(),
  }),
  render.pass.image('fixture.read', {
    writes: [render.write('fixture.result', { as: 'lit' })],
    effect: true,
    program: {
      uses: ['lighting.lookup', 'lighting.cube', 'lighting.support'],
      code: render.wgsl`
     fn kernel(id: vec3u) -> Out {
       let row = i32(id.y);
       let local = id.x % 16u;
       let d = cube_direction(vec3u(local % 4u,local / 4u,id.x / 16u),4.0);
       let ray = vec3f(0.0,0.0,2.0);
       if (row == 9) {
         return Out(vec4f(lighting_support(row, 2.0*d,4.0)));
       }
       var n = vec3f(0.0,1.0,0.0);
       if (id.x == 1u) { n = vec3f(1.0,0.0,0.0); }
       if (id.x == 2u) { n = vec3f(0.0,-1.0,0.0); }
       // Column 3 stays a fixed distance control in both renders. All measured
       // receivers use the generic provider selected by the scene declaration.
       var support=lighting_support(row,ray,4.0);
       if (id.x == 3u) { support=cell_visibility(row,ray,4.0,false); }
       return Out(vec4f(cell_irradiance(row,n),support));
     }
   `,
    },
  }),
)

const row = (context: HostContext) => Math.round(context.time * 60)
export default {
  document: render.define(
    'fixture.projection',
    features.lightingSlots({ sky: [1, 2, 4] }),
    lighting.projection(),
    lighting.volume(),
    lighting.visibility(),
    capture,
  ),
  size: [1920, 1080],
  world: {
    id: 'room',
    revision: 0,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
  modules: [
    {
      id: 'fixture',
      inputs: {
        'lighting.empty': () => 0,
        'lighting.project': (context) => Number(row(context) < cases.length),
        'lighting.row': (context) => [0, row(context), 105, 1],
        'lighting.index': row,
      },
    },
  ],
} satisfies RenderScene
