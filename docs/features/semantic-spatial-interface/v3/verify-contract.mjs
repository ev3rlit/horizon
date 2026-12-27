// Design-time checks only. This file does not implement the proposed UI compiler.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { declarationReader, declarationWriter } from 'everlight-engine/authoring'
import { dot, geometry } from 'everlight-engine/geometry'
import { compile, execute, inputs, math } from 'everlight-engine/operation'
import { confirmOnce, presentation, projectMarker } from 'everlight-engine/ui'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const cases = JSON.parse(read('contract-cases.json'))
const unwrap = (result) => {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
const ids = (text, regex) => [...text.matchAll(regex)].map((match) => match[1])
const ordered = (prefix, count) =>
  Array.from({ length: count }, (_, index) => prefix + String(index + 1).padStart(2, '0'))
const phases = read('development.ko.md')
const source = read('contract-source.ko.md')
assert.deepEqual(ids(read('contract.ko.md'), /^\| (A\d\d) /gm), ordered('A', 19))
assert.deepEqual(ids(source, /^\| (C\d\d) /gm), ordered('C', 9))
const required = ordered('W', 13)
assert.deepEqual(ids(read('acceptance.ko.md'), /^\| (W\d\d) /gm), required)
assert.deepEqual(ids(phases, /^\| (W\d\d) /gm), required)
const checks = ids(phases, /^\| W\d\d \| ([^|]+) \|/gm)
for (const [prefix, count] of [
  ['A', 19],
  ['C', 9],
]) {
  const covered = new Set(checks.flatMap((line) => line.match(new RegExp(prefix + '\\d\\d', 'g')) ?? []))
  assert.deepEqual(covered, new Set(ordered(prefix, count)))
}
const previous = ids(read('../development.ko.md'), /^\| (P(?:0-[A-D]|[1-3]-)[1-4]) \|/gm)
assert.equal(new Set(previous).size, 28)
assert.deepEqual(new Set(ids(phases, /\b(P(?:0-[A-D]|[1-3]-)[1-4])\b/g)), new Set(previous))
for (const group of [cases.portable, cases.reject]) {
  assert.equal(group.length, 12)
  assert.equal(new Set(group.map(([id]) => id)).size, 12)
}
for (const [, , id] of cases.portable) assert.ok(required.includes(id))
for (const [, , code] of cases.reject) assert.match(code, /^ui\.[a-zA-Z]+$/)
console.log(
  'Coverage lists: A01–19, C01–09, W01–13, 28 inherited IDs, 12 positive and 12 negative inputs',
)

// Inspect the actual JSON shown in the design, not a second copy of the example.
function jsonExample(markdown) {
  const blocks = ids(markdown, /\x60{3}json\n([\s\S]+?)\n\x60{3}/g)
  assert.equal(blocks.length, 1)
  return JSON.parse(blocks[0])
}
const example = jsonExample(source)
const rules = jsonExample(read('contract-runtime.ko.md'))
assert.deepEqual(rules, [
  { id: 'adjust', on: 'preview', set: { draft: { event: ['value'] } } },
  { id: 'apply', on: 'commit', emit: { port: 'change', args: { value: { state: 'draft' } } } },
  { id: 'reset', on: 'cancel', set: { draft: { input: 'confirmed' } } },
])
const ref = (pkg, id) => ({ pkg, id, version: 1 })
assert.deepEqual(example, {
  schema: 1,
  kind: 'widget',
  id: 'segmented',
  version: 1,
  base: ref('everlight', 'meter'),
  changes: [{ op: 'replace', path: ['body', 'fill'], use: ref('relay', 'ticks') }],
})
const schema = { ratio: z.number(), i: z.number() }
const { ratio, i } = inputs(schema)
const expression = math.clampTo(math.subtract(math.multiply(ratio, 10), i), { min: 0, max: 1 })
const { document } = unwrap(compile(expression, { inputs: schema }))
const reader = declarationReader((data) => data)
for (const format of ['json', 'yaml']) {
  const roundTrip = (data) => reader[format](unwrap(declarationWriter(format)(data)))
  assert.deepEqual(roundTrip(example), example)
  assert.deepEqual(roundTrip(rules), rules)
  const reloaded = unwrap(compile(roundTrip(document), { inputs: schema }))
  for (const [index, [current, max, expected]] of cases.samples.entries()) {
    const ratio = max > 0 ? current / max : null
    assert.equal(ratio, expected)
    assert.equal(
      ratio === null ? null : ratio * cases.display.track[0],
      cases.display.filledWidths[index],
    )
    if (ratio === null) continue
    const cells = Array.from({ length: 10 }, (_, i) =>
      unwrap(execute(reloaded, { inputs: { ratio, i } })),
    )
    if (current === 75) assert.deepEqual(cells, cases.segments)
    assert.ok(Math.abs(cells.reduce((s, n) => s + n, 0) - 10 * ratio) < 1e-9)
  }
}
console.log('JSON/YAML: derivation, event rules and recompiled Operation matched the fixture')

// Verify the reference description and the locked font bytes, not the displayed pixels.
const svg = read('reference-panel.svg')
const display = cases.display
const fontPath = svg.match(/url\("([^"]+\.woff2)"\)/)[1]
assert.ok(fontPath.endsWith('/' + display.font))
const fontBytes = readFileSync(new URL(fontPath, import.meta.url))
assert.equal(createHash('sha256').update(fontBytes).digest('hex'), display.fontSha256)
const attribute = (id, name) => {
  const tag = svg.split('id="' + id + '"')[1].split('>')[0]
  return tag.match(new RegExp(name + '="([^"]+)"'))[1]
}
for (const [id, expected] of [
  ['track', display.clip],
  ['fill', [...display.origin, display.filledWidths[0], display.track[1]]],
]) {
  assert.deepEqual(
    ['x', 'y', 'width', 'height'].map((k) => Number(attribute(id, k))),
    expected,
  )
}
assert.deepEqual(
  ['x', 'y', 'font-size'].map((k) => Number(attribute('label', k))),
  [...display.baseline, display.fontPx],
)
assert.equal(attribute('icon', 'points'), display.icon.map((point) => point.join(',')).join(' '))
assert.ok(svg.includes('>' + display.text + '</text>'))
console.log('Reference panel geometry, label and font file matched')

// The host supplies invalidation explicitly here. Exercise the existing control, not Screen.
for (const [events, expected] of cases.press) {
  let pending = { key: 1, command: 'activate' }
  const sent = []
  const host = presentation(null)
  const release = host.guard(() =>
    confirmOnce(
      pending,
      1,
      () => {
        pending = undefined
      },
      (command) => {
        sent.push(command)
        return true
      },
    ),
  )
  for (const event of events) {
    if (event === 'up') release()
    else if (event === 'dispose') host.dispose()
    else if (
      ['replace', 'quantity2', 'quantity1', 'revoke', 'restore', 'modal', 'newGeneration'].includes(
        event,
      )
    )
      host.invalidate()
    else assert.equal(event, 'color')
  }
  assert.equal(sent.length, expected)
  host.dispose()
}
console.log('Host control: seven release sequences matched the expected counts')

for (const [[left, top, width, height], [x, y]] of cases.viewports) {
  assert.deepEqual(projectMarker([0, 0, 0.5, 1], { left, top, width, height }), { x, y })
}
const { size, uv, xy } = cases.panel
assert.deepEqual(
  uv.map((v, i) => v * size[i]),
  xy,
)
const visible = (target, scene) => scene !== null && target + cases.depth.epsilon >= scene
for (const [target, scene, shown] of cases.depth.checks) assert.equal(visible(target, scene), shown)

// CPU reference for W11. Visibility and frame identity are supplied, not captured on a GPU.
const p = cases.panel
const board = geometry.create({
  key: 'board',
  positions: p.positions,
  corners: p.corners,
  uv: p.cornerUV,
})
assert.deepEqual(
  p.hits.map(([name]) => name),
  ['front', 'back', 'occluded', 'outside', 'noDepth', 'otherFrame'],
)
for (const [name, origin, scene, frame, expected] of p.hits) {
  const ray = [-Math.sign(origin[0]), 0, 0]
  const hit = geometry.raycast(origin, ray, board)
  assert.equal(Boolean(hit), name !== 'outside')
  if (hit) {
    const coords = size.map(
      (length, axis) =>
        length *
        hit.cornerKeys.reduce(
          (sum, key, index) =>
            sum + hit.anchor.bary[index] * board.uv[board.cornerKeys.indexOf(key)][axis],
          0,
        ),
    )
    assert.deepEqual(coords, xy)
  }
  const valid = hit && dot(hit.normal, ray) < 0 && frame === p.frame && visible(p.targetDepth, scene)
  assert.equal(valid ? 1 : 0, expected, name)
}
console.log('World panel: six CPU reference cases matched')
const m = cases.measurement
for (const changes of [m.cameraX, m.widths, m.values]) assert.equal(changes.length, 8)
const [, , width, height] = cases.viewports[0][0]
for (const [index, x] of m.cameraX.entries()) {
  const point = projectMarker([-x, 0, 0.1, 5], { left: 0, top: 0, width, height })
  assert.ok(Math.abs(point.x - m.expectedX[index]) <= 1e-6)
  assert.ok(Math.abs(point.y - 540) <= 1e-6)
}
assert.deepEqual([m.runs, m.warmup, m.samples], [5, 10, 100])
assert.equal(m.rank, Math.ceil(0.95 * m.samples))
console.log('Coordinates, coverage, reversed depth cases and measurement sizes matched')
