// Keep the archived 04 harness and budgets intact. Route the third candidate's
// new samples to 05. The replay, tests, GPU pages and kernels run unmodified
// in child processes. A resumed run can only use markers in the new tree.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const [job, ...flags] = process.argv.slice(2)
assert.ok(['series', 'evidence', 'check-delta', 'check-writes'].includes(job))
const previous = 'docs/features/virtualized-field/evidence/04/'
const archived = JSON.parse(readFileSync(previous + 'c3.json', 'utf8'))
const target = new URL('./' + job + '.mjs', import.meta.url)
const script = readFileSync(target, 'utf8')
const path = 'tests/virtualized-field/' + job + '.mjs'
const hash = archived.fixtures[path] ?? archived.checks[path]
if (hash) assert.equal(createHash('sha256').update(script).digest('hex'), hash, path)
let src = script
function redirect(from, to) {
  assert.equal(src.split(from).length, 2, from)
  src = src.replace(from, () => to)
}
if (job === 'series') {
  redirect(
    "const dest = 'artifacts/virtualized-field/04/' + series",
    "const dest = 'artifacts/virtualized-field/05/boundary/' + series",
  )
} else if (job === 'evidence') {
  redirect(
    'const dir = data + series',
    "const dir = 'artifacts/virtualized-field/05/boundary/' + series",
  )
  redirect(
    "const docs = 'docs/features/virtualized-field/evidence/04'",
    "const docs = 'docs/features/virtualized-field/evidence/05'",
  )
} else if (job === 'check-delta') {
  redirect(
    "dir + name + '.json'",
    "(name.startsWith('c3') ? dir.replace('/04/', '/05/') : dir) + name + '.json'",
  )
} else {
  redirect(
    "'docs/features/virtualized-field/evidence/04/' + k",
    "'docs/features/virtualized-field/evidence/' + (k.startsWith('c3') ? '05/' : '04/') + k",
  )
}
process.argv.splice(1, process.argv.length - 1, path, 'c3', ...flags)
const hook = registerHooks({
  load(url, ctx, next) {
    if (url !== target.href) return next(url, ctx)
    return { format: 'module', source: src, shortCircuit: true }
  },
})
try {
  await import(target.href)
} finally {
  hook.deregister()
}
