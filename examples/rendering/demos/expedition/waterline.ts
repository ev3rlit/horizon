import { material, module, wgsl } from '@everlight/rendering'
import { groundFog, mediumMarch } from '@everlight/rendering/features'

// Water UVs are coordinates in metres. Its alpha holds proximity to the actual
// river bed and is not transparency. The still level used by wheels remains 0 m.
const current = material('current', {
  sets: ['opaque', 'solid'],
  description: 'Wind waves above a shallow, sediment-laden estuary.',
  modules: [
    module('current.surface', {
      description: 'Analytic wave slopes, footprint filtering and intermittent shoreline foam.',
      uses: ['surface.types', 'surface.standard'],
      fills: 'material.surface',
      code: wgsl`
      fn material_surface(input: SurfaceInput) -> Surface {
        var s = surface_standard(input);
        let time = view.time;
        let place = input.uv;
        let swell = sin(dot(place, vec2f(0.37, 1.74)) - time * 1.41);
        let chop = sin(dot(place, vec2f(1.92, -0.7)) + time * 1.76);
        let cross = sin(dot(place, vec2f(-1.72, 5.8)) - time * 2.86 + 1.3 * swell);
        let curl = sin(dot(place, vec2f(6.13, 4.21)) + time * 3.23 + 1.12 * chop);
        let gust = 0.64 + 0.35 * sin(place.x * 1.12 + place.y * 0.16 - time * 1.22 + chop);
        let capillary = sin(dot(place, vec2f(-4.31, 27.2)) - time * 5.3 + cross * 2.1 + curl * 1.9);
        let glitter = sin(dot(place, vec2f(17.4, 22.31)) + time * 6.2 + 3.0 * cross - 1.3 * curl);
        let fine = 1.0 - smoothstep(0.035,0.31,input.footprint);
        let slope = vec2f(0.054 * chop - 0.03 * cross,0.06 * swell + 0.078 * cross)
          + gust * vec2f(curl * 0.086 + fine * 0.092 * glitter, fine * 0.18 * capillary);
        s.normal = normalize(input.normal + vec3f(slope.x, 0.0, slope.y));
        let grazing = pow(clamp(1.0 - dot(s.normal, normalize(-input.position)),0.0,1.0), 4.0);
        let foam = smoothstep(0.78, 1.12, input.color.a + 0.12 * cross + 0.07 * glitter);
        s.albedo = mix(s.albedo * (0.64 + 0.17 * gust) + vec3f(0.061,0.081,0.093) * grazing,
                       vec3f(0.39,0.46,0.48), foam);
        s.roughness = 0.135 + 0.07 * (1.0 - fine) + 0.43 * foam;
        s.alpha = 1.0;
        s.reactive = 0.26;
        return s;
      }`,
    }),
  ],
})
export const river = [current]
export const riverAndMist = [
  current,
  groundFog({ extinction: 0.003, depth: 3, falloff: 21, follow: 0, albedo: [0.82, 0.87, 0.92] }),
  mediumMarch(),
]
