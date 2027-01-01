import { module, wgsl } from '../../../ir/build'
import type { Module } from '../../../ir/types'

export const matterModule: Module = module('field.matter', {
  description: 'A surface while it is being composed: with its relief, which layers need to meet.',
  uses: ['surface.types', 'surface.models', 'surface.normals', 'field.values'],
  code: wgsl`
    struct Matter {
      color: vec3f,
      alpha: f32,
      roughness: f32,
      metallic: f32,
      occlusion: f32,
      emissive: vec3f,
      /** Height from 0 to 1 and what that range measures, m. */
      relief: f32,
      depth: f32,
      /** Of the relief and of normal maps together. */
      slope: Slope,
      model: u32,
      /** Strength of the shading model, and the roughness of a coat. */
      amount: vec2f,
      /** World direction of grooves. */
      grain: vec3f,
      wetness: f32,
      reactive: f32,
    }
    fn matter_of(color: vec3f, roughness: f32, metallic: f32, relief: Field, depth: f32, slope: Slope) -> Matter {
      return Matter(color, 1.0, saturate(roughness), saturate(metallic), 1.0, vec3f(0.0),
        saturate(relief.value), depth, slope_add(slope_of(relief, depth), slope), MODEL_STANDARD,
        vec2f(0.0), vec3f(0.0), 0.0, 0.0);
    }
    fn matter_normal(input: SurfaceInput, m: Matter) -> vec3f {
      return slope_normal(input.normal, m.slope.vector);
    }
    fn matter_grazing(input: SurfaceInput, m: Matter) -> f32 {
      return 1.0 - saturate(-dot(normalize(input.position), matter_normal(input, m)));
    }
    fn matter_relief(m: Matter) -> Field {
      let k = 1.0 / max(m.depth, 1e-6);
      return Field(m.relief, m.slope.vector * k, m.slope.lost * k * k);
    }

    fn matter_displace(m: Matter, amount: Field, gain: f32, amplitude: f32, datum: f32) -> Matter {
      var r = m;
      let original = m.depth * gain;
      r.depth = original + 2.0 * (amplitude + abs(datum));
      let h = original * (m.relief - 0.5) + amplitude * (2.0 * amount.value - 1.0) + datum;
      r.relief = saturate(0.5 + h / max(1e-20, r.depth));
      r.slope = slope_add(slope_scale(m.slope, field_constant(gain)), slope_of(amount, 2.0 * amplitude));
      return r;
    }
    fn matter_paint(m: Matter, color: vec3f) -> Matter {
      var r = m;
      r.color = color;
      return r;
    }
    fn matter_polish(m: Matter, roughness: f32) -> Matter {
      var r = m;
      r.roughness = saturate(roughness);
      return r;
    }
    fn matter_metal(m: Matter, metallic: f32) -> Matter {
      var r = m;
      r.metallic = saturate(metallic);
      return r;
    }
    fn matter_occlude(m: Matter, occlusion: f32) -> Matter {
      var r = m;
      r.occlusion = saturate(occlusion);
      return r;
    }
    fn matter_emit(m: Matter, emissive: vec3f) -> Matter {
      var r = m;
      r.emissive = emissive;
      return r;
    }
    fn matter_cut(m: Matter, alpha: f32) -> Matter {
      var r = m;
      r.alpha = alpha;
      return r;
    }
    fn matter_react(m: Matter, reactive: f32) -> Matter {
      var r = m;
      r.reactive = saturate(reactive);
      return r;
    }
    fn matter_shade(m: Matter, model: u32, amount: f32, second: f32, grain: vec3f) -> Matter {
      var r = m;
      r.model = model;
      r.amount = saturate(vec2f(amount, second));
      r.grain = grain;
      return r;
    }
    fn matter_scale_slope(m: Matter, gain: Field) -> Matter {
      var r = m;
      r.slope = slope_scale(m.slope, gain);
      return r;
    }
    fn matter_detail(input: SurfaceInput, m: Matter, detail: Slope) -> Matter {
      if (all(detail.vector == vec3f(0.0)) && detail.lost == 0.0) { return m; }
      var r = m;
      r.slope = slope_over(input.normal, m.slope, detail);
      return r;
    }

    /** Lays top over below. It fills the low places first. A share of 0 leaves below as it
     * is and a share of 1 shows top alone. */
    fn matter_cover(
      input: SurfaceInput, below: Matter, top: Matter, share: Field,
      softness: f32, follow: f32, rise: f32, pixel: f32,
    ) -> Matter {
      let range = max(below.depth + top.depth, 1e-6);
      // How much stands in the way of the layer here, from 0 to 1.
      let hold = (below.relief * below.depth + (1.0 - top.relief) * top.depth) / range;
      let resist = (below.slope.vector - top.slope.vector) / range;
      let line = share.value * (1.0 + softness) - hold;
      let change = share.gradient * (1.0 + softness) - resist;
      // The border is at least a pixel wide.
      let width = max(softness, length(change) * pixel);
      let t = saturate((line + share.value * (width - softness)) / width);
      let w = t * t * (3.0 - 2.0 * t);
      if (w <= 0.0) { return below; }
      let s = 1.0 - w;

      let followed = Slope(below.slope.vector * follow, below.slope.lost * follow * follow);
      let laid = slope_over(input.normal, followed, top.slope);
      // The layer ends in a slope of its own thickness. What of it is narrower than a pixel only
      // scatters light, or a bright rim one pixel wide would run along every border.
      let edge = change * (6.0 * t * (1.0 - t) / width * rise);
      let shown = softness / width;
      let lip = edge * shown;
      let hidden = min(dot(edge, edge), 1.0) * (1.0 - shown * shown);
      let height = mix(below.relief * below.depth,
        follow * below.relief * below.depth + top.relief * top.depth, w);
      let depth = mix(below.depth, follow * below.depth + top.depth, w);
      // Lobes add up by variance, so roughness blends as the square of GGX alpha would.
      let a = below.roughness * below.roughness;
      let b = top.roughness * top.roughness;

      var r = Matter(
        mix(below.color, top.color, w), mix(below.alpha, top.alpha, w),
        sqrt(sqrt(mix(a * a, b * b, w))), mix(below.metallic, top.metallic, w),
        mix(below.occlusion, top.occlusion, w), mix(below.emissive, top.emissive, w),
        height / max(depth, 1e-6), depth,
        Slope(below.slope.vector * s + laid.vector * w + lip,
          below.slope.lost * s + laid.lost * w + hidden),
        below.model, mix(below.amount, top.amount, w), below.grain,
        mix(below.wetness, top.wetness, w), mix(below.reactive, top.reactive, w));
      if (below.model != top.model) {
        // A pixel has one model. It fades to nothing where the other one takes over.
        r.amount = select(vec2f(below.amount.x * saturate(1.0 - 2.0 * w), below.amount.y),
          vec2f(top.amount.x * saturate(2.0 * w - 1.0), top.amount.y), w >= 0.5);
      }
      if (w >= 0.5) {
        r.model = top.model;
        r.grain = top.grain;
      }
      return r;
    }

    /** Water that first fills the pores and then stands in the low places. */
    fn matter_wet(input: SurfaceInput, m: Matter, amount: f32, porosity: f32, up: vec3f, pixel: f32) -> Matter {
      let soaked = saturate(amount * 2.0);
      // Water keeps light that leaves a pore inside: 0.47 of diffuse light turns back at the
      // border to air (Lekner and Dorf 1988). Dark channels lose more, so the colour deepens.
      let hold = 0.47 * porosity * soaked;
      var r = m;
      r.color = mix(m.color * (1.0 - hold) / (1.0 - hold * m.color), m.color, m.metallic);
      // Lagarde 2013: a wet film smooths what lies under it.
      let smoother = mix(m.roughness, min(m.roughness, 0.35), soaked * mix(0.5, 1.0, porosity));
      let level = saturate(amount * 2.0 - 1.0);
      let soft = max(0.15, length(m.slope.vector) * pixel / max(m.depth, 1e-6));
      let flat = smoothstep(0.7, 0.95, dot(input.normal, up));
      let stands = flat * smoothstep(0.0, 1.0, (level * (1.0 + soft) - m.relief) / soft);
      r.roughness = mix(smoother, 0.04, stands);
      r.slope = Slope(m.slope.vector * (1.0 - stands), m.slope.lost * (1.0 - stands));
      r.occlusion = mix(m.occlusion, 1.0, stands);
      r.wetness = saturate(max(m.wetness, max(soaked * 0.5, stands)));
      return r;
    }

    fn matter_finish(input: SurfaceInput, m: Matter) -> Surface {
      let normal = matter_normal(input, m);
      let alpha = m.roughness * m.roughness;
      // GGX alpha^2 is twice the variance of the slope per axis, which is the mean square of both.
      let widened = sqrt(sqrt(saturate(alpha * alpha + m.slope.lost)));
      var model = m.model;
      var parameter = m.amount.x;
      if (model == MODEL_CLEAR_COAT) { parameter = model_pack_coat(m.amount.x, m.amount.y); }
      if (model == MODEL_ANISOTROPIC) {
        if (m.amount.x < 0.125) {
          model = MODEL_STANDARD;
          parameter = 0.0;
        } else { parameter = model_pack_anisotropy(normal, m.grain, m.amount.x); }
      }
      return Surface(m.color, m.alpha, normal, surface_antialias(widened, normal), m.metallic,
        m.occlusion, m.emissive, model, parameter, m.wetness, m.reactive);
    }
  `,
})
