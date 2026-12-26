/** An example of a feature from outside of the package: parameters, a pass at its own resolution, a
 * pass that joins the standard frame, and a lever. The scene swaps it in for another feature. */
import {
  defineFeature,
  extent,
  f32,
  lever,
  parameter,
  pass,
  read,
  render,
  texture,
  vec3f,
  wgsl,
  write,
} from '../../src/index'
import base, { document as whole } from './foundation.scene'

export const groundFog = defineFeature({
  id: 'groundFog',
  category: 'volume',
  description: 'Fog that thins out with height, at a part of the render resolution.',
  parameters: {
    density: parameter.number(0.05, 'Extinction at height 0, 1/m.', { minimum: 0, maximum: 10 }),
    falloff: parameter.number(0.8, 'How fast it thins out upwards, 1/m.', {
      minimum: 0.001,
      maximum: 10,
    }),
    divisor: parameter.integer(2, 'Render resolution divided by this.', { minimum: 1, maximum: 8 }),
  },
  build: ({ density, falloff, divisor }) => [
    texture('groundFog.low', { format: 'rgba16float', size: extent.render(1, divisor) }),
    pass.image('groundFog.march', {
      reads: [read('scene.depth', { as: 'depth' })],
      writes: [write('groundFog.low', { as: 'fog' })],
      uniforms: {
        density: f32(density, '1/m'),
        falloff: f32(falloff, '1/m'),
        color: vec3f([3000, 3400, 4000], 'cd/m^2'),
      },
      program: {
        uses: ['frame.position'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
            let d = textureLoad(depth, vec2i(uv * vec2f(textureDimensions(depth, 0))), 0);
            if (d == 0.0) { return Out(vec4f(0.0, 0.0, 0.0, 1.0)); }
            // Positions are relative to the camera, which keeps them exact far from the origin.
            let path = frame_position(uv, d);
            let height = f32(view.cell.y) * 1024.0 + view.origin.y;
            let k = u.falloff * path.y;
            let along = select((1.0 - exp(-k)) / k, 1.0, abs(k) < 1e-4);
            let depth_of_fog = u.density * exp(-u.falloff * height) * along * length(path);
            let through = exp(-depth_of_fog);
            return Out(vec4f(u.color * (1.0 - through), through));
          }
        `,
      },
    }),
    pass.image('groundFog.apply', {
      reads: [read('groundFog.low', { as: 'low' })],
      writes: [
        write('scene.color', { as: 'color', stage: 'volume', mode: 'modify', blend: 'premultiplied' }),
      ],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
          let size = vec2f(textureDimensions(low, 0)) * scale_low;
          let fog = textureLoad(low, vec2i(uv * size), 0);
          return Out(vec4f(fog.rgb, 1.0 - fog.a));
        }
      `,
    }),
    lever('groundFog.scale', {
      description: 'Share of its resolution that the fog renders.',
      controls: { kind: 'scale', resources: ['groundFog.low'] },
      levels: [0.5, 1],
    }),
  ],
})
export default {
  ...base,
  document: render.define('fog', whole, render.remove('test.haze'), groundFog({ density: 0.1 })),
}
