/** Delayed asset delivery and per-grant broadcast visibility on retained device views. */
import { open, type Backend } from '../../packages/rendering/tests/gpu/temporal.kit'
import { photograph, portrait } from '../../packages/rendering/tests/gpu/camera.world'
import { cinematicOutput } from '../../packages/rendering/src/integration/cinematic'
import type { Mesh, RenderWorld } from '../../packages/rendering/src/host'
import { get, plan, request, settings } from './fixture'
import { cameraFor, worldAt } from './stage'
import { presentation, type Frame } from '../../packages/engine/src/cinematic/render'
import {
  authorize,
  demand,
  pagePool,
  pin,
  type Grant,
} from '../../packages/engine/src/observation/index'
import { perspective } from '../../packages/engine/src/camera/index'
import { choose, type Choice } from '../../packages/engine/src/cinematic/director'
import { digest } from '../../packages/engine/src/cinematic/data'
import samples from '../../docs/features/cinematic-engine/fixtures/02/cases.json' with { type: 'json' }

export type Assets = Record<string, { bytes: number; digest: string }>
const delay = samples.cases['P1-C'],
  director = samples.cases['P4-A']
const size = [232, 100] as const
const aspect = size[0] / size[1]
const fallback = { position: [0, 1, 9] as const, rotation: [0, 0, 0, 1] as const, lens: perspective(1) }
function check(value: unknown, label: string): asserts value {
  if (!value) throw Error(label)
}
function mesh(data: Uint8Array): Mesh {
  const body = JSON.parse(new TextDecoder().decode(data))
  return {
    id: body.id,
    positions: new Float32Array(body.positions),
    normals: new Float32Array(body.normals),
    uvs: new Float32Array(body.uvs),
    indices: new Uint32Array(body.indices),
  }
}
function decorate(tick: number, asset?: Mesh): RenderWorld {
  const stage = worldAt(tick)
  if (!asset) return stage
  return {
    ...stage,
    id: 'stage-' + asset.id,
    meshes: [...stage.meshes, asset],
    instances: [
      ...stage.instances,
      { id: 'coverage', mesh: asset.id, surface: 'red', position: [1, 1.4, 1] },
    ],
  }
}
async function read(name: string) {
  const then = performance.now()
  const response = await fetch('/visibility/' + name, { cache: 'no-store' })
  check(response.ok, 'load ' + name)
  const bytes = new Uint8Array(await response.arrayBuffer())
  return { bytes, elapsedMs: performance.now() - then }
}

async function setup(api: Backend) {
  const kit = await open(api)
  check(kit.device.capabilities.backend === api, 'device')
  async function player(use: 'play' | 'preview' | 'watch' | 'master') {
    const v = await kit.view({
      document: photograph(),
      world: worldAt(0),
      camera: portrait,
      size,
      frames: 1,
    })
    const options = settings(v.id, use)
    let asset: Mesh | undefined,
      zoom = 1,
      submissions = 0
    const out = cinematicOutput<Frame>(v, options.scope, (f) => {
      submissions++
      const at = f.candidate.observation.at
      const lens = f.pose.lens
      check(lens.kind === 'perspective', 'lens')
      return {
        camera: cameraFor({
          ...f.pose,
          lens: perspective(lens.verticalRad / zoom, lens.nearM, lens.farM),
        }),
        world: decorate(at, f.quality === 'exact' ? asset : undefined),
        producerUs: Math.round((at * 1e6) / 60),
      }
    })
    const active = get(presentation(plan, options, out))
    return {
      active,
      submissions: () => submissions,
      bind(m: Mesh, n = 1) {
        asset = m
        zoom = n
      },
      async pixels() {
        const { data, channels, width, height } = await v.capture('display.color')
        check(width === size[0] && height === size[1] && channels >= 3, 'capture size')
        const rgb = new Uint8Array(width * height * 3)
        let lo = 255,
          hi = 0
        for (let i = 0, k = 0; i < data.length; i += channels)
          for (let c = 0; c < 3; c++) {
            const x = data[i + c]
            check(Number.isFinite(x), 'non-finite color')
            const y = Math.round(255 * Math.max(0, Math.min(1, x)))
            rgb[k++] = y
            lo = Math.min(lo, y)
            hi = Math.max(hi, y)
          }
        check(hi - lo > 8, 'flat picture')
        let packed = ''
        for (let i = 0; i < rgb.length; i += 8192)
          packed += String.fromCharCode(...rgb.subarray(i, i + 8192))
        return { hash: digest(rgb), rgb: btoa(packed) }
      },
      dispose() {
        active.dispose()
        out.dispose()
        v.dispose()
      },
    }
  }
  return { player, close: kit.close }
}

/** A delayed read has an immutable source, but only a current reader can publish it. */
async function late(api: Backend, assets: Assets) {
  const kit = await setup(api)
  try {
    const play = await kit.player('play'),
      edit = await kit.player('preview')
    const pool = pagePool(api, 1 << 20)
    const dest = delay.destination
    const areas = get(demand({ xM: 0, speed: 0, leadSeconds: 0, cutM: -640, space: 'm' })).areas
    check(areas.includes(-10), 'cut demand')
    function load(g: Grant) {
      const meta = assets[dest]
      const lease = get(
        pool.reserve(
          {
            page: dest,
            grantClass: g.id,
            quality: 'fine',
            artifactDigest: meta.digest,
            output: 'mesh',
            bytes: meta.bytes,
          },
          g,
        ),
      )
      const { ticket } = get(pool.begin(lease, 1 << 20))
      const transfer = read(dest).then(({ bytes, elapsedMs }) => {
        check(elapsedMs >= delay.lateMs && bytes.length === meta.bytes, 'late load')
        const hash = digest(bytes)
        check(hash === meta.digest, 'mesh identity')
        const ready = pool.ready(ticket, hash)
        return { ready, bytes, elapsedMs }
      })
      return { lease, transfer }
    }
    const stale = settings('withdrawn').grant,
      first = load(stale)
    stale.revoke()
    const old = await first.transfer
    check(!old.ready.ok && old.ready.error.code === 'cine.stale', 'late result published')
    check(!pool.publish([first.lease]).ok && pool.stats().used === 0, 'revoked reservation')
    const grant = settings('recovery').grant,
      second = load(grant)
    check(second.lease.request !== first.lease.request, 'request identity')
    const firstGroup = pool.resident(grant)
    const displayed = []
    for (const [v, source] of [
      [play, 'live'],
      [edit, 'take'],
    ] as const) {
      const result = get(
        await v.active.present({
          ...request(0, 1, source),
          aspect,
          ready: firstGroup.length > 0,
          fallback,
        }),
      )
      check(result.quality === (source === 'live' ? 'safeView' : 'markedProxy'), 'missing fallback')
      displayed.push({ quality: result.quality, receipt: result.receipt, pixels: await v.pixels() })
    }
    const fresh = await second.transfer
    get(fresh.ready)
    get(pool.publish([second.lease]))
    check(!firstGroup.length && pool.resident(grant).length === 1, 'group publication')
    const geometry = mesh(fresh.bytes)
    check(geometry.id === dest, 'destination')
    for (const [v, source] of [
      [play, 'live'],
      [edit, 'take'],
    ] as const) {
      v.bind(geometry)
      const result = get(
        await v.active.present({
          ...request(1, 2, source),
          aspect,
          ready: pool.resident(grant).length > 0,
        }),
      )
      check(result.quality === 'exact' && result.receipt.cut && result.receipt.delta === 0, 'recovery')
      const pixels = await v.pixels()
      check(pixels.hash !== displayed[source === 'live' ? 0 : 1].pixels.hash, 'substitute persisted')
      displayed.push({ quality: result.quality, receipt: result.receipt, pixels })
    }
    pool.release(second.lease)
    play.dispose()
    edit.dispose()
    return {
      areas,
      latencyMs: [old.elapsedMs, fresh.elapsedMs],
      rejected: old.ready.error.code,
      requests: [first.lease.request, second.lease.request],
      displayed,
    }
  } finally {
    kit.close()
  }
}

/** Give the file producer a real failed frame at a measured deadline, with no device submission. */
async function timeout(api: Backend) {
  const kit = await setup(api)
  try {
    const master = await kit.player('master')
    const query = { ...request(0, 1), aspect, ready: false }
    const waiting = await master.active.present(query)
    check(!waiting.ok && waiting.error.code === 'cine.notReady', 'premature failure')
    const { bytes, elapsedMs } = await read(delay.absent)
    check(!bytes.length && elapsedMs >= delay.timeoutMs, 'absent mesh')
    const result = await master.active.present({ ...query, elapsedMs })
    check(!result.ok && result.error.code === 'cine.missing', 'fail closed')
    check(!master.active.inspect() && !master.submissions(), 'master submitted without asset')
    master.dispose()
    return { elapsedMs, code: result.error.code, submissions: master.submissions() }
  } finally {
    kit.close()
  }
}

/** Only public shot scores may affect lens, HTTP reads, world geometry and final RGB bytes. */
async function watch(api: Backend, assets: Assets, hiddenX: number) {
  const kit = await setup(api)
  try {
    const watch = await kit.player('watch')
    const grant = authorize({
      id: 'broadcast',
      scope: 'testWorld',
      generation: 3,
      span: [0, 100],
      fields: ['arch', 'bank'],
    })
    let previous: Choice | undefined
    const frames = [],
      decisions = []
    const rules = {
      safe: 'fixed',
      holdTicks: director.holdTicks,
      stableTicks: director.stableTicks,
      margin: director.margin,
      shots: [
        { id: 'arch', field: 'arch', pages: ['arch'], zoom: 1 },
        { id: 'bank', field: 'bank', pages: ['bank'], zoom: 1.5 },
        { id: 'private', field: 'private', pages: ['forbidden'], zoom: 3 },
      ],
    }
    for (let t = 0; t <= 45; t++) {
      const [arch, bank] = director.scores[t < 20 ? 0 : t < 40 ? 1 : 2]
      const values = { arch, bank, hiddenX, private: hiddenX > 0 ? 100 : 0 }
      const obs = get(
        pin(
          {
            source: 'public',
            scope: grant.scope,
            generation: 3,
            revision: 7,
            at: t,
            committedThrough: t,
            values,
          },
          grant,
        ),
      )
      const selected: Choice = get(choose(obs, rules, previous))
      obs.release()
      check(selected.id === (t < 45 ? 'arch' : 'bank'), 'unexpected public shot ' + t)
      previous = selected
      const { id, score, zoom, pages, reason } = selected
      decisions.push({ tick: t, id, score, zoom, pages, reason })
      if (t !== 0 && t !== 45) continue
      check(pages.length === 1 && pages[0] === id, 'request key')
      const data = await read(pages[0])
      check(digest(data.bytes) === assets[id].digest, 'public asset digest')
      watch.bind(mesh(data.bytes), zoom)
      const r = request(t === 0 ? 0 : 18, frames.length + 1, 'public')
      const sample = {
        ...r,
        aspect,
        observation: { ...r.observation, values: { ...r.observation.values, ...values } },
      }
      const result = get(await watch.active.present(sample))
      const repeated = get(
        await watch.active.present({
          ...sample,
          observation: {
            ...sample.observation,
            values: { ...sample.observation.values, hiddenX: -hiddenX, private: 100 - values.private },
          },
        }),
      )
      check(
        repeated.receipt.submission === result.receipt.submission &&
          watch.submissions() === frames.length + 1,
        'hidden duplicate',
      )
      frames.push({
        id,
        input: result.trace.inputDigest,
        receipt: result.receipt,
        pixels: await watch.pixels(),
      })
    }
    check(frames[0].pixels.hash !== frames[1].pixels.hash, 'public shot not reflected in image')
    grant.revoke()
    watch.dispose()
    return { decisions, frames }
  } finally {
    kit.close()
  }
}
export type Visibility = { late: typeof late; watch: typeof watch; timeout: typeof timeout }
Object.assign(globalThis, { visibility: { late, watch, timeout } })
