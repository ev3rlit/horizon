// 02 design fixtures only. No product imports, example discovery or runtime acceptance.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const bytes = (name) => readFileSync(new URL(name, import.meta.url))
const doc = (name) => bytes(name + '.ko.md').toString('utf8')
const input = (name) => JSON.parse(bytes('fixtures/02/' + name + '.json'))
const scene = input('scene')
const spec = input('cases')
const c = spec.cases
const budget = input('budget')
const at = (f) => scene.sections.find(({ span: [a, b] }) => a <= f && f < b)
const range = (n, start = 0) => Array.from({ length: n }, (_, i) => i + start)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b)

test('Creative handoff preserves the source bytes and the four approved lines separately', () => {
  const raw = bytes('mission.ko.md')
  assert.equal(raw.length, 10623)
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    'f8d9b2c4e992a9b7b05aa21632bf6251296f90e7b41e593cfee4ae2aa1366403',
  )
  assert.deepEqual(doc('demo').split('\n').slice(0, 7), [
    'E V E R L I G H T',
    '',
    '# S U B L I M E',
    '',
    'Beyond the limits of perception.',
    '',
    'A CINEMATIC TECHNOLOGY SHOWCASE',
  ])
  assert.doesNotMatch(JSON.stringify([scene, spec, budget]), /sublime|perception|title/i)
})

test('The 24 input IDs agree with the plan, acceptance table and handoff', () => {
  const expected = range(6).flatMap((p) => [...'ABCD'].map((letter) => 'P' + p + '-' + letter))
  assert.equal(spec.schema, 'cinematic.cases.1')
  assert.deepEqual(Object.keys(c), expected)
  for (const name of ['development', 'contract', 'progress']) {
    const rows = doc(name)
      .split('\n')
      .filter((line) => /^\| P\d-[A-Z] \|/.test(line))
    const fields = rows.map((row) =>
      row
        .split('|')
        .slice(1, -1)
        .map((v) => v.trim()),
    )
    assert.deepEqual(
      fields.map(([id]) => id),
      expected,
      name,
    )
    if (name === 'contract')
      for (const row of fields) {
        assert.equal(row.length, 6, row[0])
        assert.ok(row.every(Boolean))
        assert.match(row[1], / · [NGHEFI](·[NGHEFI])*$/)
      }
  }
})

test('The five mode instructions and active contract anchors resolve inside the feature', () => {
  const prompt = doc('prompt')
  assert.equal(prompt.match(/^```text$/gm)?.length, 5)
  for (const id of ['analysis', 'design', 'implementation', 'measure', 'verify']) {
    assert.ok(prompt.includes('<a id="' + id + '"></a>'), id)
  }
  const implementation = prompt.split('```text\n')[1].split('```')[0]
  assert.match(implementation, /엔진 구현을 먼저/)
  assert.match(implementation, /별도 작업/)
  assert.doesNotMatch(implementation, /examples\//)
  for (const p of range(6)) assert.ok(implementation.includes('P' + p + '.'))
  const docs = [
    'contract',
    'contract-runtime',
    'contract-world',
    'contract-production',
    'contract-validation',
    'development',
    'prompt',
    'progress',
    'test-scene',
    'demo',
  ]
  const active = new Map(docs.map((name) => [name + '.ko.md', doc(name)]))
  for (const [file, body] of active) {
    for (const [, name, anchor] of body.matchAll(/\]\(([a-z-]*\.ko\.md)?#([a-z0-9-]+)\)/g)) {
      const target = name || file
      if (active.has(target))
        assert.ok(
          active.get(target).includes('<a id="' + anchor + '"></a>'),
          file + ' -> ' + target + '#' + anchor,
        )
    }
  }
})

test('Scene references and role contracts close over the same read-only input', () => {
  assert.equal(scene.schema, 'cinematic.scene.1')
  assert.equal(c['P0-A'].source, 'scene.json')
  assert.deepEqual([scene.id, scene.revision], [spec.scene, spec.revision])
  assert.deepEqual([scene.space.id, scene.seed], [spec.take.world, spec.take.seed])
  assert.deepEqual(scene.clock.rate, [24, 1])
  const jsonExample = (name) => JSON.parse(doc(name).split('```json\n')[1].split('```')[0])
  const request = jsonExample('contract-runtime')
  const take = jsonExample('contract-production')
  const edge = jsonExample('contract-world')
  assert.deepEqual(take.scene, [scene.id, scene.revision])
  assert.deepEqual(take.scope, [spec.take.world, spec.take.generation])
  assert.equal(take.clock.rate[0], spec.gameHz)
  assert.deepEqual(
    take.roles,
    Object.entries(scene.roles).map(([name, role]) => [name, role.contract, role.version]),
  )
  assert.deepEqual(
    [request.view, request.target.tick, request.quality],
    [c['P0-D'].view, c['P0-D'].frame, c['P0-D'].usage],
  )
  assert.equal(request.seq, c['P0-C'].seq)
  assert.equal(request.inputs.origin, take.chunk.originRevision)
  assert.deepEqual(
    [request.inputs.take, request.sourceCut.revision, request.inputs.grant],
    [take.id, take.revision, take.grant],
  )
  assert.deepEqual(request.sourceCut.scope, { id: take.scope[0], generation: take.scope[1] })
  assert.equal(request.sourceCut.through, (request.target.tick * 1000000) / scene.clock.rate[0])
  assert.equal(edge.logicalId, c['P3-D'].change)
  assert.deepEqual(edge.span, c['P3-D'].directFrames)
  assert.ok(Object.hasOwn(scene.roles, edge.role))
  const anchors = {
    actor: ['marker', 'hand', 'shoulder'],
    cart: ['hook', 'rim'],
    panel: ['hinge', 'tip'],
    stage: [],
  }
  assert.deepEqual(Object.keys(scene.roles).sort(), Object.keys(anchors).sort())
  for (const role of Object.values(scene.roles)) {
    assert.equal(role.access, 'read')
    assert.ok(doc('contract-world').includes(role.contract + '@' + role.version))
  }
  const rigs = new Map(scene.rigs.map((r) => [r.id, r]))
  assert.equal(rigs.size, scene.rigs.length)
  for (const rig of rigs.values()) assert.ok(anchors[rig.target].includes(rig.anchor), rig.id)
  for (const part of scene.sections) assert.ok(rigs.has(part.rig))
  assert.equal(rigs.get(c['P0-A'].from).anchor, c['P0-A'].replace)
  assert.equal(at(c['P0-D'].frame).rig, c['P0-A'].from)
  for (const [name, use] of Object.entries(scene.uses))
    if (name !== 'play') assert.deepEqual(use.borrow, [])
  assert.deepEqual([scene.uses.master.read, scene.uses.set.read], c['P5-B'].sources)
})

test('Eight half-open sections cover 2,880 frames exactly once, with a separate handoff', () => {
  assert.equal(new Set(scene.sections.map((s) => s.id)).size, 8)
  assert.deepEqual(
    scene.sections.map((s) => s.span[0]),
    [0, 240, 576, 1080, 1344, 1800, 2112, 2592],
  )
  assert.deepEqual(
    scene.sections.flatMap(({ span: [a, b] }) => range(b - a, a)),
    range(2880),
  )
  assert.deepEqual(
    scene.sections.filter((s) => s.entry === 'cameraCut').map((s) => s.span[0]),
    [240, 1080, 1800],
  )
  assert.deepEqual(
    c['P1-A'].film.map((f) => at(f)?.id ?? scene.end.entry),
    ['rideSection', 'outside', 'tracking', 'loop', 'loop', 'handoff'],
  )
  assert.equal(at(c['P1-A'].cutAt).entry, 'cameraCut')
  assert.equal(at(c['P1-A'].seek).entry, 'continuous')
  assert.equal(at(scene.end.at), undefined)
  assert.equal(scene.end.at, 120 * scene.clock.rate[0])
  for (const part of scene.sections) assert.ok(doc('test-scene').includes(part.id + ' → ' + part.rig))
})

test('Projection and collision counterexamples use raw distances, half angles and a wall', () => {
  const { height, targetM, depthM, dollyM, tanHalfFov, orthoM, expectedPx } = c['P2-A']
  const px = tanHalfFov.map((tan, i) =>
    depthM.map((z) => (height * targetM) / (2 * (z - (i % 2) * dollyM) * tan)),
  )
  assert.deepEqual(px, expectedPx)
  assert.equal((height * targetM) / orthoM, 270)
  const wall = c['P2-B']
  const inside = (p) => p.every((x, i) => wall.wallMin[i] <= x && x <= wall.wallMax[i])
  const [a, b] = wall.eyes
  assert.ok(!inside(a) && !inside(b) && inside(a.map((x, i) => (x + b[i]) / 2)))
})

test('Overlapping placements and the reverse crossing after a hold have distinct times', () => {
  const probe = c['P2-C']
  assert.deepEqual(
    probe.starts.map((t) => (probe.sample - t) / (probe.span[1] - probe.span[0])),
    probe.values,
  )
  assert.deepEqual(
    probe.starts.map((t) => t + probe.grip),
    probe.crossings,
  )
  near((3 * probe.values[0] + probe.values[1]) / 4, 0.3125)
  const values = [probe.warp[0][1]]
  for (let i = 1; i < probe.warp.length; i++) {
    const [start, from] = probe.warp[i - 1],
      [end, to] = probe.warp[i]
    for (let t = start + 1; t <= end; t++)
      values.push(from + ((to - from) * (t - start)) / (end - start))
  }
  const hits = (key) =>
    values.flatMap((value, i) => (i > 0 && value === key && values[i - 1] !== key ? [i] : []))
  assert.deepEqual(hits(probe.grip), [12, 96])
  assert.deepEqual(hits(48), [48])
})

test('All 24,001 fractional boundaries agree with PCM and the live observation ceiling', () => {
  const timing = c['P2-D']
  const [rate, den] = timing.rate.map(BigInt)
  assert.equal(timing.last, 24000)
  for (let f = 0n; f <= BigInt(timing.last); f++) {
    const us = f * den * 1000000n
    const nearest = (us + rate / 2n) / rate
    assert.ok(Math.abs(Number(nearest * rate - us)) / Number(rate) <= timing.maxUs)
    assert.equal(f * den * BigInt(spec.audioHz), f * 2002n * rate)
  }
  const max = Math.floor((timing.request * spec.gameHz) / scene.clock.rate[0])
  assert.deepEqual([max, max + 1], [timing.through, timing.denyFuture])
  assert.equal(108 * spec.rigHz, 12960)
})

test('World coordinates, page pressure and exact surface coverage have separate oracles', () => {
  const w = c['P3-B']
  assert.deepEqual(
    w.xM.map((x) => Math.floor(x / w.cellM)),
    [-1, 0, 0, 1],
  )
  assert.deepEqual(
    w.xM.map((x) => Math.floor(x / w.areaM)),
    [-1, 0, 15, 16],
  )
  assert.equal(w.speed * w.leadSeconds, 23)
  const p = c['P3-C']
  const total = p.bytes.reduce((a, b) => a + b)
  assert.equal(total - p.limit, p.short)
  assert.equal(total - p.bytes[1], p.after)
  assert.ok(p.after <= p.limit)
  assert.deepEqual(p.children.flat().sort(), p.parent)
  const invalid = p.bad.flat()
  assert.deepEqual(
    p.parent.map((x) => invalid.filter((y) => y === x).length),
    [1, 2, 1, 0],
  )
  const d = c['P3-D']
  assert.deepEqual([d.directFrames[0], d.reset], [240, 360])
  assert.equal(d.cycle[1], d.change)
})

test('Director references keep score margin, linear color, input order and quorum separate', () => {
  const select = c['P4-A']
  assert.deepEqual(
    select.scores.map(([a, b]) => b - a >= select.margin),
    [false, false, true],
  )
  const blend = c['P4-B']
  blend.a.forEach((a, i) => near(a + (blend.b[i] - a) * blend.weight, blend.linear[i]))
  const keys = c['P4-C']
  assert.ok(keys.down < keys.up && keys.up < keys.nextDown)
  const vote = c['P4-D']
  assert.equal(vote.required, Math.floor(vote.voters.length / 2) + 1)
  assert.ok(!vote.voters.includes(vote.late))
  assert.ok(doc('contract-world').includes(JSON.stringify(vote.key)))
  const game = c['P3-A']
  assert.deepEqual(
    [game.boardTick, game.activateTick, game.ticks].map((t) => t / spec.gameHz),
    [122, 125, 130],
  )
})

test('Roll and slip preserve parent duration while moving only the second source span', () => {
  const edit = c['P5-A']
  const join = edit.split + edit.roll
  const [a, b] = edit.span
  assert.deepEqual(
    [
      [a, join],
      [join + edit.slip, b + edit.slip],
    ],
    [
      [0, 26],
      [29, 51],
    ],
  )
  assert.equal(join - a + (b + edit.slip - (join + edit.slip)), 48)
  assert.ok(b + edit.slip <= edit.handles[1] && b + 30 > edit.handles[1])
  near((edit.subframe[0] * scene.clock.rate[0]) / edit.subframe[1], 2592.4)
})

test('Cut and continuous shutters require different samples and warmup positions', () => {
  const shot = c['P5-B']
  const count = shot.samples[1],
    fps = scene.clock.rate[0]
  const offsets = range(count).map(
    (i) => ((384 * (shot.angleDeg / 360)) / fps) * ((i + 0.5) / count - 0.5),
  )
  assert.deepEqual(offsets, shot.offsets384)
  const owners = (f) => offsets.map((n) => at(f + (n * fps) / 384)?.id)
  assert.deepEqual(owners(shot.start), ['rideSection', 'rideSection', 'outside', 'outside'])
  assert.equal(owners(shot.start).filter((x) => x === at(shot.start).id).length, 2)
  assert.deepEqual(owners(shot.continuous), ['tracking', 'tracking', 'loop', 'loop'])
  const partial = c['P1-D']
  assert.equal(partial.span[1] - partial.span[0], partial.frames)
  const checkpoint = (f) => Math.floor((f + (Math.min(...offsets) * fps) / 384) / 24) * 24
  assert.deepEqual([partial.span[0], shot.continuous].map(checkpoint), [2544, 2568])
})

test('Resume aligns the first missing image with the first missing sample on both channels', () => {
  const job = c['P5-C']
  const samples = spec.audioHz / scene.clock.rate[0]
  assert.equal(job.last + 1, job.stop)
  assert.equal(job.stop, at(c['P1-A'].seek).span[0])
  assert.equal(job.stop * samples, job.audioResume)
  assert.equal(job.frames, scene.end.at)
  assert.equal(job.frames * samples, job.perChannel)
  assert.equal(job.channels, 2)
  assert.deepEqual([job.frames - job.stop, job.perChannel - job.audioResume], [288, 576000])
})

test('Projection interchange and millisecond cue loss use independent unit conversions', () => {
  const exchange = c['P5-D']
  near((exchange.yfovDeg * Math.PI) / 180, 0.8028514559173915)
  assert.deepEqual(
    exchange.ortho.map((x) => x * 2),
    [16, 8],
  )
  assert.ok(exchange.cueMs[0][1] > exchange.cueMs[1][0])
  assert.deepEqual(
    exchange.shortUs.map((x) => Math.round(x / 1000)),
    [1000, 1000],
  )
})

test('Fixed inputs define 40 runs, 100 seeks, timer minima and the shared time limit', () => {
  assert.equal(budget.schema, 'cinematic.budget.1')
  assert.deepEqual(budget.scene, [scene.id, scene.revision])
  assert.deepEqual(budget.take, [spec.take.id, spec.take.revision])
  assert.equal(budget.seed, scene.seed)
  assert.deepEqual([budget.frames, budget.fps], [scene.end.at, scene.clock.rate[0]])
  assert.deepEqual(budget.capture.range, c['P1-D'].span)
  assert.equal(budget.capture.samples, c['P5-B'].samples[1])
  assert.deepEqual(budget.apis, ['webgpu', 'webgl2'])
  assert.deepEqual(budget.paths, Object.keys(budget.limits))
  assert.equal(budget.paths.length * budget.apis.length * budget.repeats, 40)
  assert.equal((2 * budget.apis.length * budget.repeats * budget.frames) / budget.fps, 2400)
  const { prefix, append: a } = budget.seeks
  const seeks = prefix.concat(range(a.count).map((i) => (i * a.multiply + a.add) % a.mod))
  assert.equal(seeks.length, 100)
  assert.deepEqual(
    seeks.slice(0, 12),
    [0, 1079, 1080, 1081, 2591, 2592, 2593, 2879, 2592, 1080, 0, 2879],
  )
  assert.deepEqual(
    seeks.slice(12),
    range(88).map((i) => (73 * i + 17) % 2880),
  )
  assert.equal(Math.ceil((budget.frames / 2) * budget.valid.eachHalf), 1368)
  assert.deepEqual(budget.decision, {
    quantile: 0.95,
    seekRatio: 0.9,
    otherRatio: 0.95,
    guardRatio: 1.05,
    maxSeconds: 7200,
    maxAttempts: 3,
  })
  const rows = doc('contract-validation')
    .split('\n')
    .filter((s) => /^\| (한 뷰|두 뷰 합계|탐색 100회|48장 출력) \|/.test(s))
  assert.equal(rows.length, 4)
  rows.forEach((row, i) => {
    const limits = Object.values(budget.limits[budget.paths[i]])
    assert.deepEqual(row.split('|').slice(2).join(' ').match(/\d+/g).map(Number), limits)
  })
})
