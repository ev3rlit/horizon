// Pure postprocessing. No engine import and no work execution.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = resolve(process.env.POLICY04_OUT ?? import.meta.dirname)
const [phase = 'A', mode = 'check'] = process.argv.slice(2)
const dir = join(root, phase)
const manifestBytes = readFileSync(join(dir, 'manifest.json')),
  manifest = JSON.parse(manifestBytes)
const hash = (raw) => createHash('sha256').update(raw).digest('hex')
const fingerprint = hash(manifestBytes)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const median = (xs) => {
  if (!xs.length) return null
  const s = xs.toSorted((a, b) => a - b)
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2
}
const at = (xs, p) => xs.toSorted((a, b) => a - b)[Math.ceil(xs.length * p) - 1] ?? null
const ratio = (a, b) => (b > 0 ? a / b : null)
const round = (x) => (typeof x === 'number' ? Number(x.toFixed(6)) : x)
const dt = (e) => e.end - e.start
const desc = (xs) => [median(xs), Math.min(...xs), Math.max(...xs)].map(round)
const overlap = (ranges, guard) =>
  ranges.some(([slot, a, b], i) =>
    ranges.some(
      ([other, x, y], j) => j > i && slot !== other && Math.min(b, y) - Math.max(a, x) > guard,
    ),
  )
const keyOf = (j) => [j.host, j.id, j.input, j.A, j.B].join('/')
const sessions = [],
  arms = [],
  pairs = [],
  slots = [],
  groups = [],
  evidence = [],
  failures = [],
  files = []
const digestRows = (rows) =>
  hash(
    JSON.stringify(
      rows.map(({ world, batch }) => [
        world?.actual,
        world?.observe,
        world?.first,
        world?.last,
        world?.commits,
        batch?.actual,
        batch?.first,
        batch?.last,
        batch?.checkpoint,
        batch?.boundary,
      ]),
    ),
  )
function detail(row, side, data) {
  const { trial, life, events, decisions, context, samples, audit } = data
  assert.deepEqual(trial, { ...row, side, version: row.versions[side], policy: row[side] })
  assert.equal(data.manifest, fingerprint)
  const { key, host, id, input, policy, version, repeat, order, settings: s } = trial
  const base = { key, host, id, input, side, policy, version }
  assert.equal(context.logical, manifest.environment.logical)
  if (host === 'chrome') {
    assert.equal(data.chrome, manifest.environment.chrome)
    assert.equal(context.isolated, false)
    assert(context.secure && context.visible && !data.hidden)
    assert.equal(data.spawned, life.created)
  } else assert.equal(context.node, manifest.environment.node)
  for (const part of [data.initial, data.final])
    for (const name of ['used', 'idle', 'live', 'bytes', 'retiring', 'pending'])
      assert.equal(part[name], 0, name)
  assert.equal(life.created, life.ended)
  for (const { world, batch } of audit)
    for (const x of [world, batch]) if (x) assert.equal(x.actual, x.expected)
  const receipt = digestRows(audit)
  const timed = events.filter((e) => !['reclaim', 'return'].includes(e.op))
  const r = timed.filter((e) => e.op === 'round')
  assert.equal(r.length, (s.opens ?? 1) * s.rounds)
  const mid = timed.find((e) => e.op === 'mid')
  const latency = r.map((e) => (e.seq === s.checkpoint ? mid.end : e.end) - e.start)
  const packets = timed.flatMap((e) => e.packets)
  const packetsFor = (phase) => packets.filter((p) => p.phase === phase)
  const volume = (list) => sum(list.map((p) => p.bytes + p.reply))
  const operations = (ops) => sum(timed.filter((e) => ops.includes(e.op)).map(dt))
  const change = timed.find((e) => e.op === 'resume')
  const firstWall = data.first - data.start
  const wall = data.finish - data.start - data.probeMs
  const timedDecisions = decisions.filter((d) => !d.probe)
  const purpose = timedDecisions.map((d) => d.after?.actual ?? d.initial.workers ?? 0)
  const bySlot = new Map()
  const roundSpans = r.map((e) => {
    const compute = [],
      handlers = []
    for (const p of e.packets) {
      if (p.count <= 0 || !['advance', 'prepare', 'run'].includes(p.phase)) continue
      const cur = bySlot.get(p.slot) ?? {
        packets: 0,
        rows: 0,
        handler: 0,
        compute: 0,
        replyLag: 0,
        tail: 0,
      }
      cur.packets++
      cur.rows += p.count
      cur.handler += p.end - p.start
      cur.replyLag += p.received - p.sent
      cur.tail += e.end - p.received
      bySlot.set(p.slot, cur)
      handlers.push([p.slot, p.start, p.end])
      if (p.kind === 'resident') compute.push([p.slot, p.start, p.end])
      for (const [op, owner, a, b] of p.compute ?? []) {
        cur.compute += b - a
        compute.push([p.slot, a, b])
      }
    }
    const uncertainty = (2 * (context.quantumUs ?? 0)) / 1000
    const finish = e.packets
      .filter((p) => p.phase === 'advance' || p.phase === 'prepare' || p.phase === 'run')
      .map((p) => p.received)
    return {
      active: overlap(compute, uncertainty),
      possible: overlap(compute, 0),
      handlers: overlap(handlers, uncertainty),
      skew: finish.length ? Math.max(...finish) - Math.min(...finish) : null,
      post: finish.length ? e.end - Math.max(...finish) : null,
    }
  })
  for (const [slot, counters] of bySlot) slots.push({ ...base, slot, ...counters })
  const periodic = r.filter((e) =>
    e.packets.some((p) => p.phase === 'checkpoint' && p.kind === 'resident'),
  )
  const last100 = r.length === 120 ? r.slice(-100) : []
  const timeToBoth = r.at(-1).end - r[0].start
  const leg = (kind) => r.filter((e) => e[kind] !== undefined).map((e) => e[kind] - e.start)
  const ms = (op) => operations([op])
  const combined = sum(
    events
      .flatMap((e) => e.compute ?? [])
      .filter(([op]) => op === 'combine' || op === 'total')
      .map(([, , a, b]) => b - a),
  )
  const raw = {
    ...base,
    repeat,
    order,
    firstOpened: row.first ?? '-',
    clockUs: context.quantumUs,
    compile: data.compileMs,
    wall,
    outer: data.finish - data.start,
    probe: data.probeMs,
    setup: data.setupEnd - data.start,
    open: operations(['open', 'together']),
    prelude: ms('prelude'),
    split: ms('split'),
    first: firstWall,
    work: sum(latency),
    elapsed: timeToBoth,
    rounds: r.length,
    rate: (1000 * r.length) / wall,
    first20: last100.length ? sum(latency.slice(0, 20)) : null,
    last100: last100.length ? sum(latency.slice(20)) : null,
    p50: at(latency, 0.5),
    p95: at(latency, 0.95),
    p99: at(latency, 0.99),
    slowest: Math.max(...latency),
    firstRound: latency[0],
    lastRound: latency.at(-1),
    lastReply: r.at(-1).end - data.start,
    periodic: periodic.length,
    periodicMs: sum(periodic.map(dt)),
    ordinary95: at(r.filter((e) => !periodic.includes(e) && e.seq !== s.checkpoint).map(dt), 0.95),
    world95: at(leg('world'), 0.95),
    batch95: at(leg('batch'), 0.95),
    worldLast: r.at(-1).world == null ? null : r.at(-1).world - data.start,
    batchLast: r.at(-1).batch == null ? null : r.at(-1).batch - data.start,
    mid: ms('mid'),
    resume: ms('resume'),
    boundaryGap: s.checkpoint ? r[s.checkpoint].end - r[s.checkpoint - 1].end : null,
    reopenGap: change ? change.end - mid.end : null,
    tail60: s.checkpoint ? sum(latency.slice(60)) : null,
    save: operations(['save', 'observe', 'view']),
    close: ms('close'),
    shutdown: data.finish - data.closeStart,
    check: data.verifyMs,
    created: life.created,
    reused: sum(timedDecisions.map((d) => d.after?.reused ?? 0)),
    switches: purpose.slice(1).filter((w, i) => w !== purpose[i]).length,
    widths: purpose.join(','),
    packets: packets.length,
    bytes: volume(packets),
    moved: sum(packets.map((p) => p.moved)),
    installs: packetsFor('install').length,
    installBytes: volume(packetsFor('install')),
    releases: packetsFor('release').length,
    ack: packetsFor('finish').length,
    periodicBytes: volume(periodic.flatMap((e) => e.packets.filter((p) => p.phase === 'checkpoint'))),
    usedBytes: life.high,
    processPeak: Math.max(...samples.map((a) => a[1] ?? 0)),
    sampleDelta: Math.max(...samples.map((a) => a[1] ?? 0)) - samples[0][1],
    overlap: roundSpans.filter((x) => x.active).length,
    possible: roundSpans.filter((x) => x.possible).length,
    handlers: roundSpans.filter((x) => x.handlers).length,
    spread95: at(
      roundSpans.map((p) => p.skew).filter((x) => x != null),
      0.95,
    ),
    post95: at(
      roundSpans.map((p) => p.post).filter((x) => x != null),
      0.95,
    ),
    localReduction: combined,
    receipt,
  }
  const series = []
  for (let i = 0; i < (s.opens ?? 1); i++) {
    const list = timed.filter((e) => e.loop === i)
    const parts = timedDecisions.filter((d) => d.loop === i)
    const metric = (ops) => sum(list.filter((e) => ops.includes(e.op)).map(dt))
    const period = metric([
      'open',
      'together',
      'resume',
      'prelude',
      'split',
      'round',
      'mid',
      'view',
      'observe',
      'save',
      'close',
    ])
    const own = r.flatMap((e, n) => (e.loop === i ? [latency[n]] : []))
    const med = at(own, 0.95)
    const label = id === 'E4' ? s.phases[Math.floor(i / s.phase)] : input
    series.push({
      ...base,
      n: i + 1,
      distribution: label,
      span: period,
      open: metric(['open', 'together', 'resume']),
      work: sum(own),
      save: metric(['view', 'observe', 'save']),
      close: metric(['close']),
      rate: (1000 * own.length) / period,
      p95: med,
      p99: at(own, 0.99),
      actual: parts.map((d) => d.after?.actual ?? d.initial.workers ?? 0).join('+'),
      reason: parts.map((d) => d.after?.reason ?? d.initial.reason).join('+'),
      active: parts.map((d) => d.after?.activeSlots ?? d.initial.workers ?? 0).join('+'),
      launched: parts.map((d) => d.after?.launched ?? d.initial.workers ?? 0).join('+'),
      reused: parts.map((d) => d.after?.reused ?? 0).join('+'),
      learning: parts.map((d) => d.after?.learning ?? 'legacy').join('+'),
      scores: JSON.stringify(parts.map((d) => d.after?.scores ?? {})),
      winner: parts.map((d) => d.after?.winner ?? '-').join('+'),
    })
  }
  evidence.push({
    key,
    side,
    receipt,
    slots: life.created,
    ended: life.ended,
    checked: audit.length,
    worlds: sum(audit.map((a) => a.world?.rows ?? 0)),
    tickets: sum(audit.map((a) => a.batch?.tickets.count ?? 0)),
    last: timedDecisions.map((d) => d.final.lastPublished),
    balance: data.final,
  })
  return { raw, series }
}
for (const row of manifest.rows) {
  const paths = ['A', 'B'].map((side) => join(dir, 'data', row.key + '-' + side + '.json.gz'))
  if (!paths.every((path) => existsSync(path))) {
    if (mode === 'partial') continue
    throw Error('incomplete ' + row.key)
  }
  const raw = paths.map((path) => {
    const bytes = readFileSync(path)
    files.push([hash(bytes), 'data/' + path.split('/').at(-1)])
    return JSON.parse(gunzipSync(bytes))
  })
  const [earlier, later] = row.order === 'AB' ? raw : raw.toReversed()
  assert(earlier.after.at <= later.before.at, row.key + ' overlap')
  if (raw.some((r) => r.error)) {
    failures.push(...raw.filter((r) => r.error).map((r) => [row.key, r.trial.side, r.error]))
    continue
  }
  const [a, b] = raw.map((data, i) => detail(row, 'AB'[i], data))
  const A = a.raw,
    B = b.raw
  assert.equal(A.receipt, B.receipt, row.key)
  let ca = 0,
    cb = 0
  const adaptive = [row.A, row.B].includes('D')
  const diff = a.series.map((v, i) => {
    ca += v.span
    cb += b.series[i].span
    // A version-to-version contrast has D on both sides. Use new minus old.
    const delta = row.A === 'D' && row.B !== 'D' ? ca - cb : cb - ca
    sessions.push(
      {
        ...v,
        cumulative: ca,
        adaptiveMinusOther: adaptive ? delta : null,
      },
      {
        ...b.series[i],
        cumulative: cb,
        adaptiveMinusOther: adaptive ? delta : null,
      },
    )
    return delta
  })
  const index = (pred) => {
    const pos = diff.findIndex(pred)
    return pos < 0 ? null : pos + 1
  }
  const repeat = ['E3', 'E4'].includes(A.id) && adaptive
  arms.push(A, B)
  pairs.push({
    key: row.key,
    host: row.host,
    id: row.id,
    input: row.input,
    A: row.A,
    B: row.B,
    order: row.order,
    repeat: row.repeat,
    first: row.first ?? '-',
    a: A.wall,
    b: B.wall,
    delta: B.wall - A.wall,
    speed: ratio(A.wall, B.wall),
    p95A: A.p95,
    p95B: B.p95,
    p95ratio: ratio(B.p95, A.p95),
    p99A: A.p99,
    p99B: B.p99,
    firstA: A.first,
    firstB: B.first,
    workA: A.work,
    workB: B.work,
    last100A: A.last100,
    last100B: B.last100,
    overlapA: A.overlap,
    overlapB: B.overlap,
    createdA: A.created,
    createdB: B.created,
    firstCross: repeat ? index((x) => x <= 0) : null,
    sustainedFrom: repeat ? index((x, i) => diff.slice(i).every((v) => v <= 0)) : null,
    reversals: repeat ? diff.slice(1).filter((x, i) => x <= 0 !== diff[i] <= 0).length : null,
    adaptiveDelta: repeat ? diff.at(-1) : null,
  })
}
for (const tag of new Set(pairs.map(keyOf))) {
  const rows = pairs.filter((row) => keyOf(row) === tag)
  if (rows.length !== 4 && mode === 'partial') continue
  assert.deepEqual(
    rows.map((r) => r.order),
    ['AB', 'BA', 'BA', 'AB'],
  )
  const [host, id, input, A, B] = tag.split('/')
  const stats = (name) => rows.map((r) => r[name]).filter((x) => x != null)
  const arm = (side, name) =>
    median(
      arms
        .filter((a) => a.side === side && rows.some((p) => p.key === a.key))
        .map((a) => a[name])
        .filter((v) => v != null),
    )
  const [speed, min, max] = desc(stats('speed')),
    [latency, low, high] = desc(stats('p95ratio'))
  groups.push({
    host,
    id,
    input,
    A,
    B,
    n: rows.length,
    medA: median(stats('a')),
    medB: median(stats('b')),
    speed,
    min,
    max,
    aggregate: ratio(sum(stats('a')), sum(stats('b'))),
    delta: median(stats('delta')),
    faster: rows.filter((r) => r.b < r.a).length,
    latency,
    low,
    high,
    lowerP95: rows.filter((r) => r.p95B < r.p95A).length,
    AB: median(rows.filter((r) => r.order === 'AB').map((r) => r.speed)),
    BA: median(rows.filter((r) => r.order === 'BA').map((r) => r.speed)),
    ...Object.fromEntries(
      [
        'first',
        'work',
        'p95',
        'p99',
        'last100',
        'open',
        'prelude',
        'split',
        'elapsed',
        'world95',
        'batch95',
        'boundaryGap',
        'tail60',
        'mid',
        'resume',
        'periodicMs',
        'ordinary95',
        'shutdown',
        'created',
        'reused',
        'switches',
        'overlap',
        'spread95',
        'post95',
        'localReduction',
        'processPeak',
        'usedBytes',
        'bytes',
        'packets',
        'installs',
        'ack',
        'rate',
        'compile',
      ].flatMap((name) => ['A', 'B'].map((s) => [name + s, arm(s, name)])),
    ),
  })
}
function emit(name, data) {
  const path = join(dir, name)
  if (mode === 'write') writeFileSync(path, data)
  else if (mode === 'check') assert(readFileSync(path, 'utf8') === data, name + ' changed')
}
function table(rows) {
  const names = Object.keys(rows[0] ?? {})
  return (
    [names.join('\t'), ...rows.map((row) => names.map((f) => round(row[f]) ?? '-').join('\t'))].join(
      '\n',
    ) + '\n'
  )
}
for (const [name, rows] of Object.entries({ arms, pairs, sessions, slots, groups }))
  emit(name + '.tsv', table(rows))
emit('audit.jsonl', evidence.map((x) => JSON.stringify(x) + '\n').join(''))
emit('record.sha256', files.map(([k, v]) => k + '  ' + v + '\n').join(''))
console.log(
  JSON.stringify({
    phase,
    pairs: pairs.length,
    arms: arms.length,
    rows: sum(arms.map((a) => a.rounds)),
    opened: sessions.length,
    actualWorkers: sum(evidence.map((r) => r.slots)),
    ended: sum(evidence.map((r) => r.ended)),
    worldRows: sum(evidence.map((r) => r.worlds)),
    tickets: sum(evidence.map((r) => r.tickets)),
    failures,
  }),
)
for (const g of groups)
  console.log(
    g.host,
    g.id,
    g.input,
    g.A,
    g.B,
    ...[g.medA, g.medB, g.speed, g.min, g.max, g.faster, g.latency].map((x) => +x.toFixed(3)),
  )
assert.equal(failures.length, 0)
