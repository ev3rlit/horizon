import { debugView, f32, pass, read, texture, wgsl, write } from '../../ir/build'
import { fail } from '../../ir/fault'
import { defineFeature, parameter } from '../../ir/feature'

/** Estimates sky visibility and an open direction from the opaque depth and normals.
 * Radius and self-occlusion bias are in metres. Only deferred ambient lighting consumes it. */
export const ambientOcclusion = defineFeature({
  id: 'lighting.occlusion',
  category: 'lighting',
  description: 'How much of the surroundings a nearby object hides, and which way is open.',
  parameters: {
    radiusM: parameter.number(0.5, 'World radius of the sampled neighbourhood.', {
      minimum: 0,
      unit: 'm',
    }),
    biasM: parameter.number(0.01, 'Height above the tangent plane below which a neighbour is ignored.', {
      minimum: 0,
      unit: 'm',
    }),
    samples: parameter.integer(12, 'Depth samples on a fixed spiral.', { minimum: 4, maximum: 32 }),
  },
  build: ({ radiusM, biasM, samples }) => {
    if (!Number.isFinite(Math.fround(radiusM)) || Math.fround(radiusM) <= 0)
      fail(
        'parameter',
        ['lighting.occlusion', 'parameters', 'radiusM'],
        'Ambient radius must be positive and representable as f32.',
        { radiusM },
        'validation',
      )
    if (Math.fround(biasM) >= Math.fround(radiusM))
      fail(
        'parameter',
        ['lighting.occlusion', 'parameters', 'biasM'],
        'Ambient bias must be smaller than the radius.',
        { radiusM, biasM },
        'validation',
      )
    return [
      texture('lighting.occlusion', {
        format: 'rgba8unorm',
        description: 'Open direction and ambient visibility at the rendered resolution.',
        meaning: 'rgb world open direction * 0.5 + 0.5, a visibility (1 open)',
      }),
      pass.image('lighting.occlusion', {
        description: 'Accumulates nearby horizons over the surface hemisphere.',
        reads: [read('scene.depth', { as: 'depth' }), read('gbuffer.normal', { as: 'normals' })],
        writes: [write('lighting.occlusion', { as: 'horizon' })],
        uniforms: { radius_m: f32(radiusM, 'm'), bias_m: f32(biasM, 'm') },
        program: {
          uses: ['frame.position', 'math.octahedral'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let pixel = vec2i(id.xy);
              let depth_here = textureLoad(depth, pixel, 0);
              if (depth_here == 0.0) { return Out(vec4f(0.5, 1.0, 0.5, 1.0)); }
              let size = vec2f(u.target_size.xy);
              let center = vec2f(id.xy) + 0.5;
              let p = frame_position(center / size, depth_here);
              let n = octahedral_decode(textureLoad(normals, pixel, 0).xy);
              let radius_px = u.radius_m / (view.pixelAngle * frame_distance(depth_here));
              var blocked = 0.0;
              var bend = vec3f(0.0);
              var count = 0.0;
              // Equal area rings, golden angle. No frame noise, derivatives or out-of-bounds reads.
              for (var i = 0; i < ${samples}; i++) {
                let angle = 2.39996323 * f32(i);
                let r = radius_px * sqrt((f32(i) + 0.5) / ${samples}.0);
                let q = center + round(vec2f(cos(angle), sin(angle)) * r);
                if (any(q < vec2f(0.0)) || any(q >= size)) { continue; }
                let at = vec2i(q);
                let d = textureLoad(depth, at, 0);
                if (d == 0.0) { continue; }
                let delta = frame_position(q / size, d) - p;
                let distance_m = length(delta);
                if (distance_m <= 0.0 || distance_m >= u.radius_m) { continue; }
                let height = dot(n, delta);
                let share = saturate((height - u.bias_m) / distance_m) * (1.0 - distance_m / u.radius_m);
                blocked += share;
                bend -= share * (delta - n * height) / distance_m;
                count += 1.0;
              }
              let scale = 1.0 / max(1.0, count);
              let direction = normalize(n + bend * scale);
              return Out(vec4f(direction * 0.5 + 0.5, saturate(1.0 - blocked * scale)));
            }
          `,
        },
      }),
      debugView('lighting.occlusion', {
        description: 'Nearby ambient visibility. Unoccluded surfaces are white.',
        resource: 'lighting.occlusion',
        show: 'vec3f(value.a)',
      }),
    ]
  },
})
