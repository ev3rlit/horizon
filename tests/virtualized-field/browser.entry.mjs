import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import * as offline from '@everlight/rendering/offline'
import * as host from '@everlight/rendering/host'
import * as webgpu from '@everlight/rendering/webgpu'
import * as webgl2 from '@everlight/rendering/webgl2'
import * as features from '@everlight/rendering/features'
import { render, feature, pass, write } from '@everlight/rendering'
import cases from '../../docs/features/virtualized-field/acceptance.cases.json' with { type: 'json' }
import { probeDevice, digest, inspectOwners } from './device-probe.mjs'

const { profile } = cases
const [width, height] = profile.viewport
const side = 32
const size = [side, side, side]
const bind = representation.prepareMedium('dust', 'visible')
const graph = render.define(
  'fieldAcceptance',
  features.frame(),
  representation.sampledGeometry({ identify: true }),
  feature(
    'field.incident',
    { category: 'lighting', description: 'Unit linear incident light.' },
    pass.image('field.fill', {
      writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
      program: 'fn kernel(id:vec3u)->Out{return Out(vec4f(1.0));}',
    }),
  ),
  representation.fieldProjection(),
  features.bilinearResolve(),
  features.simpleToneMap(),
  features.present(),
)
const world = {
  id: 'field',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const camera = {
  position: [-1, 16, 16],
  rotation: [0, -Math.SQRT1_2, 0, Math.SQRT1_2],
  near: 0.1,
  far: 40,
  projection: 'orthographic',
  height: 32,
}
const check = (ok, message) => {
  if (!ok) throw Error(message)
}
function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function samples(count) {
  return [
    {
      mode: 'points',
      block: representation.points.block({
        origin: [0, 0, 0],
        stepM: 0,
        samples: Array.from({ length: count }, (_, i) => ({
          id: 'sample' + i,
          center: [
            (((i % 100) + 0.5) * side) / 100,
            ((Math.floor(i / 100) + 0.5) * side) / 100,
            ((((37 * i + profile.seed) % 100) + 0.5) * side) / 100,
          ],
          color: [1, 1, 1],
          radius: 0.08,
        })),
      }),
    },
  ]
}
const full = samples(cases.scale.representatives)
const partial = samples(cases.scale.representatives / 2)
const initial = () =>
  Float64Array.from(
    { length: side ** 3 },
    (_, i) => (1 + (((i % side) + 3 * Math.floor(i / side) + 5 * Math.floor(i / side ** 2)) % 8)) / 100,
  )
let hostPeak = 0
function samplePage() {
  if (performance.memory) hostPeak = Math.max(hostPeak, performance.memory.usedJSHeapSize)
}
function project(masses, at, coefficient, unit = 'kg/m^3') {
  const grant = observation.authorize({
    id: 'camera',
    scope: 'field',
    generation: 1,
    fields: ['dust'],
    span: [0, at + 1],
  })
  const read = take(
    observation.pin(
      {
        source: 'live',
        scope: 'field',
        generation: 1,
        at,
        revision: at,
        committedThrough: at,
        values: {
          dust: {
            band: 'visible',
            unit,
            coefficient,
            cellM: 1,
            origin: [0, 0, 0],
            size,
            values: Array.from(masses),
          },
        },
      },
      grant,
    ),
  )
  try {
    const medium = bind(read)
    samplePage()
    const data = medium.sampled()
    samplePage()
    return {
      medium,
      source: () => Float64Array.from(read.values.dust.values),
      data,
      release() {
        medium.release()
        read.release()
        grant.revoke()
      },
    }
  } catch (e) {
    read.release()
    grant.revoke()
    throw e
  }
}

async function scene(device, retain) {
  let selection = {}
  const renderer = host.createRenderer({
    device,
    modules: [representation.sampledHost(() => selection)],
  })
  const create = () =>
    renderer.view({
      id: 'optical',
      document: graph,
      world,
      camera,
      size: profile.viewport,
      jitter: false,
      retain,
    })
  let view
  try {
    view = await create()
  } catch (e) {
    renderer.dispose()
    throw e
  }
  return {
    get view() {
      return view
    },
    async draw(frame, tick, points, step = 1) {
      selection = { ...frame.data, points }
      view ??= await create()
      view.render({ time: tick / profile.hz, delta: step / profile.hz })
      await device.idle()
      check(frame.medium.valid(), 'Expired field at delivery')
      return view.inspect()
    },
    drop() {
      view?.dispose()
      view = undefined
      selection = {}
    },
    close() {
      renderer.dispose()
    },
  }
}

function asymmetric() {
  const masses = initial()
  // Break equal column sums so a transpose or inverted Y axis is observable.
  for (let i = 0; i < masses.length; i++)
    masses[i] *= (1 + (Math.floor(i / side) % side) + 2 * Math.floor(i / side ** 2)) / 96
  return masses
}

/** One integration pass. Reference uses unquantized coefficients and direct column sums. */
export function offlineFixture(asymmetry, save, sample) {
  const masses = asymmetry ? asymmetric() : initial()
  const columns = new Float64Array(side ** 2)
  for (let i = 0; i < masses.length; i++) columns[Math.floor(i / side)] += masses[i]
  const expected = new Float64Array(width * height)
  for (let i = 0; i < expected.length; i++) {
    // Rows run downwards. A centre exactly on a face belongs to the higher-Y cell.
    const y = side - Math.ceil(((Math.floor(i / width) + 0.5) * side) / height)
    const z = Math.floor((((i % width) + 0.5) * side) / width)
    expected[i] = Math.exp(-columns[y + side * z])
  }
  const start = performance.now()
  const frame = project(masses, 0, 1)
  try {
    const input = { width, height, radiance: new Float64Array(width * height * 3).fill(1) }
    const output = offline.transmit(input, frame.medium)
    const elapsedMs = performance.now() - start
    sample?.('transmit')
    const error = compare({ width, height, channels: 3, data: output.radiance }, expected)
    const checkT = compare({ width, height, channels: 1, data: output.transmission }, expected)
    const styles = ['linear', 'agx'].map((curve) => {
      const data = offline.displayFilm(output, 1, { curve, bloom: 0 })
      save?.((asymmetry ? 'asymmetric' : 'fixed') + '-' + curve, { width, height, channels: 3, data })
      sample?.(curve)
      return { curve, bytes: data.byteLength }
    })
    return {
      asymmetry,
      width,
      height,
      elapsedMs,
      error,
      transmission: checkT,
      styles,
      outputBytes: output.transmission.byteLength + output.radiance.byteLength,
    }
  } finally {
    frame.release()
  }
}

function pixels(picture, scale = 255) {
  const { width, height, channels, data } = picture
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const image = context.createImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++)
      image.data[4 * i + c] = Math.round(scale * data[channels * i + (channels >= 3 ? c : 0)])
    image.data[4 * i + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}
// A scalar r32float attachment can be read back as padded RGBA by the device.
// The stride is physical, only R is transmission. Keep RGB checks on scene.color.
function transmissionPlane(captured) {
  const { data, width, height, channels } = captured
  check(channels >= 1 && data.length === width * height * channels, 'Invalid scalar capture')
  if (channels === 1) return captured
  const red = new Float32Array(width * height)
  for (let p = 0; p < red.length; p++) red[p] = data[p * channels]
  return { data: red, width, height, channels: 1 }
}
function compare(captured, expected) {
  const { data, channels } = captured
  check(captured.width === width && captured.height === height, 'Incorrect output size')
  let maximum = 0,
    sum = 0
  const n = channels >= 3 ? 3 : 1
  check(channels >= n && data.length === expected.length * channels, 'Missing output channels')
  for (let i = 0; i < expected.length; i++) {
    for (let c = 0; c < n; c++) {
      const delta = Math.abs(data[i * channels + c] - expected[i])
      maximum = Math.max(maximum, delta)
      sum += delta
    }
  }
  const mean = sum / (expected.length * n)
  check(
    maximum <= 0.005 && mean <= 0.001,
    'Optical mismatch ' +
      JSON.stringify({
        maximum,
        mean,
        channels,
        first: Array.from(data.slice(0, channels)),
        reference: expected[0],
      }),
  )
  return { maximum, mean }
}
function identity(device) {
  const gpu = device.gpu
  if (device.language === 'wgsl') {
    const info = gpu.adapterInfo
    const adapter = [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' ')
    check(
      adapter.length && !info.isFallbackAdapter && !/swiftshader|software/i.test(adapter),
      'No hardware WebGPU adapter',
    )
    return adapter
  }
  const ext = gpu.getExtension('WEBGL_debug_renderer_info')
  const adapter = ext && gpu.getParameter(ext.UNMASKED_RENDERER_WEBGL)
  check(adapter && !/swiftshader|software|llvmpipe/i.test(adapter), 'No hardware WebGL 2 adapter')
  return adapter
}
const open = async (api) => {
  const canvas = document.createElement('canvas')
  return (api === 'webgpu' ? webgpu.createWebGPUDevice : webgl2.createWebGL2Device)({ canvas })
}

// Exercise host rejections on a real device without asking the driver to
// exceed its physical allocation limit. An expired response arrives after drop.
async function rejectionChecks(scene, probe, live, stage) {
  const { limits, stats } = probe
  const original = limits.storageBytes
  const attempts = []
  async function refused(frame, reason) {
    const { writes, presents } = stats
    try {
      await scene.draw(frame, 4, full)
      throw Error('Unexpected frame accepted')
    } catch (e) {
      if (e.data?.code !== reason) throw e
    }
    check(
      stats.presents === presents && stats.writes === writes,
      'Rejected selection was published or uploaded',
    )
    attempts.push({ reason, writes: stats.writes - writes, presents: stats.presents - presents })
  }
  try {
    limits.storageBytes = 4096
    await refused(live, 'render.sampleCapacity')
  } finally {
    limits.storageBytes = original
  }
  const old = project(initial(), 4, 1)
  const delayed = Promise.withResolvers()
  const response = delayed.promise.then(() => refused(old, 'render.authority'))
  old.release()
  scene.drop()
  // Construct the new view before delivering the old response.
  const count = stats.presents
  await scene.draw(live, 5, full)
  delayed.resolve()
  await response
  await scene.draw(live, 6, full)
  check(stats.presents === count + 2, 'Eviction caused duplicate publication')
  const current = transmissionPlane(await scene.view.capture('sampled.transmission'))
  const restored = compare(current, live.medium.image(width, height))
  return { stage, originalLimit: original, injectedLimit: 4096, attempts, accepted: 2, restored }
}

// Look along +X. The horizontal (Z) coordinate is the cloud mask's local X.
// Hold one optical revision across all distances; only the sample set changes.
async function shadowChecks(scene, probe, images) {
  const c = cases.cloud
  const slab = {
    centerM: c.expectedHitXM + 14,
    widthM: c.maskWidthM,
    bottomM: c.bottomM,
    depth: c.sunPathDepth,
  }
  const still = { atUs: 0, offsetM: 0, windMps: 0 }
  const moved = take(
    field.cloudOffset(still, {
      fromUs: 0,
      toUs: c.durationS * 1e6,
      endMps: c.durationS * c.accelerationMPerS2,
    }),
  )
  const results = []
  let tick = 7
  for (const [i, motion] of [still, moved].entries()) {
    const mass = initial()
    for (let z = 0; z < side; z++) {
      const sun = take(field.cloudRay(slab, motion, [z + 0.5, 0, 0], c.sunDirection))
      check(sun.atUs === motion.atUs, 'Delayed shadow')
      const opticalDepth = -Math.log(sun.transmittance)
      for (let p = z * side * side; p < (z + 1) * side * side; p++) mass[p] += opticalDepth / side
    }
    const frame = project(mass, tick, 1)
    try {
      const expected = new Float64Array(width * height)
      const left = 10 + i * c.expectedOffsetM
      for (let p = 0; p < expected.length; p++) {
        const z = (((p % width) + 0.5) * side) / width
        expected[p] = Math.exp(-1.44) * (z >= left && z < left + c.maskWidthM ? 0.5 : 1)
      }
      let baseline
      for (const [label, x, points] of [
        ['near', -1, full],
        ['far', -33, partial],
        ['return', -1, full],
      ]) {
        await scene.view.update({ camera: { ...camera, position: [x, 16, 16], far: 80 }, jitter: false })
        const count = probe.stats.presents
        await scene.draw(frame, tick++, points)
        check(probe.stats.presents === count + 1, 'Missed or repeated shadow frame')
        const t = transmissionPlane(await scene.view.capture('sampled.transmission'))
        const direct = await scene.view.capture('scene.color')
        check(direct.channels >= 3, 'Missing shadow RGB')
        const reference = compare(direct, expected)
        const transmission = compare(t, expected)
        let temporal = 0
        const radiance = new Float32Array(width * height * 3)
        for (let p = 0; p < expected.length; p++) {
          for (let k = 0; k < 3; k++) {
            const value = direct.data[p * direct.channels + k]
            radiance[p * 3 + k] = value
            if (baseline) temporal = Math.max(temporal, Math.abs(value - baseline[p * 3 + k]))
          }
        }
        baseline ??= radiance
        check(temporal <= 0.005, 'Visible shadow seam at distance transition')
        const dark = []
        for (let j = 0; j < width; j++) if (t.data[j] < 0.18) dark.push(j)
        const start = (left * width) / side,
          end = ((left + c.maskWidthM) * width) / side
        check(
          dark.length === end - start && dark[0] === start && dark.at(-1) === end - 1,
          'Misaligned cloud edges',
        )
        results.push({
          atUs: motion.atUs,
          label,
          x,
          revision: frame.medium.version.revision,
          start,
          end,
          temporal,
          transmission,
          direct: reference,
        })
        for (const curve of ['linear', 'agx']) {
          const data = offline.displayFilm({ width, height, radiance }, 1, { curve, bloom: 0 })
          images['shadow-' + i + '-' + label + '-' + curve] = pixels(
            { width, height, channels: 3, data },
            1,
          )
        }
      }
    } finally {
      frame.release()
    }
  }
  return results
}

async function quality(api) {
  const inputs = [initial(), asymmetric()].map((masses, i) => {
    const frame = project(masses, i, 1)
    const { transmission } = offline.transmit(
      { width, height, radiance: new Float64Array(width * height * 3).fill(1) },
      frame.medium,
    )
    return { input: i === 0 ? 'fixed' : 'asymmetric', frame, transmission }
  })
  const images = {},
    diagnostics = []
  let adapter
  const before = await Promise.all(inputs.map(({ frame }) => digest(frame.source())))
  const interventions = []
  const shadows = []
  try {
    for (const stage of ['before', 'restored']) {
      const start = performance.now()
      const device = await open(api)
      const openMs = performance.now() - start
      let s
      try {
        const name = identity(device)
        adapter ??= name
        check(name === adapter, 'Adapter changed after loss')
        const probe = probeDevice(device)
        s = await scene(probe.device, true)
        let tick = 0
        for (const { input, frame, transmission } of inputs) {
          let previous
          for (const [i, points] of [full, partial].entries()) {
            const shown = probe.stats.presents
            const stats = await s.draw(frame, tick++, points)
            check(probe.stats.presents === shown + 1, 'Presentation count mismatch')
            const submittedMs = performance.now() - start - openMs
            const raw = await s.view.capture('sampled.transmission')
            const t = transmissionPlane(raw)
            const direct = await s.view.capture('scene.color')
            check(direct.channels >= 3, 'Missing scene RGB')
            const owners = await s.view.capture('sampled.owner')
            const coverage = inspectOwners(
              owners,
              representation.sampleIds({ points }),
              points[0].block.samples.length,
            )
            let residual = 0
            if (previous) {
              for (let p = 0; p < t.data.length; p += t.channels)
                residual = Math.max(residual, Math.abs(previous.t[p] - t.data[p]))
              for (let p = 0; p < direct.data.length; p += direct.channels)
                for (let c = 0; c < 3; c++)
                  residual = Math.max(residual, Math.abs(previous.direct[p + c] - direct.data[p + c]))
            }
            check(residual <= 0.005, 'Unexpected optical transition')
            previous = { t: t.data, direct: direct.data }
            const visible = stats.metrics['render.sampled.points']
            check(visible === points[0].block.samples.length, 'Unexpected displayed sample count')
            diagnostics.push({
              input,
              stage,
              visible,
              coverage,
              revision: frame.medium.version.revision,
              firstPixel: {
                raw: Array.from(raw.data.slice(0, raw.channels)),
                direct: Array.from(direct.data.slice(0, 3)),
                reference: transmission[0],
              },
              residual,
              ...(tick === 1 ? { openMs, firstSubmissionMs: submittedMs } : {}),
              transmission: compare(t, transmission),
              direct: compare(direct, transmission),
            })
            const label = input + '-' + stage + i + '-'
            images[label + 'transmission'] = pixels(t)
            images[label + 'direct'] = pixels(direct)
            images[label + 'samples'] = pixels(owners)
            const radiance = new Float32Array(width * height * 3)
            for (let p = 0; p < width * height; p++)
              for (let c = 0; c < 3; c++) radiance[3 * p + c] = direct.data[p * direct.channels + c]
            for (const curve of ['linear', 'agx']) {
              const data = offline.displayFilm({ width, height, radiance }, 1, { curve, bloom: 0 })
              images[label + curve] = pixels({ width, height, channels: 3, data }, 1)
            }
          }
        }
        interventions.push(await rejectionChecks(s, probe, inputs[0].frame, stage))
        if (stage === 'restored') shadows.push(...(await shadowChecks(s, probe, images)))
        if (stage === 'before') {
          if (api === 'webgpu') device.gpu.destroy()
          else {
            const lose = device.gpu.getExtension('WEBGL_lose_context')
            check(lose, 'Context loss unavailable')
            lose.loseContext()
          }
          await device.lost
          check(
            inputs.every(({ frame }) => frame.medium.valid()),
            'Device loss revoked the world',
          )
        }
      } finally {
        s?.close()
        device.dispose()
      }
    }
    const after = await Promise.all(inputs.map(({ frame }) => digest(frame.source())))
    check(
      after.every((v, i) => v === before[i]),
      'Device changed source samples',
    )
  } finally {
    for (const { frame } of inputs) frame.release()
  }
  return { adapter, diagnostics, images, interventions, shadows, unchangedSources: before }
}

// One integration replay. It does not run or select Persistent optimization candidates.
export async function renderProfile(api, device) {
  const recording = device.capabilities.backend === 'recording'
  let s
  try {
    const adapter = recording ? 'recording' : identity(device)
    const probe = probeDevice(device)
    s = await scene(probe.device, false)
    const reports = [],
      setupMs = []
    const step = api === 'webgpu' ? 1 : 2
    async function cycle(frames, warmup) {
      const setup = performance.now()
      let masses = initial(),
        scratch = new Float64Array(masses.length),
        frame = project(masses, 0, 1)
      let points = full,
        coefficient = 1
      setupMs.push(performance.now() - setup)
      try {
        for (let number = 1; number <= frames; number++) {
          const start = performance.now()
          const end = number * step
          const prior = { ...probe.stats }
          for (let tick = end - step + 1; tick <= end; tick++) {
            if (tick % 3 === 0) {
              const next = take(field.periodicX(masses, side, 0.05, scratch))
              scratch = masses
              masses = next
            }
            if (tick === 150) points = partial
            if (tick === 450) coefficient = 0.8
            if (tick === 451) {
              let rejected = false
              try {
                project(masses, tick, coefficient, 'lx').release()
              } catch {
                rejected = true
              }
              check(rejected, 'Invalid edit accepted')
            }
            if (tick % 3 === 0 || tick === 301) {
              const next = project(masses, tick, coefficient)
              frame?.release()
              frame = next
            }
          }
          const stats = await s.draw(frame, end, points, step)
          check(probe.stats.presents === prior.presents + 1, 'Unexpected presentation count')
          if (recording) device.clear()
          check(
            stats.metrics['render.sampled.points'] === points[0].block.samples.length,
            'Missing points',
          )
          if (end === 300 + step)
            check(stats.metrics['render.sampled.densityBytes'] === side ** 3 * 4, 'No re-entry upload')
          if (end === 300) {
            s.drop()
            frame.release()
            frame = undefined
          }
          const elapsed = performance.now() - start
          if (warmup) continue
          samplePage()
          const hostMemory = recording ? undefined : await globalThis.fieldMemory()
          const metrics = stats.metrics
          const bytes =
            (metrics['render.sampled.densityBytes'] ?? 0) + (metrics['render.sampled.pointBytes'] ?? 0)
          // Resource descriptions report logical allocation sizes, not driver residency.
          const resources = stats.resources.filter((r) => r.id.startsWith('sampled.'))
          const deviceBytes = resources.reduce((sum, r) => sum + r.estimatedBytes, 0)
          reports.push({
            cycle: setupMs.length - 1,
            tick: end,
            elapsed,
            hostMemory,
            bytes,
            deviceBytes,
            hostUploadBytes: probe.stats.uploaded - prior.uploaded,
            liveResourceBytes: probe.stats.live,
            readbacks: probe.stats.readbacks - prior.readbacks,
            points: metrics['render.sampled.points'],
          })
        }
        const sum = masses.reduce((a, b) => a + b, 0)
        check(Math.abs(sum - 1474.56) < 1e-6, 'Mass imbalance ' + sum)
      } finally {
        frame?.release()
      }
    }
    await cycle(profile.warmup, true)
    for (let i = 0; i < step; i++) await cycle(profile.frames / step, false)
    const times = reports.map((f) => f.elapsed).sort((a, b) => a - b)
    return {
      adapter,
      reports,
      ticks: reports.length * step,
      setupMs,
      p95: recording ? null : times[Math.ceil(0.95 * times.length) - 1],
      maxDeviceBytes: Math.max(...reports.map((r) => r.deviceBytes)),
      maxUploadBytes: Math.max(...reports.map((r) => r.bytes)),
      maxHostUploadBytes: Math.max(...reports.map((r) => r.hostUploadBytes)),
      peakResourceBytes: probe.stats.peak,
      hostPeak,
      readbacks: probe.stats.readbacks,
    }
  } finally {
    s?.close()
    device.dispose()
  }
}
if (typeof window !== 'undefined')
  globalThis.virtualField = { quality, measure: async (api) => renderProfile(api, await open(api)) }

// The separate delta replay uses exactly the same device, camera and capture helpers.
export { open, identity, scene, full, transmissionPlane, compare }
