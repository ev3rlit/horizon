/** Device-side face overlap, replacement and fence exercise. No game or camera is needed. */
import { createWebGL2Device } from '../../packages/rendering/src/device/webgl2'
import { createWebGPUDevice } from '../../packages/rendering/src/device/webgpu'
import type { Device, DeviceBuffer } from '../../packages/rendering/src/device/types'
import type { LinkedProgram } from '../../packages/rendering/src/shader/types'
import { wgslProgram } from '../../packages/rendering/tests/wgsl-program'
import { digest } from '../../packages/engine/src/cinematic/data'
import { authorize, pagePool, type Lease, type Page } from '../../packages/engine/src/observation/index'
import type { Result } from '../../packages/engine/src/cinematic/result'
import cases from '../../docs/features/cinematic-engine/fixtures/02/cases.json' with { type: 'json' }

type Api = 'webgpu' | 'webgl2'
const { parent, children, bad } = cases.cases['P3-C']
const width = 64,
  height = 16
const stride = 16
const perFace = stride * 6
const source = (code: string) => ({
  code,
  lines: code.split('\n').map((_, i) => ({ origin: 'coverage', line: i + 1 })),
})
// At each fragment add one quarter to red. Green identifies the source face,
// blue identifies the replacement revision. No depth test can hide a duplicate.
const program: LinkedProgram = {
  ...wgslProgram(
    'coverage',
    ['vertex', 'fragment'],
    [],
    `
struct Varying {
 @builtin(position) position: vec4f,
 @location(0) @interpolate(flat) code: vec2f,
}
@vertex fn vertex(@location(0) xy: vec2f, @location(1) code: vec2f) -> Varying {
 return Varying(vec4f(xy, 0.5, 1.0), code);
}
@fragment fn fragment(input: Varying) -> @location(0) vec4f {
 return vec4f(0.25, input.code * 0.125, 1.0);
}`,
  ),
  glsl: {
    vertex: source(`#version 300 es
precision highp float;
layout(location=0) in vec2 xy;
layout(location=1) in vec2 identityCode;
flat out vec2 v;
void main(){
 gl_Position = vec4(xy.x, -xy.y, 0.5, 1.0);
 v = identityCode;
}`),
    fragment: source(`#version 300 es
precision highp float;
flat in vec2 v;
out vec4 color;
void main(){ color=vec4(0.25, v * 0.125, 1.0); }`),
    samplers: [],
  },
}
async function screen(api: Api) {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const device: Device = await (api === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({
    canvas,
    debug: true,
  })
  ensure(device.capabilities.backend === api, 'device')
  device.resize(width, height)
  const image = device.createTexture({
    label: 'coverage',
    format: 'rgba16float',
    shape: '2d',
    width,
    height,
    depth: 1,
    mips: 1,
    store: false,
    render: true,
  })
  const pipeline = await device.createPipeline({
    program,
    targets: [{ format: 'rgba16float', blend: 'add' }],
    raster: {
      cull: 'none',
      topology: 'triangles',
      vertices: [
        {
          stride,
          step: 'vertex',
          attributes: [
            { type: 'vec2f', location: 0, offset: 0 },
            { type: 'vec2f', location: 1, offset: 8 },
          ],
        },
      ],
    },
  })
  return { device, pipeline, image }
}
function ensure(value: unknown, label: string): asserts value {
  if (!value) throw Error(label)
}
function take<T>(r: Result<T>) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function patch(name: string, faces: readonly number[], revision: number) {
  const vertices = Float32Array.from(
    faces.flatMap((face) => {
      const a = face * 0.5 - 1,
        b = a + 0.5
      return [
        [a, -1],
        [b, -1],
        [a, 1],
        [a, 1],
        [b, -1],
        [b, 1],
      ].flatMap(([x, y]) => [x, y, face + 1, revision])
    }),
  )
  const spec: Page = {
    page: name,
    grantClass: 'public',
    artifactDigest: digest(new Uint8Array(vertices.buffer)),
    output: 'faces',
    quality: 'exact',
    bytes: vertices.byteLength,
  }
  return { spec, vertices }
}
type Patch = ReturnType<typeof patch>
type Image = {
  name: string
  present: boolean
  submission: number
  generation: number
  slots: number[]
  rgba32: string
  sha256: string
}

/** Draw only the resident pages selected at the opening of a display group. */
async function exercise(api: Api) {
  let gpu = await screen(api),
    sealed = false,
    submission = 0
  const buffers = new Map<number, { buffer: DeviceBuffer; count: number }>()
  const images: Image[] = []
  const retired: number[] = [],
    denials: { step: string; code: string }[] = []
  const pool = pagePool(api, 9 * perFace, (slot) => {
    const live = buffers.get(slot)
    if (!live) return
    if (!sealed) gpu.device.release(live.buffer)
    buffers.delete(slot)
    retired.push(slot)
  })
  const grant = () =>
    authorize({ id: 'public', scope: 'fold', generation: 3, fields: ['faces'], span: [0, 64] })
  const game = grant(),
    guest = grant()
  const original = patch('surface', parent, 1)
  const fine = [patch('surface', children[0], 2), patch('tail', children[1], 2)]
  function reject(step: string, r: Result<unknown>, code: string) {
    ensure(!r.ok && r.error.code === 'cine.' + code, step + ' must fail with ' + code)
    denials.push({ step, code: r.error.code })
  }
  function start(p: Patch) {
    const lease = take(pool.reserve(p.spec, game))
    reject('under-aligned transfer', pool.begin(lease, 1), 'budget')
    const ticket = take(pool.begin(lease, p.spec.bytes)).ticket
    const buffer = gpu.device.createBuffer({
      label: p.spec.page,
      bytes: p.spec.bytes,
      words: 4,
      usage: ['vertex'],
    })
    gpu.device.writeBuffer(buffer, 0, p.vertices)
    buffers.set(lease.slot, { buffer, count: p.vertices.length / 4 })
    return { lease, ticket, finish: () => pool.ready(ticket, p.spec.artifactDigest) }
  }
  function prepared(p: Patch) {
    const pending = start(p)
    take(pending.finish())
    return pending.lease
  }
  function verifyResident(expected: readonly Patch[]) {
    const active = pool.resident(game)
    ensure(
      active.length === expected.length &&
        expected.every((p) => active.some((page) => page.artifactDigest === p.spec.artifactDigest)),
      'wrong revision',
    )
  }
  function draw(name: string, leases: readonly Lease[], present = true) {
    // Fault probes read an isolated attachment and never present a rejected group.
    const fence = present ? take(pool.submit(leases)) : undefined
    const { device, image, pipeline } = gpu
    const target = { texture: image, mip: 0, layer: 0 }
    const serial = ++submission
    const encoder = device.begin(serial)
    const generation = pool.stats().generation
    encoder.raster({
      label: 'coverage',
      colors: [{ ...target, load: 'clear', clear: [0, 0, 0, 0] }],
      viewport: { x: 0, y: 0, width, height },
      batches: leases.map((l) => {
        const live = buffers.get(l.slot)
        ensure(live && l.generation === generation, 'released buffer')
        return {
          pipeline,
          bindings: [],
          vertices: [live.buffer],
          draw: { kind: 'vertices', count: live.count, instances: 1 },
        }
      }),
    })
    const read = encoder.read(target)
    if (present) encoder.present(image)
    encoder.submit()
    async function finish() {
      const pixels = await read
      await device.idle()
      ensure(
        pixels.data instanceof Float32Array &&
          pixels.channels === 4 &&
          pixels.width === width &&
          pixels.height === height,
        'readback',
      )
      const bytes = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 4096)
        binary += String.fromCharCode(...bytes.subarray(i, i + 4096))
      images.push({
        name,
        present,
        submission: serial,
        generation,
        slots: leases.map((l) => l.slot),
        rgba32: btoa(binary),
        sha256: digest(bytes),
      })
      if (fence) pool.complete(fence)
    }
    return { fence, finish }
  }
  try {
    const base = prepared(original)
    take(pool.publish([base]))
    const observer = take(pool.reserve(original.spec, guest))
    ensure(observer.slot === base.slot, 'sharing')
    await draw('parent', [base]).finish()
    // All flaws use real page data. A second draw after refusal must still show the full parent.
    for (const [name, sets] of [
      ['duplicate-gap', bad],
      ['gap', [[0, 1], [2]]],
      [
        'duplicate',
        [
          [0, 1],
          [1, 2, 3],
        ],
      ],
    ] as const) {
      const candidate = sets.map((faces, i) => prepared(patch(i ? 'tail' : 'surface', faces, 2)))
      reject(name, pool.publish(candidate, { parent, children: sets }), 'coverage')
      reject('refused submission', pool.submit(candidate), 'stale')
      await draw(name, candidate, false).finish()
      verifyResident([original])
      await draw('held-' + name, [base]).finish()
      for (const lease of candidate) pool.release(lease)
    }
    const first = prepared(fine[0]),
      stopped = start(fine[1])
    ensure(first.slot !== base.slot, 'same name aliased two revisions')
    const proof = { parent, children }
    reject('not all prepared', pool.publish([first, stopped.lease], proof), 'notReady')
    pool.release(stopped.lease)
    ensure(buffers.has(stopped.lease.slot), 'pending transfer reclaimed')
    await gpu.device.idle()
    reject('late cancelled transfer', stopped.finish(), 'stale')
    ensure(!buffers.has(stopped.lease.slot), 'transfer not reclaimed')
    verifyResident([original])
    await draw('held-cancel', [base]).finish()
    const second = prepared(fine[1]),
      replacement = [first, second]
    ensure(stopped.lease.request !== second.request, 'cancelled request reused')
    reject('incomplete mips', pool.publish(replacement, { ...proof, mips: false }), 'mip')
    reject('missing material', pool.publish(replacement, { ...proof, material: false }), 'missing')
    verifyResident([original])
    await draw('held-material', [base]).finish()
    const prior = pool.resident(game)
    const heldA = draw('inflight-game', [base]),
      heldB = draw('inflight-watch', [observer])
    take(pool.publish(replacement, proof))
    pool.release(base)
    ensure(
      pool.resident(guest)[0]?.artifactDigest === original.spec.artifactDigest,
      'observer revision overwritten',
    )
    pool.release(observer)
    verifyResident(fine)
    ensure(
      prior.length === 1 && prior[0].artifactDigest === original.spec.artifactDigest,
      'group mutated',
    )
    const held = [pool.stats()]
    pool.complete({ ...heldA.fence! })
    ensure(buffers.has(base.slot) && pool.stats().retiring === 1, 'forged completion')
    const probe = patch('next', [0, 1], 3)
    reject('pending bytes', pool.reserve(probe.spec, game), 'budget')
    await heldA.finish()
    held.push(pool.stats())
    ensure(buffers.has(base.slot) && pool.stats().retiring === 1, 'reclaimed after just one fence')
    reject('remaining fence', pool.reserve(probe.spec, game), 'budget')
    await heldB.finish()
    held.push(pool.stats())
    ensure(!buffers.has(base.slot) && pool.stats().retiring === 0, 'not reclaimed')
    pool.release(take(pool.reserve(probe.spec, game)))
    await draw('children', replacement).finish()

    // Retire the actual device with an outstanding application-level transfer callback.
    const old = start(probe)
    const generation = old.lease.generation
    await gpu.device.idle()
    gpu.device.dispose()
    sealed = true
    const loss = await gpu.device.lost
    pool.lose()
    ensure(!buffers.size, 'lost handles')
    gpu = await screen(api)
    sealed = false
    const again = start(probe)
    ensure(again.lease.generation === generation + 1, 'device generation')
    reject('previous generation', old.finish(), 'stale')
    reject('old lease', pool.submit(replacement), 'stale')
    reject('old completion did not publish', pool.publish([again.lease]), 'notReady')
    ensure(!pool.resident(game).length, 'stale publication')
    take(again.finish())
    const final = [again.lease, prepared(patch('tail', [2, 3], 3))]
    take(pool.publish(final, proof))
    await draw('reopened', final).finish()
    for (const lease of final) pool.release(lease)
    ensure(!buffers.size && !pool.stats().used, 'resource leak')
    return { api, width, height, held, retired, denials, loss, images, final: pool.stats() }
  } finally {
    if (!sealed) gpu.device.dispose()
  }
}
export type CoverageDriver = typeof exercise
Object.assign(globalThis, { coverage: exercise })
