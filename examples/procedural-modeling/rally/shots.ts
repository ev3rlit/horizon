import type { Frame } from './page'
import { edited } from './parts'
import limits from '../../../docs/features/procedural-modeling/verification/v3/design/limits.json'
export type ShotFrame = Frame & { name: string; control?: boolean }

export function schedule() {
  const jobs: ShotFrame[] = []
  for (const style of ['clay', 'studio', 'outdoor'] as const) {
    for (const shot of ['Bfront', 'Brear'] as const) jobs.push({ name: shot + '-' + style, shot, style })
  }
  for (const shot of [
    'Dgap',
    'Dlamp',
    'Dtire',
    'Dhinge',
    'Dseat',
    'Ddial',
    'Edriver',
    'Eglass',
    'Eacross',
  ] as const) {
    jobs.push({ name: shot, shot, state: { door: shot === 'Dhinge' || shot === 'Dseat' ? 65 : 0 } })
    if (shot === 'Dlamp') jobs.push({ name: 'Dlamp-lit', shot, state: { lit: true } })
  }
  for (const door of [0, 32.5, 65]) jobs.push({ name: 'Edoor-' + door, shot: 'Edoor', state: { door } })
  jobs.push(
    { name: 'resident', shot: 'Bfront', audit: true },
    { name: 'steer', shot: 'Bfront', audit: true, state: { steer: 0.48 } },
    { name: 'center', shot: 'Bfront', audit: true },
    { name: 'paint', shot: 'Bfront', audit: true, state: { red: true } },
    { name: 'restore', shot: 'Bfront', audit: true },
    { name: 'preview', shot: 'Bfront', audit: true, state: { flare: 12 }, preview: true },
    { name: 'refined', shot: 'Bfront', audit: true, state: { flare: 12 }, preview: false },
    { name: 'edited', shot: 'Bfront', state: edited },
  )
  for (const style of ['studio', 'clay', 'stripes'] as const) {
    for (const shot of ['Dgap', 'Dlamp', 'Dtire'] as const) {
      if (style === 'studio')
        jobs.push(
          { name: shot + '-original', shot, control: true },
          { name: shot + '-flare', shot, state: { flare: 12 } },
        )
      else jobs.push({ name: shot + '-' + style, shot, style })
    }
  }
  for (let sweep = 0; sweep < 120; sweep++)
    jobs.push({ name: 'C-' + sweep, shot: 'Dgap', sweep, style: 'stripes' })
  for (const full of [true, false])
    for (let motion = 0; motion < limits.samples.reference; motion++) {
      jobs.push({ name: (full ? 'F-detail-' : 'F-auto-') + motion, shot: 'Bfront', motion, full })
    }
  return jobs
}
// Run every preceding motion sample so that temporal history and LOD hysteresis are genuine.
export function comparisons() {
  return schedule().filter(
    (j) =>
      [
        'Bfront-studio',
        'Brear-studio',
        'Dlamp',
        'Dseat',
        'Dgap',
        'Dtire',
        'Eglass',
        'Edoor-32.5',
      ].includes(j.name) ||
      (j.sweep !== undefined && j.sweep <= 43) ||
      (j.motion !== undefined && j.full === false),
  )
}
export const retainComparison = (job: ShotFrame) =>
  job.sweep !== undefined
    ? job.sweep >= 41 && job.sweep <= 43
    : job.motion === undefined || [0, 199, 399, 599].includes(job.motion)
export function dimensions(frame: Frame) {
  return frame.audit || frame.motion !== undefined || frame.sweep !== undefined
    ? limits.screen.moving
    : limits.screen.still
}
