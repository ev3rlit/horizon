// Replay the selection using only the compact ledgers. The browser and
// reference rasters are needed for fresh measurements, not for this check.
import assert from 'node:assert/strict'
import { paintEdges, reliefEdges } from './axes.mjs'
import { checkLedger, ceiling } from './ledger.mjs'
import * as maps from './prior.mjs'
import { recipes, compact, baseline, judge, rms } from './decision.mjs'
import { selection, tally } from './screen.mjs'
import { inferRegion } from './zone.mjs'
import { combinationPlan } from './combine.mjs'
import { inspectBands, compareBands } from '../improvement/bands-report.mjs'

const sha = (s) => assert.match(s, /^[0-9a-f]{64}$/)
const eq = (a, b, id) => assert.deepEqual(a, b, id)
export function auditCandidates({ queue, events, tests, features, chosen, versions, stages }) {
  checkLedger(queue)
  const protocols = new Map(versions.map((v) => [v.version, v.implementation]))
  for (const [pin, code] of protocols) assert.equal(maps.keyOf(code), pin)
  const declared = new Set(tests.keys())
  assert.equal(declared.size, 608)
  eq([...chosen.keys()], [...declared])
  const paid = new Set()
  const rejected = new Set(events.filter((e) => e.status === 'rejected').map((e) => e.serial))
  const byStage = [],
    scores = [],
    reasons = [],
    strategy = [],
    registered = []
  const progress = new Map()
  const seen = (phase) => {
    if (!progress.has(phase)) progress.set(phase, new Set())
    return progress.get(phase)
  }
  for (const row of events) {
    assert.ok(Number.isFinite(Date.parse(row.time)))
    if (row.serial) eq(row.id ?? queue[row.serial - 1].id, queue[row.serial - 1].id)
    for (const n of row.charges ?? []) eq(queue[n - 1].id, row.id)
    if (row.status === 'checked') for (const id of row.subjects ?? [row.id]) seen(row.stage).add(id)
  }
  for (const [id, r] of features) {
    const old = maps.original.get(id)
    assert.ok(old)
    for (const item of [r.input, r.layout, r.regions, r.basis, r.anchor, r.response, r.repeat].filter(
      Boolean,
    )) {
      eq([item.id, item.basisHash, item.sourceHash], [id, old.basisHash, old.sourceHash], id)
    }
    if (!declared.has(id)) {
      eq(Object.keys(r), ['id', 'input'])
      continue
    }
    assert.equal(r.basis.samples[0].raw, old.samples[1].raw, id)
    assert.equal(r.basis.transfer, 'checked')
    assert.ok(maps.affected(r.layout.roles))
    eq(r.regions.roles, r.layout.roles, id)
    const { tests: group } = tests.get(id)
    const substrate = group.find((x) => x.stage === 'p7').items[0]
    const parent = queue[substrate.serial - 1].params
    assert.equal(!!parent.registration, !!r.anchor, id)
    if (r.anchor) {
      const [sample] = r.anchor.samples
      const entry = queue[sample.serial - 1]
      eq(
        [r.anchor.transfer, sample.key, id, entry.recipe],
        ['checked', entry.key, entry.id, 'registered'],
        id,
      )
      eq(entry.params.registration, parent.registration, id)
      paid.add(sample.serial)
      registered.push(id)
      for (const name of ['s7/128', 's7/1k']) assert.ok(seen(name).has(id), id + ' ' + name)
    }
    const regional = inferRegion(parent, r.regions, r.input, old)
    const input = regional ? 't7' : 'p6'
    const responseBase = group.find((t) => t.stage === input)?.items[0]
    const canFit = old.metric !== 'opening'
    eq(!!r.response, canFit, id)
    if (canFit) {
      const {
        stage,
        serial,
        key,
        digest,
        lanes,
        samples,
        positions,
        small,
        large,
        sha: pin,
        maxError,
        target,
      } = r.response
      assert.ok(seen('response').has(id))
      eq(
        [stage, key, digest, serial],
        [input, responseBase.key, responseBase.digest, responseBase.serial],
        id,
      )
      eq([positions.length, large, small, lanes, samples], [4, 64, 32, 17, 20480], id)
      sha(pin)
      assert.ok(Number.isFinite(maxError) && maxError >= 0 && maxError < 0.00001, id)
      eq(target[0].bands, maps.spectra.get(id).source, id)
      for (const [k, v] of Object.entries(r.input)) eq(target[0][k], v, id)
    }
    const repeat = old.samples[1].emss != null && maps.summary.get(id).measurement.emss != null
    eq(!!r.repeat, repeat, id)
    eq(!!r.feedback, repeat, id)
    const first = group.find((t) => t.stage === 'n6')?.items[0]
    if (repeat) {
      const observed = r.repeat
      const { serial, key, digest, raw, large } = first
      assert.ok(seen('repeat').has(id), id)
      eq(
        [observed.stage, observed.key, observed.digest, observed.serial],
        ['n6', key, digest, serial],
        id,
      )
      eq([observed.large, observed.small, observed.lanes, observed.samples], [64, 64, 17, 32768], id)
      eq(observed.positions, r.response.positions, id)
      eq(
        observed.quadrants,
        [
          [0.25, 0.25],
          [0.75, 0.25],
          [0.25, 0.75],
          [0.75, 0.75],
        ],
        id,
      )
      eq(observed.target, r.response.target, id)
      sha(observed.sha)
      assert.ok(observed.maxError >= 0 && observed.maxError < 1e-5, id)
      const f = r.feedback
      eq([f.key, f.serial, f.raw, f.p90], [key, serial, raw, large.p90], id)
      for (const [i, k] of ['luma', 'normal'].entries()) {
        eq(rms(f[k]), large.rms[i], id)
        const { tv } = compareBands(observed.target[0].bands[k], f[k])
        assert.ok(Math.abs(large.tv[i] - tv) < 1e-6, id)
      }
    }
    const combined = combinationPlan(tests.get(id), queue)
    const expected = stages.filter(
      (stage) =>
        (stage !== 't7' || !!regional) &&
        (!stage.startsWith('n') || canFit) &&
        (stage !== 'r6' || repeat) &&
        (stage !== 'j6' || !!combined),
    )
    eq(
      group.map((t) => t.stage),
      expected,
      id,
    )
    const base = baseline(id, maps)
    for (const test of group) {
      byStage.push(test)
      const { stage, items, observer, differences } = test
      for (const name of ['128', '1k'])
        assert.ok(seen(stage + '/' + name).has(id), id + ' ' + stage + '/' + name)
      sha(observer)
      sha(test.high)
      sha(test.low)
      eq(
        items.map((i) => i.recipe),
        recipes,
        id,
      )
      assert.equal(differences.length, 4)
      const changes = differences.flat()
      const unstable = changes.length > 0
      const coupled = differences.some((diff, i) =>
        diff.some((x) => ![1, 2].includes(i) || ![4, 6].includes(x.lane)),
      )
      for (const [i, row] of items.entries()) {
        const entry = queue[row.serial - 1]
        const { key, version, serial } = entry
        assert.ok(protocols.has(version) && !rejected.has(serial), id)
        eq([entry.id, entry.base, key, serial], [id, baseKey(old), row.key, row.serial], id)
        eq([stage, unstable, coupled], [row.stage, row.unstable, row.cross], id)
        if (stage === 'j6' && i === 0) {
          eq([entry.change, entry.component, entry.recipe], [6, 'numeric', 'combined'], id)
          eq(entry.params, combined.settings.paired, id)
        }
        const reuse =
          stage === 'j6'
            ? combined.donors[row.recipe]
            : stage === 't7'
              ? substrate
              : stage === 'n6'
                ? responseBase
                : stage === 'r6'
                  ? first
                  : undefined
        if (reuse && (stage === 'j6' || i === 3 || row.key === reuse.key)) {
          for (const k of ['key', 'digest', 'raw', 'raw128', 'serial', 'small', 'large'])
            eq(row[k], reuse[k], id)
        } else if (entry.change !== Number(stage.slice(1))) {
          // An identical version and closed graph has just one submission.
          assert.ok(
            group.some(
              (t) =>
                t.stage !== stage &&
                t.items.some(
                  (s) =>
                    s.serial === row.serial &&
                    s.key === row.key &&
                    entry.change === Number(t.stage.slice(1)),
                ),
            ),
            id,
          )
        }
        if (stage === 't7' && i === 0) {
          const { depthM, ...ink } = regional
          eq(entry.params.region, depthM ? regional : ink, id)
        }
        sha(row.raw)
        sha(row.raw128)
        paid.add(serial)
        if (row.raw !== base.raw) reasons.push(...judge(base, row).reasons)
      }
    }
    const probes = tests.get(id).swatches
    assert.ok(probes?.length && seen('swatch').has(id), id)
    for (const probe of probes) {
      assert.equal(probe.planes.length, 4)
      probe.planes.forEach(sha)
    }
    const pick = selection(tests.get(id), queue)
    eq(chosen.get(id), pick, id)
    const match = group.find((t) => t.stage === pick.stage).items[recipes.indexOf(pick.recipe)]
    if (match.raw !== base.raw) eq(judge(base, match).reasons, [], id)
    scores.push(match)
    strategy.push(pick.stage + '/' + pick.recipe)
  }
  assert.equal(features.size, 878)
  assert.equal(registered.length, 274)
  for (const row of queue) {
    assert.ok(declared.has(row.id) && protocols.has(row.version))
    assert.equal(row.base, baseKey(maps.original.get(row.id)))
    assert.ok(paid.has(row.serial) !== rejected.has(row.serial), 'unaccounted charge ' + row.serial)
  }
  const changes = [...new Set(queue.map((x) => x.change))].sort()
  eq(changes, [4, 5, 6, 7])
  const stagesReport = Object.fromEntries(
    [...Map.groupBy(byStage, (x) => x.stage)].map(([name, tests]) => [
      name,
      {
        n: tests.length,
        coupling: tests.filter((t) => t.items[0].cross).length,
        drift: tests.filter((t) => t.items[0].unstable).length,
        // Unselected states are diagnostic controls, including regressions.
        // Later rounds have their own substrates and may cover fewer IDs.
        controls: Object.fromEntries(
          recipes.map((name, i) => {
            const items = tests.map((t) => t.items[i])
            return [
              name,
              {
                native: tally(items.map((r) => r.large.status)),
                coarse: tally(items.map((r) => r.small.status)),
                both: items.filter((r) => r.large.status === 'pass' && r.small.status === 'pass').length,
              },
            ]
          }),
        ),
        // Compare the same specimen, not totals from four disjoint populations.
        // These arms share their substrate only within this particular fit.
        passingArms: tally(
          tests.map(
            ({ items }) =>
              items
                .filter((r) => r.large.status === 'pass' && r.small.status === 'pass')
                .map((r) => r.recipe)
                .join('+') || 'none',
          ),
        ),
        observers: [...new Set(tests.map((t) => t.observer))],
      },
    ]),
  )
  return {
    ceiling,
    changedProposals: changes,
    submitted: queue.length,
    remaining: ceiling - queue.length,
    distinctObserved: paid.size,
    rejectedBeforeCapture: rejected.size,
    charges: tally(queue.map((r) => r.change + '/' + r.component + '/' + r.recipe)),
    last: queue.at(-1).pin,
    versions: protocols.size,
    observationStatus: tally(events.map((e) => e.status + '/' + e.stage)),
    strategies: stagesReport,
    selected: tally(strategy),
    reasons: tally(reasons),
    matrices: byStage.length,
    samples: byStage.length * 4,
    neutral: scores.filter((s) => s.stage === 'p4' && s.recipe === 'neutral').length,
  }
}
const baseKey = (r) => r.samples[1].key

export function auditGrid({ high, low, bands, before, after, tests, chosen }) {
  assert.equal(before.revision, maps.original.get(maps.ids[0]).revision)
  assert.notEqual(before.revision, after.revision)
  for (const row of [before.signatures, after.signatures, high, bands])
    eq(
      row.map((v) => v.id),
      maps.ids,
    )
  const signatures = [before.signatures, after.signatures]
  for (const [i, record] of high.entries()) {
    const { id } = record
    const old = maps.original.get(id),
      original = maps.spectra.get(id)
    const choice = chosen.get(id)
    const ref = maps.geometry.get(id)
    const prev = maps.summary.get(id),
      score = low.get(id)
    const entry = after.signatures[i],
      prior = before.signatures[i]
    eq(
      [entry.roles, prior.key, prior.digest],
      [prior.roles, old.samples[1].key, old.samples[1].digest],
      id,
    )
    assert.equal(maps.affected(entry.roles), !!choice, id)
    for (const key of [
      'width',
      'height',
      'extentM',
      'metric',
      'family',
      'script',
      'browser',
      'observer',
      'source',
      'basisHash',
      'sourceHash',
    ]) {
      eq(record[key], old[key], id + ' ' + key)
    }
    assert.equal(record.revision, after.revision)
    assert.equal(record.transfer, 'checked')
    assert.equal(maps.keyOf(ref), record.basisHash)
    assert.equal(maps.keyOf(maps.reference.get(id)), record.sourceHash)
    assert.equal(record.samples.length, 4)
    eq(score.reference, prev.reference, id)
    eq(score.digest, entry.digest, id)
    for (const [k, sample] of record.samples.entries()) {
      const side = k % 2,
        graph = signatures[side][i]
      eq(
        [sample.backend, sample.key, sample.digest, sample.side],
        [maps.apis[k >> 1], graph.key, graph.digest, side ? 'after' : 'before'],
        id,
      )
      sha(sample.raw)
      assert.ok(sample.visible > 0 && sample.visible <= ref.width * ref.height)
      assert.ok(['pass', 'fail', 'incomplete'].includes(sample.status))
      assert.equal(sample.status === 'incomplete', sample.emss === null, id)
      assert.equal(sample.scores.length, 7)
      if (!side) eq({ ...sample, side: 'after' }, old.samples[k + 1], id + ' replay ' + sample.backend)
      else if (!choice) eq(sample, old.samples[k], id + ' control ' + sample.backend)
      if (side) assert.equal(sample.visible, record.samples[k - 1].visible, id + ' coverage')
    }
    const spectrum = bands[i]
    eq(spectrum.source, original.source, id)
    eq(spectrum.observer, original.observer, id)
    eq({ ...spectrum.samples[0], side: 'after' }, original.samples[1], id)
    inspectBands(spectrum, record)
    if (choice) {
      eq([entry.key, entry.digest], [choice.key, choice.digest], id)
      const test = tests.get(id).tests.find((row) => row.stage === choice.stage)
      const result = test.items[recipes.indexOf(choice.recipe)]
      eq([record.samples[1].raw, score.raw128], [result.raw, result.raw128], id + ' replay')
      eq(compact(record.samples[1], spectrum.samples[1]), result.large, id + ' native')
      eq(compact(score.measurement), result.small, id + ' coarse')
    } else {
      eq(prior, entry, id)
      eq(score.raw, prev.raw, id)
      eq(score.measurement, prev.measurement, id)
    }
  }
}

// The direct, authoring and installed graph digests occupy different domains.
// Compare the authoring graph key and raw observations separately from the
// installation manifest checked by verify-bundles.
export function auditRelease({
  installation,
  bytes,
  sizes,
  replay,
  graphs,
  edits,
  chosen,
  high,
  low,
  after,
  events,
}) {
  const pin = after.revision
  const names = maps.index(graphs, 'name')
  const previous = maps.index(
    maps.previousGraphs.filter((s) => s.stage === 'final'),
    'name',
  )
  const unique = new Set(graphs.map((g) => g.name.split('~')[0]))
  eq([graphs.length, replay.length, unique.size, edits.length], [997, 972, 903, 608])
  eq([...names.keys()], [...previous.keys()])
  const declarations = maps.index(after.signatures)
  const unchanged = [],
    changed = []
  for (const { name, key, digest, sha256, raw128, steps } of graphs) {
    const [id, variant] = name.split('~')
    sha(key)
    sha(sha256)
    sha(raw128)
    const old = previous.get(name)
    if (!chosen.has(id)) {
      eq([key, digest, sha256], [old.key, old.digest, old.sha256], name)
      unchanged.push(name)
    } else {
      assert.notEqual(key, old.key)
      changed.push(name)
    }
    if (!variant && low.has(id)) {
      const def = declarations.get(id),
        s = low.get(id)
      eq([key, digest, steps, sha256, raw128], [def.key, def.digest, def.steps, s.raw, s.raw128], id)
    }
  }
  const key = (x) => x.id + (x.variant ? '~' + x.variant : '')
  const published = new Set()
  for (const sample of replay) {
    const row = key(sample)
    assert.ok(!published.has(row))
    published.add(row)
    eq([sample.status, sample.steps], ['pass', names.get(row).steps], row)
    sha(sample.sample)
  }
  const aliases = graphs.filter((v) => !published.has(v.name))
  assert.equal(aliases.length, 25)
  for (const a of aliases) {
    assert.ok(!a.name.includes('~') && !low.has(a.name))
    assert.ok(
      graphs.some((s) => s.name.startsWith(a.name + '~') && s.sha256 === a.sha256),
      a.name,
    )
  }
  eq(
    [
      installation.revision,
      installation.replay,
      installation.graphs,
      installation.verifiedBundledSamples,
    ],
    [pin, maps.keyOf(replay), maps.keyOf(graphs), 972],
  )
  eq([bytes.catalogRevision, bytes.keys, bytes.files, bytes.over], [pin, 903, 972, []])
  const entries = sizes
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split('\t'))
  eq(new Set(entries.map((v) => v[0])), unique)
  assert.ok(entries.length === 903 && entries.every((r) => +r[3] > 0 && +r[3] <= 100 * 1024))
  assert.equal(Math.max(...entries.map((v) => +v[3])), bytes.maximum.bytes)
  const logs = maps.index(edits)
  eq([...logs.keys()], [...chosen.keys()])
  for (const [id, { serial, key }] of chosen) {
    const visit = logs.get(id)
    eq([visit.key, visit.serial, visit.revision], [key, serial, pin], id)
    assert.ok(visit.depth > 0)
    for (const channel of [visit.alpha, visit.emission]) {
      eq(channel.length, 6, id)
      eq(new Set(channel).size, 1, id)
      sha(channel[0])
    }
    eq(visit.slopes.length, 6, id)
    for (const component of visit.slopes) {
      eq(component.length, 4, id)
      component.forEach(sha)
    }
    const p = visit.planes
    assert.equal(p.length, 6)
    for (const r of p) {
      assert.equal(r.length, 4)
      r.forEach(sha)
      eq(r[1], p[0][1], id)
    }
    for (const [a, b] of paintEdges) {
      eq(p[a].slice(1), p[b].slice(1), id)
      eq(visit.slopes[a], visit.slopes[b], id)
      assert.notEqual(p[a][0], p[b][0], id)
    }
    for (const [a, b] of reliefEdges) {
      eq(p[a].slice(0, 2), p[b].slice(0, 2), id)
      assert.notEqual(p[a][2], p[b][2], id)
      for (const [n, component] of visit.slopes[a].entries())
        assert.notEqual(component, visit.slopes[b][n], id)
    }
  }
  for (const stage of ['controls', 'final/compare', 'final/bands']) {
    const observed = events
      .filter((e) => e.stage === stage && e.status === 'checked')
      .flatMap((e) => e.subjects ?? [e.id])
    eq(new Set(observed), stage === 'controls' ? new Set(chosen.keys()) : new Set(maps.ids))
  }
  eq(high.length, 878)
  return {
    revision: pin,
    published: replay.length,
    graphs: graphs.length,
    aliases: aliases.length,
    unchanged: unchanged.length,
    withControls: changed.length,
    uniqueMaximum: bytes.maximum,
    sharedDefinitions: bytes.sharedDefinitions,
    packageBytes: bytes.packageBytes,
    editSequences: edits.length,
  }
}
