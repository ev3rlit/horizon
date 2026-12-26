import { module, wgsl } from '../../ir/build'
import type { Module } from '../../ir/types'

/** Directions of cube texels, equal on all devices: face +x, -x, +y, -y, +z, -z, row 0 at the top. */
export const cube: Module = module('lighting.cube', {
  description: 'Turns texels of a cube into directions.',
  code: wgsl`
    fn cube_direction(texel: vec3u, size: f32) -> vec3f {
      let at = (vec2f(texel.xy) + 0.5) / size * 2.0 - 1.0;
      var d = vec3f(-at.x, -at.y, -1.0);
      switch texel.z {
        case 0u: { d = vec3f(1.0, -at.y, -at.x); }
        case 1u: { d = vec3f(-1.0, -at.y, at.x); }
        case 2u: { d = vec3f(at.x, 1.0, at.y); }
        case 3u: { d = vec3f(at.x, -1.0, -at.y); }
        case 4u: { d = vec3f(at.x, -at.y, 1.0); }
        default: {}
      }
      return normalize(d);
    }
    /** Solid angle of a texel, sr. */
    fn cube_angle(texel: vec2u, size: f32) -> f32 {
      let at = (vec2f(texel) + 0.5) / size * 2.0 - 1.0;
      return 4.0 / (size * size * pow(1.0 + dot(at, at), 1.5));
    }
  `,
})
export const harmonics = module('lighting.harmonics', {
  description: 'Real spherical harmonics of bands 0 to 2.',
  code: wgsl`
    fn harmonic(i: u32, d: vec3f) -> f32 {
      switch i {
        case 0u: { return 0.28209479; }
        case 1u: { return 0.48860251 * d.y; }
        case 2u: { return 0.48860251 * d.z; }
        case 3u: { return 0.48860251 * d.x; }
        case 4u: { return 1.09254843 * d.x * d.y; }
        case 5u: { return 1.09254843 * d.y * d.z; }
        case 6u: { return 0.31539157 * (3.0 * d.z * d.z - 1.0); }
        case 7u: { return 1.09254843 * d.x * d.z; }
        default: { return 0.54627422 * (d.x * d.x - d.y * d.y); }
      }
    }
  `,
})

/** Makes `fn projected(i: u32) -> vec4f`: coefficient i of the irradiance around a point from the
 * cube `sharp`, whose first mip is `width` texels wide. */
export const projectCode = (width: number): string => {
  const at = (i: number) => ((i + 0.5) / width) * 2 - 1
  // The angles of so few texels miss the whole sphere by up to half a percent.
  let whole = 0
  for (let y = 0; y < width; y++)
    for (let x = 0; x < width; x++) whole += 24 / (width ** 2 * (1 + at(x) ** 2 + at(y) ** 2) ** 1.5)
  return wgsl`
  fn projected(index: u32) -> vec4f {
    var sum = vec4f(0.0);
    for (var i = 0u; i < ${6 * width * width}u; i++) {
      let texel = vec3u(i % ${width}u, (i / ${width}u) % ${width}u, i / ${width * width}u);
      let d = cube_direction(texel, ${width}.0);
      sum += textureSampleLevel(sharp, smooth_, d, 0.0)
        * (harmonic(index, d) * cube_angle(texel.xy, ${width}.0));
    }
    // Convolution with the cosine lobe scales the bands by pi, 2 pi / 3 and pi / 4.
    let scale = select(select(0.7853982, 2.0943951, index < 4u), 3.1415927, index == 0u);
    return sum * (scale * ${(4 * Math.PI) / whole});
  }
`
}

type Blur = Readonly<{ samples: number; face: number; last: number }>
/** `fn blurred(n: vec3f, alpha: f32) -> vec4f`: what a surface with this alpha reflects from the
 * cube. The alpha is an argument, so that the passes for all roughnesses share one shader. */
export const blurCode = ({ samples, face, last }: Blur) => wgsl`
  fn blurred(n: vec3f, alpha: f32) -> vec4f {
    if (alpha == 0.0) { return textureSampleLevel(sharp, smooth_, n, 0.0); }
    var sum = vec4f(0.0);
    var weights = 0.0;
    for (var i = 0u; i < ${samples}u; i++) {
      let h = sampling_ggx(sampling_point(i, ${samples}u), alpha);
      let l = vec3f(2.0 * h.z * h.x, 2.0 * h.z * h.y, 2.0 * h.z * h.z - 1.0);
      if (l.z <= 0.0) { continue; }
      // Krivanek and Colbert 2008: each ray stands for a solid angle and reads the mip whose
      // texels are as large, so that few rays do not leave a pattern.
      let a = h.z * alpha;
      let k = alpha / (dot(h.xy, h.xy) + a * a);
      let angle = 4.0 * 3.14159265 / (${samples}.0 * k * k);
      let level = 0.5 * log2(angle / ${((4 * Math.PI) / (6 * face * face)).toExponential(6)}) + 1.0;
      sum += textureSampleLevel(
        sharp, smooth_, sampling_around(n, l), clamp(level, 0.0, ${last}.0)) * l.z;
      weights += l.z;
    }
    return sum / weights;
  }
`
/** Averages the mip `finer` of a cube into the next one. */
export const reduceCode = wgsl`
  fn kernel(id: vec3u) -> Out {
    // The centre is a corner of four finer texels, so the filter averages them.
    return Out(textureSampleLevel(finer, smooth_, cube_direction(id, f32(u.target_size.x)), 0.0));
  }
`
