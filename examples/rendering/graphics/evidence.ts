import type { RenderView } from '@everlight/rendering/host'
import { route, settings, type Height, type Mode } from './route'

const periodic = ['cloud.shadow', 'atmosphere.sky', 'cloud.dome', 'lighting.environment']
const readers = ['atmosphere.aerial', 'lighting.direct', 'volume.march']
export function evidence(view: RenderView, height: Height, mode: Mode, seq: number) {
  const { width, inner } = settings(height, mode)
  const r = view.inspect()
  const { execution: e } = r
  if (
    r.frame !== seq ||
    e.adopted !== seq + 1 ||
    e.warnings.length ||
    view.deviceGeneration !== 1 ||
    r.outputSize[0] !== width ||
    r.outputSize[1] !== height ||
    r.renderSize[0] !== inner[0] ||
    r.renderSize[1] !== inner[1]
  ) {
    throw Error(
      'Invalid frame ' + JSON.stringify([seq, r.frame, e.warnings, r.outputSize, r.renderSize]),
    )
  }
  const shadow = e.reads!.filter((v) => v.resource === 'cloud.shadowShare' && readers.includes(v.pass))
  if (shadow.length !== readers.length) throw Error('Missing or repeated shadow reader at ' + seq)
  const { copy, next, mix, revision } = shadow[0]
  if (
    new Set(shadow.map((v) => v.pass)).size !== readers.length ||
    !shadow.every(
      (v) =>
        v.valid &&
        v.producer === 'cloud.shadow' &&
        v.copy === copy &&
        v.next === next &&
        v.mix === mix &&
        v.revision === revision,
    )
  )
    throw Error('Incoherent shadow at ' + seq)
  const cycles = periodic.map((id) => {
    const cycle = e.cycles.find((c) => c.id === id)!
    const completion = e.completions!.find((c) => c.id === id)!
    if (cycle.completed === null || !completion || !Number.isFinite(completion.capturedTime))
      throw Error('Missing cycle ' + id)
    return [cycle.completed, Math.round(completion.capturedTime * route.fps), cycle.charged] as const
  })
  if (cycles.reduce((n, c) => n + c[2], 0) > route.steps) throw Error('Cycle budget exceeded')
  const ran = r.passes.filter((p) => p.state === 'ran' || p.state === 'part').map((p) => p.pass)
  if (
    !ran.includes('road.hit') ||
    !ran.includes('lighting.occlusion') ||
    ran.filter((id) => id === 'toneMapping').length !== 1 ||
    ran.filter((id) => id === 'present.show').length !== 1
  )
    throw Error('Unexpected pass sequence ' + JSON.stringify(ran))
  return {
    seq,
    cycles,
    light: [copy, next, mix, revision],
    shadowReads: shadow.map(({ pass, valid, producer, copy, next, mix, revision }) => ({
      pass,
      valid,
      producer,
      copy,
      next,
      mix,
      revision,
    })),
    bytes: r.metrics['render.resource.allocated.bytes'],
    cascades: r.metrics['render.shadow.cascades.drawn'],
    patches: r.metrics['render.terrain.drawn.seen'],
  }
}
export type Evidence = ReturnType<typeof evidence>

export function cadence(rows: readonly Evidence[]) {
  if (rows.length !== route.warm + route.frames || rows.some((r, i) => r.seq !== i))
    throw Error('Incomplete timeline')
  const stats = periodic.map((id, i) => {
    const completed = rows.filter((r) => r.cycles[i][0] === r.seq)
    const measured = completed.filter((r) => r.seq >= route.warm)
    const interval = Math.max(...measured.map((r) => r.seq - completed[completed.indexOf(r) - 1].seq))
    const maxAge = Math.max(...rows.slice(route.warm).map((r) => r.seq - r.cycles[i][1]))
    const first = measured.find((r) => r.cycles[i][1] >= route.change)?.seq
    const pass =
      measured.length === [32, 32, 32, 8][i] &&
      interval <= [8, 8, 8, 30][i] &&
      maxAge <= [8, 8, 9, 29][i] &&
      first !== undefined
    return { id, count: measured.length, interval, maxAge, first, pass }
  })
  return { stats, pass: stats.every((s) => s.pass) }
}
