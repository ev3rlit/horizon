import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)
const guide = readFileSync(new URL('docs/guides/presentation/morphing.ko.md', root), 'utf8')

function verify(code: string, expected: string[]) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
    cwd: root,
    input: code,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), expected)
}

test('Morphing guide | run the hose and sleeve quick start from the repository root', () => {
  const sample = guide.match(/node --import tsx --input-type=module <<'JS'\n([\s\S]+?)\nJS\n/)
  assert.ok(sample)
  verify(sample[1], ['2.424 64'])
})

const expected = {
  sites: ['morph.correspondence', '0,0.5'],
  offset: ['animation.duplicate', '2'],
  compile: ['schema.invalid width true', '1,1.4,0'],
  capture: ['morph.captureUnsupported', '0.20'],
  bridge: ['morph.correspondence', '40 64'],
  'bind-bridge': ['morph.correspondence', '40 64', '0.5,0.5'],
  'map-vertices': ['animation.singular', '1 1.15'],
}

for (const [key, output] of Object.entries(expected)) {
  test('Morphing guide | ' + key + ' rejects the invalid input and recovers', () => {
    const section = guide.split(/^## /m).find((text) => text.includes('"key":"' + key + '"'))
    assert.ok(section, 'Missing public guide section ' + key)
    const blocks = [...section.matchAll(/^```js\n([\s\S]+?)\n```$/gm)]
    assert.equal(blocks.length, 1)
    verify(blocks[0][1], output)
  })
}
