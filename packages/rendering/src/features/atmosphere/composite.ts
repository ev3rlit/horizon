import { f32, input, pass, read, vec3f, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Draws the clear sky with the disc of the sun where nothing is, and puts air and fog in front of
 * everything opaque. It takes the place of `skyBackground` wherever clouds are drawn by
 * `cloudView`, which come on top. It needs `lightingSlots` and `skySlots`. */
export const skyComposite = defineFeature({
  id: 'sky.composite',
  category: 'sky',
  description: 'Shows the sky behind the scene, and the air and the fog in front of it.',
  parameters: {
    sun: parameter.boolean(true, 'Whether the disc of the sun is drawn.'),
    limb: parameter.vector(
      [0.397, 0.503, 0.652],
      'How much darker the edge of the disc is, as powers of the cosine at the surface of the star.',
      { minimum: 0, maximum: 4 },
    ),
  },
  build: ({ sun, limb }) =>
    pass.image('sky.composite', {
      reads: [read('scene.depth', { as: 'depth' })],
      writes: [
        write('scene.color', { as: 'color', stage: 'sky', mode: 'modify', blend: 'premultiplied' }),
      ],
      ...(sun && {
        uniforms: {
          sun_radius: f32(input('sun.angularRadius'), 'rad'),
          // Hestroffer and Magnan 1998 for the sun of the earth.
          sun_limb: vec3f(limb),
        },
      }),
      program: {
        uses: [
          ...['frame.position', 'sky.clear', 'atmosphere.aerial', 'volume.integrated'],
          ...(sun ? ['sun.light', 'sun.radiance'] : []),
        ],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
            let d = textureLoad(depth, vec2i(id.xy), 0);
            if (d > 0.0) {
              let away = length(frame_position(uv, d));
              let air = atmosphere_aerial(uv, away);
              let fog = volume_integrated(uv, away);
              return Out(vec4f(air.rgb * fog.a + fog.rgb, 1.0 - air.a * fog.a));
            }
            let ray = frame_ray(uv);
            var light = sky_clear(ray);
            ${
              sun
                ? wgsl`
                    // The chord is exact for small angles, where the cosine runs out of digits.
                    let away = 2.0 * asin(min(0.5 * length(ray - sun_toward()), 1.0));
                    let part = saturate((u.sun_radius - away) / view.pixelAngle + 0.5);
                    if (part > 0.0) {
                      let x = min(away / u.sun_radius, 1.0);
                      let darker = pow(vec3f(sqrt(max(1.0 - x * x, 0.0))), u.sun_limb);
                      // Divided by its mean over the disc, so that the light on a surface stays.
                      let limb = darker * (u.sun_limb + 2.0) * 0.5;
                      let disc = 3.14159265 * sun_spread() * sun_spread();
                      light += sun_radiance(vec3f(0.0)) * limb * (part / max(disc, 1e-9));
                    }`
                : ''
            }
            let fog = volume_integrated(uv, 1e9);
            light = light * fog.a + fog.rgb;
            // Scaled as a whole, so that a red sun does not turn white at the end of half floats.
            light *= min(1.0, 65000.0 / max(max(light.r, light.g), max(light.b, 1e-9)));
            return Out(vec4f(light, 1.0));
          }
        `,
      },
    }),
})
