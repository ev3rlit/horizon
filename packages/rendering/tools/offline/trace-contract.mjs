/** Exercise a real device without using a recording implementation. */
import { render } from '@everlight/rendering'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { digest } from 'everlight-engine/cinematic/data'
import { scanTracePolicy } from '../../../../examples/rendering/spatial-scan/trace-policy.ts'

function ensure(ok, message) {
  if (!ok) throw Error(message)
}
const content = (f) =>
  digest(
    ['emission', 'direct', 'indirect', 'radiance', 'counts', 'varianceDirect', 'varianceIndirect'].map(
      (name) => {
        const a = f[name]
        return digest(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
      },
    ),
  )

export async function checkContract(device, open, shot, frame) {
  const observation = open(frame)
  const policy = scanTracePolicy(16)
  const live = tracing.interactive(policy)
  const prepare = (p, source = observation) => tracing.prepare(source, p, { device })
  const now = performance.now()
  const a = tracing.view('camera'),
    b = tracing.view('camera')
  const first = prepare(live)
  const preview = await tracing.run(first, { view: a })
  const sibling = await tracing.run(first, { view: b })
  ensure(preview.stats.accepted === 0 && !sibling.stats.accepted, 'A view shared its initial history')
  const second = prepare(live, open(frame + 1))
  tracing.reset(a)
  const reset = await tracing.run(second, { view: a })
  const advanced = await tracing.run(second, { view: b })
  ensure(
    !reset.stats.accepted && advanced.stats.accepted > 0,
    'Reset affected sibling or retained history',
  )
  const reversed = await tracing.run(first, { view: b })
  ensure(
    !reversed.stats.accepted && digest(reversed.rgb) === digest(preview.rgb),
    'Reverse seek used stale history',
  )
  const review = prepare(policy)
  ensure(
    review.key !== first.key && first.geometryKey === review.geometryKey,
    'Quality changed geometry or reused raw sums',
  )
  const store = offline.memoryFilmStore()
  const { film, stats, guideKey } = await tracing.run(review, { store })
  ensure(!stats.builds && !stats.uploads && stats.triangles > 0, 'Rebuilt or re-uploaded geometry')
  const raw = content(film)
  const repro = prepare(render.define('camera.raw', policy, render.remove('output.spatial', 'feature')))
  const reprint = await tracing.run(repro, { store, resume: true, exposure: 0.25 })
  ensure(
    reprint.guideKey === guideKey &&
      !reprint.film.paths &&
      content(reprint.film) === raw &&
      content(film) === raw,
    'Display edit changed raw layers',
  )
  const high = prepare(scanTracePolicy(64))
  const abort = new AbortController()
  let cancelled = false
  try {
    await tracing.run(high, {
      store,
      resume: true,
      signal: abort.signal,
      onProgress: ({ count }) => {
        if (count >= 32) abort.abort()
      },
    })
  } catch (e) {
    if (e.data?.code !== 'render.job.cancelled') throw e
    cancelled = true
  }
  ensure(cancelled, 'Cancellation did not take effect')
  const resumed = await tracing.run(high, { store, resume: true })
  const fresh = await tracing.run(high)
  const n = film.width * film.height
  ensure(
    resumed.film.paths === n * 32 && content(fresh.film) === content(resumed.film),
    'Resumed film differs',
  )
  return {
    api: device.api,
    shot,
    frame,
    seed: 1306,
    spp: 64,
    width: film.width,
    height: film.height,
    sourceKey: observation.sourceKey,
    viewKey: observation.viewKey,
    stats,
    hit: film.instance.reduce((n, i) => n + Number(i >= 0), 0),
    mean: [film.emission, film.direct, film.indirect].map(
      (a) => a.reduce((x, y) => x + y, 0) / a.length,
    ),
    key: high.key,
    raw,
    guideKey,
    geometryKey: review.geometryKey,
    viewAccepted: [preview, sibling, reset, advanced, reversed].map((r) => r.stats.accepted),
    reprintPaths: reprint.film.paths,
    cancelled,
    resumedPaths: resumed.film.paths,
    paths: fresh.film.paths,
    match: content(fresh.film),
    elapsed: performance.now() - now,
  }
}
