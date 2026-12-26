import { module, read, slot, wgsl } from '../../ir/build'
import type { Module, Slot } from '../../ir/types'
import { temporalSlots } from '../common/temporal'

/** The raster sets that materials join and passes draw with `materials: <set>`:
 *
 * - `opaque`: everything that fills the G-buffer. It is the union of the next two.
 * - `solid`: never cut out, so depth and shadow passes need no fragment shader.
 * - `masked`: may be cut out. Every pass that writes depth discards where `alpha < 0.5`.
 * - `emissive`: gives off light, which a pass adds to `scene.color` in the stage `emissive`.
 * - `transparent`: drawn forward after the opaque scene. It is in none of the sets above. */
export const materialSets = ['opaque', 'solid', 'masked', 'emissive', 'transparent'] as const
export type MaterialSet = (typeof materialSets)[number]

/** Numbers of the shading models as the G-buffer stores them. */
export const shadingModel = {
  /** Metallic and roughness. `transmission` is unused and 0. */
  standard: 0,
  /** A thin smooth layer over the surface. `transmission` holds `model_pack_coat`. */
  clearCoat: 1,
  /** Grooves or fibres along a direction. `transmission` holds `model_pack_anisotropy`. */
  anisotropic: 2,
  /** Light scatters inside and leaves nearby. `transmission` is the share of diffuse light that scatters inside. */
  subsurface: 3,
  /** A sheet that lets light through. `transmission` is the share of diffuse light that leaves on the far side. */
  thin: 4,
} as const

export const contractModules: readonly Module[] = [
  module('surface.types', {
    description: 'What a material receives and what it answers.',
    code: wgsl`
      struct SurfaceInput {
        /** World position relative to the camera, m. */
        position: vec3f,
        /** Unit world normal of the mesh, on the side that is seen. */
        normal: vec3f,
        /** Unit world tangent and handedness: the bitangent is cross(normal, tangent.xyz) * tangent.w. */
        tangent: vec4f,
        uv: vec2f,
        /** Linear vertex colour, white when the mesh has none. */
        color: vec4f,
        /** Element of scene.surfaces. */
        surface: u32,
        /** Element of scene.instances. */
        instance: u32,
        front: bool,
        /** Change of uv from one pixel to the next, along x and y of the screen. */
        dx: vec2f,
        dy: vec2f,
        /** Width of a pixel on the surface, m. */
        footprint: f32,
      }
      struct Surface {
        /** Base colour, linear. Metals take their specular colour from it. */
        albedo: vec3f,
        /** Coverage. Masked materials are cut at 0.5; solid ones always return 1. */
        alpha: f32,
        /** Unit world normal. */
        normal: vec3f,
        /** Perceptual roughness: the square root of the alpha of GGX. */
        roughness: f32,
        metallic: f32,
        /** Share of ambient light that reaches the surface. */
        occlusion: f32,
        /** cd/m^2 */
        emissive: vec3f,
        /** One of the MODEL_ constants. */
        model: u32,
        /** The parameter of the shading model. See surface.models. */
        transmission: f32,
        /** Share of the pores that water fills. 1 is under a film of water. */
        wetness: f32,
        /** How little a temporal filter may trust its history here. */
        reactive: f32,
      }
      struct VertexInput {
        /** World position relative to the camera, m. */
        position: vec3f,
        normal: vec3f,
        uv: vec2f,
        /** Linear vertex colour. */
        color: vec4f,
        /** Element of scene.instances. */
        instance: u32,
      }
    `,
  }),
  module('surface.models', {
    description: 'Shading models, and what the transmission of the G-buffer means to each of them.',
    uses: ['gbuffer.codec'],
    code: wgsl`
      const MODEL_CLEAR_COAT: u32 = ${shadingModel.clearCoat}u;
      const MODEL_ANISOTROPIC: u32 = ${shadingModel.anisotropic}u;
      const MODEL_SUBSURFACE: u32 = ${shadingModel.subsurface}u;
      const MODEL_THIN: u32 = ${shadingModel.thin}u;

      /** Weight and perceptual roughness of a clear coat, four bits each. */
      fn model_pack_coat(weight: f32, roughness: f32) -> f32 {
        return (round(saturate(weight) * 15.0) * 16.0 + round(saturate(roughness) * 15.0)) / 255.0;
      }
      /** x weight, y perceptual roughness. */
      fn model_coat(parameter: f32) -> vec2f {
        let bits = u32(parameter * 255.0 + 0.5);
        return vec2f(f32(bits >> 4u), f32(bits & 15u)) / 15.0;
      }

      /** A tangent that belongs to a normal alone. It turns evenly except straight down. */
      fn model_axis(n: vec3f) -> vec3f {
        // Frisvad 2012, with its singularity at n.y = -1.
        let a = 1.0 / max(1.0 + n.y, 1e-4);
        return normalize(vec3f(1.0 - n.x * n.x * a, -n.x, -n.x * n.z * a));
      }
      /** Direction along the grooves (six bits over half a turn) and strength in (0, 1] (two bits). */
      fn model_pack_anisotropy(normal: vec3f, tangent: vec3f, strength: f32) -> f32 {
        let x = model_axis(normal);
        let angle = atan2(dot(tangent, cross(normal, x)), dot(tangent, x)) / 3.14159265;
        let step = u32(round(fract(angle + 1.0) * 64.0)) & 63u;
        let level = u32(max(round(strength * 4.0) - 1.0, 0.0) + 0.5);
        return f32(min(level, 3u) * 64u + step) / 255.0;
      }
      /** xyz unit direction along the grooves, w strength. */
      fn model_anisotropy(normal: vec3f, parameter: f32) -> vec4f {
        let bits = u32(parameter * 255.0 + 0.5);
        let angle = f32(bits & 63u) * (3.14159265 / 64.0);
        let x = model_axis(normal);
        let along = cos(angle) * x + sin(angle) * cross(normal, x);
        return vec4f(along, f32((bits >> 6u) + 1u) * 0.25);
      }
    `,
  }),
  module('surface.input', {
    description: 'Makes the input of a material from what a vertex stage hands on. Fragment stage only.',
    uses: ['surface.types', 'temporal.detail'],
    code: wgsl`
      /** Takes interpolated values as they are. Derivatives are taken here, so call it before
       * any branch that depends on the pixel. */
      fn surface_input(
        position: vec3f,
        normal: vec3f,
        tangent: vec4f,
        uv: vec2f,
        color: vec4f,
        surface: u32,
        instance: u32,
        front: bool,
      ) -> SurfaceInput {
        let detail = temporal_detail();
        let across = max(length(dpdx(position)), length(dpdy(position))) * detail;
        let side = select(-1.0, 1.0, front);
        let n = normalize(normal) * side;
        // Interpolation tilts the tangent out of the surface.
        let along = tangent.xyz - n * dot(n, tangent.xyz);
        let t = along * inverseSqrt(max(dot(along, along), 1e-12));
        return SurfaceInput(
          position, n, vec4f(t, select(-1.0, 1.0, tangent.w >= 0.0) * side), uv, color,
          surface, instance, front, dpdx(uv) * detail, dpdy(uv) * detail, across,
        );
      }
    `,
  }),
  module('surface.gbuffer', {
    description: 'Turns the answer of a material into texels of the G-buffer.',
    uses: ['surface.types', 'gbuffer.codec'],
    code: wgsl`
      /** The value for gbuffer.albedo. */
      fn surface_pack_albedo(surface: Surface) -> vec4f {
        return vec4f(surface.albedo, surface.occlusion);
      }
      /** The value for gbuffer.normal. */
      fn surface_pack_normal(surface: Surface) -> vec4f {
        return gbuffer_pack_normal(surface.normal, surface.roughness, surface.metallic);
      }
      /** The value for gbuffer.material. */
      fn surface_pack_material(surface: Surface) -> vec4f {
        return gbuffer_pack_material(
          surface.model, surface.transmission, surface.wetness, surface.reactive);
      }
    `,
  }),
]

export const contractSlots: readonly Slot[] = [
  ...temporalSlots,
  slot('material.surface', {
    description: 'Everything that lighting needs to know about a point of a surface.',
    uses: ['surface.types', 'surface.standard'],
    signature: 'fn material_surface(input: SurfaceInput) -> Surface',
    fallback: 'return surface_standard(input);',
    space: 'world',
  }),
  slot('material.offset', {
    description:
      'Moves a vertex, for wind and the like. It is called with the time of the previous frame as well, for motion vectors.',
    uses: ['surface.types'],
    signature: 'fn material_offset(input: VertexInput, time: f32) -> vec3f',
    fallback: 'return vec3f(0.0);',
    unit: 'm',
    space: 'world',
  }),
]

/** The surface that a row of scene.surfaces describes: glTF metallic-roughness. */
export const standardModule = module('surface.standard', {
  description: 'Metallic-roughness surface from scene.surfaces and its texture layers.',
  uses: ['surface.types', 'surface.normals', 'scene.surfaceTextures', 'gbuffer.codec'],
  reads: [read('scene.surfaces', { as: 'surface_table' })],
  code: wgsl`
    /** Coverage of a masked surface, sharpened to one pixel around its cutoff, which becomes 0.5. */
    fn surface_mask(alpha: f32, cutoff: f32) -> f32 {
      return alpha - cutoff + 0.5;
    }
    fn surface_standard(input: SurfaceInput) -> Surface {
      let row = surface_table[input.surface];
      let one = vec4f(1.0);
      let base = row.baseColor * input.color
        * scene_color_texture(row.textures.x, input.uv, input.dx, input.dy, one);
      let packed = scene_data_texture(row.textures.z, input.uv, input.dx, input.dy, one);
      let ambient = scene_data_texture(row.textures.w, input.uv, input.dx, input.dy, one).r;
      let glow = scene_color_texture(row.moreTextures.x, input.uv, input.dx, input.dy, one).rgb;
      let bump = scene_data_texture(
        row.textures.y, input.uv, input.dx, input.dy, vec4f(0.5, 0.5, 1.0, 1.0));
      let slope = (bump.xyz * 2.0 - 1.0) * vec3f(row.normalScale, row.normalScale, 1.0);
      // The mip chain shortens normals where they disagree, which tells how rough the texel is.
      let detail = surface_normal(input, slope);
      return Surface(
        base.rgb,
        select(1.0, surface_mask(base.a, row.alphaCutoff), (row.flags & 1u) != 0u),
        detail,
        surface_toksvig(row.roughness * packed.g, length(bump.xyz * 2.0 - 1.0), row.normalScale),
        saturate(row.metallic * packed.b),
        mix(1.0, ambient, row.occlusion),
        row.emissive * glow,
        MODEL_STANDARD,
        0.0,
        0.0,
        0.0,
      );
    }
  `,
})

/** Normal mapping and specular antialiasing, which the standard surface needs. */
export const normalModule = module('surface.normals', {
  description: 'Turns tangent space normals into world normals and unresolved bumps into roughness.',
  uses: ['surface.types'],
  code: wgsl`
    /** World normal of a tangent space vector, which need not have unit length. */
    fn surface_normal(input: SurfaceInput, v: vec3f) -> vec3f {
      let bitangent = cross(input.normal, input.tangent.xyz) * input.tangent.w;
      return normalize(input.tangent.xyz * v.x + bitangent * v.y + input.normal * max(v.z, 1e-3));
    }
    /** Widens roughness by the spread of normals that an averaged one of length size stands for,
     * when their slopes are scaled by strength. */
    fn surface_toksvig(roughness: f32, size: f32, strength: f32) -> f32 {
      // Toksvig 2004: the variance of the slope is (1 - r) / r, and GGX alpha^2 is twice that.
      // Eight bits per channel miss unit length by up to 0.004, which must not count.
      let r = clamp(size + 0.004, 0.3, 1.0);
      let alpha = roughness * roughness;
      return sqrt(sqrt(saturate(alpha * alpha + 2.0 * strength * strength * (1.0 - r) / r)));
    }
    /** Widens roughness by how much the normal changes between pixels. Fragment stage only. */
    fn surface_antialias(roughness: f32, normal: vec3f) -> f32 {
      // Tokuyoshi and Kaplanyan 2021: a pixel filter of sigma 0.5 and a limit of 0.18.
      let x = dpdx(normal);
      let y = dpdy(normal);
      let spread = min(2.0 * 0.25 * (dot(x, x) + dot(y, y)), 0.18);
      let alpha = roughness * roughness;
      return sqrt(sqrt(saturate(alpha * alpha + spread)));
    }
  `,
})
