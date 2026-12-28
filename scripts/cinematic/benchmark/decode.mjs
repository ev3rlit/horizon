/** Offline join. Never promote a partially measured run into a comparable baseline. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual as equal } from 'node:util'
import { collector } from '../measure.ts'
import { budget, occupied, percentile, requests, verifyRun } from '../verify-measure.ts'
import { compositorTrace } from './trace.mjs'
import { optics } from './optics.mjs'
const ref = (name) =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/features/cinematic-engine/evidence/03-integrated/' + name + '.json',
        import.meta.url,
      ),
    ),
  )
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const count = (a) => a.reduce((s, x) => s + x, 0)
const mib = (bytes) => bytes / 1048576
function distribution(numbers) {
  if (!numbers.length) return { n: 0 }
  if (!numbers.every(Number.isFinite)) throw Error('unmeasured value')
  return {
    n: numbers.length,
    min: Math.min(...numbers),
    median: percentile(numbers, 0.5),
    p95: percentile(numbers, 0.95),
    max: Math.max(...numbers),
  }
}
function matchMachine(profile, data) {
  const { before, after, display, browser, bounds } = profile
  const device = {
    gpu: before.gpu,
    os: before.os,
    browser,
    node: before.node,
    displayHz: display.hz,
    dpr: data.initial.dpr,
  }
  const fits = ({ left, top, width, height, innerWidth, innerHeight, dpr, visible, focus }) =>
    left >= display.x &&
    top >= display.y &&
    left + bounds.width <= display.x + display.width &&
    top + bounds.height <= display.y + display.height &&
    width === display.width &&
    height === display.height &&
    innerWidth >= 2088 &&
    innerHeight >= 616 &&
    dpr === 1 &&
    visible &&
    focus
  return {
    device,
    hardware:
      equal(before, after) &&
      before.ac &&
      data.renderer?.includes(device.gpu) &&
      !/SwiftShader|llvmpipe|software/i.test(data.renderer) &&
      before.displays.some((d) => equal(d, display)),
    foreground: profile.tabs === 1 && fits(data.initial) && fits(data.final) && !data.changes.length,
  }
}
function queryIntervals(t, api) {
  return api === 'webgl2' ? [[0, t.elapsed.nanoseconds / 1e6]] : t.passes.map((p) => [p.begin, p.end])
}
export function timer(clock, api, views, generation) {
  const { timing: t, submitted, completed, resolved, duplicate, flushes, logical, presents, key } = clock
  if (generation !== 1) return 'generation'
  if (duplicate) return 'duplicate'
  if (
    presents !== views ||
    logical.length !== views ||
    logical[0] !== key ||
    new Set(logical).size !== views
  )
    return 'group'
  if (flushes !== 1) return 'multiple submissions'
  if (!t) return 'missing'
  if (t.frame !== key) return 'identity'
  if (t.missing || t.gpu === null) return t.missing || 'missing'
  if (![submitted, completed, resolved, t.gpu].every(Number.isFinite)) return 'missing clock'
  if (completed < submitted || resolved < completed || resolved - completed > budget.valid.resolveMs)
    return 'resolution'
  if (!Array.isArray(t.passes) || t.passes.filter((p) => p.label === 'present').length !== views)
    return 'present count'
  const gl = api === 'webgl2'
  if (gl && !Number.isFinite(t.elapsed?.nanoseconds)) return 'missing elapsed'
  if (
    !gl &&
    (!t.passes.length ||
      t.passes.some(
        (p) =>
          !Number.isFinite(p.milliseconds) ||
          p.begin < 0 ||
          Math.abs(p.milliseconds - (p.end - p.begin)) > 1e-5,
      ))
  )
    return 'broken pass'
  const intervals = queryIntervals(t, api)
  const ms = occupied(intervals)
  if (ms === undefined || Math.abs(t.gpu - ms) > 1e-5) return 'invalid union'
  if (ms > completed - submitted + budget.valid.wallToleranceMs) return 'wall'
  return { intervals, ms }
}
function checkShot(item, shot, pair) {
  const { seq } = item.clock
  return (
    shot &&
    shot.seq === seq &&
    shot.marker === (0x10001 | ((seq + 2) << 1)) &&
    shot.main.max - shot.main.min > 8 &&
    shot.main.digest === item.pixels &&
    (!pair || (shot.guest?.max - shot.guest?.min > 8 && shot.guest.digest === item.guestPixels))
  )
}
const outputKey = (api) => api + '-retake'
function audioBytes(frame) {
  const pcm = Buffer.alloc(8000)
  pcm.writeInt16LE(frame + 1, 0)
  pcm.writeInt16LE(-frame - 1, 7998)
  return pcm
}
const close = (x, y) => Number.isFinite(x) && Math.abs(x - y) < 1e-8

function outputs(record, tick, issues) {
  const {
      data: d,
      meta: { api, run },
    } = record,
    observed = d.observed
  const baseline = ref(outputKey(api))
  const expected = baseline.comparison
  const frames = requests('capture')
  const fileSizes = new Map(d.files)
  const check = (condition, where) => {
    if (!condition) issues.push(where)
  }
  check(
    equal(
      d.warm,
      Array.from({ length: 24 }, (_, i) => 2544 + i),
    ),
    'checkpoint',
  )
  check(
    d.rows.length === frames.length &&
      d.receipts.length === frames.length &&
      observed.length === frames.length,
    'output count',
  )
  check(
    d.samplesPerChannel === frames.length * 2000 &&
      d.audio === expected.audio &&
      fileSizes.get('audio.wav') === 44 + frames.length * 8000,
    'audio',
  )
  check(
    d.published <= d.reopened && d.reopened <= d.end && close(d.end - d.start, d.wallMs),
    'publication clock',
  )
  const fields = [
    ['linear', 'RGB32F', 12],
    ['depthM', 'F32', 4],
    ['id', 'U32', 4],
  ]
  let audio = 0,
    images = 0,
    auxiliary = 0,
    attempts = 0,
    referenceMismatch
  const production = [],
    sending = [],
    filing = [],
    unattributed = []
  for (const [seq, frame] of frames.entries()) {
    const x = observed[seq],
      row = d.rows[seq],
      receipt = d.receipts[seq]
    const fail = (part) => {
      issues.push(part + ' ' + frame)
      referenceMismatch ??= { frame, part }
    }
    if (!row || !x || !receipt || x.frame !== frame || row.frame !== frame || receipt.frame !== frame) {
      fail('identity')
      continue
    }
    const stem = 'frames/' + String(frame).padStart(4, '0')
    if (
      receipt.start !== frame * 2000 ||
      receipt.pcm !== sha(audioBytes(frame)) ||
      fileSizes.get(stem + '.pcm') !== 8000
    )
      fail('pcm')
    else audio++
    if (
      receipt.png !== expected.frames[seq]?.reference ||
      frame !== expected.frames[seq]?.frame ||
      !fileSizes.get(stem + '.png')
    )
      fail('png')
    else images++
    const { width, height, channels, endian } = receipt.header
    if (
      width !== budget.size[0] ||
      height !== budget.size[1] ||
      endian !== 'little' ||
      !fileSizes.get(stem + '.aux') ||
      !equal(
        channels,
        fields.map(([name, type, size]) => ({ name, type, stride: size * width })),
      ) ||
      !receipt.aux ||
      !x.rawAux
    )
      fail('auxiliary')
    else auxiliary++
    const shutter = [-3, -1, 1, 3].map((t) => (frame * 16 + t) / 384)
    if (
      !equal(row.shots, shutter) ||
      !equal(
        x.exposures,
        shutter.map((time) => ({ time, weight: 0.25 })),
      )
    )
      fail('exposure')
    attempts += row.shots.length
    const next = observed[seq + 1]?.from ?? d.published
    if (
      x.arrived < x.from ||
      next < x.arrived ||
      receipt.checked < d.reopened ||
      receipt.checked > d.end
    )
      fail('clock')
    production.push(row.ready - row.start)
    sending.push(row.sent - row.ready)
    filing.push(next - x.arrived)
    // The two durations are differences on their respective monotonic clocks.
    // This residual includes the browser bridge, scheduling and any clock error.
    unattributed.push(x.arrived - x.from - (row.sent - row.start))
    tick('verify', receipt.checked - d.start, {
      seq,
      frame,
      proof: run + '/receipts/' + frame + '/' + receipt.png,
      samples: row.shots.length,
    })
  }
  const written = count(d.files.map(([, n]) => n))
  tick('write', d.published - d.start, { bytes: written, proof: run + '/files' })
  return {
    images,
    audio,
    auxiliary,
    attempts,
    stereo: d.samplesPerChannel,
    referenceMismatch,
    masterWav: d.audio === expected.audio,
    browserMs: distribution(production),
    transferMs: distribution(sending),
    fileMs: distribution(filing),
    startupMs: observed[0]?.from - d.start,
    producerMs: count(production),
    sendingMs: count(sending),
    publicationMs: count(filing),
    bridgeMs: count(unattributed),
    perCallMs: distribution(unattributed),
    verifyMs: d.reopened - d.published,
    checksMs: d.end - d.reopened,
    receivedMiB: mib(count(observed.map((x) => x.bytes))),
    nodePeakRssMiB: mib(Math.max(...observed.map((x) => x.heap.rss))),
    nodePeakBuffersMiB: mib(Math.max(...observed.map((x) => x.heap.arrayBuffers))),
    nodePeakUsedMiB: mib(Math.max(...observed.map((x) => x.heap.heapUsed))),
    auxDigest: sha(JSON.stringify(d.receipts.map((x) => x.aux))),
  }
}
function checkFrame(item, frame, seq, pair, seek, plan) {
  const { clock: c, trace: t, receipt: r, history: h } = item
  const views = pair ? 2 : 1
  if (
    c.frame !== frame ||
    c.seq !== seq ||
    t.frame !== frame ||
    t.tick !== Math.floor((frame * 60) / 24) ||
    t.seq !== seq + 1 ||
    t.planDigest !== plan ||
    t.revision !== 7 ||
    t.generation !== 3 ||
    t.frameOfReference !== 'testWorld' ||
    t.view !== 'main' ||
    t.intent !== (seek ? 'seek' : 'advance') ||
    r.view !== 'main' ||
    r.sequence !== t.seq ||
    !equal(r.size, budget.size) ||
    !equal(r.scale, [1, 1]) ||
    r.deviceGeneration !== 1 ||
    r.submission !== t.submission ||
    r.submission !== c.logical.at(-1) ||
    c.key !== c.logical[0] ||
    c.logical.length !== views ||
    c.presents !== views ||
    new Set(c.logical).size !== views ||
    !close(r.time, frame / 24)
  )
    return 'request identity'
  const cut = seek || [0, 240, 1080, 1800].includes(frame)
  if (cut !== h.cut || r.cut !== cut || !close(h.delta, cut ? 0 : 1 / 24) || r.delta !== h.delta)
    return 'history'
  if (item.quality !== 'exact') return 'substitution'
}

/** Compare like request intervals. Report current and previous hand-offs to
 * the compositor separately. A long gap can start with an unusually early frame. */
function cadence(entries) {
  const groups = new Map()
  for (const e of entries) {
    if (!groups.has(e.bucket)) groups.set(e.bucket, [])
    groups.get(e.bucket).push(e)
  }
  return Object.fromEntries(
    [...groups].map(([name, items]) => [
      name,
      {
        count: items.length,
        first: items[0],
        ...Object.fromEntries(
          [
            'requestGap',
            'gap',
            'previousPost',
            'currentPost',
            'submitToCompositor',
            'requestToSubmit',
            'gpu',
          ].map((key) => [key, distribution(items.map((item) => item[key]).filter(Number.isFinite))]),
        ),
      },
    ]),
  )
}

function presentations(record, tick, issues) {
  const {
    meta: { api, path, run },
    data: d,
    trace,
    shots,
  } = record
  const seek = path === 'seek',
    pair = path === 'pair'
  const views = pair ? ['main', 'guest'] : ['main']
  const frames = requests(path)
  const reference = ref(api + '-play')
  const geometry = optics(d.rows, seek)
  if (geometry.issues.length) issues.push('geometry')
  const identify = compositorTrace(trace)
  const samples = new Map(shots.map((t) => [t.seq, t]))
  const calibrated = (item) => checkShot(item, samples.get(item.clock.seq), pair)
  if (trace.dataLossOccurred !== false) issues.push('lost trace')
  if (samples.size !== shots.length || shots.length !== (seek ? frames.length + 1 : 2))
    issues.push('screenshot coverage')
  if (reference.plan !== d.plan) issues.push('plan')
  const cold = identify(d.cold)
  if (
    !cold.proof ||
    !calibrated(d.cold) ||
    d.cold.quality !== 'exact' ||
    d.cold.trace.tick !== 0 ||
    !d.cold.history.cut
  )
    issues.push('cold')
  else tick('cold', cold.stamp, { proof: cold.proof })
  if (d.warm.length !== 120 || !d.warm.every(([f, , submitted], i) => i === f && submitted <= d.reset))
    issues.push('warmup')
  tick('warm', d.reset, { frames: d.warm.length })
  const exec = [],
    wall = [],
    validCpu = [],
    validGpu = [],
    invalid = {},
    badCPU = [],
    traceOverruns = [],
    appClockOffsets = [],
    gaps = [],
    trips = [],
    reactions = [],
    completion = [],
    lateness = [],
    seen = new Set()
  const slowRequests = [],
    slowVBlanks = {},
    pairs = [],
    lateSubmissions = [],
    slowCompletions = [],
    slowGpu = [],
    slowWall = [],
    acceptedGaps = [],
    feedback = [],
    transitionBuckets = {},
    missing = [],
    incorrect = [],
    hashes = new Map(),
    repeats = [],
    passthrough = [],
    traceIds = new Set()
  let previous,
    firstShown,
    lastShown,
    prior,
    linked = 0,
    displayed = 0,
    carried = 0,
    duplicates = 0,
    disordered = 0,
    calibrations = Number(calibrated(d.cold)),
    heaviest
  let index = 0
  const gpuByHalf = [0, 0]
  const jitter = []
  const passTimes = new Map()
  for (const item of d.rows) {
    const c = item.clock,
      seq = index++,
      frame = frames[seq]
    const id = { seq, frame, submission: c.key }
    const emit = (phase, stamp, extra) => tick(phase, stamp, { ...id, ...extra })
    passthrough.push([
      c.frame,
      item.trace.tick,
      item.trace.section,
      item.trace.rig,
      item.trace.inputDigest,
      item.pose,
      item.history,
    ])
    const wrong = checkFrame(item, frame, seq, pair, seek, d.plan)
    if (wrong) incorrect.push([seq, wrong])
    if (seen.has(c.key)) duplicates++
    seen.add(c.key)
    emit('request', c.requested, {
      tick: item.trace.tick,
      cut: item.history.cut,
      input: item.trace.inputDigest,
      quality: item.quality,
    })
    emit('submit', c.submitted, {
      logical: c.logical,
      presents: c.presents,
      flushes: c.flushes,
      encoded: c.encoded,
    })
    const r = identify(item)
    if (r.cpu && Number.isFinite(r.cpu.execMs) && r.cpu.execMs >= 0) {
      const threadUs = Math.round(r.cpu.execMs * 1000)
      // How much of the mismatch survives using the trace's own wall clock,
      // independent of performance.mark startTime quantization?
      appClockOffsets.push(Math.abs(r.cpu.traceUs - Math.round(r.cpu.wallMs * 1000)))
      if (threadUs > r.cpu.traceUs) traceOverruns.push([seq, threadUs - r.cpu.traceUs])
      exec.push(r.cpu.execMs)
      wall.push(r.cpu.wallMs)
      // There is exactly one app thread. Translate its single occupied duration into
      // the request clock. An impossible duration must not be clipped to wall time.
      // Both quantities are expressed in whole trace microseconds. Avoid
      // a spurious overrun from subtracting two floating point timestamps.
      const end =
        Math.round(r.cpu.execMs * 1000) === Math.round(r.cpu.wallMs * 1000)
          ? c.submitted
          : c.requested + r.cpu.execMs
      if (end <= c.submitted) {
        validCpu.push(r.cpu.execMs)
        emit('cpu', c.submitted, { intervals: [[c.requested, end]], clock: 'thread_us' })
      } else badCPU.push([seq, r.cpu.execMs, r.cpu.wallMs])
    } else badCPU.push([seq, null, c.submitted - c.requested])
    if (Number.isFinite(c.completed)) {
      emit('complete', c.completed)
      completion.push(c.completed - c.submitted)
    }
    const sample = timer(c, api, views.length, item.receipt.deviceGeneration)
    if (typeof sample === 'string') {
      invalid[seq] = sample
      // Keep raw intervals on reversible timing failures so that the 03 reader
      // can independently reject them with the original reason.
      if (
        (sample === 'resolution' || sample === 'wall') &&
        Number.isFinite(c.resolved) &&
        (api === 'webgl2'
          ? Number.isFinite(c.timing?.elapsed?.nanoseconds)
          : Array.isArray(c.timing?.passes))
      )
        emit('gpu', c.resolved, { intervals: queryIntervals(c.timing, api), disjoint: false })
      if (sample === 'disjoint' && Number.isFinite(c.resolved))
        emit('gpu', c.resolved, { disjoint: true })
      tick('note', c.submitted, { ...id, reason: sample })
    } else {
      emit('gpu', c.resolved, { intervals: sample.intervals, disjoint: false })
      validGpu.push(sample.ms)
      gpuByHalf[Number(seq >= frames.length / 2)]++
      if (api === 'webgpu')
        for (const pass of c.timing.passes) {
          if (!passTimes.has(pass.label)) passTimes.set(pass.label, [])
          passTimes.get(pass.label).push(pass.milliseconds)
        }
    }
    if (r.proof) {
      linked++
      feedback.push(r.stamp - c.requested)
      if (prior) {
        const gap = r.stamp - prior.shown
        if (gap > 0) acceptedGaps.push(gap)
        const elapsed = c.requested - prior.requested
        const bucket = [elapsed, gap]
          .map((x) => Math.round((x * budget.device.displayHz) / 1000))
          .join('→')
        if (!seek)
          pairs.push({
            bucket,
            seq,
            requestGap: elapsed,
            gap,
            previousPost: prior.post,
            currentPost: r.compositorMs,
            submitToCompositor: r.compositorSubmitted - c.submitted,
            requestToSubmit: c.submitted - c.requested,
            gpu: typeof sample === 'string' ? undefined : sample.ms,
          })
        if (!seek && gap > budget.limits[path].presentMs) {
          slowRequests.push(elapsed)
          slowWall.push(c.submitted - c.requested)
          if (typeof sample !== 'string') slowGpu.push(sample.ms)
          if (Number.isFinite(c.completed)) slowCompletions.push(c.completed - c.submitted)
          lateSubmissions.push(r.stamp - c.submitted)
          slowVBlanks[bucket] = (slowVBlanks[bucket] ?? 0) + 1
          const step =
            elapsed > budget.limits[path].presentMs
              ? 'dispatch'
              : c.submitted - c.requested > budget.limits[path].cpuMs
                ? 'request wall'
                : typeof sample !== 'string' && sample.ms > budget.limits[path].gpuMs
                  ? 'gpu'
                  : 'after submit or mixed'
          transitionBuckets[step] = (transitionBuckets[step] ?? 0) + 1
        }
      }
      prior = { shown: r.stamp, requested: c.requested, post: r.compositorMs }
    } else prior = undefined
    let reason = wrong ?? r.reason
    if (seek) {
      if (!calibrated(item) || !Number.isFinite(item.checked)) reason = 'seek pixels'
      else calibrations++
      const earlier = hashes.get(frame)
      if (earlier) {
        const matches = earlier.pixels === item.pixels
        repeats.push({
          frame,
          first: earlier.seq,
          seq,
          samples: [earlier.sample, item.receipt.frame],
          matches,
        })
        if (!matches && !reason) reason = 'repeat pixels'
      } else hashes.set(frame, { pixels: item.pixels, sample: item.receipt.frame, seq })
      if (previous && previous.stamp > c.requested) reason = 'overlap'
    }
    if (r.proof && traceIds.has(r.proof)) reason = 'reused display'
    if (!r.proof || reason) {
      missing.push([seq, reason ?? 'no proof'])
      if (seek && r.proof)
        emit('display', r.stamp, {
          view: 'main',
          exact: false,
          proof: run + '/' + r.proof + '/main',
          reason,
        })
      previous = undefined
      continue
    }
    traceIds.add(r.proof)
    firstShown ??= r.stamp
    lastShown = r.stamp
    displayed++
    if (!r.sameDraw) carried++
    for (const [i, view] of views.entries())
      emit('display', r.stamp, {
        view,
        exact: true,
        proof: run + '/' + r.proof + '/' + view,
        logical: c.logical[views.length - 1 - i],
      })
    if (previous) {
      if (previous.stamp >= r.stamp) disordered++
      const gap = r.stamp - previous.stamp
      gaps.push(gap)
      if (!heaviest || heaviest.gap < gap)
        heaviest = { seq, gap, prior: previous.stamp, stamp: r.stamp, request: c.requested }
    }
    previous = r
    trips.push(r.stamp - c.requested)
    if (!seek) jitter.push(c.requested - d.origin - (seq * 1000) / budget.fps)
    if (seek) {
      reactions.push(r.stamp - c.requested)
      lateness.push(item.checked - r.stamp)
    }
  }
  const spanMs = lastShown - firstShown
  if (
    !seek &&
    (!Number.isFinite(spanMs) ||
      spanMs < ((frames.length - 1) * 1000) / budget.fps - 1000 / budget.device.displayHz)
  )
    issues.push('not realtime')
  if (incorrect.length) issues.push('identity or history')
  if (duplicates || disordered || missing.length) issues.push('presentation')
  if (!seek && badCPU.length) issues.push('cpu clock')
  let inputMs
  if (!seek) {
    const item = d.input?.row
    if (item) {
      const r = identify(item)
      tick('input', d.input.received, { frame: item.clock.frame, owner: d.input.owner })
      if (
        r.proof &&
        calibrated(item) &&
        !checkFrame(item, budget.frames, budget.frames, pair, false, d.plan) &&
        d.input.owner === 'player' &&
        close(item.pose.rotation[1], Math.sin(0.15 / 2)) &&
        d.input.received >= previous?.stamp &&
        d.input.received <= item.clock.requested &&
        r.stamp >= item.clock.submitted
      ) {
        calibrations++
        inputMs = r.stamp - d.input.received
        tick('inputDisplay', r.stamp, {
          frame: item.clock.frame,
          proof: r.proof,
          submission: item.clock.key,
        })
      } else issues.push('input')
    } else issues.push('missing input')
    const landmarks = reference.trajectory.filter((x) => x.frame < budget.frames)
    if (
      !landmarks.every(
        (p) => equal(p.pose, d.rows[p.frame]?.pose) && p.tick === d.rows[p.frame]?.trace.tick,
      )
    )
      issues.push('trajectory')
  }
  const top = [...passTimes.entries()]
    .map(([pass, values]) => ({ pass, ...distribution(values) }))
    .sort((a, b) => b.p95 - a.p95)
    .slice(0, 8)
  return {
    geometry,
    spanMs,
    density: gpuByHalf,
    invalid,
    linked,
    feedbackMs: distribution(feedback),
    adjacentMs: distribution(acceptedGaps),
    transitionBuckets,
    slow: {
      periods: slowVBlanks,
      requests: distribution(slowRequests),
      wall: distribution(slowWall),
      gpu: distribution(slowGpu),
      completion: distribution(slowCompletions),
      afterSubmit: distribution(lateSubmissions),
    },
    cpuInconsistent: badCPU.length,
    firstCpuAnomaly: badCPU[0],
    traceClock: {
      firstOverrunUs: traceOverruns[0],
      overrunUs: distribution(traceOverruns.map(([, us]) => us)),
      overOneUs: traceOverruns.filter(([, us]) => us > 1).length,
      markOffsetUs: distribution(appClockOffsets),
    },
    cpuLargestExcessMs: badCPU.length
      ? Math.max(...badCPU.map(([, thread, elapsed]) => (thread === null ? 0 : thread - elapsed)))
      : undefined,
    missing,
    incorrect,
    duplicates,
    disordered,
    displayed,
    views: views.length,
    carried,
    calibrations,
    qualitySubstitutions: d.rows.filter((r) => r.quality !== 'exact').length,
    cpuThreadMs: distribution(exec),
    cpuWallMs: distribution(wall),
    cpuPairedMs: distribution(validCpu),
    gpuMs: distribution(validGpu),
    completionMs: distribution(completion),
    gapsMs: distribution(gaps),
    arrivalMs: distribution(trips),
    ...(seek
      ? {
          repeats,
          firstMs: distribution(reactions),
          readAfterDisplayMs: distribution(lateness),
          pixelDigest: sha(JSON.stringify(d.rows.map((r) => [r.clock.frame, r.pixels]))),
        }
      : {
          cadence: cadence(pairs),
          firstInputMs: inputMs,
          requestLatenessMs: distribution(jitter),
          widestGap: heaviest,
          overBudget: gaps.filter((x) => x > budget.limits[path].presentMs).length,
        }),
    coldMs: cold.stamp,
    traceLoss: trace.dataLossOccurred,
    traceBuffer: trace.fullness,
    top,
    cuts: d.rows.filter((r) => r.history.cut).map((r) => r.clock.frame),
    mainDigest: sha(JSON.stringify(passthrough)),
  }
}

export function decode(record) {
  const { meta, data: d, errors, profile } = record
  const log = collector(meta),
    issues = []
  const tick = (phase, stamp, more = {}) =>
    log.tick({ view: 'main', seq: 0, frame: 0, ...more, phase, stamp })
  const file = meta.path === 'capture'
  const match = matchMachine(profile, d)
  const end = file ? d.end - d.start : d.ended
  const anchor = file
    ? d.sync.slice().sort((a, b) => a.received - a.sent - (b.received - b.sent))[0]
    : undefined
  const offset = anchor ? (anchor.sent + anchor.received) / 2 - anchor.client - d.start : 0
  tick('start', 0, {
    ...match,
    scale: 1,
    fps: 24,
    scene: ['testScene', 1],
    take: ['take7', 7],
    size: [1392, 600],
    guestSize: [696, 300],
    fresh: true,
    renderer: d.renderer,
  })
  if (!match.hardware || !match.foreground || !equal(match.device, budget.device)) issues.push('profile')
  if (errors.length) issues.push('browser')
  if (d.loads.length !== 1 || d.navigation.length !== 1) issues.push('source reads')
  for (const [bytes, , stamp] of [...d.navigation, ...d.loads]) {
    // The production port is already loaded when the empty job opens.
    tick('read', file ? 0 : stamp, { bytes, sourceStamp: stamp + offset, preloaded: file })
  }
  let uploads = 0
  for (const event of d.ledger) {
    if (event.phase === 'upload') uploads += event.bytes
    const accountingStamp = event.stamp + offset
    if (file && event.phase === 'readback' && accountingStamp > end) {
      // closeCapture samples the outstanding byte counter after verify. This is
      // an inventory at the end of the job, never a time-of-transfer claim.
      tick(event.phase, end, { ...event, observedAt: accountingStamp, inventory: true })
    } else tick(event.phase, accountingStamp, event)
  }
  if (uploads !== count(Object.values(d.totals))) issues.push('transfers')
  const details = (file ? outputs : presentations)(record, tick, issues)
  // Native API writes and logical resources don't bound every reservation, copy,
  // pending retirement or garbage-collected allocation. Never assert full coverage.
  tick('end', end, { completeBytes: false, quality: false, proof: meta.run + '/checks', issues })
  const report = verifyRun(log.rows())
  const heaps = d.rows.map((r) => r.heap).filter(Array.isArray)
  const memory = heaps.length
    ? {
        heapUsedMiB: mib(Math.max(...heaps.map((a) => a[0]))),
        heapReservedMiB: mib(Math.max(...heaps.map((a) => a[1]))),
      }
    : undefined
  const detail = {
    run: meta.run,
    api: meta.api,
    path: meta.path,
    rep: meta.rep,
    started: record.started,
    ended: record.ended,
    issues,
    observations: d.rows.length,
    errors,
    changes: d.changes,
    display: {
      initial: d.initial,
      final: d.final,
      matches: match.foreground && match.hardware && equal(match.device, budget.device),
    },
    completeBytes: false,
    ...(anchor && { syncRoundTripMs: anchor.received - anchor.sent }),
    memory,
    measured: report.metrics,
    ...details,
  }
  return { report, detail, jsonl: log.jsonl }
}
