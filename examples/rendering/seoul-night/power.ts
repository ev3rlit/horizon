import { bandHierarchy, type BandElement } from '@everlight/rendering/radiance'
import { type Block, project, lens } from './district'
import { type Pen, rect, rgb } from './paint'

// The two inputs per district are the regular night shift and the vacant
// offices. The visibility and geometry of a wall do not change with power.
export const districts = ['서쪽', '중앙', '동쪽'] as const
export const nightShift = 7
export const overtime = 8
// Time is the scene clock, so pausing also freezes the demonstration.
export function relight(elapsed: number) {
  const steps = [0, 9, 11, 15, 15, nightShift, nightShift]
  return steps[Math.floor(elapsed / 2.5) % steps.length]
}
export function switchGrid(state: number, key: number) {
  if (key === 0) return state & nightShift ? state & overtime : state | nightShift
  if (key === 4) return state & overtime ? nightShift : nightShift | overtime
  return state ^ (1 << (key - 1))
}
export function gains(state: number) {
  return [state & 1, (state >> 1) & 1, (state >> 2) & 1, (state >> 3) & 1]
}
function meter() {
  return { emitters: 0, intensity: 0, peak: 0, skipped: 0 }
}
type Meter = ReturnType<typeof meter>
export type Grid = ReturnType<typeof powerGrid>
export type Wall = ReturnType<Grid['wall']>
type Face = 'front' | 'left' | 'right'
const band = { band: '450-650nm', unit: 'W/(m^2*sr)', leafSize: 8 } as const

// Wall coordinates match the affine projection used for the window artwork.
// The upper transom and the lower work area share the aperture without
// overlapping. Their area-weighted mean is the authored band radiance L.
export function aperture(b: Block, w: number, h: number, yaw: number, face: Face) {
  const side = face !== 'front'
  const sign = face === 'left' ? -1 : 1
  const dx = side ? -sign * yaw * b.depth : b.width
  const dz = side ? -sign * b.depth : -yaw * b.width
  const length = Math.hypot(dx, dz)
  const normal: NonNullable<BandElement['normal']> = [-dz / length, 0, dx / length]
  const startX = b.x + (face === 'right' ? 0.5 : -0.5) * b.width - (face === 'left' ? yaw * b.depth : 0)
  const startZ = -b.d - (face === 'right' ? 0.5 : -0.5) * yaw * b.width - (face === 'left' ? b.depth : 0)
  function position(x: number, y: number, out = 0): BandElement['position'] {
    return [
      startX + (dx * x) / w + normal[0] * out,
      b.height * (1 - y / h),
      startZ + (dz * x) / w + normal[2] * out,
    ]
  }
  function panel(x: number, y: number, width: number, height: number, radiance: number): BandElement {
    return {
      position: position(x + width / 2, y + height / 2),
      normal,
      area: (((length * width) / w) * b.height * height) / h,
      radiance,
    }
  }
  return { position, panel }
}

export function powerGrid() {
  const banks = districts.map(() => [meter(), meter()])
  let receivers = 0
  const lots = new Map<string, number>()
  function wall(p: Pen, b: Block, w: number, h: number, yaw: number, face: Face) {
    const lot = b.lot ?? b.id
    const zone =
      lots.get(lot) ??
      Math.max(0, Math.min(2, Math.floor((project(b.x, b.height, b.d)[0] * 3) / lens.width)))
    lots.set(lot, zone)
    const code = 85 * (zone + 1)
    rect(p, 0, 0, w, h, rgb(0, 0, code))
    const { position, panel } = aperture(b, w, h, yaw, face)
    const sources: BandElement[][] = [[], []]
    const sills: { x: number; y: number; span: number }[] = []
    function window(x: number, y: number, width: number, height: number, occupied: boolean, L: number) {
      const bank = occupied ? 0 : 1
      function strip(top: number, size: number, power: number) {
        const emitter = panel(x, top, width, size, power)
        sources[bank].push(emitter)
        const signal = (emitter.radiance * 255) / 2
        rect(p, x, top, width, size, rgb(occupied ? signal : 0, occupied ? 0 : signal, code))
      }
      strip(y, height * 0.25, L * 1.45)
      strip(y + height * 0.25, height * 0.75, L * 0.85)
    }
    function ledge(x: number, y: number, span: number) {
      sills.push({ x, y, span })
    }
    function integrate(rows: BandElement[], target: Meter) {
      if (!rows.length) return
      const tree = bandHierarchy(rows.length, (i) => rows[i], band)
      const forward = tree.query({ direction: [0, 0, 1], mode: 'tree', tolerance: 1e-6 })
      if (forward.status !== 'ready') throw Error('Unresolved window direction')
      target.emitters += forward.active
      target.intensity += forward.value
      target.skipped += forward.skipped
      return tree
    }
    function publish() {
      const pair = banks[zone]
      const trees = sources.map((rows, i) => integrate(rows, pair[i]))
      // One upward-facing receiver on each projecting ledge. Only the
      // associated wall is admitted, with a clear path to its own windows.
      for (const { x, y, span } of sills) {
        const receiver = { position: position(x + span / 2, y, 1.5), normal: [0, 1, 0] as const }
        let peak = 0
        const values = trees.map((tree, i) => {
          if (!tree) return 0
          const result = tree.query({ receiver, mode: 'full' })
          if (result.status !== 'ready') throw Error('Unresolved ledge')
          pair[i].peak = Math.max(pair[i].peak, result.value)
          peak += result.value
          return result.value
        })
        receivers++
        peaks[zone] = Math.max(peaks[zone], peak)
        // Linear receiver response, encoded separately from the emitter
        // signal on the narrow strip of cladding below the glass.
        rect(p, x, y, span, Math.min(1.2, b.step * 0.1), rgb(values[0] * 70, values[1] * 70, code))
      }
    }
    return { window, ledge, publish }
  }
  const peaks = districts.map(() => 0)
  function observe(state: number) {
    const power = gains(state)
    let active = 0,
      total = 0,
      intensity = 0,
      peak = 0,
      skipped = 0
    for (const [zone, pair] of banks.entries()) {
      if (power[zone]) peak = Math.max(peak, power[3] ? peaks[zone] : pair[0].peak)
      for (const [index, bank] of pair.entries()) {
        total += bank.emitters
        if (!power[zone] || (index === 1 && !power[3])) continue
        active += bank.emitters
        intensity += bank.intensity
        skipped += bank.skipped
      }
    }
    return { active, total, intensity, peak, receivers, skipped }
  }
  return { wall, observe }
}
