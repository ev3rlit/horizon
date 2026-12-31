import type { Pixels, Rect } from '../device/types'
import type { RenderView } from '../host/types'
import { lifetime, pass, read, texture, wgsl, write } from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'
import { hitProjection, irradianceCode } from './projection'

const emissionId = 'lighting.layerEmission'
const totalId = 'lighting.layerTotal'
const indirectId = 'lighting.layerIndirect'
const sourceId = 'lighting.layerSource'

/** Copy at an explicit stage, before later writers modify scene.color in place. */
function snapshot(id: string, stage: 'emissive' | 'sky') {
  return pass.image(id, {
    effect: true,
    reads: [read('scene.color', { as: 'linear_color', stage }), read('scene.depth', { as: 'depth' })],
    writes: [write(id, { as: 'measurement' })],
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        let xy=vec2i(id.xy);
        let occupied=textureLoad(depth,xy,0)>0.0;
        return Out(vec4f(textureLoad(linear_color,xy,0).rgb,select(0.0,1.0,occupied)));
      }
    `,
  })
}

function indirect() {
  return pass.image(indirectId, {
    effect: true,
    reads: [
      read('scene.depth', { as: 'depth' }),
      read('lighting.hitAtlas', { as: 'hit_atlas', stage: 'published' }),
      read('lighting.occlusion', { as: 'occlusion', optional: true }),
    ],
    writes: [write(indirectId, { as: 'indirect_support' }), write(sourceId, { as: 'support_source' })],
    program: {
      uses: [
        'frame.position',
        'gbuffer.surface',
        'lighting.surface',
        'lighting.surroundings',
        'lighting.return',
        'lighting.cells',
        'lighting.support',
        'lighting.lookup',
        'environment.probes',
      ],
      code: wgsl`
        fn hit_cell(row: i32,n: vec3f) -> vec3f {
          var hit = vec3f(0.0);
          for(var i=0u; i<9u; i++) {
            let c = textureLoad(hit_atlas, vec2i(i32(i), row), 0);
            hit += c.rgb * (c.a * harmonic(i,n));
          }
          // A truncated SH lobe can go negative. Split the actual nonnegative light
          // delivered by the receiver rather than attributing a negative share to sky.
          return min(max(hit, vec3f(0.0)),cell_irradiance(row,n));
        }
        ${irradianceCode(true)}
        fn kernel(id: vec3u) -> Out {
          let xy=vec2i(id.xy);
          let d=textureLoad(depth,xy,0);
          if(d==0.0){ return Out(vec4f(0.0),vec4f(0.0)); }
          let p=frame_position((vec2f(id.xy)+0.5)/vec2f(u.target_size.xy),d);
          let surface=gbuffer_load(xy);
          let s=shading_surface(surface,-normalize(p));
          var visible=surface.occlusion;
          if(has_occlusion){ visible=min(visible,textureLoad(occlusion,xy,0).a); }
          let front=hit_irradiance(p,s.normal);
          let returned=lighting_return(surface.normal);
          var light=mix(front.value.rgb*front.value.a,returned.rgb*3.14159265,returned.a);
          var normal=s.normal;
          var base=s;
          if(s.model==MODEL_THIN){
            let back=hit_irradiance(p,-s.normal);
            light=mix(light,back.value.rgb*back.value.a,s.transmission);
            base.model=MODEL_STANDARD;
          }
          if(s.model==MODEL_ANISOTROPIC){
            let leaning=cross(cross(s.grooves.xyz,s.view),s.grooves.xyz);
            normal=normalize(mix(s.normal,normalize(leaning+s.normal*1e-3),
              s.grooves.w*0.5*saturate(5.0*s.roughness)));
          }
          if(s.model==MODEL_CLEAR_COAT){ base.model=MODEL_STANDARD; }
          // environment.probes is premultiplied. A known share of one prevents
          // ambient_reflected from filling either lobe with sky again.
          let direction=ambient_direction(normal,s.view,s.roughness);
          let mirror=environment_probes(p,direction,s.roughness);
          let specular=mix(mirror.rgb,returned.rgb,returned.a);
          let around=Surroundings(s.normal,visible,vec4f(light,1.0),vec4f(specular,1.0));
          var color=ambient_reflected(base,p,around);
          if(s.model==MODEL_CLEAR_COAT) {
            let coat=ambient_direction(s.normal,s.view,s.coat.y);
            let reflected=environment_probes(p,coat,s.coat.y);
            color=color*(1.0-s.coat.x)+s.coat.x*reflected.rgb*ambient_occlusion(s.nv,visible,s.coat.y);
          }
          return Out(vec4f(min(color,vec3f(16000.0)),front.value.a),vec4f(front.source,0.0,1.0));
        }
      `,
    },
  })
}

/** Diagnostic only. Compose at frame zero, before the first cell capture, and
 * keep it out of timings. E and total are linear snapshots before post processing.
 * The extra atlas has only surface-returned light, excluding open sky rays. */
export const layers = defineFeature({
  id: 'lighting.layers',
  category: 'lighting',
  description: 'Measure primary linear radiance and indirect transport before display.',
  parameters: {
    hybrid: parameter.boolean(false, 'Track the published hybrid bank. Disable only for direct-only A.'),
  },
  build: ({ hybrid }) => [
    ...[emissionId, totalId, ...(hybrid ? [indirectId] : [])].map((id) =>
      texture(id, { format: 'rgba16float', lifetime: lifetime.frame() }),
    ),
    snapshot(emissionId, 'emissive'),
    snapshot(totalId, 'sky'),
    ...(hybrid
      ? [
          texture(sourceId, {
            format: 'rg16float',
            lifetime: lifetime.frame(),
            meaning:
              'Strongest front diffuse receiver row plus one (0 for no cell) and its unnormalised trilinear weight times visibility.',
          }),
          ...hitProjection(),
          indirect(),
        ]
      : []),
  ],
})

type Capture = Pick<RenderView, 'plan' | 'capture'>
function measured(view: Capture) {
  const { plan } = view
  const policy = plan.document.features.find((f) => f.id === layers.id)
  if (!policy) throw new Error('Attach lighting.layers before capturing a measurement.')
  const hybrid = policy.parameters?.hybrid.value === true
  for (const id of ['geometry.emission', 'lighting.direct', 'lighting.ambient', 'sky.background']) {
    if (!plan.passes.some(({ pass }) => pass.id === id))
      throw new Error('Missing required linear lighting pass ' + id)
  }
  const unsupported = plan.resources.find(({ resource }) =>
    ['lighting.indirect', 'lighting.reflection'].includes(resource.id),
  )
  if (unsupported) throw new Error('Cannot separate supplier ' + unsupported.resource.id)
  const returns = plan.modules.find((m) => m.fills === 'lighting.return')
  if (returns && (!hybrid || returns.id !== 'horizon.return'))
    throw new Error('Cannot separate surface return ' + returns.id)
  for (const [slot, owner] of [
    ['probe.irradiance', 'lighting.diffuse'],
    ['environment.probes', 'lighting.boxes'],
    ['environment.radiance', undefined],
  ] as const) {
    const provider = plan.modules.find((m) => m.fills === slot)
    if (provider?.id !== (hybrid ? owner : undefined))
      throw new Error('Incompatible lighting.layers provider for ' + slot)
  }
  return hybrid
}
function pixels(image: Pixels, reference: Pixels) {
  if (
    image.width <= 0 ||
    image.height <= 0 ||
    image.channels !== 4 ||
    !(image.data instanceof Float32Array) ||
    image.width !== reference.width ||
    image.height !== reference.height ||
    image.data.length !== 4 * image.width * image.height
  )
    throw new Error('Expected matching linear RGBA images.')
  return image.data
}

function occupied(alpha: number) {
  if (alpha !== 0 && alpha !== 1) throw new Error('Invalid surface mask.')
  return alpha === 1
}

function sampleRegion(view: Capture, region?: Rect) {
  if (
    region &&
    (![region.x, region.y, region.width, region.height].every(Number.isSafeInteger) ||
      region.x < 0 ||
      region.y < 0 ||
      region.width < 1 ||
      region.height < 1)
  )
    throw new Error('Expected an integer pixel region with nonnegative origin and positive extent.')
  return async (id: string) => {
    const image = await view.capture(id, region ? { region } : undefined)
    if (region && (image.width !== region.width || image.height !== region.height))
      throw new Error('Capture did not match the requested pixel region.')
    return image
  }
}

/** Use the unmodified input observation's surface mask as the denominator when
 * comparing runs. The row (-1 for no support) and raw weight identify the
 * strongest published front diffuse neighbour in this frame's bank. */
export async function readConfidence(view: Capture, region?: Rect) {
  const hybrid = measured(view)
  const capture = sampleRegion(view, region)
  const [total, hit, source] = await Promise.all([
    capture(totalId),
    hybrid ? capture(indirectId) : undefined,
    hybrid ? capture(sourceId) : undefined,
  ])
  const { width, height } = total
  const t = pixels(total, total),
    i = hit && pixels(hit, total),
    s = source && pixels(source, total)
  const surface = new Uint8Array(width * height)
  const confidence = new Float32Array(width * height)
  const row = new Int8Array(width * height).fill(-1)
  const weight = new Float32Array(width * height)
  for (let p = 0; p < surface.length; p++) {
    surface[p] = occupied(t[p * 4 + 3]) ? 1 : 0
    const support = i?.[p * 4 + 3] ?? 0
    if (!(support >= 0 && support <= 1)) throw new Error('Invalid measured receiver support.')
    const winner = s?.[p * 4] ?? 0
    const w = s?.[p * 4 + 1] ?? 0
    if (
      !Number.isInteger(winner) ||
      winner < 0 ||
      winner > 32 ||
      !(w >= 0 && w <= support) ||
      (winner === 0 && support !== 0)
    )
      throw new Error('Invalid measured source row or weight.')
    if (surface[p] && support > 0) {
      confidence[p] = support
      row[p] = winner - 1
      weight[p] = w
    }
  }
  return { width, height, surface, confidence, row, weight }
}

/** Linear, top-left RGB triplets. Visible sky belongs to E. Direct illumination
 * including the sky is the measured residual total − E − I, not an independent
 * closure test. Only a verified direct-only plan has zero indirect by definition. */
export async function readLayers(view: Capture, region?: Rect) {
  const hybrid = measured(view)
  const capture = sampleRegion(view, region)
  const [whole, raw, hit] = await Promise.all([
    capture(totalId),
    capture(emissionId),
    hybrid ? capture(indirectId) : undefined,
  ])
  const t = pixels(whole, whole),
    e = pixels(raw, whole),
    i = hit && pixels(hit, whole)
  const rgb = () => new Float32Array(whole.width * whole.height * 3)
  const total = rgb(),
    emission = rgb(),
    direct = rgb(),
    indirect = rgb()
  for (let p = 0, q = 0; p < t.length; p += 4) {
    const surface = occupied(t[p + 3])
    if (surface !== occupied(e[p + 3])) throw new Error('Inconsistent first-hit mask.')
    for (let c = 0; c < 3; c++, q++) {
      const luminance = t[p + c]
      const emitted = surface ? e[p + c] : luminance
      const reflected = i?.[p + c] ?? 0
      if (!Number.isFinite(luminance + emitted + reflected))
        throw new Error('Non-finite linear lighting sample.')
      if (Math.min(luminance, emitted, reflected) < 0)
        throw new Error('Negative linear lighting sample.')
      total[q] = luminance
      emission[q] = emitted
      const remainder = Math.max(0, luminance - emitted)
      // Split before either conversion to f32. Subtracting the rounded
      // indirect layer can invent a negative residual at a fully indirect hit.
      const bounce = surface ? Math.min(remainder, reflected) : 0
      indirect[q] = bounce
      direct[q] = remainder - bounce
    }
  }
  return { emission, direct, indirect, total }
}
