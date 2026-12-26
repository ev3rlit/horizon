import {
  debugView,
  f32,
  lever,
  module,
  pass,
  read,
  slot,
  texture,
  u32,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { blindSlot, patternModule } from './filter'

/** Evaluates the shadows of the sun once per pixel into `lighting.shadow`, and smooths the noise
 * of their samples. Without it, lighting calls `sun.visibility` itself. */
export const shadowMask = defineFeature({
  id: 'shadow.mask',
  category: 'lighting',
  description: 'Shadow of the sun and contact shadow for every pixel.',
  parameters: {
    smooth: parameter.boolean(true, 'Averages 3 x 3 pixels of the same surface to remove noise.'),
  },
  build: ({ smooth }) => {
    const target = smooth ? 'shadow.noisy' : 'lighting.shadow'
    return [
      texture('lighting.shadow', {
        description: 'Light of the sun that solid objects let through, per pixel.',
        format: 'rgba8unorm',
        meaning: 'r visibility of the sun, g visibility over the last few centimetres, 1 lit',
      }),
      slot('shadow.contact', {
        description: 'Share of the sun that small objects next to a point let through.',
        signature: 'fn shadow_contact(texel: vec2i, p: vec3f, n: vec3f) -> f32',
        fallback: 'return 1.0;',
        space: 'world',
      }),
      ...(smooth
        ? [texture('shadow.noisy', { format: 'rgba8unorm', description: 'Before smoothing.' })]
        : []),
      pass.image('shadow.sun', {
        description: 'Asks for the visibility of the sun at every pixel.',
        reads: [read('scene.depth', { as: 'depth' }), read('gbuffer.normal', { as: 'normals' })],
        writes: [write(target, { as: 'shadow' })],
        program: {
          uses: ['frame.facet', 'math.octahedral', 'sun.visibility', 'shadow.contact'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              // The lever may render fewer pixels than the picture has.
              let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
              let texel = vec2i(uv * vec2f(textureDimensions(depth, 0)));
              if (textureLoad(depth, texel, 0) == 0.0) { return Out(vec4f(1.0)); }
              let p = frame_point(texel);
              let shading = octahedral_decode(textureLoad(normals, texel, 0).xy);
              let n = frame_facet(texel, p, shading);
              let sun = sun_visibility(p, n);
              // What the maps already darken needs no ray.
              var contact = 1.0;
              if (sun > 0.0) { contact = shadow_contact(texel, p, n); }
              return Out(vec4f(sun, contact, 1.0, 1.0));
            }
          `,
        },
      }),
      ...(smooth
        ? [
            pass.image('shadow.smooth', {
              description: 'Averages the samples of neighbours on the same surface.',
              reads: [
                read('scene.depth', { as: 'depth' }),
                read('gbuffer.normal', { as: 'normals' }),
                read('shadow.noisy', { as: 'noisy' }),
              ],
              writes: [write('lighting.shadow', { as: 'shadow' })],
              program: {
                uses: ['frame.facet', 'math.octahedral'],
                code: wgsl`
                  fn kernel(id: vec3u) -> Out {
                    let texel = vec2i(id.xy);
                    if (textureLoad(depth, texel, 0) == 0.0) { return Out(vec4f(1.0)); }
                    let size = vec2f(textureDimensions(depth, 0));
                    let few = round(vec2f(textureDimensions(noisy, 0)) * scale_noisy);
                    let p = frame_point(texel);
                    let n = frame_facet(
                      texel, p, octahedral_decode(textureLoad(normals, texel, 0).xy));
                    // Interleaved gradient noise takes nine even steps over any 3 x 3 pixels, so
                    // equal weights cancel it.
                    let tolerance = 2.0 * view.pixelAngle * dot(p, view.forward) * size.y / few.y;
                    let middle = vec2i((vec2f(id.xy) + 0.5) / size * few);
                    var sum = vec4f(0.0);
                    var weights = 0.0;
                    for (var i = 0; i < 9; i++) {
                      let at = middle + vec2i(i % 3, i / 3) - 1;
                      if (any(at < vec2i(0)) || any(at >= vec2i(few))) { continue; }
                      let source = vec2i((vec2f(at) + 0.5) / few * size);
                      if (textureLoad(depth, source, 0) == 0.0) { continue; }
                      let height = abs(dot(n, frame_point(source) - p));
                      // A thin object may have no sample of its own, and then takes any.
                      let weight = saturate(2.0 - height / tolerance) + 1e-4;
                      sum += textureLoad(noisy, at, 0) * weight;
                      weights += weight;
                    }
                    if (weights == 0.0) { return Out(vec4f(1.0)); }
                    return Out(sum / weights);
                  }
                `,
              },
            }),
          ]
        : []),
      ...(smooth
        ? [
            lever('shadow.scale', {
              description: 'Part of the width and height at which the shadow of the sun is sampled.',
              controls: { kind: 'scale', resources: ['shadow.noisy'] },
              levels: [0.5, 0.75, 1],
            }),
          ]
        : []),
      debugView('shadow', {
        description: 'Visibility of the sun: white is lit, black in shadow, red a contact shadow.',
        resource: 'lighting.shadow',
        show: 'vec3f(value.r, vec2f(value.r * value.g))',
      }),
    ]
  },
})

/** Short rays over the depth buffer that find shadows too small for a shadow map. */
export const contactShadows = defineFeature({
  id: 'shadow.contacts',
  category: 'lighting',
  description: 'Shadows of the sun over the last centimetres, traced through the depth buffer.',
  parameters: {
    length: parameter.number(0.3, 'Length of a ray.', { minimum: 0.001, maximum: 10, unit: 'm' }),
    thickness: parameter.number(0.05, 'How deep objects are assumed to be, as depth shows no backs.', {
      minimum: 0.001,
      maximum: 10,
      unit: 'm',
    }),
    steps: parameter.integer(16, 'Places of a ray to compare with the depth.', {
      minimum: 2,
      maximum: 64,
    }),
  },
  build: ({ length, thickness, steps }) => [
    blindSlot,
    patternModule('shadow.contactPattern', 'contact'),
    module('shadow.contactRay', {
      description: 'Marches through the depth buffer towards the sun.',
      fills: 'shadow.contact',
      uses: ['sun.light', 'shadow.contactPattern', 'shadow.blind'],
      reads: [read('scene.depth', { as: 'contact_depth' })],
      uniforms: {
        contact_length: f32(length, 'm'),
        contact_thickness: f32(thickness, 'm'),
        contact_steps: u32(steps),
      },
      code: wgsl`
        fn shadow_contact(texel: vec2i, p: vec3f, n: vec3f) -> f32 {
          let toward = sun_toward();
          if (dot(n, toward) <= 0.0) { return 1.0; }
          let far = dot(p, view.forward);
          let pixel = far * view.pixelAngle;
          let start = p + n * pixel;
          // A ray stays in front of the camera.
          let closing = -dot(toward, view.forward);
          let reach = min(u.contact_length, 0.5 * far / max(closing, 1e-3));
          let a = view.viewProjection * vec4f(start, 1.0);
          let b = view.viewProjection * vec4f(start + toward * reach, 1.0);
          let size = vec2f(textureDimensions(contact_depth, 0));
          let from_place = vec3f((a.xy / a.w * vec2f(0.5, -0.5) + 0.5) * size, a.z / a.w);
          var path = vec3f((b.xy / b.w * vec2f(0.5, -0.5) + 0.5) * size, b.z / b.w) - from_place;
          let pixels = length(path.xy);
          if (pixels < 1.0) { return 1.0; }
          // Steps wider than two pixels would miss what the ray is meant to find.
          let part = min(1.0, 2.0 * f32(u.contact_steps) / pixels);
          path *= part;
          // Depth changes by this much within half a pixel on the surface itself. Against the rest
          // the start is lifted.
          let facing = max(abs(dot(n, normalize(p))), 0.05);
          let tolerance = 0.5 * pixel * sqrt(1.0 - facing * facing) / facing + 1e-4 * far;
          let shift = contact_spin(p) / 6.2831853;
          let blind = shadow_blind(p);
          for (var i = 0u; i < u.contact_steps; i++) {
            let t = (f32(i) + 0.5 + 0.5 * shift) / f32(u.contact_steps);
            // Reversed depth is linear on the screen, so the ray stays straight.
            let at = from_place + path * t;
            let place = vec2i(floor(at.xy));
            if (any(at.xy < vec2f(0.0)) || any(at.xy >= size)) { break; }
            if (all(place == texel)) { continue; }
            let behind = view.near / at.z - view.near / max(textureLoad(contact_depth, place, 0), 1e-9);
            if (behind > tolerance && behind < u.contact_thickness + tolerance) {
              // Depth shows no backs, so a ray may as well pass behind the whole object. That guess
              // is only worth it so near that the map cannot tell.
              let along = t * part;
              if (reach * along * a.w / mix(b.w, a.w, along) >= blind) { break; }
              return smoothstep(0.5, 1.0, t);
            }
          }
          return 1.0;
        }
      `,
    }),
  ],
})
