import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { authorize } from 'everlight-engine/observation'
import { spatialCounter } from '@everlight/rendering/device'
import { expected, matched, samples, sizes } from './series.mjs'

function check(condition, message) {
  if (!condition) throw Error(message)
}
function compare(got, ref) {
  check(
    got.count === ref.count && got.bins[0] === ref.bins[0] && got.bins[1] === ref.bins[1],
    JSON.stringify({ got, ref }),
  )
}
async function rejected(action, code) {
  try {
    await action()
  } catch (error) {
    if (error?.data?.code === code) return code
    throw error
  }
  throw Error('Expected ' + code)
}
function permit() {
  const grant = authorize({
    id: 'measure',
    scope: 'test',
    generation: 1,
    fields: ['mask'],
    span: [0, 5],
  })
  return { grant, revision: 4, field: 'mask', at: 2 }
}

export async function run(backend) {
  const gpu = backend === 'webgpu'
  const canvas = document.createElement('canvas')
  const device = gpu ? await createWebGPUDevice() : await createWebGL2Device({ canvas })
  const adapter = gpu ? device.gpu.adapterInfo : null
  const gl = gpu ? null : canvas.getContext('webgl2')
  const debug = gl?.getExtension('WEBGL_debug_renderer_info')
  const description = gpu
    ? {
        architecture: adapter.architecture,
        vendor: adapter.vendor,
        description: adapter.description,
        fallback: adapter.isFallbackAdapter,
      }
    : {
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        version: gl.getParameter(gl.VERSION),
      }
  check(!description.fallback, 'Hardware adapter required')
  const counter = spatialCounter(device)
  const trials = [],
    checks = { histograms: [] }
  const opts = { mode: gpu ? 'gpu' : 'prefer' }
  const revision = permit()
  async function fresh(data, options, ref) {
    const t = performance.now()
    const page = await counter.stage(data, revision, options)
    try {
      const counts = await page.read()
      const totalMs = performance.now() - t
      compare(counts, ref)
      return { totalMs, ...page.prepare, ...counts }
    } finally {
      page.release()
    }
  }
  try {
    const started = performance.now()
    const firstData = samples(64 ** 2)
    const cold = await fresh(firstData, opts, expected(firstData))
    checks.cold = { ...cold, withDataMs: performance.now() - started }
    checks.invalid = await rejected(
      () => counter.stage(Uint32Array.of(3), revision, opts),
      'analysis.binary',
    )
    const short = spatialCounter(device, firstData.byteLength - 1)
    checks.budget = await rejected(() => short.stage(firstData, revision, opts), 'analysis.budget')
    short.dispose()
    const cancel = new AbortController()
    const aborted = await counter.stage(firstData, { ...permit(), signal: cancel.signal }, opts)
    cancel.abort()
    try {
      checks.aborted = await rejected(() => aborted.read(), 'analysis.cancelled')
    } finally {
      aborted.release()
    }
    let current = 4
    const stale = await counter.stage(firstData, { ...permit(), latest: () => current }, opts)
    current++
    try {
      checks.stale = await rejected(() => stale.read(), 'analysis.revisionConflict')
    } finally {
      stale.release()
    }
    if (!gpu) {
      checks.strict = await rejected(
        () => counter.stage(firstData, revision, { mode: 'gpu' }),
        'analysis.unsupported',
      )
      check(
        cold.backend === 'cpu' && cold.uploadBytes === 0 && cold.readbackBytes === 0,
        'unexpected WebGL upload',
      )
    }
    for (const n of sizes) {
      const data = samples(n)
      for (const change of ['none', 'first', 'tail', 'mask']) {
        const variant = data.slice()
        if (change === 'first') variant[0] ^= 1
        if (change === 'tail') variant[n - 1] ^= 1
        if (change === 'mask') for (let i = 0; i < n; i += 11) variant[i] = 2
        const ref = expected(variant)
        const got = await fresh(variant, opts, ref)
        const outputBytes = gpu ? 4 * Math.ceil(n / 256) : 0
        check(got.readbackBytes === outputBytes && got.uploadBytes === (gpu ? 4 * n : 0), 'partial size')
        checks.histograms.push({
          n,
          change,
          expected: ref,
          count: got.count,
          bins: got.bins,
          backend: got.backend,
          readbackBytes: got.readbackBytes,
          uploadBytes: got.uploadBytes,
        })
      }
      const ref = expected(data)
      const pinned = await counter.stage(data, revision, { ...opts, resident: true })
      try {
        const resident = async () => {
          const t = performance.now()
          const counts = await pinned.read()
          const totalMs = performance.now() - t
          compare(counts, ref)
          check(counts.backend === (gpu ? 'webgpu' : 'cpu-readback'), 'wrong resident backend')
          return { totalMs, ...counts }
        }
        const result = await matched({
          cpu: () => fresh(data, { mode: 'cpu' }, ref),
          repeatCPU: () => fresh(data, { mode: 'cpu' }, ref),
          prepareAndRead: () => fresh(data, { ...opts, resident: true }, ref),
          resident,
        })
        trials.push({ n, layout: 'binary u32 / 2 excluded', residentPrepare: pinned.prepare, ...result })
      } finally {
        pinned.release()
      }
    }
    const revoked = permit()
    const before = counter.stats()
    const source = await counter.stage(firstData, revoked, {
      ...opts,
      resident: true,
      submitted: () => revoked.grant.revoke(),
    })
    if (!gpu) revoked.grant.revoke()
    try {
      checks.revoke = await rejected(() => source.read(), 'analysis.authority')
    } finally {
      source.release()
    }
    const after = counter.stats()
    check(
      before.reads === after.reads &&
        before.retries === after.retries &&
        before.publications === after.publications,
      'read or publication after revoke',
    )
    checks.revokeDelta = {
      reads: after.reads - before.reads,
      retries: after.retries - before.retries,
      publications: after.publications - before.publications,
    }
    if (gpu) {
      let live = 0
      const page = await counter.stage(firstData, permit(), {
        mode: 'prefer',
        submitted: () => {
          page.release()
          live = counter.stats().used
        },
      })
      checks.cancel = await rejected(() => page.read(), 'analysis.authority')
      check(live > 0 && counter.stats().used === 0, 'released before completion')
      checks.inFlightLeaseBytes = live
      // Destroy the real device after submitting, and wait for the native loss notification.
      const loss = await counter.stage(firstData, permit(), {
        mode: 'prefer',
        submitted: async () => {
          device.gpu.destroy()
          await device.lost
        },
      })
      try {
        const recovered = await loss.read()
        compare(recovered, expected(firstData))
        check(
          recovered.backend === 'cpu-retry' && counter.stats().retries === 1,
          'expected one loss recovery',
        )
        checks.loss = recovered.backend
      } finally {
        loss.release()
      }
    }
    const stats = counter.stats()
    check(stats.used === 0 && stats.earlyRelease === 0, 'unreleased bytes or premature release')
    checks.stats = stats
    return { device: description, checks, trials }
  } finally {
    counter.dispose()
    device.dispose()
  }
}
