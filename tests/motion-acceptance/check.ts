import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const root = new URL('../../docs/features/motion-deformation/', import.meta.url)
export const rows = new Map<number, string>()
for (const path of readdirSync(root)
  .filter((p) => /^api-\d+\.ko\.md$/.test(p))
  .sort()) {
  const text = readFileSync(new URL(path, root), 'utf8')
  for (const match of text.matchAll(/^\| (\d+) \| \x60([\w.]+)\(/gm)) {
    const n = Number(match[1])
    assert(!rows.has(n), 'Duplicate B' + n)
    rows.set(n, match[2])
  }
}
assert.equal(rows.size, 628)
export const cases = new Map<number, string>()
export const rejections = new Map<number, string>()
type Case = () => unknown
type Invalid = Case | { reject: Case } | { total: string }
/** Register the source row exactly once. Keep rejection receipts separate from total operations. */
export function check(line: number, nominal: Case, boundary: Case, invalid: Invalid) {
  const name = rows.get(line)
  assert(name, 'Unknown B' + line)
  assert(!cases.has(line), 'Duplicate acceptance test B' + line)
  const label = 'B' + line + ' ' + name
  const reason =
    typeof invalid === 'function' ? 'throws' : 'reject' in invalid ? 'result' : invalid.total
  assert(reason.trim().length > 0, label)
  cases.set(line, reason)
  for (const [kind, run] of [
    ['normal', nominal],
    ['boundary', boundary],
  ] as const) {
    test(label + ' ' + kind, async () => {
      const result = await run()
      if (typeof result === 'number') assert(Number.isFinite(result), label + ' non-finite result')
    })
  }
  if (typeof invalid === 'function')
    test(label + ' rejection', async () => {
      await assert.rejects(
        async () => {
          await invalid()
        },
        (error: unknown) => {
          if (
            error instanceof assert.AssertionError ||
            error instanceof ReferenceError ||
            error instanceof SyntaxError
          )
            throw error
          if (
            error instanceof TypeError &&
            /is not a function|Cannot read properties|undefined is not iterable/.test(error.message)
          )
            throw error
          if (!(error instanceof Error)) return false
          const code = (error as Error & { data?: { code?: string } }).data?.code
          rejections.set(line, code ?? error.message)
          return true
        },
      )
    })
  else if ('reject' in invalid)
    test(label + ' rejection', async () => {
      await invalid.reject()
      rejections.set(line, 'checked result')
    })
}
