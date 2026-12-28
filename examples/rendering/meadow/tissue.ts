import { sequence } from './planting'
import { wgsl } from '@everlight/rendering'

// Eight species of grass in 64 × 1024 strips, then four 256 × 512 tree
// leaves. Channels store reflectance, senescence, signed transverse relief
// and transmission. Alpha is a material channel, not a cutout mask.
export const tissueSide = 1024
export const tissueLevels = 7
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => x * x * (3 - 2 * x)
const channel = (x: number) => Math.round(255 * clamp(x))
const vein = (t: number) => {
  const d = Math.abs(t - Math.round(t))
  return smooth(clamp(1 - 10 * d))
}
export function leafTissue(seed: number) {
  const random = sequence(seed ^ 0x55eac1f)
  const grid = Float32Array.from({ length: 65536 }, random)
  function noise(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y)
    const u = smooth(x - i),
      v = smooth(y - j)
    const a = i & 255,
      b = (i + 1) & 255,
      c = (j & 255) * 256,
      d = ((j + 1) & 255) * 256
    return (
      (grid[a + c] * (1 - u) + grid[b + c] * u) * (1 - v) + (grid[a + d] * (1 - u) + grid[b + d] * u) * v
    )
  }
  const base = new Uint8Array(tissueSide * tissueSide * 4)
  const levels = [base]
  for (let k = 0; k < 12; k++) {
    const broad = k >= 8
    const w = broad ? 256 : 64,
      h = broad ? 512 : 1024
    const left = broad ? 512 + ((k - 8) & 1) * w : k * w,
      top = broad ? ((k - 8) >> 1) * h : 0
    const rate = broad ? 6 + random() * 5 : 6 + random() * 6
    const age = random() * 0.18
    const origin = k * 19.33
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h
      const spine = (noise(origin, v * 4.2) - 0.5) * 0.028
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w
        const offset = u - 0.5 - spine
        const edge = Math.abs(offset) * 2
        const slit = 1 - smooth(clamp(edge * (broad ? 34 : 15)))
        const ridge = smooth(clamp((edge - 0.93) * 15))
        const grain = random() - 0.5
        const tissue = noise(origin + u * 5, v * 13)
        const dry = noise(origin + u * (broad ? 19 : 9), v * (broad ? 22 : 41))
        const specks = noise(origin * 2 + u * (broad ? 57 : 21), v * (broad ? 85 : 127))
        let lines, fibres, slope
        if (broad) {
          const fork = v - 0.18 * edge + 0.081 * edge * edge + 0.052 * offset + 0.028 * tissue
          const secondary = fork * rate
          const cross = vein(secondary * 4 + u * 2.3 + 0.5 * dry)
          lines = (vein(secondary) + 0.27 * cross) * (1 - 0.72 * edge)
          fibres = 0.22 * Math.sin(secondary * 6.283) + specks - 0.5
          slope = Math.sin(secondary * 6.283) * 0.13 + 0.11 * cross + 0.055 * grain
        } else {
          const flute = u * rate + spine + 0.072 * tissue + origin
          const vascular = noise(origin + u * 27, v * 3.6) - 0.5
          const lower = noise(origin + u * 13, v * 1.5) - 0.5
          lines = 0.84 * vein(flute) + 0.5 * vein(flute * 2.1 + 0.4 * dry)
          fibres = vascular + 0.84 * lower + 0.49 * (noise(origin + u * 44, v * 47) - 0.5)
          slope = 0.21 * Math.cos(flute * 6.283) + 0.2 * vascular + 0.15 * lines + 0.07 * grain
        }
        const spot = smooth(clamp((dry + 0.53 * specks + 0.21 * grain - 1.17) * 8))
        const worn = smooth(
          clamp((tissue + 0.48 * dry + age + 0.26 * edge + 0.41 * Math.pow(v, 9) - 1.24) * 3.8),
        )
        const gloss = slit + 0.49 * lines + 0.44 * ridge
        const i = 4 * (left + x + (top + y) * tissueSide)
        base[i] = channel(
          0.444 + 0.22 * fibres + 0.166 * (tissue - 0.5) + 0.077 * grain + 0.178 * gloss - 0.23 * spot,
        )
        base[i + 1] = channel(0.83 * worn + 0.62 * spot + 0.26 * ridge)
        base[i + 2] = channel(0.5 + slope + Math.sign(offset) * slit * 0.29)
        base[i + 3] = channel(0.37 + 0.43 * gloss + 0.27 * (dry - 0.5) + 0.083 * grain - 0.11 * spot)
      }
    }
  }
  // All tile boundaries are power-of-two aligned. Filter the material
  // channels in linear space, including transmission, independently.
  for (let side = tissueSide / 2; levels.length < tissueLevels; side /= 2) {
    const prev = levels.at(-1)!
    const next = new Uint8Array(side * side * 4)
    const stride = 8 * side
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++)
        for (let c = 0; c < 4; c++) {
          const p = 2 * y * stride + x * 8 + c
          next[(y * side + x) * 4 + c] =
            (prev[p] + prev[p + 4] + prev[p + stride] + prev[p + stride + 4] + 2) >> 2
        }
    levels.push(next)
  }
  return levels
}

// UV follows the folds of the mesh. The vertex chooses one immutable tile.
// Inset by half a texel at the coarsest participating level to avoid bleeding.
export const bladeMaterial = wgsl`
fn bladeSurface(uv:vec2f,tile:f32,rel:vec3f)->vec3f {
  let footprint=fwidth(uv)*vec2f(64.,1024.);
  let mip=clamp(log2(max(1.,max(footprint.x,footprint.y)))-.35,0.,6.);
  let bounds=vec2f(64.,1024.);
  let pad=.5*exp2(ceil(mip));
  let at=vec2f(tile*64.,0.)+clamp(uv*bounds,vec2f(pad),bounds-pad);
  let grain=textureSampleLevel(tissue,veinFilter,at/1024.,mip);
  let diffuse=textureSampleLevel(cuticle,veinFilter,at/1024.,min(mip+1.,6.)).rgb;
  let groove=textureSampleLevel(veins,veinFilter,at/1024.,min(mip+1.,6.)).xyz*2.-1.;
  let dry=tile>=5.;
  let base=select(vec3f(.402,.468,.247),vec3f(.707,.574,.465),dry);
  let scan=clamp(diffuse/base,vec3f(.25),vec3f(2.1));
  let bleached=mix(vec3f(1.),vec3f(1.32,.91,.64),grain.g);
  let fibre=.29+1.39*grain.r+.33*(grain.b-.5);
  let light=vec3f(1.,.923,.689)*(.102+.39*max(.0,grain.a-.41));
  let wax=pow(max(.0,grain.a-.27)*1.33,3.)*vec3f(.22,.215,.17);
  let relief=clamp(.998+.58*groove.x+.37*groove.y,.59,1.49);
  let faded=mix(vec3f(1.),fibre*bleached,.37);
  let withRibs=(mix(vec3f(1.),scan,.77)*faded*relief+.65*light+.82*wax)*(.923+.153*uv.x);
  return mix(withRibs,vec3f(1.),smoothstep(1.58,2.49,length(rel)));
}
`
