/** Independent, simultaneous CPU observation beside the unchanged FHD renderer.
 * The camera used by the cut is not the camera of the parallel-plane preview.
 * An input frame carries no calibrated display or photometric conversion. */
import { stable, moving, count, make, publish, start, type Frame } from './movement'
import type { EditCosts } from '@everlight/rendering/radiance'
export const courses = ['descent', 'turn', 'district', 'blackout'] as const
export type Course = (typeof courses)[number]
type Route = 'patch' | 'replace'
export function command(course: Course, tick: number) {
  const away = course === 'turn' && Math.floor(tick / 180) % 2 === 1
  const extent = course === 'district' ? 1000 : course === 'blackout' ? stable : 0
  const off = extent > 0 && Math.floor((tick + 9) / 18) % 2 === 1
  const z = course === 'descent' ? 512 - (502 * tick) / 719 : 10
  const eye = away ? ([3980, 2475, z] as const) : ([20, 25, z] as const)
  const direction = away ? ([-1, 1, 1] as const) : ([1, 0, 1] as const)
  return {
    frame: { extent, tick, off },
    eye,
    direction,
    changed: extent && tick % 18 === 9 ? extent : 0,
  }
}

function observer(profiles?: ReadonlyMap<number, EditCosts>) {
  const tree = make({ ...start, tick: 0 }),
    view = tree.residency()
  return (
    frame: Frame,
    changed: number,
    eye: readonly [number, number, number],
    direction: readonly [number, number, number],
    route: Route | 'auto',
  ) => {
    const begin = performance.now()
    const { method, work } = publish(
      tree,
      frame,
      changed,
      route === 'auto' ? profiles!.get(changed * 2 + Number(frame.off))! : route,
    )
    const edited = performance.now()
    const pages = view.prepare({ strategy: 'clipmap', eye, radius: 64 }, 8 * 1024 * 1024)
    const ready = performance.now()
    const q = view.query({ direction })
    const end = performance.now()
    if (
      q.status !== 'ready' ||
      q.unit !== 'W/sr' ||
      q.skipped + q.evaluated !== count ||
      q.revision !== work.revision ||
      pages.revision !== work.revision
    )
      throw Error('Inconsistent cut')
    return {
      method,
      revision: q.revision,
      editMs: edited - begin,
      copyMs: ready - edited,
      readMs: end - ready,
      totalMs: end - begin,
      active: q.active,
      value: q.value,
      evaluated: q.evaluated,
      skipped: q.skipped,
      changed: work.changed,
      staged: work.stagedBytes,
      written: work.writtenBytes,
      incoming: pages.incoming,
      reused: pages.reused,
      pages: pages.pages,
      peak: pages.peak,
    }
  }
}
// Keep a fresh owner for the scored run. Never mix training with RAF intervals.
export function prepare(course: Course, trial: number, fixed?: Route) {
  const begin = performance.now()
  const control = observer()
  const {
    frame: { extent },
    eye,
    direction,
  } = command(course, 0)
  const samples: (ReturnType<typeof control> & { warm: boolean; off: boolean; affected: number })[] = []
  for (const changed of extent ? [0, extent] : [0]) {
    for (let i = 0; i < 4; i++) {
      const order: Route[] = (i + trial) % 2 ? ['patch', 'replace'] : ['replace', 'patch']
      for (const method of order) {
        for (const off of [true, false]) {
          const f = { extent: changed, tick: off ? 420 : 480, off }
          samples.push({
            warm: i === 0,
            off,
            affected: changed + moving,
            ...control(f, changed, eye, direction, method),
          })
        }
      }
    }
  }
  const profiles = new Map<number, EditCosts>()
  const session = crypto.randomUUID()
  for (const changed of extent ? [0, extent] : [0])
    for (const off of [true, false]) {
      const key = changed * 2 + Number(off)
      const profile = session + '/' + course + '/' + key
      const ms = (method: Route) => {
        const held = samples.filter(
          (x) => !x.warm && x.method === method && x.affected === changed + moving && x.off === off,
        )
        if (held.length !== 3) throw Error('No profile')
        return held.map((x) => x.totalMs).sort((a, b) => a - b)[1]
      }
      const stageBytes = samples.find((x) => x.method === 'replace')!.written
      profiles.set(key, {
        profile,
        stageBytes,
        sample: {
          profile,
          count,
          affected: changed + moving,
          patchMs: ms('patch'),
          replaceMs: ms('replace'),
        },
      })
    }
  const trained = performance.now()
  const observe = observer(profiles)
  const setup = {
    trainingMs: trained - begin,
    buildMs: performance.now() - trained,
    samples,
    fixed,
    profiles: Array.from(profiles),
  }
  return {
    setup,
    step(tick: number) {
      const { frame, changed, eye, direction } = command(course, tick)
      return observe(frame, changed, eye, direction, tick && fixed ? fixed : 'auto')
    },
  }
}
export type Driver = ReturnType<typeof prepare>
