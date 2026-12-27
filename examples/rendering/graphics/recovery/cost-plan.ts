import type { Calls } from '../page'
export const timerPage = '67941c95eadf0953fd46ca059aa881ef4e9db82d'
export const inputs = {
  A: { name: 'approach', revision: '159a945b60f45c672d689d316d050abeafdfc16b' },
  B: { name: 'limited', revision: 'f0f4a8237276f569521a3deedcf2b004c20260e0' },
} as const
export const visits = [
  '1A',
  '1B',
  '2B',
  '2A',
  '3A',
  '3B',
  '4B',
  '4A',
  '5A',
  '5B',
  'AB-A',
  'AB-B',
  'BA-B',
  'BA-A',
] as const
export type Visit = (typeof visits)[number]
export const choice = (v: Visit) => inputs[v.endsWith('A') ? 'A' : 'B']

type Measurement = Awaited<ReturnType<Calls['floorClock']>>
type Original = Omit<Measurement, 'idleMs' | 'submitMs' | 'timing'>
export function compatible(row: Measurement, original: Original) {
  const { idleMs, submitMs, timing, ...view } = row
  for (const key of Object.keys(view) as (keyof Original)[]) {
    if (JSON.stringify(view[key]) !== JSON.stringify(original[key]))
      throw Error('Floor evidence differs at ' + row.seq + ' ' + key)
  }
  if (
    timing.submissions.length !== 1 ||
    timing.submissions[0] !== row.seq + 1 ||
    !(idleMs > 0 && Number.isFinite(idleMs) && submitMs >= 0 && submitMs <= idleMs)
  )
    throw Error('Wrong timed submission')
  if (
    timing.gpu !== null &&
    (timing.missing !== null || !(timing.gpu > 0 && timing.gpu <= idleMs + 0.35))
  )
    throw Error('Invalid floor timer')
}

export function coverage(
  rows: readonly { seq: number; timing: { gpu: number | null } }[],
  control: boolean,
) {
  if (rows.length !== 168 || rows.some((r, i) => r.seq !== i)) throw Error('Incomplete timed run')
  const starts = control ? [72, 120] : [48, 108]
  const size = control ? 32 : 60
  const valid = starts.map(
    (start) => rows.slice(start, start + size).filter((r) => r.timing.gpu !== null).length,
  )
  if (valid.some((n) => n < (control ? 31 : 57))) throw Error('Incomplete halves ' + valid)
  return valid
}
