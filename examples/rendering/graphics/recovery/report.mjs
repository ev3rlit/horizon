// Regenerate the decisions from the two independent audits. No browser,
// measurement runner or local frame directory is needed for this report.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { audit } from '../verify/audit.mjs'
import { near, quantiles } from '../verify/clock.mjs'
import { inputHash, sha } from '../verify/records.mjs'
import { auditRoad, schedules, verifiedPairs } from './road.mjs'
import { inspectGates } from './qualification.mjs'
import { preflight } from './preflight.mjs'
import { inspect } from './probes.mjs'
import { auditMotion } from './motion-check.mjs'
import { fullFrame } from './silhouette.mjs'
import { classify } from './support.mjs'
import { readTurns, inspectTurns } from './turn-check.mjs'
import { costs as floorCosts } from './cost-check.mjs'
import { inspectRGB } from './floor-rgb.mjs'
import { inspectContact } from './contact.mjs'
import { combinedAudit } from './combined-check.mjs'
import { inspectSky } from './sky-check.mjs'
import { residualSky } from './sky-residual.mjs'
import { optionCosts } from './option-cost-check.mjs'
import { effects } from './exposures.mjs'
import { inspectFloor, acceptFloor, replayFloorChanges } from './approach-check.mjs'
import { run as overlap } from './overlap.mjs'

const root = 'docs/features/graphics/v1/measurements/'
const dir = root + 'recovery/'
const load = (key) => JSON.parse(gunzipSync(readFileSync(dir + key + '.json.gz')))
const read = (file) => JSON.parse(readFileSync(file))
const apis = ['webgpu', 'webgl2']
const heights = [720, 1080]
const modes = ['native', 'spatial', 'temporal', 'taa']

export function checkedSeries(raw) {
  const accepted = []
  const pending = []
  const rows = []
  const seen = new Set()
  function requireTiming(key, timing) {
    assert(Number.isInteger(timing.valid) && timing.valid >= 1140 && timing.valid <= 1200, key)
    assert(Number.isFinite(timing.gpu95) && timing.gpu95 > 0, key)
    seen.add(key)
  }
  for (const api of apis)
    for (const h of heights)
      for (const mode of modes) {
        const id = [api, h, mode].join('-')
        const settings = Object.entries(raw).filter(([k]) => k.startsWith(id + '-'))
        assert(settings.length > 0, 'missing ' + id)
        const [[key, first], ...candidates] = settings
        assert.equal(key, id + '-baseline')
        requireTiming(key, first.timing)
        assert(!first.decision && !first.orders, 'a baseline cannot be adopted as a treatment')
        assert(candidates.length > 0 && candidates.length <= 2, 'wrong number of treatments for ' + id)
        const winner = candidates.find(([, v]) => v.decision.pass)
        if (winner) assert.equal(winner, candidates.at(-1), 'continued after acceptance')
        else assert.equal(candidates.length, 2, 'unfinished campaign ' + id)
        const tested = candidates.map(([k, v]) => {
          requireTiming(k, v.timing)
          const { image, enough, pass } = v.decision
          const necessary = v.timing.gpu95 <= 0.9 * first.timing.gpu95
          const paired =
            v.orders?.length === 2 &&
            v.orders.every((r) => r.idle50 <= 0.95 && r.idle95 <= 1.1 && r.pass)
          assert.equal(necessary, enough)
          assert.equal(pass, !!(image && necessary && paired))
          if (image && necessary) assert.equal(v.orders?.length, 2, 'missing AB/BA ' + k)
          return {
            name: k.slice(id.length + 1),
            valid: v.timing.valid,
            gpu95: v.timing.gpu95,
            idle50: v.timing.idle50,
            peak: v.timing.peak,
            still: v.deviation,
            reveal: v.reveal,
            image,
            enough,
            orders: v.orders ?? null,
            pass,
          }
        })
        const latest = tested.at(-1)
        const saved = winner ? latest.name : 'baseline'
        const record = {
          id,
          baseline: {
            gpu95: first.timing.gpu95,
            valid: first.timing.valid,
            still: first.deviation,
            reveal: first.reveal,
            peak: first.timing.peak,
          },
          tested,
          saved,
        }
        rows.push(record)
        if (winner) accepted.push(id)
        else pending.push(id)
      }
  assert.equal(seen.size, Object.keys(raw).length, 'unknown API, mode or output')
  return { accepted, pending, rows }
}

export function checkFiles(entries, keys) {
  const names = entries.filter((v) => /^webgl2-.*\.json\.gz$/.test(v)).sort()
  assert.deepEqual(
    names,
    keys.map((key) => key + '.json.gz').sort(),
    'unregistered or missing GL series',
  )
}

// Five independent runs per series. Cross every pair, without claiming that
// the resulting 25 comparisons are independent trials or changing the gate.
export function sensitivity(a, b) {
  assert(a.length === 5 && b.length === 5)
  assert([...a, ...b].every((v) => Number.isFinite(v) && v > 0))
  const gains = a.flatMap((x) => b.map((y) => 1 - y / x))
  return {
    faster: gains.filter((v) => v > 0).length,
    tenPercent: a.reduce((n, x) => n + b.filter((y) => y <= 0.9 * x).length, 0),
    min: Math.min(...gains),
    max: Math.max(...gains),
  }
}
function runs(key, result) {
  const item = key.startsWith('webgl2-')
    ? load(key)
    : JSON.parse(gunzipSync(readFileSync(root + key + '.json.gz')))
  const times = item.runs.map((v) => v.data.summary.gpu.p95)
  near(result.gpu95, quantiles(times).p50, key)
  return times
}
export async function performance() {
  const legacy = audit(false)
  assert.deepEqual(JSON.parse(JSON.stringify(legacy)), read(root + 'audit-05.json'))
  const history = Object.fromEntries(
    Object.entries(legacy.summary).filter(([k]) => k.startsWith('webgpu-')),
  )
  const current = await auditRoad({ versions: 'registered', paired: verifiedPairs })
  checkFiles(readdirSync(dir), [...Object.keys(current), ...verifiedPairs.map((k) => k + '.controls')])
  for (const [key, v] of Object.entries(current)) {
    const prefix = key.split('-').slice(0, 3).join('-')
    const end = key.slice(prefix.length + 1)
    const pair = verifiedPairs.includes(key)
    const { adoption, stats } = v
    assert.equal(pair, !!(adoption?.image && adoption?.enough))
    if (end === 'coveredSky') {
      assert(adoption.prior)
      assert.equal(adoption.priorFrames, 240)
    }
    history[key] = {
      timing: stats,
      orders: adoption?.orders,
      decision: adoption,
      deviation: v.deviation,
      reveal: v.reveal,
    }
  }
  const gl = Object.values(current)
  const campaign = checkedSeries(history)
  for (const { id, baseline, tested } of campaign.rows) {
    baseline.trials = runs(id + '-baseline', baseline)
    for (const row of tested) {
      row.trials = runs(id + '-' + row.name, row)
      row.sensitivity = sensitivity(baseline.trials, row.trials)
    }
  }
  return {
    campaign,
    webgl2: {
      baselineCount: gl.filter((v) => !v.adoption).length,
      candidateCount: gl.filter((v) => v.adoption).length,
      frames: gl.length * 240,
      total: gl.length * 1200,
      valid: gl.reduce((n, v) => n + v.stats.valid, 0),
      controls: verifiedPairs.length * 480,
      verifiedPairs,
      maxContact: Math.max(...gl.map((v) => v.max)),
      maxRatio: Math.max(...gl.map((v) => v.ratio.max)),
      schedules,
    },
  }
}

function domain(api) {
  const input = (key) => load(key + '-' + api)
  const source = input('approach').records
  const result = input('limited')
  const measurements = inspectFloor(api, source, 'limited', result.records)
  const reference = replayFloorChanges(source, result.records, result.changes, result.rgb)
  const decision = acceptFloor(measurements, result.rgb)
  assert(decision.pass && !reference.worse)
  const sky = inspectSky(api, 'sky')
  const geometry = inspectSky(api, 'skyGeometry')
  const limited = inspectSky(api, 'skyLimited')
  assert(!geometry.verdict.pass && !geometry.verdict.image)
  assert(limited.verdict.pass)
  const survey = inspect(api, 'survey', input('survey'))
  const projected = inspect(api, 'projected', input('projected'))
  const air = inspect(api, 'air', input('air'))
  assert.equal(survey.order.exact, api === 'webgl2')
  assert(projected.order.exact && projected.filter.pass)
  const raw = input('motion')
  const first = auditMotion(api, raw)
  const next = auditMotion(api, raw, input('trailing'))
  const edges = fullFrame(api)
  const reasons = classify(api)
  for (const m of ['taa', 'up']) {
    assert(!first.results[m].pass && next.results[m].pass)
    assert(edges[m].trailing.worsenedFront > 0)
    assert.equal(edges[m].trailing.worsenedFront, reasons[m].front.n)
  }
  return {
    floor: {
      ...measurements,
      rgb: result.rgb,
      decision,
      reference,
      costs: floorCosts(api),
      display: inspectRGB(api),
    },
    sky: {
      original: sky,
      geometry,
      limited,
      variation: residualSky(api),
      costs: optionCosts(api, 'skyCosts'),
    },
    ground: {
      costs: optionCosts(api, 'stoneCosts'),
      originalOrder: survey.order,
      projectedOrder: projected.order,
      filter: projected.filter,
      metrics: projected.metrics,
      hybrid: projected.hybrid,
    },
    motion: {
      patchCodes: first.patches.codes,
      first: first.results,
      second: next.results,
      shutter: next.shutter,
      pressure: next.pressure,
      headroom: next.headroom,
      residual: reasons,
      edges,
    },
    air,
  }
}

export async function report() {
  const loadTime = overlap()
  assert.deepEqual(loadTime, read(dir + 'overlap.json'))
  const checks = { ...inspectGates(load('qualification')), preflight: await preflight() }
  const costs = await performance()
  const turn = readTurns()
  const domains = {}
  for (const api of apis) {
    const turns = inspectTurns(api, turn[api])
    assert(turns.up.pass && turns.taa.pass)
    domains[api] = { ...domain(api), turns }
  }
  const reveals = heights.flatMap((h) => ['temporal', 'taa'].map((m) => effects(h, m)))
  const contact = inspectContact()
  const files = Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name.endsWith('.json.gz'))
      .sort()
      .map((name) => [name, sha(readFileSync(dir + name))]),
  )
  return {
    input: inputHash,
    files,
    ...costs,
    checks,
    domains,
    reveals,
    contact,
    integrated: combinedAudit(),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = dir + 'audit.json'
  const result = await report()
  const text = JSON.stringify(result, null, 2) + '\n'
  if (process.argv.includes('--write')) writeFileSync(path, text)
  assert.equal(sha(readFileSync(path)), sha(text), 'the archived audit differs')
  const { campaign, webgl2 } = result
  console.log('accepted', campaign.accepted.length, 'of', campaign.rows.length)
  console.log('pending', campaign.pending.join(', '))
  console.log('GL valid', webgl2.valid, 'of', webgl2.total, 'separate moving controls', webgl2.controls)
}
