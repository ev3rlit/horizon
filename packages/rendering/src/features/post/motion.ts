import {
  debugView,
  extent,
  f32,
  i32,
  input,
  lever,
  pass,
  read,
  sampler,
  texture,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { temporalMotion, temporalReprojection, temporalSlots } from '../common/temporal'

/** Shown pixels along the edge of a tile. */
const tile = 32

/** Smears what moves while the shutter is open, for things as well as for the camera. */
export const motionBlur = defineFeature({
  id: 'motionBlur',
  category: 'post',
  description: 'Blurs along the movement on screen while the shutter is open.',
  parameters: {
    shutterAngle: parameter.number(
      0,
      'Part of a frame for which the shutter is open; film uses 180. 0 takes the shutter time of the camera, whose blur does not depend on the frame rate.',
      { minimum: 0, maximum: 720, unit: 'deg' },
    ),
    longest: parameter.number(
      0.1,
      'Length at which the blur stops growing, as a share of the height of the picture.',
      { minimum: 0.005, maximum: 0.4 },
    ),
    samples: parameter.integer(16, 'Samples along the movement. More make long blur smoother.', {
      minimum: 4,
      maximum: 64,
    }),
  },
  build: ({ shutterAngle, longest, samples }) => [
    ...temporalSlots,
    temporalReprojection,
    temporalMotion,
    texture('motionBlur.velocity', {
      format: 'rgba16float',
      size: extent.output(),
      description: 'Movement of each shown pixel while the shutter is open.',
      meaning: 'xy half of the way, pixels, z 1 / distance, 1/m',
    }),
    texture('motionBlur.tiles', {
      format: 'rg16float',
      size: extent.output(1, tile),
      description: 'Longest movement in each tile.',
      meaning: 'half of the way, pixels',
    }),
    texture('motionBlur.reach', {
      format: 'rg16float',
      size: extent.output(1, tile),
      description: 'Longest movement that reaches into each tile.',
      meaning: 'half of the way, pixels',
    }),
    pass.image('motionBlur.velocity', {
      writes: [write('motionBlur.velocity', { as: 'velocity' })],
      uniforms: {
        shutter: f32(input('camera.shutter'), 's'),
        angle: f32(shutterAngle / 360, 'frame'),
        longest: f32(longest),
      },
      program: {
        uses: ['temporal.motion', 'temporal.jitter'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let size = vec2f(u.target_size.xy);
            let uv = (vec2f(id.xy) + 0.5) / size + temporal_jitter();
            let rendered = temporal_extent();
            let moving = temporal_moving(clamp(vec2i(uv * rendered), vec2i(0), vec2i(rendered) - 1));
            var open = u.angle;
            if (open <= 0.0) { open = u.shutter / max(view.delta, 1e-6); }
            // Nothing is known about the movement before a cut.
            if (view.historyValid == 0u || view.delta <= 0.0) { open = 0.0; }
            var way = 0.5 * open * moving.motion * size;
            way *= min(1.0, 0.5 * u.longest * size.y / max(length(way), 1e-6));
            return Out(vec4f(way, moving.near, 0.0));
          }
        `,
      },
    }),
    pass.image('motionBlur.tiles', {
      reads: [read('motionBlur.velocity', { as: 'velocity' })],
      writes: [write('motionBlur.tiles', { as: 'longest' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let last = vec2i(textureDimensions(velocity, 0)) - 1;
          var most = vec2f(0.0);
          var square = 0.0;
          for (var y = 0; y < ${tile}; y++) {
            for (var x = 0; x < ${tile}; x++) {
              let way = textureLoad(velocity, min(vec2i(id.xy) * ${tile} + vec2i(x, y), last), 0).xy;
              if (dot(way, way) > square) { most = way; square = dot(way, way); }
            }
          }
          return Out(vec4f(most, 0.0, 0.0));
        }
      `,
    }),
    pass.image('motionBlur.reach', {
      reads: [read('motionBlur.tiles', { as: 'source' })],
      writes: [write('motionBlur.reach', { as: 'longest' })],
      uniforms: { reach: f32(longest / 2) },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let last = vec2i(u.target_size.xy) - 1;
          let reach = i32(ceil(u.reach * f32(u.target_size.y)));
          var most = vec2f(0.0);
          var square = 0.0;
          for (var y = -reach; y <= reach; y++) {
            for (var x = -reach; x <= reach; x++) {
              let way = textureLoad(source, clamp(vec2i(id.xy) + vec2i(x, y), vec2i(0), last), 0).xy;
              // It matters here only if it comes this far, along both axes.
              let gap = max(abs(vec2f(f32(x), f32(y))) - 1.0, vec2f(0.0)) * ${tile}.0;
              if (dot(way, way) > square && all(abs(way) >= gap)) { most = way; square = dot(way, way); }
            }
          }
          return Out(vec4f(most, 0.0, 0.0));
        }
      `,
    }),
    pass.image('motionBlur.apply', {
      reads: [
        read('scene.resolved', { as: 'source', stage: 'depthOfField' }),
        read('motionBlur.velocity', { as: 'velocity' }),
        read('motionBlur.reach', { as: 'reach' }),
      ],
      writes: [write('scene.resolved', { as: 'color', stage: 'motionBlur' })],
      samplers: { smooth_: sampler() },
      uniforms: { pairs: i32(Math.ceil(samples / 2)) },
      program: smear,
    }),
    lever('motionBlur.samples', {
      description: 'Pairs of samples along the movement. 0 is no blur.',
      controls: { kind: 'uniform', pass: 'motionBlur.apply', name: 'pairs' },
      levels: [0, ...(samples > 8 ? [4] : []), Math.ceil(samples / 2)],
    }),
    debugView('motionBlur.velocity', {
      description: 'Direction of the movement as colour. Full colour is a way of 32 pixels.',
      resource: 'motionBlur.velocity',
      show: 'vec3f(0.5 + value.xy / 32.0, 0.5)',
    }),
    debugView('motionBlur.reach', {
      description: 'Longest movement around each tile, in the same colours.',
      resource: 'motionBlur.reach',
      show: 'vec3f(0.5 + value.xy / 32.0, 0.5)',
    }),
  ],
})

/** Collects along the longest movement around and along the own one in turn (Guertin 2014). Samples
 * come in pairs to both sides, so that what is hidden on one side is made up from the other
 * (Jimenez 2014). With one movement everywhere the result is the plain mean along it. */
const smear = wgsl`
  struct Sample { color: vec3f, reach: f32, front: f32 }
  /** What a place away from the texel adds. reach is how far its movement goes towards the texel. */
  fn sample_at(at: vec2f, own_near: f32, direction: vec2f) -> Sample {
    let size = vec2f(u.target_size.xy);
    let uv = at / size;
    let texel = clamp(vec2i(at), vec2i(0), vec2i(size) - 1);
    let moved = textureLoad(velocity, texel, 0);
    // 1 nearer than the texel, 0 farther, and one half on the same surface.
    let gap = (moved.z - own_near) / max(max(moved.z, own_near), 1e-9);
    return Sample(textureSampleLevel(source, smooth_, uv, 0.0).rgb, abs(dot(moved.xy, direction)),
      saturate(0.5 + 10.0 * gap));
  }
  fn weight_of(s: Sample, away: f32, own_reach: f32) -> f32 {
    let passes = saturate(vec2f(own_reach, s.reach) - away + 1.0);
    return mix(passes.x, passes.y, s.front);
  }
  fn kernel(id: vec3u) -> Out {
    let texel = vec2i(id.xy);
    let color = textureLoad(source, texel, 0).rgb;
    let last = vec2i(textureDimensions(reach, 0)) - 1;
    let longest = textureLoad(reach, min(texel / ${tile}, last), 0).xy;
    if (length(longest) < 0.5 || u.pairs < 1) { return Out(vec4f(color, 1.0)); }
    let own = textureLoad(velocity, texel, 0);
    let place = vec2f(id.xy) + 0.5;
    // Interleaved gradient noise: neighbours together have samples everywhere.
    let shift = fract(52.9829189 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715))));
    var sum = vec4f(0.0);
    for (var i = 0; i < u.pairs; i++) {
      var way = longest;
      if ((i & 1) == 1 && length(own.xy) > 0.5) { way = own.xy; }
      let full = length(way);
      let direction = way / full;
      let away = (f32(i) + shift) / f32(u.pairs) * full;
      let own_reach = abs(dot(own.xy, direction));
      let a = sample_at(place + direction * away, own.z, direction);
      let b = sample_at(place - direction * away, own.z, direction);
      var weight_a = weight_of(a, away, own_reach);
      var weight_b = weight_of(b, away, own_reach);
      // The side that is nearer hides the background. The other side shows what it is like.
      if (a.front > b.front && b.reach > a.reach) { weight_a = weight_b; }
      if (b.front > a.front && a.reach > b.reach) { weight_b = weight_a; }
      sum += vec4f(a.color, 1.0) * weight_a + vec4f(b.color, 1.0) * weight_b;
    }
    sum /= 2.0 * f32(u.pairs);
    return Out(vec4f(sum.rgb + (1.0 - sum.a) * color, 1.0));
  }
`
