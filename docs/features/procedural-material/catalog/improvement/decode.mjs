// Offline development-only cache. The raw bytes never enter the catalog or its public bundle.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import assert from 'node:assert/strict'
import { rows } from '../audit.mjs'

const [root, ...filter] = process.argv.slice(2),
  run = promisify(execFile)
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const queue = rows.map((r) => r.asset_id).filter((id) => !filter.length || filter.includes(id))
let ready = 0,
  decoded = 0,
  skipped = 0
async function worker() {
  while (queue.length) {
    const id = queue.shift(),
      dir = join(root, 'reference', id),
      file = join(dir, 'record.json')
    if (!existsSync(file)) {
      skipped++
      continue
    }
    const record = JSON.parse(readFileSync(file))
    const out = join(root, 'grid', id)
    mkdirSync(out, { recursive: true })
    for (const [key, pin] of Object.entries(record.files)) {
      if (!pin.url.endsWith('.jpg')) continue
      assert.match(key, /^[a-zA-Z0-9_-]+$/)
      const src = join(dir, key + '.jpg')
      assert.equal(digest(readFileSync(src)), pin.sha256, src)
      const dest = join(out, key + '.rgb')
      if (existsSync(dest + '.json') && existsSync(dest)) {
        const stored = JSON.parse(readFileSync(dest + '.json'))
        if (stored.input === pin.sha256 && digest(readFileSync(dest)) === stored.output) continue
      }
      const { stdout } = await run(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-threads',
          '1',
          '-filter_threads',
          '1',
          '-i',
          src,
          '-vf',
          'scale=128:128:flags=area',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          'pipe:1',
        ],
        { encoding: 'buffer' },
      )
      assert.equal(stdout.length, 128 * 128 * 3)
      writeFileSync(dest + '.part', stdout)
      renameSync(dest + '.part', dest)
      writeFileSync(dest + '.json', JSON.stringify({ input: pin.sha256, output: digest(stdout) }) + '\n')
      decoded++
    }
    if (++ready % 50 === 0) console.log(id, ready, decoded, skipped)
  }
}
await Promise.all(Array.from({ length: 3 }, worker))
console.log({ ready, decoded, skipped })
if (skipped || !ready) process.exitCode = 1
