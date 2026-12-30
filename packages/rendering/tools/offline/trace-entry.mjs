import { checkContract } from './trace-contract.mjs'
import { traceShutter } from '../../../../examples/rendering/spatial-scan/trace-shutter.ts'
import { runCheckpointed } from './trace-store-browser.mjs'
import { checkRoom } from './trace-room.mjs'
import { printLook } from '../../../../examples/rendering/spatial-scan/print-look.ts'
import { scanTracePolicy } from '../../../../examples/rendering/spatial-scan/trace-policy.ts'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { scanFrame, scanPlayback } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { roomFrame } from '../../../../examples/rendering/demos/reference/offline.ts'
import { digest } from 'everlight-engine/cinematic/data'
const bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
async function save(id, data) {
  const src = bytes(data)
  for (let i = 0; i < src.length; i += 393216) {
    let text = ''
    const end = Math.min(src.length, i + 393216)
    for (let k = i; k < end; k += 8192)
      text += String.fromCharCode(...src.subarray(k, Math.min(k + 8192, end)))
    await window.record(id, btoa(text), end === src.length)
  }
}
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length
function diff(a, b) {
  let err = 0,
    energy = 0
  for (let i = 0; i < a.length; i++) {
    err += (a[i] - b[i]) ** 2
    energy += a[i] ** 2
  }
  return Math.sqrt(err / Math.max(1e-12, energy))
}
globalThis.traceJob = async ({
  api,
  shot,
  size,
  start,
  count,
  spp,
  mode,
  regions,
  seeds,
  zone: variant,
}) => {
  const deadline = performance.now() + 56000
  const hardware = await (api === 'webgpu' ? createWebGPUDevice() : createWebGL2Device())
  const device = tracing.session(hardware.gpu, {
    diagnostic: ['contract', 'check', 'room'].includes(mode),
  })
  const view = tracing.view('first')
  const room = shot === 'room' || shot === 'closed'
  const flicker = mode === 'flicker'
  const runtime = mode === 'runtime'
  const live = mode === 'live' || flicker || runtime
  // A flicker probe changes only the sample address, never the frozen world.
  const observe = runtime || flicker ? scanPlayback() : scanFrame
  const open = (n) =>
    room
      ? offline.freezeFrame(roomFrame(shot === 'closed' ? 'closed' : 'red'), {
          time: 0,
          diffuse: true,
          size,
        })
      : observe(shot === 'structure' ? 0 : 1, {
          size,
          detail: shot === 'detail',
          frame: n < 0 ? undefined : n,
          ...(flicker ? { time: 7.68, travel: 0 } : {}),
        })
  const check = (v, why) => {
    if (!v) throw Error(why)
  }
  try {
    if (mode === 'partition') {
      const frame = open(start)
      const policy = scanTracePolicy(1)
      let baseline, control
      // Use a separate session per partition, with the exact same frozen observation.
      // Hash the raw linear layers too. A match after tone mapping is insufficient.
      for (const split of ['midpoint', 'sah'])
        for (const leaf of [8, 2]) {
          const partition = { split, leaf }
          const probe = tracing.session(hardware.gpu, { partition })
          try {
            const t = performance.now()
            const plan = tracing.prepare(frame, policy, { device: probe })
            const built = performance.now()
            const { film, stats, rgb } = await tracing.run(plan)
            const ended = performance.now()
            const layers = {}
            for (const [key, data] of Object.entries({
              emission: film.emission,
              direct: film.direct,
              indirect: film.indirect,
              depth: film.depth,
              instance: film.instance,
              counts: film.counts,
              rgb,
            })) {
              const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
              layers[key] = Array.from(sha, (n) => n.toString(16).padStart(2, '0')).join('')
            }
            check(
              film.paths === size[0] * size[1] && film.counts.every((n) => n === 1),
              'Incomplete sensor',
            )
            baseline ??= layers
            control ??= { depth: film.depth, instance: film.instance, rgb }
            let depthErrors = 0,
              ids = 0,
              channels = 0,
              peakDepth = 0,
              peakCode = 0,
              first
            for (let i = 0; i < film.depth.length; i++) {
              const d = Math.abs(film.depth[i] - control.depth[i])
              if (d > 0) {
                depthErrors++
                peakDepth = Math.max(peakDepth, d)
              }
              if (film.instance[i] !== control.instance[i]) {
                ids++
                first ??= {
                  x: i % size[0],
                  y: Math.floor(i / size[0]),
                  a: [control.instance[i], control.depth[i]],
                  b: [film.instance[i], film.depth[i]],
                }
              }
            }
            for (let i = 0; i < rgb.length; i++)
              if (rgb[i] !== control.rgb[i]) {
                channels++
                peakCode = Math.max(peakCode, Math.abs(rgb[i] - control.rgb[i]))
              }
            await window.receipt({
              api,
              shot,
              frame: start,
              partition,
              spp: 1,
              seed: plan.policy.seed,
              sourceKey: frame.sourceKey,
              viewKey: frame.viewKey,
              key: plan.key,
              size,
              paths: film.paths,
              hit: film.instance.reduce((a, x) => a + Number(x >= 0), 0),
              mean: [film.emission, film.direct, film.indirect].map(mean),
              layers,
              differences: { ids, depthErrors, channels, peakDepth, peakCode, first },
              changed: Object.keys(layers).filter((k) => layers[k] !== baseline[k]),
              stats,
              buildMs: built - t,
              elapsed: ended - t,
            })
          } finally {
            await probe.dispose()
          }
        }
      return
    }
    if (mode === 'contract') {
      await window.receipt(await checkContract(device, open, shot, start))
      return
    }
    if (mode === 'shutter') {
      for (const [frame, cut] of [
        [0, false],
        [184, false],
        [184, true],
      ]) {
        const { report } = await traceShutter(device, { shot, frame, cut, size, spp })
        await window.receipt(report)
      }
      return
    }
    if (mode === 'room') {
      for (const row of await checkRoom(device, variant)) await window.receipt(row)
      return
    }
    let last
    // Rebuild temporal history after a guarded batch boundary without emitting duplicate frames.
    const first = runtime ? Math.max(0, start - 12) : start
    for (let n = first; n < start + count; n++) {
      const began = performance.now()
      const frame = open(n)
      for (const zone of regions)
        for (const seed of seeds) {
          const now = performance.now()
          const policy = room ? tracing.path(spp, seed) : scanTracePolicy(spp, seed)
          const plan = tracing.prepare(frame, live ? tracing.interactive(policy) : policy, {
            device,
            region: zone?.tile,
          })
          const print =
            (mode === 'export' || mode === 'print' || runtime) &&
            (shot === 'desert' || shot === 'detail')
          const develop = print ? (film) => printLook(film, 1 / 2048) : undefined
          const { result, checkpoint } =
            mode === 'export'
              ? await runCheckpointed(plan, (work) => tracing.run(plan, { ...work, develop }), deadline)
              : {
                  result: await tracing.run(plan, {
                    develop,
                    view: live ? view : undefined,
                    cut: mode === 'live' && n === start + 2,
                  }),
                }
          if (!result) return { checkpoint }
          const { film, restored, stats } = result
          if (n < start) continue
          const rgb = result.rgb
          const { width, height, counts, emission, direct, indirect } = film
          const report = {
            api,
            shot,
            guideKey: result.guideKey,
            reconstruction: {
              iterations: plan.policy.iterations,
              frames: plan.policy.frames ?? 0,
              stable: plan.policy.stable,
            },
            stages: plan.policy.steps,
            deliveryKey: print
              ? digest([result.deliveryKey, 'amber -4 EV', digest(rgb)])
              : result.deliveryKey,
            look: print ? 'amber -4 EV' : 'AgX',
            frame: n,
            zone: zone?.zone,
            spp: film.spp,
            seed,
            width,
            height,
            key: film.key,
            viewKey: frame.viewKey,
            sourceKey: frame.sourceKey,
            time: frame.time,
            checkpoint,
            paths: film.paths + (checkpoint?.reusedPaths ?? 0),
            hit: film.instance.reduce((n, v) => n + (v >= 0), 0),
            mean: [emission, direct, indirect].map(mean),
            rgb: digest(rgb),
            stats,
            elapsed: performance.now() - (runtime ? began : now),
          }
          check(
            counts.every((v) => v === film.spp) && report.paths === width * height * film.spp,
            'Incorrect sample counts',
          )
          check(
            (stats.dispatches ?? stats.submissions) >= (film.paths ? 2 : 1) &&
              report.hit &&
              stats.triangles,
            'Missing GPU result',
          )
          if (mode === 'live' && n === start + 2) check(stats.accepted === 0, 'Cut reused history')
          if (last && last === plan.geometryKey)
            check(!stats.uploads && !stats.builds, 'Geometry not reused')
          last = plan.geometryKey
          if (mode === 'check') {
            const ref = tracing.restore(film, { iterations: 3 })
            report.spatialDifference = diff(ref.radiance, restored.radiance)
            if (room) {
              const cpu = await offline.output(frame, offline.pathTrace(spp, seed))
              report.cpuMeans = [cpu.film.emission, cpu.film.direct, cpu.film.indirect].map(mean)
              report.cpuDifference = diff(cpu.film.radiance, film.radiance)
              report.idDifferences = film.instance.reduce(
                (a, v, i) => a + (v !== cpu.film.instance[i]),
                0,
              )
              report.depthDifference = diff(cpu.film.depth, film.depth)
            }
            const store = offline.memoryFilmStore()
            const resume = await tracing.run(plan, { store })
            const again = await tracing.run(plan, { store, resume: true })
            check(
              !again.film.paths && diff(again.film.radiance, film.radiance) === 0,
              'Film restore failed',
            )
            report.resumed = again.film.paths
            report.reused = resume.stats.uploads === 0
            check(report.reused, 'BVH upload repeated')
          }
          if (runtime) {
            const raw = print ? printLook(film, 1 / 2048) : offline.displayFilm(film, 1 / 128)
            report.raw = digest(raw)
            await save('rgb', rgb)
            await save('noisy', raw)
          } else if (flicker) {
            const spatial = await tracing.restoreGpu(film, { iterations: 3 }, hardware.gpu)
            await save('spatial', spatial.radiance)
            await save('temporal', restored.radiance)
          } else if (mode === 'metrics') {
            await save('raw', film.radiance)
            await save('filtered', restored.radiance)
          } else if (mode === 'export') {
            for (const [id, a] of Object.entries({
              emission,
              direct,
              indirect,
              counts,
              restored: restored.radiance,
              rgb,
            }))
              await save(id, a)
          } else if (mode !== 'live' || n === start) await save('rgb', rgb)
          await window.receipt(report)
          if (runtime && n + 1 < start + count && performance.now() >= deadline)
            return { nextFrame: n + 1 }
        }
    }
  } finally {
    await device.dispose()
    hardware.dispose()
  }
}
