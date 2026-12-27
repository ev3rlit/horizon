import { checked, device } from '../verify-device'
import { probe } from '../p2-page'
import { photoDocument, photoRenderer, photoWorld } from './photography'
import { markedEnvironment, specimenCamera, specimenDocument, specimenWorld } from './specimens'
import { loadEnvironment } from './environment'
import { buildV4 } from './car'
import { camera, sweep } from './camera'
import { render } from '../../../packages/rendering/src'
import { bilinearResolve, frameDebug } from '../../../packages/rendering/src/features'
import { base } from './parts'
import type { ShotFrame } from './shots'

export type SetName = 'constant' | 'axes' | 'rotated' | 'targets' | 'vehicle' | 'normal' | 'single'
async function prepare(kind: SetName) {
  const sweepMode = kind === 'normal' || kind === 'single'
  const vehicle = kind === 'vehicle' || sweepMode
  const env = vehicle || kind === 'targets' ? await loadEnvironment('studio') : markedEnvironment(kind)
  const car = vehicle ? buildV4() : undefined,
    make = photoWorld(env)
  const style = sweepMode ? 'stripes' : 'studio'
  const document = sweepMode
    ? render.define(
        'RallyCut',
        photoDocument(style, env, 'photo', true),
        render.remove('resolve.temporal', 'feature'),
        bilinearResolve(),
        frameDebug(),
      )
    : vehicle
      ? photoDocument('studio', env, 'photo', true)
      : specimenDocument(env)
  let uploads = 0
  const renderer = photoRenderer(device, env, () => uploads++)
  const view = await renderer
    .view({
      id: kind,
      document,
      world: car ? make(car, car.artifact(), base, style) : specimenWorld(env),
      size: vehicle ? [1920, 1080] : [960, 540],
      camera: vehicle ? camera('Eglass') : specimenCamera,
      jitter: false,
      retain: !sweepMode,
    })
    .catch((e) => {
      renderer.dispose()
      throw e
    })
  if (kind === 'normal') await view.show('normal')
  let n = 0
  return {
    async frame(job?: ShotFrame) {
      const state = { ...base, ...job?.state, revision: n + 1 }
      if (sweepMode && job?.sweep !== undefined) await view.update({ camera: sweep(job.sweep) })
      else if (car && job)
        await view.update({
          camera: camera(job.shot),
          world: make(car, car.artifact(state), state, 'studio'),
        })
      else await view.update({ camera: { ...specimenCamera, iso: n ? 200 : 100 } })
      view.render({ time: n++ / 60, delta: 1 / 60, cut: !sweepMode || n === 1 })
      await device.idle()
      if (sweepMode) {
        const proof = view.inspect()
        if (!proof.execution.submitted || proof.frame !== job?.sweep)
          throw Error('Unexpected diagnostic frame')
        return { frame: proof.frame, kind }
      }
      if (!view.inspect().execution.submitted || uploads !== 1)
        throw Error('Missing submission or redundant HDR upload')
      if (!car) {
        const sample = await view.capture('rally.measure')
        const rgb = (i: number) => Array.from(sample.data.slice(4 * i, 4 * i + 3))
        return {
          uploads,
          sky: Array.from({ length: 6 }, (_, i) => rgb(i)),
          mirror: Array.from({ length: 6 }, (_, i) => rgb(16 + i)),
          steps: Array.from({ length: 16 }, (_, i) =>
            Array.from(sample.data.slice(4 * (32 + i), 4 * (33 + i))),
          ),
        }
      }
      const { data, width, height } = await view.capture('glass.inspection')
      const counts = [0, 0, 0, 0, 0, 0]
      let ties = 0,
        overflows = 0,
        first
      for (let i = 0; i < width * height; i++) {
        const issue = data[4 * i + 2]
        counts[data[4 * i + 1]]++
        if (issue === 1) ties++
        if (issue === 2) overflows++
        if (issue && !first)
          first = { x: i % width, y: Math.floor(i / width), issue, offender: data[4 * i + 3] }
      }
      return { name: job?.name, width, height, uploads, counts, ties, overflows, first }
    },
    dispose() {
      view.dispose()
      renderer.dispose()
    },
  }
}
let scene: Awaited<ReturnType<typeof prepare>>
Object.assign(globalThis, {
  probe,
  start: (kind: SetName) =>
    checked(async () => {
      scene = await prepare(kind)
    }),
  check: (job?: ShotFrame) => checked(() => scene.frame(job)),
  stop: () => scene.dispose(),
  release: () => device.dispose(),
})
