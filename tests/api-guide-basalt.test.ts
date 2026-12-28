import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = readFileSync(new URL('../docs/guides/rendering/basalt.ko.md', import.meta.url), 'utf8')
function snippet() {
  const code = source.match(/node --import tsx --input-type=module <<'JS'\n([\s\S]*?)\nJS\n/)
  assert.ok(code, 'Expected the runnable two-frame shoreline example')
  return code[1]
}
function execute(input: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
    cwd: new URL('../', import.meta.url),
    input,
    encoding: 'utf8',
  })
}

test('D22 guide: shared module binds the map and the static producer runs only once', () => {
  const { status, stdout, stderr } = execute(snippet())
  assert.equal(status, 0, stderr)
  assert.deepEqual(stdout.trim().split('\n'), [
    'wgsl 0 survey,foam,show',
    'wgsl 1 foam,show',
    'glsl 0 survey,foam,show',
    'glsl 1 foam,show',
  ])
})

test('D22 guide: removing the declared output rejects the plan before submission', () => {
  const broken = snippet().replace("writes: [write('shoreMap')]", 'writes: []')
  const { status, stdout, stderr } = execute(broken)
  assert.notEqual(status, 0)
  assert.match(stderr, /Pass survey writes nothing/)
  assert.equal(stdout, '')
})
