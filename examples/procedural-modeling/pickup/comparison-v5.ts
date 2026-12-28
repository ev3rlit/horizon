import type { Display, Round } from './results'

export const endpoints = [1580, 2080] as const
export type Frame = Display & {
  matte: boolean
  size: [number, number]
  camera: unknown
  rebuilt: string[]
}
export type Gesture = Omit<Round, 'display'> & {
  from: number
  down: number
  downTrusted: boolean
  upTrusted: boolean
  display: Frame[]
  sent: number[]
}

export function schedule(from: number, target: number) {
  if (!endpoints.some((n) => n === from) || !endpoints.some((n) => n === target) || from === target)
    throw Error('Expected 1580 → 2080 or 2080 → 1580')
  return [
    { type: 'mousePressed' as const, value: from, at: 0 },
    ...Array.from({ length: 50 }, (_, i) => ({
      type: 'mouseMoved' as const,
      value: from + ((target - from) * (i + 1)) / 50,
      at: 25 * (i + 1),
    })),
    { type: 'mouseReleased' as const, value: target, at: 1260 },
  ]
}
