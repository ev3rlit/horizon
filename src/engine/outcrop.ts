import { rad, smooth } from './time.js'
import type { World } from './world.js'

type Forms = NonNullable<NonNullable<World['terrain']['elevation']>['outcrops']>
export type Outcrop = Forms[number]
type Noise = (x: number, z: number, seed: number) => number

// Heading follows the camera convention. Width crosses the ridge. Using
// an orthonormal frame keeps distances and pitch gradients in metres.
function frame({ center: [cx, cz], width, length, heading, form, id, rise }: Outcrop) {
  const az = rad(heading)
  let salt = 0
  for (const c of id) salt = Math.imul(salt ^ c.charCodeAt(0), 16777619)
  return {
    cx,
    cz,
    dx: Math.sin(az),
    dz: -Math.cos(az),
    w: 0.5 * width,
    h: 0.5 * length,
    edge: Math.min(width, length),
    pitch: Math.max(0.182, 0.024 * width, 0.012 * length, 0.0208 * Math.sqrt(width * length)),
    spine: form === 'spine',
    rise,
    salt,
  }
}

export function outcropPitch(forms?: Forms) {
  if (!forms?.length) return
  const shapes = forms.map(frame)
  // The max of two orthogonal ramp distances is 1-Lipschitz. Taking a
  // minimum with the other pitch functions preserves the 0.74 bound.
  return (x: number, z: number, scale: number, start: number) => {
    let target = start
    for (const f of shapes) {
      const u = x - f.cx,
        v = z - f.cz
      const along = Math.abs(u * f.dx + v * f.dz)
      const across = Math.abs(v * f.dx - u * f.dz)
      const margin = Math.max(0, along - f.h, across - f.w)
      target = Math.min(target, f.pitch * scale + 0.55 * margin)
    }
    return target
  }
}

export function outcropRelief(forms: Forms | undefined, seed: number, noise: Noise) {
  if (!forms?.length) return
  const shapes = forms.map(frame)
  return (x: number, z: number, spacing: number) => {
    let lift = 0
    for (const f of shapes) {
      const u = x - f.cx,
        v = z - f.cz
      const t = (u * f.dx + v * f.dz) / f.h
      const a = (v * f.dx - u * f.dz) / f.w
      const border = Math.max(Math.abs(t), Math.abs(a))
      if (border >= 1.32 || spacing >= 0.52 * f.edge) continue
      const salt = f.salt ^ seed
      const cut = (i: number, j: number, k: number) => noise(i, j, salt + k) - 0.5
      const shade = cut(2.1 * t, 1.75 * a, 1)
      const joint = cut(5.5 * t + shade * 0.64, a * 2.3, 2)
      const band = cut(t * 3.8 + 9.2, a * 4.2 + shade, 3)
      const fine = 1 - smooth(0.034, 0.17, spacing / f.edge)
      const broken = cut(14.2 * t + band, 6.6 * a + shade, 4) * fine
      const tx = t + shade * 0.22 + band * 0.19 + broken * 0.073
      const ax = a + joint * 0.27 + band * 0.21 + shade * 0.42 + broken * 0.152
      // A broken spine exposes a steep shoulder and a tilted, uneven top.
      // A mesa holds a broader cap with a softer skirt of fallen debris.
      const radius = Math.sqrt(Math.sqrt(tx ** 4 + ax ** 4))
      const r = radius + broken * 0.055
      const mantle = 1 - smooth(0.39, 1.312, r + joint * 0.231)
      const rim = f.spine ? 1 - smooth(0.18, 0.875, r) : 1 - smooth(0.47, 0.879, r)
      const notch = 1 - smooth(0.041, 0.175, Math.abs(joint + band * 0.26 + broken * 0.11))
      const top = 0.961 + shade * 0.27 + band * 0.15 + broken * 0.073 - t * 0.136 - a * 0.092
      const relief = 0.273 * mantle + rim * (top * 0.724 - notch * (f.spine ? 0.184 : 0.072))
      const fade = (1 - smooth(1.03, 1.32, border)) * (1 - smooth(0.17, 0.52, spacing / f.edge))
      lift = Math.max(lift, Math.max(0, relief) * f.rise * fade)
    }
    return lift
  }
}
