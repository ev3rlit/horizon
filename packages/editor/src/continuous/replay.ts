import { createPassage } from './physics'
import { centers } from './geometry'

const background = ['B', 'C', 'D'] as const
const sweep = (i: number) => {
  const t = Math.max(0, Math.min(1, Math.min(i - 180, 540 - i) / 120))
  return t * t * (3 - 2 * t)
}

/** Record one approach and retreat with the same dynamic body. No seek or reset between laps. */
export async function recordRoute() {
  const passage = await createPassage({ east: 2400, west: 2400 })
  const cycle = []
  try {
    for (let i = 0; i < 600; i++) {
      const d = 3 - passage.read().z
      const drive =
        i === 0 ? -3 : i < 120 ? undefined : Math.abs(d) < 1e-5 ? 0 : Math.max(-3, Math.min(3, 60 * d))
      if (drive !== undefined) passage.drive(drive)
      const camera = { centerX: centers.west * sweep(i), yaw: 22 * Math.sin(Math.PI * sweep(i)) }
      const pick = i === 0 ? ([880, 440] as const) : undefined
      cycle.push({ camera, drive, pick, expected: passage.step() })
    }
  } finally {
    passage.close()
  }
  const edits = Array.from({ length: 120 }, (_, i) => ({
    id: i + 1,
    step: i * 30,
    timeUs: i * 500000,
    branch: background[i % 3],
    finish: Math.floor(i / 3) % 2 === 0 ? 0.75 : 0.25,
  }))
  return { seed: 7, rate: 60, laps: 6, finish: 0.25, cycle, edits }
}
