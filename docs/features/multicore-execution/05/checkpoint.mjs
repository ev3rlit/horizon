// Five new pairs per host. Reuse the 04 comparator in a fresh historical
// reconstruction. The checked-in collector and its measurements stay sealed.
import assert from 'node:assert/strict'
import { stop } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, cpSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inputId, inputs } from '../04/identity.mjs'
import { hash, root } from '../04/checkpoint/prepare.mjs'

const tmp = resolve(process.argv[2])
assert(tmp !== root && tmp.split('/').at(-1).startsWith('multicore-history-'))
const dir = join(tmp, 'docs/features/multicore-execution/04/checkpoint')
const load = (name, digest) => {
  const path = join(dir, name + '.mjs')
  assert.equal(hash(path), digest)
  return readFileSync(path, 'utf8')
}
const write = (file, text) => {
  if (existsSync(file)) assert.equal(readFileSync(file, 'utf8'), text)
  else writeFileSync(file, text, { flag: 'wx' })
}
const module = load('prepare', 'bdba81a8403bd391cbc8ad7dbbd63e86237fe6b14e69a640ccd7ee6003146ddf')
write(join(dir, 'final-build.mjs'), module + '\nexport { bundle, core }\n')
const { bundle, core, work, read } = await import(join(dir, 'final-build.mjs'))
assert.equal(inputId(tmp), read(join(dir, 'builds.json')).builds.C2.tree)
const key = 'Final'
const current = join(work, key)
mkdirSync(current, { recursive: true })
// Bundle one physical copy so all import paths use the same driver registry.
for (const name of [...inputs, 'core']) {
  const target = join(current, name)
  if (!existsSync(target))
    cpSync(join(root, name === 'core' ? 'dist/core' : name), target, { recursive: true })
}
assert.equal(inputId(current), inputId(root))
assert.equal(core(join(current, 'core')), core(join(root, 'dist/core')))
const receipt = { id: key, tree: inputId(root), source: core(join(current, 'core')) }
for (const host of ['node', 'web'])
  receipt[host] = await bundle(current, host, join(work, key + '-' + host))
await stop()
write(join(work, key + '.json'), JSON.stringify(receipt, null, 2) + '\n')
const collect = load('collect', '207817add7a7db83896cea6e26fc3a5eb8eddf3ed3c6970967398761da561149')
  .replace('node: 46, web: 8', 'node: 5, web: 5')
  .replace('/^C[123]$/', '/^Final$/')
const file = join(dir, 'final-run.mjs')
write(file, collect)
for (const host of ['node', 'web'])
  execFileSync(process.execPath, [file, host, key], { cwd: tmp, stdio: 'inherit' })
console.log('Pairs saved in', work)
