// After npm run package:core, verify that the project, owner process and TS aliases are disposable.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openSession, createLiveGame } from 'everlight-engine/live'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { createLiveModel, createLiveUI } from '../../packages/editor/src/live/documents.ts'
import { talusBars, talusProject } from '../../examples/procedural-modeling/pickup/authoring.ts'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'
import { exportSlots } from '../../scripts/live/export.mjs'
const cwd = await mkdtemp(join(tmpdir(), 'live-consumer-'))
const slots = exportSlots(cwd)
const s = openSession({ session: 'consumer-session', exportSource: slots.write })
const token = 'never-in-bundle'
s.grant(token, {
  writer: 'rule',
  permissions: ['read', 'write', 'edit', 'play', 'checkpoint'],
  slots: slots.names,
})
let i = 0
async function send(target, sequence, verb, input) {
  const message = {
    jsonrpc: '2.0',
    id: ++i,
    method: 'live.' + verb,
    params: { target, changeId: { writer: 'rule', sequence }, ...input },
  }
  const reply = await s.dispatch(JSON.stringify(message), token)
  assert.equal(reply.result?.status, 'applied', JSON.stringify(reply))
  if (verb === 'export') {
    const text = await readFile(join(cwd, reply.result.file), 'utf8')
    assert(!text.includes(token) && !text.includes('consumer-session') && !text.includes(process.cwd()))
  }
}
try {
  const target = s.register(createLiveGame())
  const damage = { operation: { kind: 'event', id: 'hit', value: 10 } }
  await send(target, 1, 'execute', damage)
  await send(target, 2, 'apply', {
    baseRevision: 0,
    patch: [{ op: 'replace', path: '/functions/critical/bound/rate', value: 3 }],
  })
  await send(target, 3, 'execute', damage)
  for (const [n, format] of ['game.json', 'game.yaml', 'game.ts', 'checkpoint'].entries()) {
    await send(target, 4 + n, 'export', {
      slot: 'arena',
      baseRevision: 1,
      expected: null,
      format,
      ...(n === 3 ? {} : { roots: ['Hero'] }),
    })
  }
  const model = createLiveModel({ open: talusProject('finish', 1780) })
  const project = readModelProjectSync({ packageText: model.source() })
  assert(project.ok)
  const address = s.register(model)
  await send(address, 1, 'apply', { baseRevision: 0, source: talusBars(project.value) })
  await send(address, 2, 'export', {
    slot: 'talus',
    baseRevision: 1,
    expected: null,
    format: 'model.package',
  })
  const ember = s.register(createLiveModel({ id: 'ember', open: motorcycleProject('finish') }))
  await send(ember, 1, 'apply', { baseRevision: 0, values: { saddleHeight: 815 } })
  await send(ember, 2, 'export', {
    slot: 'ember',
    baseRevision: 1,
    expected: null,
    format: 'model.package',
  })
  const ui = s.register(createLiveUI())
  await send(ui, 1, 'export', { slot: 'paired', baseRevision: 0, expected: null, format: 'ui.package' })
  s.close()
  assert.equal(s.inspect().owners, 0)
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  await cp(new URL('./installed.mjs', import.meta.url), join(cwd, 'installed.mjs'))
  const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
  const options = {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, NODE_OPTIONS: '', TSX_TSCONFIG_PATH: '' },
  }
  execFileSync(
    'npm',
    [
      'install',
      '--prefer-offline',
      '--no-package-lock',
      '--no-fund',
      '--no-audit',
      '--ignore-scripts',
      resolve('artifacts', name + '-' + version + '.tgz'),
    ],
    options,
  )
  execFileSync(process.execPath, ['installed.mjs'], options)
} finally {
  s.close()
  await rm(cwd, { recursive: true, force: true })
}
