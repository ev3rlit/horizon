import { glassParameters } from '../../../packages/rendering/src/features'
import type { ArtifactInstance } from '../../../packages/engine/src/modeling'
import type { Surface, TextureData } from '../../../packages/rendering/src/host'
import * as modeling from 'everlight-engine/modeling'
import type { State } from './parts'
const palette: Record<string, [string, number, number]> = {
  body: ['10505A', 0.45, 0.31],
  ivory: ['EEE2C4', 0, 0.32],
  number: ['ffffff', 0, 0.35],
  rubber: ['282729', 0, 0.76],
  tread: ['212124', 0, 0.72],
  liner: ['121316', 0, 0.92],
  ink: ['101114', 0.12, 0.5],
  dark: ['27272b', 0.3, 0.39],
  grille: ['24272A', 0.6, 0.38],
  chrome: ['ede6dc', 1, 0.14],
  flute: ['bcbfba', 0.97, 0.24],
  steel: ['888883', 1, 0.37],
  rotor: ['969693', 0.98, 0.39],
  alloy: ['d4c4ab', 1, 0.28],
  brass: ['ceb573', 0.91, 0.35],
  caliper: ['8b3728', 0.48, 0.36],
  bulb: ['fff2d1', 0.43, 0.23],
  amber: ['ff9815', 0.64, 0.24],
  gold: ['da8624', 0.92, 0.28],
  red: ['b92010', 0.23, 0.22],
  glass: ['ffffff', 0, 0.05],
  lens: ['ffffff', 0, 0.055],
  dialGlass: ['ffffff', 0, 0.055],
  leather: ['292724', 0, 0.52],
  saddle: ['824D33', 0, 0.57],
  thread: ['cead82', 0, 0.74],
  carpet: ['242022', 0, 0.93],
  instrument: ['151819', 0.06, 0.46],
}
const table: TextureData[] = []
export function textures() {
  if (table.length) return table
  const width = 512,
    pixels = new Uint8Array(width * width * 4)
  for (let i = 0; i < width * width; i++) {
    const a = 2 * (((i % width) + 0.5) / width) - 1,
      b = 2 * ((Math.floor(i / width) + 0.5) / width) - 1
    const x = a * Math.sqrt(1 - b * b * 0.5),
      y = b * Math.sqrt(1 - a * a * 0.5)
    const ink =
      (x >= -0.34 && x < 0.39 && y > -0.62 && y < -0.442) ||
      (y >= -0.45 && y < 0.63 && Math.abs(x + 0.43 * y - 0.077) < 0.115)
    pixels.set(ink ? [23, 21, 20, 255] : [238, 226, 196, 255], 4 * i)
  }
  table.push({ id: 'doorNumber', pixels, width, height: width, encoding: 'color' })
  return table
}
// The delivery path uses this same set to enumerate every procedural fallback.
export const treatments: Readonly<Record<string, string | undefined>> = {
  body: 'coat',
  leather: 'hide',
  saddle: 'hide',
  tread: 'compound',
  rubber: 'compound',
  liner: 'compound',
  rotor: 'machined',
  alloy: 'machined',
  steel: 'machined',
}
export const coatCode = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 15) / 15
export const clear = Object.freeze({ factor: coatCode(0.8), roughness: coatCode(2 / 15) })
type Bound = { finish: string; optics: { kind: 'opaque' } | { kind: 'sheet'; thicknessM: number } }
export function finish(i: ArtifactInstance, row?: Bound) {
  if (row && row.finish !== (i.material === 'body' ? 'bodyPaint' : i.material))
    throw Error('Unexpected finish ' + i.id)
  if (i.material === 'body') return { clearcoat: clear }
  if (i.material === 'glass') return { transmission: 0.92 }
  if (i.material === 'lens' || i.material === 'dialGlass') return { transmission: 0.96 }
  return {}
}
export function paint(
  i: ArtifactInstance,
  s: Pick<State, 'red' | 'lit'>,
  row?: Bound,
): Omit<Surface, 'id'> {
  const role = i.material!,
    entry = palette[role]
  if (!entry) throw Error('Missing finish ' + role + ' on ' + i.id)
  const [tint, metallic, roughness] = entry
  const baseColor = [
    ...modeling.linearRGB('#' + (role === 'body' && s.red ? '742D26' : tint)),
    1,
  ] as const
  const { transmission, clearcoat } = finish(i, row)
  const common = { baseColor, metallic, roughness }
  if (transmission) {
    const pane = role === 'glass'
    return {
      ...common,
      program: 'glass',
      extra: glassParameters({
        transmission,
        absorption: pane ? [14, 5, 3] : [2, 2, 2],
        thickness: row?.optics.kind === 'sheet' ? row.optics.thicknessM : pane ? 0.004 : 0.003,
      }),
    }
  }
  if (clearcoat) return { ...common, program: 'coat', extra: [clearcoat.factor, clearcoat.roughness] }
  if (role === 'bulb' || role === 'amber')
    return { ...common, program: 'lit', emissive: s.lit ? [30, 25, 16] : [0, 0, 0] }
  if (role === 'number') return { ...common, program: 'standard', textures: { baseColor: 'doorNumber' } }
  return { ...common, program: 'standard' }
}
