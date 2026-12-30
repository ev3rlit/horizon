import assert from 'node:assert/strict'

// Packet indices are documented next to the raw receipts. Check ownership and
// exact range coverage independently of the duration computation.
export function checkLayout(list, worlds, sessions, width, extra = 0, multi = false, reused = false) {
  const rows = (packets) => packets.reduce((v, p) => v + p[6], 0)
  const filtered = (k, step) => list.filter((p) => p[0] === k && p[5] === step)
  const slots = (packets) => new Set(packets.map((p) => p[1]))
  const runs = filtered(0, 'run')
  const ends = filtered(0, 'finish')
  const checkpoints = filtered(0, 'checkpoint')
  if (checkpoints.length) {
    assert(worlds > 0)
    assert.equal(checkpoints.length, width, 'partial checkpoint')
    assert.deepEqual(slots(runs), slots(checkpoints), 'checkpoint slots')
    assert(checkpoints.at(-1)[10] <= runs[0][10], 'late checkpoint')
  }
  const advance = filtered(1, sessions === 1 ? 'prepare' : 'advance')
  assert.equal(
    runs.length + ends.length + advance.length + checkpoints.length,
    list.length,
    'unknown phase',
  )
  assert.equal(rows(runs), worlds + extra, 'world ranges')
  assert.equal(rows(advance), sessions === 1 ? 2 : sessions, 'execution ranges')
  assert.equal(slots(advance).size, sessions ? width : 0, 'execution slots')
  assert.equal(slots(runs).size, worlds ? width : 0, 'world slots')
  assert.equal(ends.length, worlds ? width : 0, 'finish count')
  assert.deepEqual(slots(runs), slots(ends), 'finish slots')
  if (extra) {
    assert.equal(rows(runs.slice(0, width)), worlds, 'drive count')
    assert.equal(rows(runs.slice(width)), extra, 'view size')
  }
  for (const p of list) {
    assert.equal(p[2], reused ? 2 : 1, 'stale owner generation')
    assert.equal(p[3], p[0] === 1 && (multi || reused) ? 2 : 1, 'stale reservation')
    const first = p[0] === 1 && multi ? 2 : 0
    assert(p[1] >= first && p[1] < first + width, 'slot outside reservation')
    assert(p[5] === 'finish' || p[5] === 'checkpoint' ? p[6] === 0 : p[6] > 0)
  }
}
export function coverage(run, cfg, family, side, i) {
  const p = run.timing[i].packets
  const { kind, n, workers: width } = cfg
  // The first measured write follows 86 steps, 2 structural publications
  // and 20 warmups. This fixture reaches the 64-commit interval twice.
  if (p.some((r) => r[0] === 0) && cfg.count === 100)
    assert.equal(
      p.some((r) => r[5] === 'checkpoint'),
      (88 + cfg.warm + i) % 64 === 0,
      'checkpoint cadence',
    )
  if (kind === 'joint') {
    if (side === 'B') checkLayout(p, 12, 4, 2, 0, true)
    else {
      checkLayout(p, 12, 0, 4)
      checkLayout(run.terrainTiming[i].packets, 0, 4, 4, 0, false, true)
    }
  } else if (side === 'A' || ['prior', 'auto', 'worldAuto'].includes(kind)) {
    assert.equal(p.length, 0, 'serial packets')
  } else if (family === 'execution') checkLayout(p, 0, kind === 'prepare' ? 1 : 4, width)
  else checkLayout(p, n, 0, width, family === 'screen' ? (run.modes[i] === 'grid' ? n : 2) : 0)
}
function checkOverlap(trace, mode) {
  const jobs = trace.filter((p) => p[6] > 0 && (mode === 2 || p[0] === mode))
  return jobs.some((p) =>
    jobs.some(
      (q) =>
        p[1] !== q[1] &&
        (mode !== 2 || p[0] !== q[0]) &&
        Math.max(p[12], q[12]) < Math.min(p[13], q[13]),
    ),
  )
}
export function auditTraces(doc) {
  const { meta, cfg, audit } = doc
  const { kind, workers, n } = cfg
  if (meta.family === 'meter' || kind === 'sync') return
  const total = cfg.warm + cfg.count
  if (['auto', 'worldAuto', 'prior'].includes(kind)) {
    assert.deepEqual(audit, [])
    return
  }
  assert.equal(audit.length, total * (kind === 'joint' ? 3 : 1))
  for (let i = 0; i < total; i++) {
    if (kind === 'joint') {
      checkLayout(audit[i], 12, 0, 4, 12)
      checkLayout(audit[i + total], 0, 4, 4, 0, false, true)
      checkLayout(audit[i + 2 * total], 12, 4, 2, 12, true)
    } else if (meta.family === 'execution') checkLayout(audit[i], 0, kind === 'prepare' ? 1 : 4, workers)
    else checkLayout(audit[i], n, 0, workers, n)
  }
  if (workers > 1) {
    const modes = kind === 'joint' ? [0, 1, 2] : [meta.family === 'execution' ? 1 : 0]
    for (const k of modes)
      assert(
        audit.some((r) => checkOverlap(r, k)),
        'untimed worker overlap ' + k,
      )
  }
}
export function owners(placement, count, physical) {
  assert.equal(placement.owners.length, count)
  const slots = new Set()
  for (const [i, r] of placement.owners.entries()) {
    assert.equal(r.world.id, 'Village' + (i + 1))
    assert.equal(r.world.generation, i + 2)
    assert.equal(r.ownerGeneration, physical ? 1 : 0)
    slots.add(r.slot)
  }
  assert.equal(slots.size, physical || 1)
}
