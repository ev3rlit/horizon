import { material, module, wgsl } from '@everlight/rendering'
import type { Frame, Surface, TextureData } from './spec'

/** Projection in metres, tangent-space normal strength, tint towards the scan. */
const finishes = {
  rock_face: [4.4, 1.12, 0.2],
  mossy_rock: [2.15, 1.05, 0.68],
  rock_ground_02: [2.6, 1.12, 0.55],
  sand_02: [1.86, 0.91, 0.14],
  white_plaster_02: [2.25, 0.74, 0.04],
  concrete_floor: [3.1, 0.8, 0.23],
  wooden_planks: [2.45, 0.76, 0.37],
  rusty_metal: [3.25, 0.75, 0.35],
} as const
type Kind = keyof typeof finishes
const terrain: Record<string, Kind> = {
  stone: 'rock_face',
  granite: 'rock_face',
  moss: 'mossy_rock',
  soil: 'sand_02',
  wood: 'wooden_planks',
  plank: 'wooden_planks',
  steel: 'rusty_metal',
  roof: 'rusty_metal',
  brick: 'white_plaster_02',
}
const recipes: Record<number, Record<string, Kind>> = {
  1: {
    ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => ['basalt' + i, 'rock_face' as const])),
    moss: 'mossy_rock',
    beam: 'wooden_planks',
    salt: 'rock_ground_02',
  },
  4: {
    hill: 'rock_ground_02',
    ridge: 'rock_face',
    chalk: 'white_plaster_02',
    rust: 'rusty_metal',
    root: 'wooden_planks',
  },
  5: {
    moss: 'mossy_rock',
    basalt: 'rock_face',
    desk: 'wooden_planks',
    pod: 'concrete_floor',
    back: 'white_plaster_02',
  },
  6: {
    lime: 'white_plaster_02',
    plaster: 'white_plaster_02',
    carmine: 'white_plaster_02',
    wood: 'wooden_planks',
    ash: 'wooden_planks',
    slate: 'concrete_floor',
    floor: 'concrete_floor',
    concrete: 'concrete_floor',
  },
  7: { road: 'concrete_floor' },
  9: {
    stone: 'rock_face',
    granite: 'rock_face',
    sage: 'rock_ground_02',
    lichen: 'mossy_rock',
    cedar: 'wooden_planks',
  },
  10: { stone: 'rock_face', granite: 'rock_face', plank: 'wooden_planks', cedar: 'wooden_planks' },
  19: { ...terrain, ground: 'rock_ground_02' },
  20: { ...terrain, soil: 'rock_ground_02' },
}
export const hasScans = (id: number) => !!recipes[id]
/** Load only maps referenced by the scene. No requests to external sites during play. */
async function loadMap(name: Kind, slot: string): Promise<TextureData> {
  const filename = name + '_' + slot + '_1k'
  return loadImage(
    new URL(`./scans/${filename}.jpg`, import.meta.url),
    filename,
    slot === 'diff' ? 'color' : 'data',
  )
}

export async function loadImage(
  url: URL,
  filename: string,
  encoding: TextureData['encoding'],
  signal?: AbortSignal,
): Promise<TextureData> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error(filename + ' ' + response.status)
  const image = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
  try {
    const { width, height } = image
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const pixels = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer)
    return { id: filename, width, height, pixels, encoding }
  } finally {
    image.close()
  }
}
// Estimate the scan's mean reflectance and roughness, without renormalising away chroma variation.
function calibration(colour: TextureData, pack: TextureData) {
  let y = 0,
    r = 0,
    count = 0
  for (let j = 0; j < colour.height; j += 7)
    for (let i = 0; i < colour.width; i += 7) {
      const k = (i + j * colour.width) * 4
      const linear = (v: number) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4)
      y +=
        linear(colour.pixels[k]) * 0.2126 +
        linear(colour.pixels[k + 1]) * 0.7152 +
        linear(colour.pixels[k + 2]) * 0.0722
      r += pack.pixels[k + 1] / 255
      count++
    }
  return [1 / Math.max(0.014, y / count), 1 / Math.max(0.15, r / count)]
}
export async function loadScans(id: number, enabled = true) {
  const recipe = recipes[id]
  if (!recipe || !enabled) return (frame: Frame) => frame
  const kinds = [...new Set(Object.values(recipe))]
  const maps = await Promise.all(
    kinds.map(async (kind) => {
      const [color, normal, arm] = await Promise.all(
        ['diff', 'nor_gl', 'arm'].map((slot) => loadMap(kind, slot)),
      )
      return { kind, t: [color, normal, arm], gain: calibration(color, arm) }
    }),
  )
  const cache = new WeakMap<Surface, Surface>()
  const textures = maps.flatMap((m) => m.t)
  function surface(s: Surface): Surface {
    const hit = cache.get(s)
    if (hit) return hit
    const swatch = id === 5 && s.id === 'sample' && s.program === 'standard' && (s.extra?.[0] ?? 0) >= 2
    const kind = recipe[swatch ? (s.extra![0] === 2 ? 'moss' : 'basalt') : s.id]
    if (!kind || s.program !== 'standard' || (s.textures && !swatch)) return s
    const { t, gain } = maps.find((m) => m.kind === kind)!
    const [length, strength, chroma] = finishes[kind]
    const result: Surface = {
      ...s,
      program: 'mineral',
      textures: {
        baseColor: t[0].id,
        normal: t[1].id,
        metallicRoughness: t[2].id,
        ...(swatch ? { occlusion: 'coat' } : {}),
      },
      extra: [
        (swatch ? 2.8 : 1) / length,
        strength * (swatch ? s.extra![1] : 1),
        chroma,
        gain[0],
        gain[1],
        Number(['sand_02', 'mossy_rock', 'rock_ground_02', 'rock_face'].includes(kind)),
        swatch ? -1 : Number(s.id === 'soil' && id === 19),
        Number(id === 6),
      ],
    }
    cache.set(s, result)
    return result
  }
  return (frame: Frame): Frame => ({
    ...frame,
    scans: true,
    surfaces: frame.surfaces.map(surface),
    textures: [...(frame.textures ?? []), ...textures],
  })
}

export const scanned = material('mineral', {
  sets: ['opaque', 'solid'],
  description: 'Scanned colour, AO, roughness and normal detail projected in metres.',
  modules: [
    module('mineral.surface', {
      uses: ['surface.types', 'surface.standard', 'scene.surfaceTextures', 'surface.normals'],
      fills: 'material.surface',
      description:
        'Blend the projected slopes in the geometric tangent plane. Keep the normal variance in the specular lobe.',
      code: wgsl`
  struct MineralLayer { colour: vec3f, slope: vec3f, arm: vec3f }
  fn mineral_sample(layers:vec3i,q:vec2f,x:vec2f,y:vec2f) -> MineralLayer {
    let c = scene_color_texture(layers.x,q,x,y,vec4f(1.0));
    let b = scene_data_texture(layers.y,q,x,y,vec4f(0.5,0.5,1.0,1.0));
    let a = scene_data_texture(layers.z,q,x,y,vec4f(1.0));
    return MineralLayer(c.rgb,b.xyz*2.0-1.0,a.rgb);
  }
  fn material_surface(input:SurfaceInput) -> Surface {
    var s=surface_standard(input);
    let row=surface_table[input.surface];
    let settings=row.extra0;
    let p=vec3f(view.cell)*1024.0+(view.origin+input.position);
    let q=p*settings.x;
    let dx=dpdx(q);
    let dy=dpdy(q);
    let n=input.normal;
    let w2=n*n;
    let w8=w2*w2*w2*w2;
    let w=w8/dot(w8,vec3f(1.0));
    let layers=row.textures.xyz;
    let a=mineral_sample(layers,vec2f(q.z,-q.y),vec2f(dx.z,-dx.y),vec2f(dy.z,-dy.y));
    let b=mineral_sample(layers,q.xz,dx.xz,dy.xz);
    let c=mineral_sample(layers,vec2f(q.x,-q.y),vec2f(dx.x,-dx.y),vec2f(dy.x,-dy.y));
    let slopes=vec3f(0.0,a.slope.y,a.slope.x)*w.x+vec3f(b.slope.x,0.0,-b.slope.y)*w.y+vec3f(c.slope.x,c.slope.y,0.0)*w.z;
    let variance=dot(w,vec3f(length(a.slope),length(b.slope),length(c.slope)));
    let arm=a.arm*w.x+b.arm*w.y+c.arm*w.z;
    let tint=a.colour*w.x+b.colour*w.y+c.colour*w.z;
    let broad=scene_color_texture(layers.x,vec2f(dot(q,vec3f(.174,.038,.095)),dot(q,vec3f(-.095,.182,.174))),dx.xz*.22,dy.xz*.22,vec4f(1.0)).rgb;
    let gain=dot(broad,vec3f(.2126,.7152,.0722))*settings.w;
    let macroLevel=mix(1.0,clamp(gain,.38,1.82),row.extra1.y*.56);
    let mono=dot(tint,vec3f(.2126,.7152,.0722));
    let detail=mix(vec3f(mono),tint,settings.z)*settings.w;
    let mask=scene_data_texture(row.textures.w,input.uv,input.dx,input.dy,vec4f(1.0)).g;
    let wet=select(row.extra1.z*(1.0-smoothstep(0.06,1.1,p.y+gain*.15)),1.0-mask,row.extra1.z<0.0);
    s.albedo=min(vec3f(.92),row.baseColor.rgb*input.color.rgb*detail*macroLevel*(1.0-.42*wet));
    s.occlusion=arm.r*mix(1.0,input.color.a,row.extra1.w);
    let scale=settings.y*(1.0-.32*wet);
    s.normal=normalize(n+(slopes-n*dot(n,slopes))*scale);
    let rough=clamp(row.roughness*mix(1.0,arm.g*row.extra1.x,.84)-wet*.35,.14,.99);
    s.roughness=surface_toksvig(rough,clamp(variance,0.0,1.0),scale);
    s.metallic=row.metallic;
    return s;
  }
 `,
    }),
  ],
})
