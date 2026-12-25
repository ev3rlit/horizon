import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openCatalogs, byIndex, rows } from '../../packages/engine/src/game-data'
import { span } from '../../packages/engine/src/chrono/units'
import { declarationReader } from '../../packages/engine/src/authoring'
import { compileScenario } from '../../packages/engine/src/scenario'
import { featuresFor } from '../../works/features'

test('The original Go SDK and the TS runtime agree on generated weather, indexes, strokes and durations', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'everlight-go-sdk-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync('works/data', join(root, 'works/data'), { recursive: true })
  cpSync('tools/game-data/src/gamedata-go', join(root, 'sdk'), { recursive: true })
  cpSync('tests/game-data/fieldbook.go', join(root, 'main.go'))
  const runtime = 'github.com/ev3rlit/everfense/tools/game-data/src/gamedata-go'
  writeFileSync(
    join(root, 'go.mod'),
    'module example.org/everlight\n\ngo 1.23\nrequire ' +
      runtime +
      ' v0.0.0\nreplace ' +
      runtime +
      ' => ./sdk\n',
  )
  const env = { ...process.env, GOWORK: 'off', GOPROXY: 'off', GAME_DATA_GO_RUNTIME: join(root, 'sdk') }
  const generate = (...extra: string[]) =>
    JSON.parse(
      execFileSync(
        resolve(
          'artifacts/game-data',
          process.platform === 'win32' ? 'everlight-data.exe' : 'everlight-data',
        ),
        [
          'generate',
          '--target',
          'go',
          '--config',
          'works/data/game-data.yaml',
          '--format',
          'json',
          ...extra,
        ],
        { cwd: root, env, encoding: 'utf8' },
      ),
    )
  assert.equal(generate().IsValid, true)
  assert.equal(generate('--check').IsValid, true)
  const generated = JSON.parse(
    execFileSync('go', ['run', '-mod=readonly', 'main.go'], { cwd: root, env, encoding: 'utf8' }),
  )
  const db = openCatalogs(JSON.parse(readFileSync(join(root, 'works/data/catalog.json'), 'utf8')), 1)
  const nanos = (text: unknown) => Number(span(String(text)).Nanoseconds())
  const works = db.query(byIndex('works', 'cycle', 'sunbreak')).map((work) => {
    const [front] = db.related(work, 'Front')
    const [cycle] = db.related(work, 'Cycle')
    return [
      work.id,
      front.id,
      front.clouds,
      front.duration,
      cycle.id,
      cycle.probability,
      nanos(cycle.clearing),
    ]
  })
  const brushes = db
    .query(rows('brushes'))
    .map((tool) => [
      tool.id,
      tool.width,
      nanos(tool.dwell),
      db.related(tool, 'Strokes').map((point) => [point.id, point.x, point.z]),
    ])
  assert.equal(works.length, 11)
  assert.equal(brushes.length, 3)
  const story = declarationReader((doc) =>
    compileScenario(doc, { data: db, features: featuresFor(db) }),
  ).yaml(readFileSync('works/expedition.scenario.yaml', 'utf8'))
  const run = story.create()
  const orders = story.ir.inputs.map(({ entity, event, at }) => {
    run.advanceTo(at)
    const timed = run.inspect().boosts.find((b) => b.target === entity + '.insulation')
    return [entity, event, at, timed?.end]
  })
  assert.equal(orders.length, 2)
  assert.deepEqual(generated, { works, brushes, orders })
})
