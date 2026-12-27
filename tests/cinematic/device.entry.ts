import { open, develop, type Backend } from '../../packages/rendering/tests/gpu/temporal.kit'
import { photograph, portrait } from '../../packages/rendering/tests/gpu/camera.world'
import { cinematicOutput } from '../../packages/rendering/src/integration/cinematic'
import { get, settings, request } from './fixture'
import { tracking as plan } from './tracking'
import type { Action, Response } from './device-host'
import type { Pose } from '../../packages/engine/src/camera/index'
import { presentation, type Frame } from '../../packages/engine/src/cinematic/render'
import { worldAt, cameraFor } from './stage'
import { pagePool, type Lease } from '../../packages/engine/src/observation/index'
import type { DeviceBuffer } from '../../packages/rendering/src/device/types'
import samples from '../../docs/features/cinematic-engine/fixtures/02/cases.json' with { type: 'json' }
import { controls, enter, exit, transition } from '../../packages/engine/src/cinematic/director'
import { digest } from '../../packages/engine/src/cinematic/data'

const expect = (value: unknown, label: string) => {
  if (!value) throw Error(label)
}
async function exercise(api: Backend, full: boolean, paired = true) {
  const { view, close, device } = await open(api)
  try {
    expect(device.capabilities.backend === api, api)
    const scene = photograph()
    const world = worldAt(0)
    const fixture = samples.cases['P3-C']
    const buffers = new Map<number, DeviceBuffer>()
    const pool = pagePool(api, fixture.limit, (slot) => {
      const handle = buffers.get(slot)
      if (handle) {
        device.release(handle)
        buffers.delete(slot)
      }
    })
    const capability = settings('storage').grant
    const page = (n: number) => ({
      page: 'positions' + n,
      output: 'positions',
      artifactDigest: digest(new Uint8Array(n).fill(n)),
      grantClass: capability.id,
      quality: 'full',
      bytes: n,
    })
    const allocate = (n: number) => {
      const spec = page(n)
      const lease = get(pool.reserve(spec, capability))
      const ticket = get(pool.begin(lease, n)).ticket
      const handle = device.createBuffer({ label: spec.page, bytes: n, words: 4, usage: ['storage'] })
      buffers.set(lease.slot, handle)
      const bytes = new Uint8Array(n).fill(n)
      device.writeBuffer(handle, 0, bytes)
      get(pool.ready(ticket, digest(bytes)))
      return lease
    }
    const readPages = (pages: Lease[]) => {
      const encoder = device.begin(0)
      const answers = Promise.all(pages.map((lease) => encoder.read(buffers.get(lease.slot)!)))
      encoder.submit()
      return answers.then((results) =>
        results.map((r, i) => {
          const data = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength)
          expect(digest(data) === page(data.length).artifactDigest, 'readback ' + pages[i].slot)
          return data.length
        }),
      )
    }
    const [parent, old, next] = fixture.bytes
    const resources = [allocate(parent), allocate(old)]
    const readback: number[] = []
    get(pool.publish(resources))
    const pending = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    async function create(use: 'play' | 'preview') {
      const v = await view({ document: scene, world, camera: portrait, size: [232, 100], frames: 1 })
      const options = settings(v.id, use)
      const output = cinematicOutput<Frame>(v, options.scope, (f) => ({
        camera: cameraFor(f.pose),
        world: worldAt(f.candidate.observation.at),
        producerUs: Math.round((f.candidate.observation.at * 1e6) / 60),
      }))
      const player = get(
        presentation(plan, options, {
          historyStep: output.historyStep,
          async submit(f) {
            if (paired && f.candidate.trace.frame === 1080 && use === 'play') {
              pending.resolve()
              await resume.promise
            }
            return output.submit(f)
          },
        }),
      )
      let seq = 0,
        gameTime = 120
      return {
        async resumeGameplay(reply: Response, previous: Pose) {
          // Hand the same borrowed view back to the game. Only the host's committed fields move the rig.
          const [walk, boarded, activated] = reply.values
          const live = worldAt(reply.tick)
          const follow = 0.15 * walk + 0.45 * boarded
          await v.update({
            camera: cameraFor({ ...previous, position: [follow, 1, 8] }),
            world: {
              ...live,
              id: v.inspect().world,
              instances: live.instances.map((i) => {
                if (i.id === 'panel' && activated) return { ...i, surface: 'red' }
                if (!i.position || !['red', 'chest', 'left', 'right'].includes(i.id)) return i
                const [x, y, z] = i.position
                return { ...i, position: [x + follow, y + boarded * 0.25, z] as const }
              }),
            },
          })
          const time = reply.tick / 60
          v.render({ time, delta: time - gameTime, cut: false })
          gameTime = time
        },
        async show(frame: number, seek = false, late = false) {
          const r = request(frame, ++seq, use === 'play' ? 'live' : 'take', seek ? 'seek' : 'advance')
          const input = {
            ...r,
            aspect: 2.32,
            ...(late
              ? {
                  ready: false,
                  elapsedMs: 300,
                  fallback: {
                    position: [0, 1, 9] as const,
                    rotation: [0, 0, 0, 1] as const,
                    lens: { kind: 'perspective' as const, verticalRad: 1, nearM: 0.1, farM: 1000 },
                  },
                }
              : {}),
          }
          const out = get(await player.present(input))
          expect(out.receipt.view === v.id && out.receipt.sequence === seq, 'receipt')
          return out
        },
        linear: async () => Array.from((await v.capture('scene.resolved')).data),
        async pixels(save = false) {
          const image = develop(await v.capture('scene.resolved'), 1, portrait)
          const bytes = Uint8Array.from(image.data, (x) => Math.round(255 * Math.min(1, x)))
          const min = bytes.reduce((x, y) => Math.min(x, y), 255),
            max = bytes.reduce((x, y) => Math.max(x, y), 0)
          expect(max - min > 8, 'flat capture ' + min + ' ' + max)
          return {
            min,
            max,
            hash: digest(bytes),
            ...(save ? { rgb: btoa(Array.from(bytes, (x) => String.fromCharCode(x)).join('')) } : {}),
          }
        },
        dispose() {
          player.dispose()
          output.dispose()
          v.dispose()
        },
      }
    }
    const main = await create('play'),
      guest = paired ? await create('preview') : undefined
    const ctl = controls({ player: 'p', role: 'actor', generation: 3, owner: 'player' })
    const lease = get(enter(ctl, { owner: 'scene', channels: ['move', 'look'], generation: 3 }))
    const checkpoints = new Set([
      0, 239, 240, 575, 576, 1079, 1080, 1081, 1344, 1800, 2112, 2591, 2592, 2593, 2879, 2880,
    ])
    const evidence = []
    const trajectory: { frame: number; tick: number; pose: Pose }[] = []
    const postCut: number[][] = []
    const cutControl: { frame: number; max: number; p95: number }[] = []

    let heldBytes = 0,
      settledBytes = 0,
      dissolve = '',
      latency = 0
    const input: (string | undefined)[] = []
    const driver = globalThis as typeof globalThis & {
      keyEdge: (edge: 'down' | 'up', key?: string) => Promise<void>
      sendAction: (action: Action) => Promise<Response>
    }
    let edgeSeq = 80
    const actions: Action[] = []
    const gameplay: { reply: Response; pixels: string; action: Action }[] = []
    const dispatch = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.repeat) return
      const action =
        event.code === 'KeyW'
          ? 'move'
          : event.code === 'KeyB'
            ? 'board'
            : event.code === 'KeyE'
              ? 'activate'
              : undefined
      if (!action) return
      const down = event.type === 'keydown'
      const owner = get(
        ctl.input(action === 'move' ? 'move' : 'interact', ++edgeSeq, down ? 'down' : 'up'),
      )
      if (action === 'move') input.push(owner)
      if (owner === 'player' && down) actions.push(action)
    }
    window.addEventListener('keydown', dispatch)
    window.addEventListener('keyup', dispatch)
    let views = 0
    const t = performance.now()
    for (let f = 0; f <= 2880; f++) {
      if (!full && !checkpoints.has(f)) continue
      const request = main.show(f)
      if (guest && f === 1080) {
        await pending.promise
        for (let i = 0; i < 4; i++)
          for (const frame of [2591, 2592, 2591]) {
            const inspected = await guest.show(frame, true)
            expect(inspected.receipt.cut && inspected.receipt.delta === 0, 'seek')
            views++
          }
        resume.resolve()
      }
      const result = await request
      if (f === 0) {
        const fence = get(pool.submit(resources))
        const confirmation = readPages(resources)
        const retiring = resources[1]
        pool.release(retiring)
        const denied = pool.reserve(page(next), capability)
        heldBytes = pool.stats().used + next
        expect(
          !denied.ok &&
            denied.error.code === 'cine.budget' &&
            denied.error.context.short === fixture.short &&
            buffers.has(retiring.slot),
          'pending fence',
        )
        readback.push(...(await confirmation))
        pool.complete(fence)
        expect(!buffers.has(retiring.slot), 'completed fence')
        resources[1] = allocate(next)
        get(pool.publish(resources, { parent: fixture.parent, children: fixture.children }))
        const finalFence = get(pool.submit(resources))
        readback.push(...(await readPages(resources)))
        pool.complete(finalFence)
        settledBytes = pool.stats().used
        expect(
          heldBytes === 144 && settledBytes === fixture.after && readback.join(',') === '32,48,32,64',
          'retirement',
        )
      }
      if (full && f >= 1080 && f <= 1082) postCut.push(await main.linear())
      if (full && [2590, 2592, 2594, 2878, 2880].includes(f))
        trajectory.push({ frame: f, tick: result.trace.tick, pose: result.pose })
      if (f === 2879) await driver.keyEdge('down')
      if (result.receipt.cut !== (f === 0 || plan.data.cuts.includes(f))) throw Error('cut ' + f)
      if (checkpoints.has(f)) {
        const { cut, delta, submission, deviceGeneration } = result.receipt
        evidence.push({
          frame: f,
          cut,
          delta,
          submission,
          deviceGeneration,
          section: result.trace.section,
          rig: result.trace.rig,
          tick: result.trace.tick,
          pose: digest(result.pose),
          sequence: result.receipt.sequence,
          pixels: await main.pixels(true),
        })
      }
      if (guest && f === 1080) {
        const a = await main.linear(),
          b = await guest.linear()
        const result = get(transition('dissolve', a, b, 0.25))
        expect(
          a.some((x, i) => Math.abs(x - b[i]) > 0.001),
          'distinct views',
        )
        expect(
          result.linear.every((x, i) => x === 0.75 * a[i] + 0.25 * b[i]),
          'linear transition',
        )
        dissolve = digest(new Uint8Array(Float32Array.from(result.linear).buffer))
        const start = performance.now()
        await new Promise((resolve) => setTimeout(resolve, 300))
        latency = performance.now() - start
        const proxy = await guest.show(2592, false, true)
        const after = await guest.show(2593)
        expect(proxy.quality === 'markedProxy' && after.quality === 'exact', 'late')
        guest.dispose()
      }
      if (f === 2880) {
        expect(!actions.length, 'held scene key forwarded to game')
        get(exit(ctl, lease, 'normal'))
        await driver.keyEdge('up')
        await driver.keyEdge('down')
        expect(input[0] === 'scene' && input[1] === undefined && input[2] === 'player', 'handoff')
        for (const key of ['KeyW', 'KeyB', 'KeyE']) {
          if (key !== 'KeyW') {
            await driver.keyEdge('down', key)
            await driver.keyEdge('up', key)
          }
          const action = actions.shift()
          if (!action || actions.length) throw Error('unexpected gameplay input')
          const reply = await driver.sendAction(action)
          await main.resumeGameplay(reply, result.pose)
          gameplay.push({ action, reply, pixels: (await main.pixels()).hash })
        }
      }
      if (f % 16 === 0) await device.idle()
    }
    expect(ctl.owner('look') === 'player', 'lease')
    await device.idle()
    window.removeEventListener('keydown', dispatch)
    window.removeEventListener('keyup', dispatch)
    await driver.keyEdge('up')
    for (const lease of resources) pool.release(lease)
    expect(buffers.size === 0, 'live pages')
    main.dispose()
    if (full) {
      const fresh = await create('play')
      for (let i = 0; i < postCut.length; i++) {
        const frame = 1080 + i
        await fresh.show(frame)
        const ref = await fresh.linear()
        const diff = Float32Array.from(ref, (x, k) => Math.abs(x - postCut[i][k])).sort()
        const max = diff[diff.length - 1]
        cutControl.push({ frame, max, p95: diff[Math.ceil(diff.length * 0.95) - 1] })
      }
      fresh.dispose()
    }
    return {
      plan: plan.digest,
      trajectory,
      gameplay,
      cutControl,
      api,
      full,
      requestedBytes: heldBytes,
      readback,
      settledBytes,
      latency,
      dissolve,
      input,
      frames: full ? 2881 : checkpoints.size,
      views,
      evidence,
      elapsedMs: performance.now() - t,
    }
  } finally {
    close()
  }
}
Object.assign(globalThis, { exercise })
