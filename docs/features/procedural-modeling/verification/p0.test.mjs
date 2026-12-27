import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { declarationSource, declarationWriter } from 'everlight-engine/authoring'
import { frequency } from 'everlight-engine/composition'
import {
  compileModelResult,
  disc,
  editModelSource,
  inspectModel,
  inspectTopology,
  model,
  modelOptionPath,
  modelSchema,
  openModelSource,
  selectedFace,
  selectModelFaces,
  validateSolid,
  workshop,
} from 'everlight-engine/modeling'
import { compile, inputs, math } from 'everlight-engine/operation'
import { reviewer } from 'everlight-engine/review'
import { cadence } from 'everlight-engine/signals'
import { convert, quantity, range } from 'everlight-engine/units'
import { z } from 'zod'

function armor(width = 10) {
  const raw = JSON.parse(readFileSync(new URL('../armor.source.json', import.meta.url)))
  const [plate, port, starboard, , roof] = raw.program.compose
  roof.options.input = 'port'
  plate.options.width = width
  raw.program.compose = [roof, starboard, port, plate]
  raw.outputs = ['port', 'starboard']
  return raw
}

function value(result) {
  assert.equal(result.ok, true, result.error?.code)
  return result.value
}

function cli(text, format, expected = 0) {
  const cmd = ['--import', 'tsx', 'packages/cli/src/main.ts', 'validate', 'source', '--stdin']
  const run = spawnSync(process.execPath, [...cmd, '--input-format', format, '--json'], {
    cwd: new URL('../../../../', import.meta.url),
    input: text,
    encoding: 'utf8',
  })
  assert.equal(run.status, expected, run.stderr || run.stdout)
  return JSON.parse(run.stdout)
}

function rejectAt(input, format, error, code, path) {
  const text = value(declarationWriter(format)(input))
  const span = value(declarationSource(text, format).span(path))
  const review = reviewer().validate({ name: 'source.' + format, text, format })
  const command = cli(text, format, 1)
  for (const failure of [error, review.error, command.error]) {
    assert.equal(failure.code, code)
    assert.deepEqual(failure.path, path)
  }
  for (const { locations } of [review, command]) {
    assert.equal(locations[0].match, 'exact')
    assert.deepEqual(locations[0].start, span.start)
    assert.deepEqual(locations[0].end, span.end)
  }
  return text.slice(span.start.offset, span.end.offset)
}

for (const format of ['json', 'yaml']) {
  test('P0-A / ' + format + ' reversed graph, immutable edit and source locations', () => {
    assert.ok(workshop.search('box width').some((x) => x.use === 'shape.box@1'))
    const text = value(declarationWriter(format)(armor(8)))
    const doc = declarationSource(text, format)
    const before = value(openModelSource(value(doc.read())))
    const path = modelOptionPath(before.plan, 'plate', 'width')
    assert.deepEqual(path, ['program', 'compose', 3, 'options', 'width'])
    const { start, end } = value(doc.span(path))
    assert.equal(text.slice(start.offset, end.offset), '8')
    assert.deepEqual(cli(text, format).value.model, inspectModel(before))
    const edit = { document: 'armor', revision: 0, call: 'plate', field: 'width', value: 10 }
    const after = value(editModelSource(before, edit))
    const changed = text.slice(0, start.offset) + '10' + text.slice(end.offset)
    assert.deepEqual(cli(changed, format).value.model, inspectModel(after))
    assert.deepEqual(
      after.parts.map((p) => p.id),
      ['port', 'starboard'],
    )
    assert.equal(after.parts[0].solid, after.parts[1].solid)
    assert.deepEqual(
      [before, after].map((m) => m.selections[0].selection.area),
      [48, 60],
    )
    assert.equal(before.plan.source.program.compose[3].options.width, 8)
    for (const [key, replacement, code] of [
      ['use', 'shape.box@7', 'schema.invalid'],
      ['id', 'starboard', 'model.duplicateId'],
      ['input', 'unknown', 'model.missing'],
      ['input', 'port', 'model.cycle'],
    ]) {
      const raw = armor()
      const path = ['program', 'compose', ...(key === 'use' ? [3] : [2, 'options']), key]
      const call = raw.program.compose
      if (key === 'use') call[3].use = replacement
      else call[2].options[key] = replacement
      const { error } = openModelSource(raw)
      rejectAt(raw, format, error, code, path)
      if (key === 'id')
        assert.deepEqual(error.context.previousPath, ['program', 'compose', 1, 'options', 'id'])
    }
  })

  test('P0-C / ' + format + ' semantic radius error points at the inner radius', () => {
    const disk = model(disc({ radius: 1, innerRadius: 0 }))
    value(compileModelResult(disk))
    const text = value(declarationWriter(format)(disk))
    assert.ok(reviewer().validate({ name: 'disk.' + format, text, format }).ok)
    assert.ok(cli(text, format).ok)
    const ring = model(disc({ radius: 1, innerRadius: 1 }))
    assert.ok(modelSchema.safeParse(ring).success)
    const { error } = compileModelResult(ring)
    assert.equal(rejectAt(ring, format, error, 'model.radius', ['parts', 0, 'innerRadius']), '1')
  })
}

const up = { axis: [0, 1, 0], space: 'local', minDot: 0.999999, expect: 'one' }
test('P0-B / shared solid, corner UVs and local versus world queries', () => {
  const raw = armor()
  const {
    parts: [port, other],
    selections,
  } = value(openModelSource(raw))
  const { vertices, edges, faces, corners } = inspectTopology(port.solid)
  assert.deepEqual([vertices.length, edges.length, faces.length, corners.length], [8, 12, 6, 24])
  assert.ok(edges.every((e) => e.corners.length === 2))
  const uv = corners.filter((c) => c.vertex === 7).map((c) => c.uv.join())
  assert.ok(new Set(uv).size > 1)
  assert.equal(selectedFace(other, selections[0].selection).error.code, 'model.selectionOwner')
  raw.program.compose[2].options.rotation = [0, 0, Math.PI / 2]
  const rotated = value(openModelSource(raw)).parts[0]
  for (const [space, expected] of [
    ['local', [60, 60]],
    ['world', [60, 24]],
  ]) {
    const areas = [port, rotated].map((p) => value(selectModelFaces(p, { ...up, space })).area)
    assert.deepEqual(areas, expected)
  }
})

test('P0-B/C / coincident edges do not weld, open surfaces and zero-area faces', () => {
  const v = (x, y) => [x, y, 0]
  const face = (id, ...vertices) => ({
    key: [id],
    vertices,
    uv: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  })
  const vertices = [v(0, 0), v(2, 0), v(0, 3), v(2, 3)]
  const first = face('a', 0, 1, 2)
  const shared = { vertices, faces: [first, face('b', 2, 1, 3)] }
  const split = { vertices: [...vertices, vertices[2], vertices[1]], faces: [first, face('b', 4, 5, 3)] }
  for (const [sheet, count] of [
    [shared, 4],
    [split, 6],
  ]) {
    validateSolid(sheet, 'surface')
    assert.equal(inspectTopology(sheet).edges.filter((e) => e.corners.length === 1).length, count)
    assert.throws(() => validateSolid(sheet, 'solid'), /model.openBoundary/)
  }
  const line = { vertices: [v(0, 0), v(2, 0), v(4, 0)], faces: [first] }
  for (const mode of ['solid', 'surface'])
    assert.throws(() => validateSolid(line, mode), /model.degenerateFace/)
})

test('P0-D / dimension expression, port compatibility, keys and required selection', () => {
  const raw = armor({ from: 'span', output: 'value' })
  const schema = { size: z.number() }
  const operation = value(compile(math.add(inputs(schema).size, 0), { inputs: schema })).document
  const bindings = { size: convert(quantity('cm', 1000), 'm') }
  raw.program.compose.push({ use: 'length.operation@1', options: { id: 'span', operation, bindings } })
  const m = value(openModelSource(raw))
  assert.equal(m.values.span, 10)
  bindings.size = quantity('cm', 1000)
  rejectAt(raw, 'json', openModelSource(raw).error, 'model.unit', [
    'program',
    'compose',
    4,
    'options',
    'bindings',
    'size',
  ])
  const clock = cadence('model', frequency(5))
  const source = { direction: 'output', space: 'local', clock, range: range('m', 8, 11) }
  const target = { direction: 'input', space: 'local', clock, range: range('m', 0, 12) }
  raw.program.compose[4] = { use: 'length.port@1', options: { id: 'span', source, target, sample: 10 } }
  assert.equal(value(openModelSource(raw)).selections[0].selection.area, 60)
  for (const [patch, code] of [
    [{ space: 'world' }, 'signal.space'],
    [{ range: range('m', 8, 13) }, 'signal.range'],
    [{ range: range('cm', 800, 1100) }, 'unit.mismatch'],
    [{ clock: cadence('model', frequency(10)) }, 'signal.clock'],
  ]) {
    raw.program.compose[4].options.source = { ...source, ...patch }
    assert.equal(openModelSource(raw).error.code, code)
  }
  const part = m.parts[0]
  const empty = { ...up, axis: [1, 1, 1] }
  assert.equal(value(selectModelFaces(part, { ...empty, expect: 'many' })).faces.length, 0)
  assert.equal(selectModelFaces(part, { ...empty, expect: 'nonempty' }).error.code, 'model.missing')
  const solid = { ...part.solid, faces: [...part.solid.faces, part.solid.faces[3]] }
  assert.equal(selectModelFaces({ ...part, solid }, up).error.code, 'model.duplicateKey')
})
