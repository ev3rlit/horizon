import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

test('Project publishing checks durations, contact geometry and scene bindings before replacing the previous catalog', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'everlight-work-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'works', 'data')
  cpSync('works/data', dir, { recursive: true })
  cpSync('works/expedition.scenario.yaml', join(root, 'works/expedition.scenario.yaml'))
  const catalog = join(dir, 'catalog.json')
  const source = join(dir, 'source/cycles.json')
  const before = readFileSync(catalog, 'utf8')
  const run = (expected: number, ...args: string[]) => {
    const proc = spawnSync(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), resolve('scripts/compose-catalog.ts'), ...args],
      { encoding: 'utf8', cwd: root },
    )
    assert.equal(proc.status, expected, proc.stdout + proc.stderr)
    assert.ok(!readdirSync(dir).some((f) => f.startsWith('.candidate-')))
    return proc.stderr
  }
  const input = JSON.parse(readFileSync(source, 'utf8'))
  input.cycles[0].lightDelay = '12minutes'
  writeFileSync(source, JSON.stringify(input))
  assert.match(run(1), /cycles\[sunbreak\].*duration[\s\S]*lightDelay/)
  assert.equal(readFileSync(catalog, 'utf8'), before)
  input.cycles[0].lightDelay = '2s'
  writeFileSync(source, JSON.stringify(input))
  run(3, '--check')
  assert.equal(readFileSync(catalog, 'utf8'), before)
  run(0)
  assert.notEqual(readFileSync(catalog, 'utf8'), before)
  run(0, '--check')
  const published = readFileSync(catalog, 'utf8')
  const brushes = join(dir, 'source/brushes.tsv')
  const original = readFileSync(brushes, 'utf8')
  writeFileSync(brushes, original.replace('\t0.35\t', '\t0\t'))
  assert.match(run(1), /brushes\[boot\].*positive stride/)
  assert.equal(readFileSync(catalog, 'utf8'), published)
  writeFileSync(brushes, original)
  const strokes = join(dir, 'source/strokes.yaml')
  const examples = readFileSync(strokes, 'utf8')
  writeFileSync(strokes, examples.replace(/^.*brushId: tire,.*$/m, ''))
  assert.match(run(1), /brushes\[tire\].*접촉 예시/)
  assert.equal(readFileSync(catalog, 'utf8'), published)
  writeFileSync(strokes, examples)
  const orders = join(dir, 'source/orders.yaml')
  const directions = readFileSync(orders, 'utf8')
  writeFileSync(orders, directions.replace('4s500ms', 'not-a-duration'))
  assert.match(run(1), /expedition.scenario.yaml.*inputs\.0\.from\.1\.at/)
  assert.equal(readFileSync(catalog, 'utf8'), published)
  writeFileSync(orders, directions)
  writeFileSync(join(root, 'works/11-future.ts'), '')
  assert.match(run(1), /11-future/)
})
