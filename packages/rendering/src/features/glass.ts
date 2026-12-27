import { lifetime, pass, read, texture, wgsl, write } from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'
import { fault } from '../ir/fault'
import type { Vec3 } from '../scene/types'
import { listOfSelection } from './common/culling'
import { drawInstances } from './geometry/draw'

export type GlassParameters = Readonly<{
  /** Share transmitted through the sheet before interface and volume losses. */
  transmission: number
  /** Metres of material on a ray perpendicular to the sheet. */
  thickness: number
  /** Absorption coefficients by channel, in inverse metres. */
  absorption: Vec3
  /** Refractive index relative to air. */
  ior?: number
}>

/** Packs optical properties for Surface.extra of one transparent, double-sided sheet.
 * The surface's base colour tints the transmitted light. Its alpha remains coverage. */
export function glassParameters({
  transmission,
  thickness,
  absorption,
  ior = 1.5,
}: GlassParameters): readonly number[] {
  const positive = (v: number) => Number.isFinite(Math.fround(v)) && v >= 0
  if (
    !positive(transmission) ||
    transmission > 1 ||
    !positive(thickness) ||
    !positive(ior) ||
    ior < 1 ||
    absorption.length !== 3 ||
    ![...absorption].every(positive)
  )
    throw fault(
      'glassParameters',
      ['glass'],
      'Expected transmission in [0, 1], index at least 1 and finite nonnegative optical distances and coefficients.',
    )
  return Object.freeze([transmission, thickness, ior, 0, ...absorption, 0])
}

const layers = [0, 1, 2, 3]
const list = listOfSelection('geometry.seen')
const depth = (i: number) => 'glass.depth' + i
const owner = (i: number) => 'glass.owner' + i
const light = (i: number) => 'glass.light' + i
const loss = (i: number) => 'glass.loss' + i

// Rasterize again for the nearest fragment strictly behind the previous sheet, stopping
// at opaque depth. The depth attachment being sampled never aliases the current one.
// In inspection mode a tie with another instance wins over deeper fragments and marks
// the high bit. The fifth pass never adds radiance, it only reports rejected fragments.
function peel(i: number, inspect: boolean) {
  const probe = i === layers.length
  return [
    texture(depth(i), { format: 'depth32float', meaning: 'reversed depth of the selected sheet' }),
    ...(inspect
      ? [
          texture(owner(i), {
            format: 'r32uint',
            meaning: 'scene instance index plus one, bit 31 indicates equal depth',
          }),
        ]
      : []),
    ...(probe
      ? []
      : [
          texture(light(i), { format: 'rgba16float', meaning: 'reflected and emitted radiance, cd/m²' }),
          texture(loss(i), {
            format: 'rgba16float',
            meaning: 'fraction lost by channel, zero outside sheets',
          }),
        ]),
    drawInstances('glass.peel' + i, {
      set: 'transparent',
      list,
      depth: { resource: depth(i), compare: 'greater', clear: 0 },
      description: probe
        ? 'Checks the last sheet and detects overflow.'
        : 'Nearest remaining transparent sheet.',
      cut: false,
      fades: true,
      reads: [
        read('scene.depth', { as: 'opaque_depth' }),
        ...(!probe ? [read('scene.surfaces', { as: 'glass_rows' })] : []),
        ...(i ? [read(depth(i - 1), { as: 'last_depth' })] : []),
        ...(i && inspect ? [read(owner(i - 1), { as: 'last_owner' })] : []),
      ],
      uses: probe ? [] : ['environment.radiance'],
      writes: [
        ...(!probe ? [write(light(i)), write(loss(i))] : []),
        ...(inspect ? [write(owner(i))] : []),
      ],
      shade: wgsl`
        let at = vec2i(in.position.xy);
        let z = in.position.z;
        if (z <= textureLoad(opaque_depth, at, 0) || surface.alpha <= 0.0) { discard; }
        ${inspect ? 'var sheet = in.instance + 1u;' : ''}
        ${
          i
            ? wgsl`
          let previous = textureLoad(last_depth, at, 0);
          ${
            inspect
              ? wgsl`
            let prior = textureLoad(last_owner, at, 0).x;
            if ((prior & 0x80000000u) != 0u || z > previous) { discard; }
            if (z == previous) {
              if (sheet == prior) { discard; }
              sheet |= 0x80000000u;
            }`
              : 'if (z >= previous) { discard; }'
          }`
            : ''
        }
        ${
          probe
            ? 'return Out(vec4u(sheet));'
            : wgsl`
          let row = glass_rows[drawn_instances[in.instance].surface];
          let incident = normalize(in.place);
          let cosine = saturate(abs(dot(surface.normal, incident)));
          let eta = max(row.extra0.z, 1.0);
          let k = (eta - 1.0) / (eta + 1.0);
          let f = k * k + (1.0 - k * k) * pow(1.0 - cosine, 5.0);
          let path = max(0.0, row.extra0.y) / max(0.1, cosine);
          let t = (1.0 - f) * saturate(row.extra0.x) * saturate(surface.albedo)
            * exp(-max(row.extra1.xyz, vec3f(0.0)) * path);
          let r = environment_radiance(in.place, reflect(incident, surface.normal), surface.roughness);
          let coverage = saturate(surface.alpha);
          let reflected = coverage * (surface.emissive + f * r);
          return Out(vec4f(clamp(reflected, vec3f(0.0), vec3f(65000.0)), 1.0),
            vec4f(coverage * (1.0 - t), 1.0)${inspect ? ', vec4u(sheet)' : ''});`
        }
      `,
    }),
  ]
}

/** Composes up to four transparent sheets in linear light before resolve. Add it with
 * geometry and lightingSlots to documents using glassParameters. Set inspect to retain
 * glass.inspection for checking visible instance indices, ties and layer overflow. */
export const layeredGlass = defineFeature({
  id: 'glass',
  category: 'lighting',
  description: 'Depth-ordered reflection and absorption by thin transparent sheets.',
  parameters: {
    inspect: parameter.boolean(false, 'Reports coincident sheets and a fifth visible layer.'),
  },
  build: ({ inspect }) => [
    ...layers.map((i) => peel(i, inspect)),
    ...(inspect
      ? [
          peel(layers.length, true),
          texture('glass.inspection', {
            format: 'rgba32uint',
            lifetime: lifetime.frame(),
            meaning:
              'first scene instance index + 1, visible count, 0 valid/1 tie/2 overflow, offending index + 1',
          }),
        ]
      : []),
    pass.image('glass.compose', {
      description: 'Accumulates radiance and remaining throughput from front to back.',
      reads: [
        read('scene.color', { as: 'background' }),
        ...layers.flatMap((i) => [read(light(i)), read(loss(i))]),
        ...(inspect ? [...layers, layers.length].map((i) => read(owner(i))) : []),
      ],
      writes: [
        write('scene.color', { stage: 'glass', as: 'color', mode: 'modify' }),
        ...(inspect ? [write('glass.inspection')] : []),
      ],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let at = vec2i(id.xy);
          var radiance = vec3f(0.0);
          var remaining = vec3f(1.0);
          ${layers
            .map(
              (i) => wgsl`
            radiance += remaining * textureLoad(glassLight${i}, at, 0).rgb;
            remaining *= vec3f(1.0) - textureLoad(glassLoss${i}, at, 0).rgb;`,
            )
            .join('\n')}
          ${
            inspect
              ? wgsl`
            var info = vec4u(textureLoad(glassOwner0, at, 0).x, 0u, 0u, 0u);
            ${[...layers, layers.length]
              .map(
                (i) => wgsl`
              {
                let sheet = textureLoad(glassOwner${i}, at, 0).x;
                if ((sheet & 0x80000000u) != 0u) {
                  info.z = 1u;
                  info.w = sheet & 0x7fffffffu;
                } else if (sheet != 0u) {
                  info.y += 1u;
                  ${i === layers.length ? 'info.z = 2u; info.w = sheet;' : ''}
                }
              }`,
              )
              .join('\n')}`
              : ''
          }
          let color = radiance + remaining * textureLoad(background, at, 0).rgb;
          return Out(vec4f(min(color, vec3f(65000.0)), 1.0)${inspect ? ', info' : ''});
        }
      `,
    }),
  ],
})
