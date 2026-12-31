// Exercise the offline verifier only. Mutate a temporary copy, never the captured input.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'

const dir = fileURLToPath(new URL('.', import.meta.url))
const file = 'preview-0-webgpu-720-0.json.gz'
const original = gunzipSync(readFileSync(join(dir, 'raw', file)))
const copy = mkdtempSync(join(tmpdir(), 'lighting-evidence-'))
const run = () =>
  spawnSync(process.execPath, [join(dir, 'verify.mjs'), copy, '--partial'], { encoding: 'utf8' })
try {
  writeFileSync(join(copy, file), gzipSync(original))
  assert.equal(run().status, 0)
  const corruptions = {
    duplicate(s) {
      s.rows[3][0] = 2
    },
    subFHD(s) {
      s.grid.renderSize[1]--
    },
    reorder(s) {
      s.rows[4][4] = s.rows[4][2] - 1
    },
    incomplete(s) {
      s.rows.pop()
      s.incomplete = true
    },
    wrongSource(s) {
      s.sourceKey = 'bogus'
    },
  }
  for (const [name, apply] of Object.entries(corruptions)) {
    const report = JSON.parse(original)
    apply(report.data.segments[2])
    writeFileSync(join(copy, file), gzipSync(JSON.stringify(report)))
    const result = run()
    assert.notEqual(result.status, 0, name)
    assert.match(result.stderr, /AssertionError/, name)
    console.log(name, 'rejected')
  }
} finally {
  rmSync(copy, { recursive: true })
}
