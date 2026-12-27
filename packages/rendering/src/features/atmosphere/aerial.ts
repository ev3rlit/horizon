import { extent, pass, read, texture, wgsl, write } from '../../ir/build'
import { lightScale, tables } from './air'

const [width, height, layers] = tables.aerial
const block = 4
const uses = ['atmosphere.march', 'atmosphere.aerialMap', 'frame.position', 'cloud.transmittance']

// Feed the same ordered recurrence to the prefix and final passes. Neither
// averages colours nor rounds the three extinction channels to a single alpha.
const integrate = (baking: boolean, resume: boolean) => wgsl`
  for (var i = ${resume ? 'first' : '1.0'}; i <= last; i += 1.0) {
    let w = i / ${baking ? (2 * layers).toFixed(1) : 'f32(2u * u.target_size.z)'};
    let far = w * w * aerial_reach();
    let t = start + mix(near, far, 0.5);
    let there = air_along(planet_eye(), direction, sun_toward(), t);
    let visible = cloud_transmittance(direction * t);
    sum = air_step(sum, there.x, there.y, phases, far - near, visible);
    near = far;
  }
`

/** Seven checkpoints per ray. Block b starts after 8b steps and consumes
 * the remaining 1, 3, 5 or 7. Light is still per lux, before lightScale.
 * Keep distance as well as both vectors in f32 across the pass boundary. */
function prefixes() {
  const size = extent.fixed(width, height * (Math.ceil(layers / block) - 1))
  return [
    texture('atmosphere.partialLight', {
      format: 'rgba32float',
      size,
      description: 'In-scattered light and distance through the last completed interval.',
      meaning: 'rgb per lux, a metres',
    }),
    texture('atmosphere.partialThrough', {
      format: 'rgba32float',
      size,
      description: 'Transmission to the start of the next block of slices.',
      meaning: 'rgb transmittance',
    }),
    pass.image('atmosphere.aerialPrefixes', {
      writes: [
        write('atmosphere.partialLight', { as: 'radiance' }),
        write('atmosphere.partialThrough', { as: 'transmission' }),
      ],
      program: {
        uses,
        code: wgsl`
          fn kernel(id:vec3u) -> Out {
            let at = vec2u(id.x, id.y % ${height}u);
            let direction = frame_ray((vec2f(at)+0.5)/vec2f(${width}.0,${height}.0));
            let start = aerial_start(direction);
            let phases = air_phases(direction);
            var sum = AirLight(vec3f(0.0), vec3f(1.0));
            var near = 0.0;
            let last = f32(1u + id.y / ${height}u) * ${2 * block}.0;
            ${integrate(true, false)}
            return Out(vec4f(sum.light,near),vec4f(sum.through,0.0));
          }
        `,
      },
    }),
  ]
}
const startFromPrefix = wgsl`
  let section = id.z / ${block}u;
  if (section > 0u) {
    let coord = vec2u(id.x, id.y + (section-1u) * ${height}u);
    let prefix = textureLoad(saved_light, coord, 0);
    sum = AirLight(prefix.rgb,textureLoad(saved_through,coord,0).rgb);
    near = prefix.w;
  }
  let first = f32(section * ${2 * block}u + 1u);
`

export function aerialTable(reuse: boolean) {
  return [
    ...(reuse ? prefixes() : []),
    pass.image('atmosphere.aerial', {
      description: 'Adds up the air slice by slice.',
      ...(reuse && {
        reads: [
          read('atmosphere.partialLight', { as: 'saved_light' }),
          read('atmosphere.partialThrough', { as: 'saved_through' }),
        ],
      }),
      writes: [write('atmosphere.aerial', { as: 'light' })],
      program: {
        uses,
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let direction = frame_ray((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy));
            let start = aerial_start(direction);
            let phases = air_phases(direction);
            var sum = AirLight(vec3f(0.0), vec3f(1.0));
            var near = 0.0;
            // Two steps per slice.
            let last = 2.0 * f32(id.z) + 1.0;
            ${reuse ? startFromPrefix : ''}${integrate(false, reuse)}return Out(vec4f(sum.light * ${lightScale}.0, dot(sum.through, vec3f(1.0 / 3.0))));
          }
        `,
      },
    }),
  ]
}
