import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { supportedView } from '../../../src/three/debug-pipeline'
import { CameraHistory } from '../../../src/three/surface-buffer'
import { GpuTimer, passTimings, renderWindow } from '../../../src/three/diagnostics'
import { renderTo, present } from '../../../src/three/render-state'
import { previewRaster, previewTargetBytes } from '../../../src/three/frame-budget'
import { rasterSize } from '../../../packages/engine/src/policy'

test('preview capacity accounts for multisampling, half-float bloom and odd far-depth levels', () => {
  assert.deepEqual(previewTargetBytes(5, 3, 4), {
    hdr: 900,
    surfaces: 420,
    river: 0,
    bloom: 48,
    pyramid: 36,
    total: 1404,
  })
  assert.equal(previewTargetBytes(5, 3, 0).hdr, 180)
  assert.equal(previewTargetBytes(5, 3, 4, true).total, 1524)
  assert.throws(() => previewRaster(5, 3, 1, 512, 4, 95, true), RangeError)
  assert.equal(previewTargetBytes(32, 32, 4).bloom, 8 * (3 * 256 + 2 * (64 + 16 + 4 + 1)))
  for (const bad of [NaN, Infinity, -1, 0, 87, 88.5])
    assert.throws(() => previewRaster(100, 80, 1, 512, 4, bad), RangeError)
  for (const bad of [Infinity, 0, -1, NaN])
    assert.throws(() => previewTargetBytes(bad, 1, 4), RangeError)
})

test('longest preview edge matches exhaustive search without changing the unbudgeted raster', () => {
  for (const [w, h] of [
    [800, 333],
    [3, 651],
    [100, 101],
    [1023, 1],
    [1, 1],
  ]) {
    for (const scale of [0.5, 1, 1.75]) {
      const original = rasterSize(w, h, scale, 512)
      assert.deepEqual(previewRaster(w, h, scale, 512, 4), original)
      for (const limit of [88, 89, 1404, 17189, 320000, 2 ** 27]) {
        let desired = rasterSize(w, h, scale, 1)
        for (let edge = 2; edge <= 512; edge++) {
          const size = rasterSize(w, h, scale, edge)
          if (previewTargetBytes(...size, 4).total <= limit) desired = size
        }
        assert.deepEqual(previewRaster(w, h, scale, 512, 4, limit), desired)
      }
    }
  }
})

test('the opaque inspector respects both attachment limits and float target support', () => {
  const full = { maxAttachments: 3, maxAttachmentBytes: 24, floatTarget: true }
  assert.deepEqual(supportedView('normal', 3, full), { view: 'normal', level: 0 })
  assert.deepEqual(supportedView('depth', 3, full), { view: 'depth', level: 3 })
  for (const limited of [{ maxAttachments: 2 }, { maxAttachmentBytes: 23 }])
    assert.deepEqual(supportedView('normal', 0, { ...full, ...limited }), { view: 'depth', level: 0 })
  assert.deepEqual(supportedView('depth', 3, { ...full, floatTarget: false }), {
    view: 'depth',
    level: 0,
  })
  assert.deepEqual(supportedView('normal', 0, { ...full, floatTarget: false }), {
    view: 'depth',
    level: 0,
  })
})

test('camera history cannot cross cuts, backwards seeks, size changes or an explicit reset', () => {
  const history = new CameraHistory()
  const camera = new T.PerspectiveCamera()
  const origin = new T.Vector3()
  const draw = (t: number, w = 640, h = 360) => {
    history.begin(t, origin, w, h)
    const valid = history.valid.value
    history.commit(t, camera, origin, w, h)
    return valid
  }
  assert.equal(draw(1), 0)
  assert.equal(draw(1 + 1 / 24), 1)
  assert.equal(draw(0), 0)
  assert.equal(draw(0), 1)
  assert.equal(draw(4), 0)
  assert.equal(draw(4, 641), 0)
  assert.equal(draw(4, 641, 361), 0)
  assert.equal(draw(4, 641, 361), 1)
  history.reset()
  assert.equal(draw(4, 641, 361), 0)
})

test('GPU costs union the intervals of a repeated label without adding concurrent passes', () => {
  const sample = renderWindow(
    new BigUint64Array([5n, 11n, 1n, 6n, 3n, 4n, 4n, 13n, 13n, 14n].map((t) => t * 1000000n)),
  )
  assert.equal(sample?.ms, 13)
  assert.deepEqual(passTimings(sample, ['blur', 'blur', 'blur', 'opaque-mrt', 'blur']), [
    { name: 'blur', count: 4, ms: 11 },
    { name: 'opaque-mrt', count: 1, ms: 9 },
  ])
  assert.deepEqual(passTimings(sample), [])
  assert.deepEqual(passTimings(sample, ['missing']), [])
  assert.deepEqual(passTimings(null, []), [])
})

test('one WebGL timer brackets all draws, discards disjoint samples and releases failed queries', async () => {
  const log: string[] = []
  let disjoint = false,
    occupied = false,
    nanoseconds = 125000,
    ready = true
  const gl = {
    getExtension: () => ({ TIME_ELAPSED_EXT: 9, GPU_DISJOINT_EXT: 4 }),
    getQuery: () => occupied,
    createQuery: () => ({}),
    beginQuery: () => log.push('begin'),
    endQuery: () => log.push('end'),
    deleteQuery: () => log.push('delete'),
    getParameter: () => disjoint,
    isContextLost: () => false,
    QUERY_RESULT_AVAILABLE: 2,
    QUERY_RESULT: 3,
    getQueryParameter: (_: unknown, p: number) => (p === 2 ? ready : nanoseconds),
  }
  const device = { getContext: () => gl, backend: {} } as unknown as T.WebGPURenderer
  const lost = new AbortController()
  const timer = new GpuTimer(device, true, lost.signal)
  const draw = () => log.push('sky', 'rocks', 'river')
  assert.equal(await timer.sample(draw, true), 0.125)
  assert.equal(timer.invalid, false)
  assert.deepEqual(log.splice(0), ['begin', 'sky', 'rocks', 'river', 'end', 'delete'])
  nanoseconds = 9e9
  assert.equal(await timer.sample(draw), null)
  assert.equal(timer.invalid, true)
  assert.deepEqual(log.splice(0), ['begin', 'sky', 'rocks', 'river', 'end', 'delete'])
  assert.equal(timer.labels, undefined)
  assert.equal(
    await timer.sample(() => {
      disjoint = true
    }),
    null,
  )
  assert.deepEqual(log.splice(0), ['begin', 'end', 'delete'])
  disjoint = false
  occupied = true
  assert.equal(await timer.sample(draw), null)
  assert.deepEqual(log.splice(0), ['sky', 'rocks', 'river'])
  occupied = false
  await assert.rejects(
    timer.sample(() => {
      throw Error('render failed')
    }),
    /render failed/,
  )
  assert.deepEqual(log.splice(0), ['begin', 'end', 'delete'])
  ready = false
  const interrupted = timer.sample(draw)
  assert.equal(await timer.sample(draw), null)
  lost.abort()
  assert.equal(await interrupted, null)
  assert.deepEqual(log, ['begin', 'sky', 'rocks', 'river', 'end', 'sky', 'rocks', 'river', 'delete'])
})

test('failed scene and composite draws restore the parent subresource, color conversion and XR', () => {
  const parent = new T.RenderTarget()
  const nested = new T.RenderTarget()
  let binding = [parent, 3, 2]
  const fake = {
    getRenderTarget: () => binding[0],
    getActiveCubeFace: () => binding[1],
    getActiveMipmapLevel: () => binding[2],
    setRenderTarget: (target: T.RenderTarget, face = 0, mip = 0) => {
      binding = [target, face, mip]
    },
    toneMapping: T.ACESFilmicToneMapping,
    outputColorSpace: T.SRGBColorSpace,
    xr: { enabled: true },
  }
  const gpu = fake as unknown as T.WebGPURenderer
  assert.throws(
    () =>
      renderTo(gpu, nested, () => {
        assert.deepEqual(binding, [nested, 0, 0])
        throw Error('scene')
      }),
    /scene/,
  )
  assert.deepEqual(binding, [parent, 3, 2])
  const broken = {
    render() {
      gpu.toneMapping = T.NoToneMapping
      gpu.outputColorSpace = T.LinearSRGBColorSpace
      gpu.xr.enabled = false
      gpu.setRenderTarget(nested)
      throw Error('resolve')
    },
  }
  assert.throws(() => present(gpu, broken), /resolve/)
  assert.deepEqual(binding, [parent, 3, 2])
  assert.equal(fake.toneMapping, T.ACESFilmicToneMapping)
  assert.equal(fake.outputColorSpace, T.SRGBColorSpace)
  assert.equal(fake.xr.enabled, true)
  parent.dispose()
  nested.dispose()
})
