// Manual evidence refresh only. Reads public file manifests, never file URLs.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { rows } from './audit.mjs'

assert.equal(process.argv[2], '--online', 'Supply --online to read Poly Haven manifests')
const agent = 'Everlight/1.0 (material reference channel audit)'
function read(path) {
  const response = execFileSync(
    'curl',
    [
      '--fail',
      '-sS',
      '--compressed',
      '--retry',
      '2',
      '--max-time',
      '25',
      '-A',
      agent,
      'https://api.polyhaven.com/' + path,
    ],
    { encoding: 'utf8' },
  )
  return JSON.parse(response)
}
const live = read('assets?type=textures')
const cache = new Map(
  (process.argv[3] ? readFileSync(process.argv[3], 'utf8') : '')
    .split('\n')
    .filter(Boolean)
    .map((s) => {
      const [id, revision, files] = JSON.parse(s)
      return [id, { revision, files }]
    }),
)
for (const [i, r] of rows.entries()) {
  const id = r.asset_id
  assert.match(id, /^[a-z0-9_]+$/)
  assert.equal(live[id]?.files_hash, r.files_hash, id + ' changed upstream')
  let files = cache.get(id)?.revision === r.files_hash ? cache.get(id).files : null
  if (!files) {
    await pause(220)
    const tree = read('files/' + id)
    files = Object.fromEntries(
      Object.keys(tree)
        .sort()
        .map((k) => [
          k,
          Object.fromEntries(
            Object.keys(tree[k])
              .sort()
              .map((res) => [
                res,
                Object.keys(tree[k][res])
                  .filter((fmt) => typeof tree[k][res][fmt]?.url === 'string')
                  .sort(),
              ]),
          ),
        ]),
    )
  }
  assert.ok(Object.keys(files).length, id)
  console.log(JSON.stringify([id, r.files_hash, files]))
  if ((i + 1) % 100 === 0) console.error(i + 1, 'manifests')
}
