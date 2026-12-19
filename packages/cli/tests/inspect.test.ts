import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { cli, expedition, processRun, replay, root, scout } from './process.js'

for (const file of [expedition, 'works/expedition.yaml']) {
  for (const at of ['5s', '5.5s']) {
    test(`inspect Scout · ${file} · ${at} matches the original inspector`, () => {
      const before = [file, replay].map((path) => readFileSync(root + path))
      const reference = processRun([file, '--replay=' + replay, '--at=' + at, '--trace'], '', [
        '--import',
        'tsx',
        'scripts/inspect-game.ts',
      ])
      assert.equal(reference.status, 0, reference.stderr || reference.stdout)
      const { state, outputs } = JSON.parse(reference.stdout)
      const { value } = cli([
        'inspect',
        'entity',
        'Scout',
        '--file',
        file,
        '--replay',
        replay,
        '--at',
        at,
      ])
      assert.equal(value.kind, 'entity')
      assert.equal(value.id, 'Scout')
      assert.equal(value.spec.id, value.id)
      assert.equal(value.status.time, state.time)
      assert.deepEqual(
        value.status.values,
        at === '5s'
          ? { heat: 40, insulation: 20, pace: 4, warmth: 60, speed: 4 }
          : { heat: 40, insulation: 0, pace: 4, warmth: 40, speed: 3.2 },
      )
      for (const [id, number] of Object.entries(value.status.values))
        assert.equal(state.values['Scout.' + id], number)
      assert.deepEqual(value.status.boosts, state.boosts)
      assert.deepEqual(value.outputs, outputs)
      assert.deepEqual(
        outputs.map(({ name, value }: { name: string; value: number }) => [name, value]),
        at === '5s' ? [] : [['cold', 3.2]],
      )
      assert.deepEqual(
        [file, replay].map((path) => readFileSync(root + path)),
        before,
      )
    })
  }
}
test('inspection rejects missing IDs, unknown units, duplicate options and unsupported combinations', () => {
  for (const [args, code] of [
    [['inspect', 'entity', 'Nobody', '--file', expedition], 'entity.missing'],
    [[...scout.slice(0, -1), '5.5lightyears'], 'time.invalid'],
    [[...scout, '--at=1s'], 'option.duplicate'],
    [['dock', 'entity', 'Scout', '--file', 'no.json'], 'command.unsupported'],
  ] as const) {
    const { error } = cli([...args], 1)
    assert.equal(error.code, code)
    assert.equal(error.phase, 'validation')
    assert.ok(error.path.length)
  }
})
