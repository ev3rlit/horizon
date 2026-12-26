import { f32, module, read, wgsl } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Lets water mirror what the picture shows of the scene, by following rays through its depth
 * (McGuire and Mara 2014). Fills `water.mirror`. Where a ray leaves the picture the surroundings
 * take over. Needs `waterShading`. */
export const waterMirror = defineFeature({
  id: 'water.mirror',
  category: 'water',
  description: 'Reflections in water of what is on the screen.',
  parameters: {
    steps: parameter.integer(40, 'Steps along a ray.', { minimum: 4, maximum: 256 }),
    roughest: parameter.number(
      0.55,
      'Perceptual roughness from which on nothing of the picture can be told in the water.',
      { minimum: 0.01, maximum: 1 },
    ),
  },
  build: ({ steps, roughest }) => [
    module('water.screenMirror', {
      description: 'Follows a ray over the screen.',
      fills: 'water.mirror',
      uses: ['atmosphere.aerial', 'volume.integrated'],
      reads: [read('scene.depth', { as: 'mirror_depth' }), read('water.bed', { as: 'mirror_scene' })],
      uniforms: { mirror_roughest: f32(roughest) },
      code: wgsl`
        fn water_mirror(p: vec3f, direction: vec3f, roughness: f32) -> vec4f {
          let dim = 1.0 - smoothstep(0.6, 1.0, roughness / u.mirror_roughest);
          let start = view.viewProjection * vec4f(p, 1.0);
          let way = view.viewProjection * vec4f(direction, 0.0);
          if (dim <= 0.0 || start.w <= view.near) { return vec4f(0.0); }
          let size = vec2f(textureDimensions(mirror_depth, 0)) * scale_mirror_depth;
          let last = vec2i(size) - 1;
          // Where the ray ends on the screen: at the horizon, at an edge, or beside the camera.
          var from_ = start.xy / start.w;
          var far = way.xy / max(way.w, 1e-6);
          if (way.w <= 1e-4) {
            let t = (start.w - view.near) / max(-way.w, 1e-6);
            let q = start + way * min(t * 0.999, 1e5);
            far = q.xy / q.w;
          }
          let run = far - from_;
          var most = 1.0;
          for (var axis = 0; axis < 2; axis++) {
            if (abs(run[axis]) > 1e-6) {
              most = min(most, (sign(run[axis]) - from_[axis]) / run[axis]);
            }
          }
          let whole = run * most;
          let pixels = length(whole * size * 0.5);
          if (pixels < 1.0) { return vec4f(0.0); }
          // 1 / distance along the view goes along a line on the screen as evenly as the line itself.
          // At a share s of the run, the ray has 1 / w = (1 - s) / start.w + s * end.
          let end = select(0.0, 1.0 / max(start.w + way.w * min((start.w - view.near) / max(-way.w, 1e-6) * 0.999, 1e5), view.near), way.w <= 1e-4);
          var before = 0.0;
          for (var i = 1; i <= ${steps}; i++) {
            let x = f32(i) / ${steps}.0;
            // Short steps first, where contact shows.
            let s = most * mix(x * x, x, saturate(1.0 - pixels / ${steps * 4}.0));
            let at = from_ + run * s;
            let near = mix(1.0 / start.w, end, s);
            let texel = clamp(vec2i(vec2f(at.x * 0.5 + 0.5, 0.5 - at.y * 0.5) * size), vec2i(0), last);
            let scene = textureLoad(mirror_depth, texel, 0) / view.near;
            if (scene > near * 1.0005) {
              // Halve the step in which the ray went behind something.
              var low = before;
              var high = s;
              for (var k = 0; k < 6; k++) {
                let middle = 0.5 * (low + high);
                let place = from_ + run * middle;
                let found = textureLoad(mirror_depth,
                  clamp(vec2i(vec2f(place.x * 0.5 + 0.5, 0.5 - place.y * 0.5) * size), vec2i(0), last), 0) / view.near;
                if (found > mix(1.0 / start.w, end, middle) * 1.0005) { high = middle; }
                else { low = middle; }
              }
              let place = from_ + run * high;
              let uv = vec2f(place.x * 0.5 + 0.5, 0.5 - place.y * 0.5);
              let hit = clamp(vec2i(uv * size), vec2i(0), last);
              let found = textureLoad(mirror_depth, hit, 0) / view.near;
              let ray = mix(1.0 / start.w, end, high);
              // It went behind something thin, or behind the edge of something near. How thick things
              // are is not known, so a step of the ray counts as their thickness.
              let step_ = abs(1.0 / mix(1.0 / start.w, end, low) - 1.0 / max(ray, 1e-9));
              let gap = 1.0 / ray - 1.0 / found;
              if (gap > max(4.0 * step_, 0.06 / found)) { before = s; continue; }
              let border = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
              let sure = dim * smoothstep(0.0, 0.06, border);
              let away = 1.0 / found;
              let air = atmosphere_aerial(uv, away);
              let fog = volume_integrated(uv, away);
              let light = textureLoad(mirror_scene, hit, 0).rgb;
              return vec4f(((light * air.a + air.rgb) * fog.a + fog.rgb) * sure, sure);
            }
            before = s;
          }
          return vec4f(0.0);
        }
      `,
    }),
  ],
})
