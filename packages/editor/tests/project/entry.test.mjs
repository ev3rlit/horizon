import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { entry } from '../../../../desktop/entry.cjs'
const root = fileURLToPath(new URL('../../../../', import.meta.url))

for (const [mode, option, page, port] of [
  ['studio', [], 'dist/index.html', 5173],
  ['player', ['--player'], 'dist/player.html', 5173],
  ['editor', ['--editor'], 'packages/editor/dist/index.html', 5743],
]) {
  test(mode + ' has one loopback development entry and an immutable packaged entry', () => {
    const flags = [...option, '--everlight-dev']
    const product = pathToFileURL(resolve(root, page)).href
    assert.equal(entry(option, false).location.href, product)
    assert.equal(entry(flags, true).location.href, product)
    const dev = entry(flags, false)
    assert.equal(dev.location.href, 'http://127.0.0.1:' + port + '/' + page.split('/').pop())
    assert.equal(dev.mode, mode)
    assert.equal(
      dev.configFile,
      resolve(root, mode === 'editor' ? 'packages/editor/vite.config.ts' : 'vite.config.ts'),
    )
  })
}

test('reject ambiguous modes and never turn editor dev options into a packaged URL', () => {
  assert.throws(() => entry(['--editor', '--player'], false))
  const args = ['--editor', '--everlight-dev']
  for (const value of ['0', '80@bad', '65536', '1.2', '']) {
    assert.throws(() => entry([...args, '--editor-port=' + value], false))
  }
  const custom = [...args, '--editor-port=5745']
  assert.equal(entry(custom, false).location.origin, 'http://127.0.0.1:5745')
  assert.equal(entry(custom, true).location.protocol, 'file:')
  assert.equal(entry(['--everlight-dev', '--editor-port=5745'], false).location.port, '5173')
})
