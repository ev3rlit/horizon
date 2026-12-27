// Run from a source checkout with Node 24. Build in a separate project so a
// previous index (or the CLI's fallback) can never make this check pass.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { realpathSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../../../', import.meta.url))
const out = resolve(cwd, 'artifacts/semantic-spatial-interface/v3/panels/h0')
const entries = {
  '@everlight/editor/panels': ['panelPorts', 'defineBoundPanel', 'readBoundPanel', 'writePanelKit'],
  '@everlight/foundation/tools': ['valueField', 'draftField', 'recordList'],
  'everlight-engine/ui': ['ui.tool'],
}
const run = (path, ...args) =>
  execFileSync(process.execPath, ['--import', 'tsx', path, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
mkdirSync(out, { recursive: true })
const index = join(out, 'api.json')
writeFileSync(join(out, 'index.log'), run('packages/capability/src/main.ts', '--output', index))
const { hash, diagnostics } = JSON.parse(readFileSync(index, 'utf8'))
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify({ name: 'everlight-engine', private: true, exports: { './api.json': './api.json' } }),
)
function query(...argv) {
  const raw = run('packages/cli/src/main.ts', ...argv, '--project', out, '--json')
  const result = JSON.parse(raw)
  assert.equal(result.ok, true, raw)
  return result.value
}
const receipts = []
for (const [module, names] of Object.entries(entries)) {
  const list = query('get', 'api', '--module', module)
  assert.equal(list.module, module)
  const ids = names.map((name) => module + '#' + name)
  const detail = query('describe', 'api', ids.join(','))
  assert.equal(detail.index.origin, 'project')
  assert.equal(detail.index.path, realpathSync(index))
  assert.equal(detail.index.hash, hash)
  for (const [i, id] of ids.entries()) {
    const name = names[i]
    assert.ok(
      list.functions.some((group) => group.functions[name]),
      id,
    )
    const item = detail.items.find((item) => item.id === id)
    assert.ok(item?.summary, id)
    assert.ok(
      item.signatures.some((s) => s.includes(name + '(')),
      id,
    )
    assert.ok(
      item.examples.some((example) => example.code.includes(name + '(')),
      id,
    )
    for (const { file, line } of item.examples) {
      const source = readFileSync(resolve(cwd, file), 'utf8')
      assert.ok(source.split('\n')[line - 1]?.includes(name + '('), id + ' ' + file + ':' + line)
    }
    receipts.push(item)
    console.log('PASS', id, item.examples.length, 'examples')
  }
}
writeFileSync(
  join(out, 'discovery.json'),
  JSON.stringify({ hash, diagnostics, items: receipts }, null, 2) + '\n',
)
