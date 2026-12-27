// Offline evidence only. Compare scalar readbacks at the same frame and pixel in 04.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const root = process.argv[2]
assert.ok(root, 'verify-gravel-v3.mjs <execution-v2-04/rd>')
const report = (name) =>
  JSON.parse(
    readFileSync(
      new URL('../../../../docs/features/rendering/v3/measurements/' + name + '.json', import.meta.url),
    ),
  )
const sessions = new Set()
const taps = new Map()
const faults = []
const counts = []
const stages = report('gravel-stages')
const r3 = report('r3-stages')
for (const name of ['half', 'base', 'base720', 'base1080']) {
  const original = report('gravel-' + name)
  const columns = new Map()
  for (const { api, raw, differences } of original.devices) {
    const path = join(root, 'measured', api + '-' + name + '-1.json')
    const base = JSON.parse(readFileSync(path)).data
    const config = base.config
    const fields = new Map()
    columns.set(api, fields)
    const coords = []
    for (const [x, y] of [
      [113, 148],
      [263, 140],
    ]) {
      const cx = Math.floor(((x + 0.5) * config.width) / 320),
        cy = Math.floor(((y + 0.5) * config.height) / 180)
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) coords.push([cx + i, cy + j])
    }
    function read(file, sha256, scene, tap) {
      const bytes = readFileSync(join(root, file))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256)
      const probe = JSON.parse(bytes)
      assert.deepEqual(
        [probe.api, probe.kind, probe.data.name, probe.data.tap],
        [api, 'gravel', scene, tap],
      )
      assert.deepEqual(probe.data.tape, base.tape)
      assert.equal(probe.data.sequence.length, 31)
      const id = probe.adapter.key.session
      assert.ok(id && !sessions.has(id))
      sessions.add(id)
      return probe.data.sequence.flatMap((row, i) => {
        const reference = base.runs.at(-1).sequence[i]
        for (const key of [
          'seq',
          'through',
          'tick',
          'revision',
          'position',
          'direction',
          'renderSize',
          'outputSize',
        ])
          assert.deepEqual(row[key], reference[key])
        assert.deepEqual(
          row.samples.map((s) => [s.x, s.y]),
          coords,
        )
        return row.samples.map((s) => s.values)
      })
    }
    assert.equal(new Set(raw.map(([tap]) => tap)).size, 84)
    for (const [tap, sha] of raw) {
      const values = read('gravel/' + api + '-gravel-' + name + '-' + tap + '.json', sha, name, tap)
      if (tap !== 'control')
        fields.set(
          tap,
          values.map((v) => v[0]),
        )
      else {
        const lost = []
        for (const [j, key] of ['light.r', 'light.g', 'light.b', 'rgb.r', 'rgb.g', 'rgb.b'].entries())
          fields.set(
            key,
            values.map((v) => v[j]),
          )
        for (let frame = 0; frame <= 30; frame++) {
          const { data, width } = PNG.sync.read(readFileSync(join(path + '.frames', frame + '.png')))
          for (const [k, [x, y]] of coords.entries())
            for (let channel = 0; channel < 3; channel++) {
              const control = Math.round(255 * values[frame * 18 + k][3 + channel]),
                baseline = data[4 * (y * width + x) + channel]
              if (control !== baseline) lost.push({ frame, x, y, channel, control, baseline })
            }
        }
        assert.deepEqual(lost, differences)
        faults.push(...lost.map((d) => ({ api, name, ...d })))
      }
    }
    if (name === 'base') taps.set(api, fields)
    if (name === 'half' || name === 'base') {
      for (const {
        file,
        sha256,
        params: [scene, tap],
      } of stages.runs.filter((r) => r.api === api && r.params[0] === name)) {
        const values = read('flow/measured/' + file, sha256, scene, tap).map((v) => v[0])
        const nonNull = values.filter((v) => v !== null)
        const known = stages.summary.find((s) => s.name === name && s.api === api && s.tap === tap)
        assert.deepEqual(
          [
            nonNull.length,
            nonNull.filter((v) => v === 1024).length,
            nonNull.filter((v) => v === 0).length,
          ],
          [known.n, known.count1024, known.zero],
        )
        if (tap === 'returnedZ') assert.deepEqual(values, fields.get('300.next.z'))
        if (tap === 'insideZ') assert.ok(nonNull.every((z) => Math.abs(z) < 2))
      }
    }
    if (name === 'base') {
      for (const {
        file,
        sha256,
        params: [scene, tap],
      } of r3.runs.filter((r) => r.api === api)) {
        const values = read('r3/diagnostics/' + file, sha256, scene, tap).map((v) => v[0])
        const side = file.endsWith('-A.json') ? 'A' : 'B'
        const known = r3.summaries.find(
          (s) => s.scene === scene && s.side === side && s.api === api && s.tap === tap,
        )
        assert.deepEqual(
          [values.filter((v) => v !== null).length, values.filter((v) => v === 1024).length],
          [known.n, known.count1024],
        )
        if (side === 'A') assert.deepEqual(values, fields.get(tap))
        if (scene === 'reference' && side === 'B') fields.set('B.' + tap, values)
      }
    }
  }
  const left = columns.get('webgpu'),
    right = columns.get('webgl2')
  const across = {},
    unmatched = {}
  for (const [key, values] of left) {
    if (key.startsWith('B.')) continue
    const other = right.get(key)
    const diff = []
    for (const [i, v] of values.entries()) {
      const w = other[i]
      if (v !== null && w !== null) diff.push(Math.abs(v - w))
      else if (v !== w) unmatched[key] = (unmatched[key] ?? 0) + 1
    }
    if (diff.length)
      across[key] = { n: diff.length, different: diff.filter(Boolean).length, max: Math.max(...diff) }
  }
  assert.deepEqual(across, original.across)
  assert.deepEqual(unmatched, original.unmatched)
  counts.push({
    name,
    ...across['300.next.z'],
    sentinel: right.get('300.next.z').filter((z) => z === 1024).length,
  })
  console.error(name, 'diagnostics OK')
}
const [gpu, gl] = ['webgpu', 'webgl2'].map((api) => taps.get(api))
const rows = report('r3-gradient').rows
let used = 0,
  changed = 0
for (const [i, x] of gpu.get('300.place.x').entries()) {
  if (x === null) continue
  const f = Math.floor(i / 18),
    window = i % 18,
    j = window % 9
  const coord = [(window < 9 ? 112 : 262) + (j % 3), (window < 9 ? 147 : 139) + Math.floor(j / 3)]
  const [a, b] = [gpu, gl].map((v) => v.get('300.width')[i])
  const [u, v] = [gpu, gl].map((t) => t.get('B.300.gradient.z')[i])
  const z = gpu.get('B.300.next.z')[i]
  assert.equal(z, gl.get('B.300.next.z')[i])
  assert.equal(a !== b, u !== v)
  if (u !== v) changed++
  assert.deepEqual(
    [f, ...coord, x, gpu.get('300.place.y')[i], gpu.get('300.place.z')[i], a, b, z, u, v],
    rows[used++],
  )
}
assert.equal(used, rows.length)
assert.equal(sessions.size, 704)
console.log(JSON.stringify({ sessions: sessions.size, counts, faults, used, changed }, null, 2))
