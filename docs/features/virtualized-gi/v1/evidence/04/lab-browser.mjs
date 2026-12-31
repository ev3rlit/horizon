// A native diagnostic runner. Nothing here contributes a sample to the product time series.
import { render, feature, input, texture, lifetime, write } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import * as offline from '@everlight/rendering/offline'
import * as host from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import * as webgpu from '@everlight/rendering/webgpu'
import * as webgl2 from '@everlight/rendering/webgl2'
import * as hybrid from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import { aerial } from '../../../../../../examples/rendering/spatial-scan/aerial.ts'
const clock = () => performance.now()
const snapshots = false
const assert = (ok, note) => {
  if (!ok) throw Error(note)
}
const yieldFrame = () => new Promise((done) => requestAnimationFrame(done))
async function create(api, size) {
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = size
  document.body.appendChild(canvas)
  const device = await (api === 'webgpu' ? webgpu.createWebGPUDevice : webgl2.createWebGL2Device)({
    canvas,
  })
  assert(device.capabilities.backend === api, 'device')
  return device
}
const frameOf = (id) => observations.playback(observations.view(id))('cold')
const stamp = ({ sourceKey, viewKey, time, size }) => ({ sourceKey, viewKey, time, size })

window.original = async (id, api) => {
  const start = clock(),
    frame = frameOf(id)
  const device = await create(api, frame.size)
  const original = await offline.output(frame, offline.realtime())
  const rig = lighting.projector()
  const renderer = host.createRenderer({ device, modules: rig.modules })
  const view = await renderer.view({ id: 'original', ...original.scene, scale: [1, 1] })
  const rows = []
  for (let i = 0; i < 3; i++) {
    const input = clock()
    view.render({ time: frame.time, delta: 1 / 60, cut: false })
    const report = view.inspect()
    await device.idle()
    rows.push({
      i,
      input,
      done: clock(),
      submission: report.submission,
      size: report.renderSize,
      passes: report.passes.filter((p) => p.state === 'ran').map((p) => p.pass),
    })
  }
  const features = view.plan.document.features.map((f) => f.id)
  assert(features.includes('atmosphere') && !features.includes('lighting.receivers'), 'A01')
  window.finish = () => {
    view.dispose()
    renderer.dispose()
    rig.dispose()
    device.dispose()
  }
  return { frame: stamp(frame), features, rows, start }
}

// A frozen host input table is taken only after the real passes have executed.
// No new publication or work is admitted during the control sequence.
function record(rig) {
  const producer = rig.controller.module
  const work = /^(?:probes\.(?:active|face[0-5])|lighting\.(?:project|collect|filter[0-2]))$/
  let live = true,
    diffuse = true,
    row = -1,
    reflection = true
  const seen = new Map()
  const modules = rig.modules.map((m) =>
    m === producer
      ? {
          ...m,
          input(key, c) {
            if (snapshots && key === 'lab.readLayers') return Number(!live || window.__reading)
            if (key === 'lab.comparison') return Number(!live && diffuse && reflection)
            if (live) {
              const x = producer.input(key, c)
              if (x !== undefined) seen.set(key, x)
              return x
            }
            if (work.test(key)) return 0
            if (key === 'lighting.count' && !diffuse && !reflection) return 0
            const value = seen.get(key)
            if (Array.isArray(row) && key === 'lighting.rows')
              return value.map((v, k) => (k % 4 === 1 && !row.includes(k >>> 2) ? 0 : v))
            if (row >= 0 && key === 'lighting.rows')
              return value.map((v, k) => (k % 4 === 1 && k >>> 2 !== row ? 0 : v))
            if (!diffuse && key === 'lighting.centers')
              return value.map((v, k) => (k % 4 === 3 ? v : 1e10))
            if (!diffuse && key === 'lighting.rows') return value.map((v, k) => (k % 4 === 1 ? 0 : v))
            if (!reflection && (key === 'probes.least' || key === 'probes.most'))
              return value.map((v, k) => (k % 4 === 3 ? v : 1e10))
            return value
          },
        }
      : m,
  )
  return {
    modules,
    freeze(d, r, index = -1) {
      live = false
      row = index
      diffuse = d
      reflection = r
    },
    get: (key) => seen.get(key),
  }
}
const different = (a, b, i) => a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]
function distribution({ surface, confidence, row, weight }) {
  const hist = new Array(11).fill(0)
  let positive = 0,
    valid = 0,
    high = 0,
    max = 0
  const byRow = {}
  for (let i = 0; i < surface.length; i++) {
    if (!surface[i]) continue
    valid++
    const c = confidence[i]
    assert(c >= 0 && c <= 1, 'confidence')
    hist[Math.floor(c * 10)]++
    high += Number(c >= 0.8)
    max = Math.max(max, c)
    if (c > 0) {
      positive++
      const k = row[i]
      byRow[k] ??= [0, 0]
      byRow[k][0]++
      byRow[k][1] += Number(c >= 0.8)
    }
  }
  return { valid, positive, high, max, hist, byRow }
}
function controls(surface, confidence, states) {
  const groups = { zero: [0, 0, 0, 0], positive: [0, 0, 0, 0] }
  const [off, both, spec, diff, end] = states
  let offIndirect = 0,
    offTotal = 0,
    direct = 0,
    emission = 0,
    maxAdd = 0,
    changed = 0
  for (let k = 0; k < surface.length; k++) {
    const i = k * 3
    offIndirect += Number(different(off.indirect, end.indirect, i))
    offTotal += Number(different(off.total, end.total, i))
    emission += Number(different(off.emission, both.emission, i))
    direct += Number(different(off.direct, both.direct, i))
    changed += Number(different(off.total, both.total, i))
    if (!surface[k]) continue
    const group = groups[confidence[k] > 0 ? 'positive' : 'zero']
    group[0] += Number(different(both.indirect, off.indirect, i))
    group[1] += Number(different(spec.indirect, off.indirect, i))
    group[2] += Number(different(diff.indirect, off.indirect, i))
    group[3] += Number(different(both.indirect, spec.indirect, i))
    for (let n = i; n < i + 3; n++)
      maxAdd = Math.max(
        maxAdd,
        Math.abs(both.indirect[n] + off.indirect[n] - spec.indirect[n] - diff.indirect[n]),
      )
  }
  return {
    groups,
    columns: ['both-none', 'spec-none', 'diff-none', 'both-spec'],
    offIndirect,
    offTotal,
    changed,
    direct,
    emission,
    maxAdd,
  }
}
const recordStage = (sample) => ({
  req: sample.demanded,
  queue: sample.queued,
  admit: sample.budget?.reason,
  main: sample.budget?.mainMs,
  timer: sample.budget?.timer,
  ready: sample.virtual?.ready,
  selection: sample.virtual?.selection,
  observed: sample.virtual?.observed,
  candidates: sample.virtual?.candidates,
  deferred: sample.virtual?.deferredPixels,
  completed: sample.virtual?.completed,
  published: sample.published,
  bound: sample.cells.length,
  step: sample.step,
  stale: sample.discarded,
})
function tap(data, packet) {
  let stamp, aligned, decoded
  const paired = data.mode.startsWith('pair')
  window.__trace = {
    input() {
      stamp = clock()
    },
    decode(hits) {
      decoded = clock()
      if (data.mode === 'pairFirst') {
        if (this.held) hits.length = 0
        else data.packets.push(hits)
        return
      }
      if (paired) {
        const match = (h) => Math.floor(h.tile / 256) === packet
        if (this.held || !hits.some(match)) hits.length = 0
        else {
          assert(hits.every(match), 'partial tile packet')
          data.packets.push(hits)
        }
        return
      }
      if (data.packets.length < (data.mode === 'controls' ? 32 : 3)) data.packets.push(hits)
    },
    // Before sorting, discard ties in the projected grid by stable encounter order.
    unique(claims, placements, prove) {
      const byGrid = new Map(),
        checked = new Set(),
        accepted = new Set()
      for (const item of claims) {
        if (checked.has(item.key)) continue
        checked.add(item.key)
        prove(item.key, String(item.share))
        const c = placements.get(item.key)
        if (!c) continue
        const physical = JSON.stringify([c.step, ...c.anchor.map((x) => Math.floor(x / c.step))])
        if (!byGrid.has(physical)) {
          byGrid.set(physical, item.key)
          accepted.add(item.key)
        }
      }
      let n = 0
      const eligible = [...placements.values()].filter(Boolean).length
      for (const claim of claims)
        if (accepted.has(claim.key)) {
          assert(claim.cost === 2.5, 'controlled price')
          claims[n++] = claim
        }
      claims.length = n
      data.fixed = {
        packet: data.mode === 'pairFirst' ? data.packets.length - 1 : packet,
        logical: checked.size,
        eligible,
        collision: eligible - accepted.size,
        physical: accepted.size,
      }
    },
    freezePacket(next) {
      if (!this.held && next.length) {
        this.held = next
        data.fixed.keys = next.map((c) => [c.patch, c.level, c.iu, c.iv])
        data.fixed.position = next.map((c) => c.position)
      }
    },
    align(receivers) {
      aligned = clock()
      this.n = receivers.length
    },
    rank(records, addresses, chosen, placements, claims, area) {
      const end = clock()
      data.batches.push({
        at: data.rows.length,
        decodeMs: decoded - stamp,
        alignMs: aligned - decoded,
        rankMs: end - aligned,
        records,
        aligned: this.n,
        addresses,
        claims,
        area,
        tried: placements.size,
        valid: [...placements.values()].filter(Boolean).length,
        selected: chosen.map((k) => {
          const c = placements.get(k)
          return [c.instance, c.level, c.iu, c.iv, c.mask]
        }),
      })
    },
  }
}
// Evaluate the legacy interpolation on the same immutable rows, atlas, shading normals
// and camera as the new surface solver. The comparison never captures a new face.
function sameBank() {
  const source = lighting
    .layers({ hybrid: true })
    .implementations[0].passes.find((p) => p.id === 'lighting.layerIndirect')
  return feature(
    'lab.comparison',
    { category: 'lighting', description: 'Grid reconstruction at identical published positions.' },
    texture('lab.grid', { format: 'rgba16float', lifetime: lifetime.frame() }),
    texture('lab.source', { format: 'rg16float', lifetime: lifetime.frame() }),
    {
      ...source,
      id: 'lab.grid',
      when: input('lab.comparison'),
      writes: [
        write('lab.grid', { as: 'indirect_support' }),
        write('lab.source', { as: 'support_source' }),
      ],
    },
  )
}
async function compareBank(view, surface) {
  const [grid, field] = await Promise.all(
    ['lab.grid', 'lighting.layerIndirect'].map((id) => view.capture(id)),
  )
  const a = grid.data,
    b = field.data
  assert(a.length === 4 * surface.length && a.length === b.length, 'native control')
  let pixels = 0,
    changed = 0,
    absolute = 0
  const rows = [a, b].map((values) => {
    let high = 0,
      positive = 0,
      energy = 0
    for (let i = 0; i < surface.length; i++)
      if (surface[i]) {
        const k = i * 4
        assert(values[k + 3] >= 0 && values[k + 3] <= 1, 'coefficient')
        high += Number(values[k + 3] >= 0.8)
        positive += Number(values[k + 3] > 0)
        energy += values[k] * 0.2126 + values[k + 1] * 0.7152 + values[k + 2] * 0.0722
      }
    return { positive, high, energy }
  })
  for (let i = 0; i < surface.length; i++)
    if (surface[i]) {
      pixels++
      const j = i * 4
      changed += Number(different(a, b, j))
      absolute += Math.abs(
        (a[j] - b[j]) * 0.2126 + (a[j + 1] - b[j + 1]) * 0.7152 + (a[j + 2] - b[j + 2]) * 0.0722,
      )
    }
  return { pixels, changed, absolute, grid: rows[0], surface: rows[1] }
}
async function directDigest(view) {
  const image = await view.capture('lighting.layerDirect')
  return new Uint8Array(await crypto.subtle.digest('SHA-256', image.data)).toHex()
}
// This reference mask is used exclusively by the scorer after a frame has completed.
function scoreCurve(bounds) {
  let last
  return async (view, info, seq) => {
    const row = info.rows.at(-1)
    const values = await lighting.readConfidence(view)
    const read = clock()
    const { surface, confidence } = values
    const tally = {
      seq,
      done: row.done,
      fromOpen: row.done + info.ready - info.start,
      published: row.published,
      table: row.boundInput,
      readMs: read - (row.done + info.ready),
      mismatch: 0,
      covered: 0,
      positive: 0,
      lost: 0,
      gained: 0,
      visible: 0,
    }
    let cursor = 0
    for (let i = 0; i < surface.length; i++) {
      while (i >= bounds[cursor]) cursor++
      const ok = (cursor & 1) === 1
      tally.mismatch += Number(Boolean(surface[i]) !== ok)
      if (!ok) continue
      tally.visible++
      const high = surface[i] && confidence[i] >= 0.8
      tally.covered += Number(high)
      tally.positive += Number(surface[i] && confidence[i] > 0)
      const was = last && last.surface[i] && last.confidence[i] >= 0.8
      tally.lost += Number((was && !high) || false)
      tally.gained += Number(high && !was)
    }
    tally.ratio = tally.covered / tally.visible
    assert(
      tally.visible > 0 &&
        tally.lost === (info.curve?.at(-1)?.covered ?? 0) + tally.gained - tally.covered,
      'mask',
    )
    tally.countMs = clock() - read
    ;(info.curve ??= []).push(tally)
    last = values
    return values
  }
}
window.measure = async (id, api, policy, mode, count, bounds, packet = 16) => {
  const start = clock(),
    frame = frameOf(id)
  const device = await create(api, frame.size)
  const rig = lighting.projector(),
    wrapper = record(rig),
    group = createDisplayGroup(),
    v = policy === 'V'
  const renderer = host.createRenderer({
    device,
    modules: wrapper.modules,
    residency: rig.controller.residency(device),
  })
  const info = {
    frame: stamp(frame),
    policy,
    mode,
    start,
    rows: [],
    packets: [],
    batches: [],
    probes: [],
  }
  tap(info, packet)
  const base = hybrid.surveyLighting()[v ? 'virtual' : 'hybrid']
  const paired = mode.startsWith('pair')
  const surface = mode === 'pairSurface' || mode === 'pairFirst'
  const field = v && (!paired || surface)
  const compare = mode === 'controls' || surface
  const lit = paired
    ? render.define(
        'lab.pair',
        base,
        render.compose(
          render.override(
            lighting.refresh({
              priority: mode === 'pairOrdered' ? 'ordered' : mode === 'pairSum' ? 'sum' : 'uncovered',
            }),
          ),
          render.override(lighting.volume({ placement: surface ? 'surface' : 'grid' })),
          render.override(lighting.irradiance({ reconstruction: surface ? 'surface' : 'grid' })),
        ),
      )
    : mode === 'screenOff'
      ? render.define(
          'lab.screenOff',
          base,
          render.override(render.extend(lighting.horizon(), render.remove('horizon.return', 'module'))),
        )
      : base
  const { scene } = rig.project(frame, lit, scan.rasterBindings(frame))
  // In the screen-off control only the screen-space return is removed. Exposure, camera and sky stay fixed.
  const diagnostic = render.define(
    'lab.measured',
    scene.document,
    aerial(),
    lighting.layers(field ? { hybrid: true, virtual: true } : { hybrid: true }),
    ...(compare && v ? [sameBank()] : []),
  )
  const view = await renderer.view({ id: 'survey', ...scene, scale: [1, 1], document: diagnostic })
  const ready = (info.ready = clock())
  let seq = 0
  const submit = async (frozen = false) => {
    if (snapshots) window.__reading = seq === 0 || frozen
    const t = clock()
    rig.controller.begin(device, ++seq)
    const selection = v ? rig.controller.select(device, scene.world, seq, [view]) : undefined
    const input = { time: frame.time, delta: 1 / 60, cut: false }
    const accepted = selection ? group.render({ views: [view], selection, seq, ...input }) : undefined
    if (!accepted) view.render(input)
    const report = view.inspect()
    const issued = clock()
    if (!frozen) {
      rig.controller.observe(report)
      await rig.controller.done()
    } else await device.idle()
    const completed = clock()
    const sample = rig.controller.inspect()
    assert(
      report.renderSize.every((s, i) => s === frame.size[i]),
      'resolution',
    )
    const ran = report.passes
      .filter((p) => p.state === 'ran' && /^(lighting\.|probes\.)/.test(p.pass))
      .map((p) => p.pass)
    if (snapshots) {
      const readers = ran.filter((x) => x.startsWith('lighting.layer'))
      assert(
        window.__reading ? readers.includes('lighting.layerIndirect') : !readers.length,
        'snapshot trigger',
      )
      assert(ran.includes('lighting.ambient'), 'missing primary lighting')
    }
    if (frozen) {
      assert(
        !ran.some((s) => /^probes\.face|^lighting\.(?:collect|filter|publish|partial)/.test(s)),
        'changed producer',
      )
      assert(!v || accepted, 'missing display')
    }
    if (!frozen) {
      const current = {
        seq,
        from: t - ready,
        issued: issued - ready,
        done: completed - ready,
        accepted: !!accepted,
        id: report.submission,
        admitted: report.metrics['lighting.admitted'],
        boundInput: wrapper.get('lighting.count'),
        ran,
        ...recordStage(sample),
      }
      info.rows.push(current)
      if (seq === 1 || info.rows.at(-2)?.published !== sample.published)
        info.probes.push({
          seq,
          rows: sample.cells.map((c) => [
            c.value.row,
            c.value.sample?.instance,
            c.value.step,
            c.value.sample?.mask,
          ]),
        })
    }
    return sample
  }
  try {
    let sample,
      mid = false
    const union = mode === 'union'
    const trace = mode === 'curve' || paired || union ? scoreCurve(bounds) : undefined
    let lastBank = ''
    for (let i = 0; i < count; i++) {
      sample = await submit()
      const bank =
        trace && JSON.stringify(sample.cells.map((c) => [c.value.row, c.cell, c.value.position]))
      const atTwo = !mid && info.rows.at(-1).done >= 2000
      if (snapshots && !i) {
        info.snapshotOnly = true
        if (trace) await trace(view, info, seq)
      } else if (snapshots) {
        // No time-based quality verdict for this diagnostic.
      } else if (trace && (bank !== lastBank || atTwo)) {
        const mask = await trace(view, info, seq)
        lastBank = bank
        if (atTwo) {
          info.atTwo = { done: info.rows.at(-1).done, seq, ...distribution(mask) }
          mid = true
        }
      } else if (atTwo) {
        mid = true
        const values = await lighting.readConfidence(view)
        info.atTwo = { done: info.rows.at(-1).done, seq, ...distribution(values) }
      }
      if (mode === 'split' && sample.cells.length >= 1) break
      if (union && sample.cells.length >= 2) break
      if (mode === 'track' && info.rows.at(-1).done >= 7000) break
      if (paired && sample.cells.length === info.fixed?.keys?.length) break
      if (trace && info.rows.at(-1).done >= (paired ? 40000 : 15000)) break
      if (clock() - start > 67000) break
      if (!i || (!sample.virtual?.ready && v)) await yieldFrame()
    }
    info.result = {
      ...recordStage(sample),
      cells: sample.cells.map((c) => ({
        row: c.value.row,
        position: c.value.position,
        cell: c.value.sample ?? c.cell,
      })),
      estimate: sample.virtual?.peakBytes,
    }
    if (snapshots) {
      const before = JSON.stringify(sample.cells)
      wrapper.freeze(true, true)
      assert(JSON.stringify((await submit(true)).cells) === before, 'inspection table changed')
    }
    const mask = trace
      ? await trace(view, info, snapshots ? seq - 1 : seq)
      : await lighting.readConfidence(view)
    info.last = distribution(mask)
    if (sample.cells.length > 0 || mode === 'screenOff' || mode === 'controls') {
      const before = JSON.stringify(sample.cells)
      if (mode === 'pairFirst' && sample.cells.length === info.fixed.keys.length) {
        // Freeze the same completed textures and replay strict publication
        // prefixes on this frame. A masked token has no diffuse participation.
        const slots = sample.cells.map((_, i) => wrapper.get('lighting.rows')[i * 4])
        const order = [...new Set(info.probes.flatMap((bank) => bank.rows.map((item) => item[0])))]
        assert(
          slots.length === order.length &&
            new Set(slots).size === slots.length &&
            order.every((v) => slots.includes(v)),
          'changed physical rows',
        )
        const replay = scoreCurve(bounds)
        const run = { rows: info.rows, ready: info.ready, start: info.start, curve: [] }
        info.prefix = []
        for (let n = 0; n <= slots.length; n++) {
          const selected = order.slice(0, n)
          wrapper.freeze(
            true,
            false,
            selected.map((r) => slots.indexOf(r)),
          )
          assert(JSON.stringify((await submit(true)).cells) === before, 'prefix changed the bank')
          const subset = await replay(view, run, seq)
          assert(
            subset.surface.every((v, i) => v === mask.surface[i]),
            'different native surfaces',
          )
          const { visible, positive, covered, lost, gained, mismatch } = run.curve.at(-1)
          info.prefix.push({ n, selected, visible, positive, covered, lost, gained, mismatch })
        }
        assert(
          !info.prefix[0].positive && info.prefix.at(-1).covered === info.curve.at(-1).covered,
          'prefix control',
        )
        wrapper.freeze(true, true)
        assert(JSON.stringify((await submit(true)).cells) === before, 'prefix restore changed the bank')
        const restored = await lighting.readConfidence(view)
        assert(
          restored.confidence.every((v, i) => v === mask.confidence[i]),
          'different restored support',
        )
      }
      if (union && sample.cells.length >= 2) {
        // No rerank, SH recapture or texture swap. Change only which native
        // receiver tokens are allowed to vote, and compare the very same pixels.
        info.union = []
        // The shader table is ordered by spacing; inspect() returns request
        // order. Match physical rows, including mixed coarse/fine banks.
        const slots = sample.cells.map((_, index) => wrapper.get('lighting.rows')[4 * index])
        assert(new Set(slots).size === sample.cells.length, 'repeated physical row')
        for (const entry of sample.cells) {
          const index = slots.indexOf(entry.value.row)
          assert(index >= 0, 'foreign row')
          wrapper.freeze(true, false, index)
          assert(JSON.stringify((await submit(true)).cells) === before, 'solo changed the read table')
          const solo = await lighting.readConfidence(view)
          let high = 0,
            combined = 0,
            disappeared = 0,
            below = 0
          for (let k = 0; k < solo.surface.length; k++) {
            assert(solo.surface[k] === mask.surface[k], 'changed receiver mask')
            if (!solo.surface[k]) continue
            if (mask.confidence[k] >= 0.8) combined++
            if (solo.confidence[k] >= 0.8) {
              high++
              if (mask.confidence[k] < 0.8) below++
              if (mask.confidence[k] === 0) disappeared++
            }
          }
          info.union.push({ index, row: entry.value.row, high, combined, below, disappeared })
        }
        wrapper.freeze(true, true)
        assert(JSON.stringify((await submit(true)).cells) === before, 'restore changed the read table')
        const both = await lighting.readConfidence(view)
        assert(
          both.confidence.every((v, k) => v === mask.confidence[k]),
          'restore mismatch',
        )
      }
      const states = []
      for (const [d, r] of [
        [false, false],
        [true, true],
        [false, true],
        [true, false],
        [false, false],
      ]) {
        wrapper.freeze(d, r)
        const next = await submit(true)
        assert(JSON.stringify(next.cells) === before, 'table changed')
        if (d && r && compare && v) info.comparison = await compareBank(view, mask.surface)
        if (field && d === r) (info.solarAndLamps ??= []).push(await directDigest(view))
        states.push(await lighting.readLayers(view))
      }
      info.split = controls(mask.surface, mask.confidence, states)
      info.split.baselineSum = states[0].indirect.reduce((sum, x) => sum + x, 0)
      info.split.activeSum = states[1].indirect.reduce((sum, x) => sum + x, 0)
      if (field) assert(new Set(info.solarAndLamps).size === 1, 'direct light changed')
      assert(!info.split.offTotal && !info.split.offIndirect, 'unstable control')
    }
    info.end = clock()
    return info
  } finally {
    view.dispose()
    rig.dispose()
    renderer.dispose()
    device.dispose()
  }
}
