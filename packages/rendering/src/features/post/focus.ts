import {
  debugView,
  extent,
  f32,
  i32,
  input,
  lever,
  lifetime,
  module,
  pass,
  read,
  sampler,
  slot,
  texture,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { exposureSlot } from '../common/display'
import { temporalModules } from '../common/temporal'

/** Half size texels along the edge of a tile. */
const tile = 16

/** Blurs what is out of focus as a thin lens does. Aperture, distance in focus and angle of view are
 * those of the camera, so a longer lens or a wider aperture blurs more without any change here. */
export const depthOfField = defineFeature({
  id: 'depthOfField',
  category: 'post',
  description: 'Blurs what is nearer or farther than the focus of the camera.',
  parameters: {
    sensorHeight: parameter.number(
      0.024,
      'Height of the film or sensor. With the angle of view it gives the focal length.',
      { minimum: 0.001, maximum: 0.2, unit: 'm' },
    ),
    largest: parameter.number(
      0.03,
      'Radius at which the blur stops growing, as a share of the height of the picture.',
      { minimum: 0.002, maximum: 0.1 },
    ),
    rings: parameter.integer(
      4,
      'Rings of samples; ring i has 8 i. More make large discs smoother, at 1 + 4 rings (rings + 1) samples for each of the two layers.',
      { minimum: 2, maximum: 8 },
    ),
    blades: parameter.choice(
      0,
      [0, 3, 4, 5, 6, 7, 8, 9, 11, 15],
      'Blades of the aperture, which shape the discs. 0 is round.',
    ),
    turn: parameter.number(0, 'How far the aperture is turned.', {
      minimum: 0,
      maximum: 360,
      unit: 'deg',
    }),
  },
  build: ({ sensorHeight, largest, rings, blades, turn }) => {
    const half = { format: 'rgba16float', size: extent.output(1, 2) } as const
    const samplers = { smooth_: sampler() }
    return [
      ...temporalModules,
      exposureSlot,
      slot('lens.aperture', {
        description:
          'Distance from the middle of the aperture to its edge in a direction (a unit vector, x right and y down on screen), as a share of the radius of the f-number. It is the shape of a blurred light behind the focus.',
        signature: 'fn lens_aperture(direction: vec2f) -> f32',
        fallback: blades
          ? wgsl`
              let step = ${((2 * Math.PI) / blades).toFixed(7)};
              let turned = atan2(direction.y, direction.x) + ${((turn * Math.PI) / 180).toFixed(7)};
              let t = turned / step;
              return cos(0.5 * step) / cos((t - floor(t) - 0.5) * step);`
          : 'return 1.0;',
        space: 'screen',
      }),
      module('lens.focus', {
        description: 'Size of the disc that a point becomes on the sensor.',
        uniforms: {
          lens_sensor: f32(sensorHeight, 'm'),
          lens_number: f32(input('camera.aperture')),
          lens_plane: f32(input('camera.focus'), 'm'),
          lens_largest: f32(largest),
        },
        code: wgsl`
          /** Radius of the disc as a share of the height of the picture, below 0 in front of the
           * focus. depth is reversed. Potmesil and Chakravarty 1981. */
          fn lens_blur(depth: f32) -> f32 {
            let focal = 0.5 * u.lens_sensor * view.projection[1][1];
            // Nothing nearer than the focal length can be in focus.
            let plane = max(u.lens_plane, 1.01 * focal);
            let far = focal * focal / (u.lens_number * (plane - focal));
            let radius = 0.5 * far * (1.0 - plane * depth / view.near) / u.lens_sensor;
            return clamp(radius, -u.lens_largest, u.lens_largest);
          }
        `,
      }),
      texture('depthOfField.radius', {
        format: 'rg16float',
        size: extent.output(),
        lifetime: lifetime.history(1),
        description: 'How much each shown pixel is blurred, steady although the depth is not.',
        meaning:
          'x share of the blurred picture, y radius of the nearest surface around as a share of the height, below 0 in front of the focus',
      }),
      texture('depthOfField.half', {
        ...half,
        description: 'The picture at half size.',
        meaning: 'rgb luminance, cd/m^2, a radius of the blur in texels, below 0 in front of the focus',
      }),
      texture('depthOfField.tiles', {
        format: 'rg16float',
        size: extent.output(1, 2 * tile),
        description: 'Largest radii in each tile.',
        meaning: 'x in front of the focus and y behind it, texels at half size',
      }),
      texture('depthOfField.reach', {
        format: 'rg16float',
        size: extent.output(1, 2 * tile),
        description: 'Largest radii that reach into each tile from anywhere.',
        meaning: 'x in front of the focus and y behind it, texels at half size',
      }),
      texture('depthOfField.back', {
        ...half,
        description: 'What is behind the focus, blurred, also where something in front hides it.',
        meaning: 'rgb luminance, cd/m^2, a 1',
      }),
      texture('depthOfField.front', {
        ...half,
        description: 'What is in front of the focus, blurred.',
        meaning: 'rgb luminance times a, cd/m^2, a share that it covers',
      }),
      pass.image('depthOfField.radius', {
        reads: [
          read('scene.depth', { as: 'depth' }),
          read('depthOfField.radius', { as: 'history', previous: 1 }),
        ],
        writes: [write('depthOfField.radius', { as: 'radius' })],
        program: {
          uses: ['lens.focus', 'temporal.jitter', 'temporal.motion', 'temporal.validity'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let size = vec2f(u.target_size.xy);
              let uv = (vec2f(id.xy) + 0.5) / size;
              let rendered = vec2f(textureDimensions(depth, 0)) * scale_depth;
              let last = vec2i(rendered) - 1;
              let texel = clamp(vec2i((uv + temporal_jitter()) * rendered), vec2i(0), last);
              var nearest = 0.0;
              var farthest = 1e9;
              for (var i = 0; i < 9; i++) {
                let found = textureLoad(depth, clamp(texel + vec2i(i % 3, i / 3) - 1, vec2i(0), last), 0);
                nearest = max(nearest, found);
                farthest = min(farthest, found);
              }
              // Pixels on an edge hold a part of the nearer colour, so they count as that surface.
              let own = lens_blur(textureLoad(depth, texel, 0));
              var now = vec2f(smoothstep(0.5, 2.0, abs(own) * size.y), lens_blur(nearest));
              // The samples of the next frame see an edge one texel farther.
              var beside = texel;
              for (var i = 0; i < 9; i++) {
                let other = clamp(texel + (vec2i(i % 3, i / 3) - 1) * 2, vec2i(0), last);
                let found = textureLoad(depth, other, 0);
                if (found > nearest) { nearest = found; beside = other; }
                farthest = min(farthest, found);
              }
              let radii = vec2f(lens_blur(nearest), lens_blur(farthest));
              let shares = smoothstep(vec2f(0.5), vec2f(2.0), abs(radii) * size.y);
              // Between something in front of the focus and something behind it all shares occur.
              let least = select(min(shares.x, shares.y), 0.0, radii.x * radii.y < 0.0);
              let motion = temporal_moving(temporal_nearest(texel)).motion;
              let then = uv - motion;
              // The average is for edges that stand still. One that passes is sharp for one frame only.
              let own_motion = temporal_moving(texel).motion;
              let apart = max(length((motion - own_motion) * size),
                length((temporal_moving(beside).motion - own_motion) * size));
              if (valid_history && temporal_inside(then) > 0.0) {
                let before = textureLoad(history, clamp(vec2i(then * size), vec2i(0), vec2i(size) - 1), 0).xy;
                let allowed = clamp(before, vec2f(least, radii.x), vec2f(max(shares.x, shares.y), radii.y));
                now = mix(allowed, now, mix(0.1, 1.0, saturate(2.0 * apart)));
              }
              return Out(vec4f(now, 0.0, 0.0));
            }
          `,
        },
      }),
      pass.image('depthOfField.half', {
        reads: [
          read('scene.resolved', { as: 'source', stage: 'resolve' }),
          read('depthOfField.radius', { as: 'radius' }),
        ],
        writes: [write('depthOfField.half', { as: 'color' })],
        program: {
          uses: ['exposure.factor'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let last = vec2i(textureDimensions(source, 0)) - 1;
              let exposure = exposure_factor();
              var colors: array<vec3f, 4>;
              var radii: vec4f;
              for (var i = 0; i < 4; i++) {
                let texel = min(vec2i(id.xy) * 2 + vec2i(i & 1, i >> 1), last);
                colors[i] = textureLoad(source, texel, 0).rgb;
                radii[i] = textureLoad(radius, texel, 0).y * f32(u.target_size.y);
              }
              // The nearest decides, and only what is blurred alike goes into the mean, or edges
              // would carry the colour of what is in focus into the blur.
              let least = min(min(radii.x, radii.y), min(radii.z, radii.w));
              var sum = vec4f(0.0);
              for (var i = 0; i < 4; i++) {
                let light = max(colors[i].r, max(colors[i].g, colors[i].b)) * exposure;
                let alike = saturate(1.0 - 0.5 * abs(radii[i] - least)) + 1e-3;
                sum += vec4f(colors[i], 1.0) * alike / (1.0 + light);
              }
              return Out(vec4f(sum.rgb / sum.a, least));
            }
          `,
        },
      }),
      pass.image('depthOfField.tiles', {
        reads: [read('depthOfField.half', { as: 'source' })],
        writes: [write('depthOfField.tiles', { as: 'radii' })],
        program: wgsl`
          fn kernel(id: vec3u) -> Out {
            let last = vec2i(textureDimensions(source, 0)) - 1;
            var most = vec2f(0.0);
            for (var y = 0; y < ${tile}; y++) {
              for (var x = 0; x < ${tile}; x++) {
                let radius = textureLoad(source, min(vec2i(id.xy) * ${tile} + vec2i(x, y), last), 0).a;
                most = max(most, vec2f(-radius, radius));
              }
            }
            return Out(vec4f(most, 0.0, 0.0));
          }
        `,
      }),
      pass.image('depthOfField.reach', {
        reads: [read('depthOfField.tiles', { as: 'source' })],
        writes: [write('depthOfField.reach', { as: 'radii' })],
        uniforms: { largest: f32(largest) },
        program: wgsl`
          fn kernel(id: vec3u) -> Out {
            let last = vec2i(u.target_size.xy) - 1;
            let reach = i32(ceil(u.largest * f32(u.target_size.y)));
            var most = vec2f(0.0);
            for (var y = -reach; y <= reach; y++) {
              for (var x = -reach; x <= reach; x++) {
                let found = textureLoad(source, clamp(vec2i(id.xy) + vec2i(x, y), vec2i(0), last), 0).xy;
                // Whole tiles between here and there are out of reach of small discs.
                let gap = f32(max(max(abs(x), abs(y)) - 1, 0)) * ${tile}.0;
                most = max(most, select(vec2f(0.0), found, found > vec2f(gap)));
              }
            }
            return Out(vec4f(most, 0.0, 0.0));
          }
        `,
      }),
      pass.image('depthOfField.gather', {
        reads: [
          read('depthOfField.half', { as: 'source' }),
          read('depthOfField.reach', { as: 'reach' }),
        ],
        writes: [
          write('depthOfField.back', { as: 'back' }),
          write('depthOfField.front', { as: 'front' }),
        ],
        uniforms: { rings: i32(rings) },
        samplers,
        program: { uses: ['lens.aperture'], code: gather },
      }),
      ...(['back', 'front'] as const)
        .map((layer) => [
          texture(`depthOfField.${layer}Smooth`, {
            ...half,
            description: `depthOfField.${layer} without the gaps between the samples.`,
            meaning: `like depthOfField.${layer}`,
          }),
          pass.image(`depthOfField.${layer}Smooth`, {
            reads: [
              read(`depthOfField.${layer}`, { as: 'source' }),
              read('depthOfField.reach', { as: 'reach' }),
            ],
            writes: [write(`depthOfField.${layer}Smooth`, { as: 'color' })],
            uniforms: { rings: f32(rings) },
            program: { uses: ['exposure.factor'], code: smooth_(layer === 'front' ? 'x' : 'y') },
          }),
        ])
        .flat(),
      pass.image('depthOfField.apply', {
        reads: [
          read('scene.resolved', { as: 'source', stage: 'resolve' }),
          read('depthOfField.radius', { as: 'radius' }),
          read('depthOfField.backSmooth', { as: 'back' }),
          read('depthOfField.frontSmooth', { as: 'front' }),
        ],
        writes: [write('scene.resolved', { as: 'color', stage: 'depthOfField' })],
        uniforms: { strength: f32(1) },
        samplers,
        program: {
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let size = vec2f(u.target_size.xy);
              let uv = (vec2f(id.xy) + 0.5) / size;
              let own = textureLoad(source, vec2i(id.xy), 0).rgb;
              let blurred = textureLoad(radius, vec2i(id.xy), 0).x;
              let far = textureSampleLevel(back, smooth_, uv, 0.0).rgb;
              let near = textureSampleLevel(front, smooth_, uv, 0.0);
              let behind = mix(own, far, blurred);
              let result = behind * (1.0 - near.a) + near.rgb;
              return Out(vec4f(mix(own, result, u.strength), 1.0));
            }
          `,
        },
      }),
      lever('depthOfField.strength', {
        description: 'Share of the blurred picture.',
        controls: { kind: 'uniform', pass: 'depthOfField.apply', name: 'strength' },
        levels: [0, 1],
      }),
      lever('depthOfField.rings', {
        description: 'Rings of samples, which most of the time goes into.',
        controls: { kind: 'uniform', pass: 'depthOfField.gather', name: 'rings' },
        levels: rings > 2 ? [2, rings] : [2],
      }),
      debugView('depthOfField.radius', {
        description:
          'Radius of the blur: blue in front of the focus, orange behind it, black in focus. Full colour is 16 texels at half size.',
        resource: 'depthOfField.half',
        show: 'saturate(value.a / 16.0) * vec3f(1.0, 0.5, 0.1) + saturate(-value.a / 16.0) * vec3f(0.1, 0.4, 1.0)',
      }),
      debugView('depthOfField.front', {
        description: 'Share of each pixel that blurred things in front of the focus cover.',
        resource: 'depthOfField.frontSmooth',
        show: 'vec3f(value.a)',
      }),
    ]
  },
})

/** Collects for each texel the discs of others that cover it, in two layers (Jimenez 2014). What is
 * in front spreads over everything. What is behind spreads only over what is behind as well. */
const gather = wgsl`
  /** 1 while a disc of this radius covers a place at a distance, with an edge of one texel. */
  fn covers(radius: f32, distance: f32) -> f32 {
    return saturate(radius - distance + 0.5);
  }
  fn kernel(id: vec3u) -> Out {
    let size = vec2f(u.target_size.xy);
    let texel = vec2i(id.xy);
    let own = textureLoad(source, texel, 0);
    let last = vec2i(textureDimensions(reach, 0)) - 1;
    let reached = textureLoad(reach, min(texel / ${tile}, last), 0).xy;
    let turn = 6.2831853 * fract(52.9829189 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715))));
    let samples = f32(1 + 4 * u.rings * (u.rings + 1));

    // Behind something in front or in focus, the picture goes on with what is beside it.
    let hidden = own.a < 0.5;
    let wide = select(max(own.a, 0.0), max(reached.x, reached.y), hidden);
    var back = vec4f(own.rgb, 1.0);
    if (hidden) {
      // A disc of a few texels has too few samples to cover its surface, which then has to show
      // itself and not what is behind it.
      back *= 1e-3 + 1e3 * step(0.25, -own.a) * (1.0 - smoothstep(2.0, 4.0, -own.a));
    }
    // A disc spreads its light over its area. The samples stand for equal shares of the largest one.
    let area = reached.x * reached.x / samples;
    var front = vec4f(0.0);
    if (-own.a > 0.5) { front = vec4f(own.rgb, 1.0) * min(area / (own.a * own.a), 1.0); }

    if (wide > 0.5 || reached.x > 0.5) {
      for (var ring = 1; ring <= u.rings; ring++) {
        let count = 8 * ring;
        // Halfway into the ring, so that each sample has an equal area around it.
        let share = f32(ring) / (f32(u.rings) + 0.5);
        for (var i = 0; i < count; i++) {
          let angle = (f32(i) + 0.5 * f32(ring & 1)) / f32(count) * 6.2831853 + turn / f32(count);
          let direction = vec2f(cos(angle), sin(angle));
          if (wide > 0.5) {
            // Seen from the place of the sample, this one is the other way.
            let away = share * wide;
            let uv = (vec2f(id.xy) + 0.5 + direction * away * lens_aperture(-direction)) / size;
            let found = textureSampleLevel(source, smooth_, uv, 0.0);
            // What is farther still stays behind the surface of this texel.
            var weight = covers(min(found.a, own.a), away) * step(0.5, found.a);
            if (hidden) {
              // Any surface behind will do in front of the focus, but the nearest places tell most.
              let behind = select(covers(found.a, away), 1.0 / (1.0 + away * away), own.a < -0.5);
              weight = behind * step(max(own.a, -0.5) + 0.5, found.a);
            }
            back += vec4f(found.rgb, 1.0) * weight;
          }
          if (reached.x > 0.5) {
            // The lens turns the picture of its aperture around in front of the focus.
            let away = share * reached.x;
            let uv = (vec2f(id.xy) + 0.5 + direction * away * lens_aperture(direction)) / size;
            let found = textureSampleLevel(source, smooth_, uv, 0.0);
            if (found.a < -0.5) {
              let radius = -found.a;
              front += vec4f(found.rgb, 1.0) * covers(radius, away) * min(area / (radius * radius), 1.0);
            }
          }
        }
      }
    }
    if (front.a > 1.0) { front /= front.a; }
    return Out(vec4f(back.rgb / back.a, 1.0), front);
  }
`

/** Fills the gaps between the samples of large discs with a small tent. Bright texels count less, or
 * each sample of a light would become a dot. */
const smooth_ = (side: 'x' | 'y') => wgsl`
  fn kernel(id: vec3u) -> Out {
    let texel = vec2i(id.xy);
    let last = vec2i(u.target_size.xy) - 1;
    let own = textureLoad(source, texel, 0);
    let tiles = vec2i(textureDimensions(reach, 0)) - 1;
    let radius = textureLoad(reach, min(texel / ${tile}, tiles), 0).${side};
    // Distance between two samples; below one texel there is no gap.
    let gap = saturate(radius / u.rings - 1.0);
    if (gap <= 0.0) { return Out(own); }
    let exposure = exposure_factor();
    var sum = vec4f(0.0);
    var total = 0.0;
    for (var i = 0; i < 9; i++) {
      let step = vec2i(i % 3, i / 3) - 1;
      let found = textureLoad(source, clamp(texel + step, vec2i(0), last), 0);
      let tent = select(1.0, 0.5 * gap, step.x != 0) * select(1.0, 0.5 * gap, step.y != 0);
      let weight = tent / (1.0 + max(found.r, max(found.g, found.b)) * exposure);
      sum += found * weight;
      total += weight;
    }
    return Out(sum / total);
  }
`
