import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileInspector,
  inspector,
  labels,
  readout,
  valueAt,
} from '../../../src/engine/inspection/index.js'
import { declarationSource } from '../../../src/engine/authoring.js'
import type { SourcePath } from '../../../src/engine/result.js'
import { cli, processRun, root, scout } from './process.js'
import { project } from './sessions.js'
const file = 'packages/cli/examples/scout.inspector.yaml'
const source = readFileSync(root + file, 'utf8')
const tool = parse(source)
const plan = compileInspector(tool)
const args = ['inspection', '-f', file]
function baseline(...params: string[]) {
  const result = processRun(params, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stderr + result.stdout)
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}
test('share one versioned inspection with the reference CLI and consume both real Scout responses', async (t) => {
  const { dir } = await project(t)
  const recorded = join(dir, 'sample.json')
  assert.deepEqual(
    cli(['get', 'schema', 'inspector', '--workspace']).value,
    baseline('--schema=inspector'),
  )
  assert.deepEqual(cli(['compile', ...args]).value, baseline(file, '--ir'))
  assert.deepEqual(cli(['compile', ...args, '--emit', 'rows']).value, plan.rows)
  assert.deepEqual(cli(['compile', ...args, '--emit', 'steps']).value, plan.steps)
  assert.deepEqual({ ok: true, ...cli(['inspect', ...args]).value }, baseline(file))
  const ir = processRun(['validate', ...args, '--pass-through'])
  assert.equal(ir.status, 0, ir.stderr)
  assert.deepEqual(JSON.parse(ir.stdout), tool)
  for (const [at, warmth, speed] of [
    ['5s', '40 + 20 = 60', '4'],
    ['5.5s', '40 + 0 = 40', '3.2'],
  ]) {
    const input = JSON.stringify(cli([...scout.slice(0, -1), at]))
    await writeFile(recorded, input)
    const report = cli(['inspect', ...args, '--input', '-', '--read-only'], 0, input).value
    assert.deepEqual({ ok: true, ...report }, baseline(file, '--input=' + recorded))
    const readings = cli(['query', ...args, '--input', '-'], 0, input).value
    assert.deepEqual(readings, report.inspection.values)
    assert.deepEqual(readings, [
      { id: 'heat', label: '열과 보온', value: warmth },
      { id: 'speed', label: '이동 속도', value: 'Scout · ' + speed },
    ])
    assert.deepEqual(
      cli(['query', ...args, '--row', 'speed', '--input', '-'], 0, input).value,
      readings[1],
    )
  }
  assert.equal(processRun(['complete', '--', 'query', ...args, '--row', '']).stdout, 'heat\nspeed\n')
})
test('explain the exact source of replaced and removed rows with document offsets', async (t) => {
  const { call, dir } = await project(t)
  const input = cli(scout)
  await writeFile(join(dir, 'frame.json'), JSON.stringify(input))
  for (const [format, text] of [
    ['yaml', '\uFEFF# 🧭 여정\r\n' + source.replaceAll('\n', '\r\n')],
    ['json', JSON.stringify(tool)],
  ] as const) {
    const doc = declarationSource(text, format, '-')
    const values = plan.read(input)
    const locate = (path: SourcePath) => {
      const span = doc.span(path)
      assert.ok(span.ok)
      return span.value
    }
    assert.ok(values.ok)
    const answer = call(['explain', 'inspection', '--stdin', '--input', 'frame.json'], 0, text).value
    const expected = {
      id: plan.ir.id,
      values: values.value,
      steps: plan.steps.map(({ kind, id, source, previous }) => ({
        kind,
        id,
        source: locate(source),
        ...(previous && { previous: locate(previous) }),
      })),
    }
    assert.deepEqual({ ...answer }, expected)
    const prior = answer.steps[3].previous
    assert.deepEqual(prior.source, ['parts', 0, 'parts', 0])
    assert.match(text.slice(prior.start.offset, prior.end.offset), /heat/)
    assert.deepEqual(answer.steps[2].previous.source, ['parts', 0, 'parts', 1])
  }
})
test('numeric selectors, mapped labels, null and booleans pass through the engine, and missing reads stay atomic', async (t) => {
  const { call, dir } = await project(t)
  const subject = inspector(
    'Panel',
    readout('note', '주석', valueAt('data', 0), ' / ', labels(valueAt('data', 1), { false: '닫힘' })),
    readout('label', '이름', valueAt('data', 2, 'name')),
  )
  const raw = stringify(subject)
  await writeFile(join(dir, 'tool.yaml'), raw)
  const cmd = ['query', 'inspection', '-f', 'tool.yaml', '--input', '-']
  const data = JSON.stringify({ data: [null, false, { name: 'Pier' }] })
  const value = call(cmd, 0, data).value
  assert.equal(value[0].value, 'null / 닫힘')
  const bad = call([...cmd, '--row', 'note'], 1, JSON.stringify({ data: [null, false] }))
  assert.equal(bad.error.code, 'inspector.missing')
  assert.deepEqual(bad.error.context.input, ['data', 2, 'name'])
  assert.equal(bad.locations[0].file, 'tool.yaml')
  assert.deepEqual(bad.locations[0].source, ['parts', 1, 'content', 0, 'path', 1])
  assert.equal(bad.value, undefined)
  const scalar = call(cmd, 1, JSON.stringify({ data: [null, false, { name: {} }] }))
  assert.equal(scalar.error.code, 'inspector.scalar')
  assert.equal(
    call(['query', 'inspection', '-f', 'tool.yaml', '--input', 'absent.json', '--row', 'absent'], 1)
      .error.code,
    'readout.missing',
  )
  assert.equal(call(cmd, 1, '{').locations[0].file, '-')
  assert.equal(cli(['inspect', 'inspection', '--stdin', '--input', '-'], 1).error.code, 'input.conflict')
  assert.equal(
    cli(
      ['validate', 'inspection', '--stdin'],
      1,
      stringify(inspector('Bad', readout('a', 'A', 'a'), readout('a', 'B', 'b'))),
    ).error.code,
    'inspector.duplicate',
  )
})
