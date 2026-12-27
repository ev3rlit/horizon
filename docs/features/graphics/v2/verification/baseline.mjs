// Compare a fresh CPU preparation with the archived Rally 07 run. Do not open a GPU.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const archive = new URL('../../../procedural-modeling/verification/v3/rally-03/', import.meta.url)
const root = process.argv[2]
assert.ok(root, 'Pass a directory produced by rally/verify.ts --prepare')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const load = (file) => JSON.parse(readFileSync(file, 'utf8'))
const previous = load(new URL('prepare.json', archive))
const current = load(join(root, 'prepare.json'))
const replay = load(new URL('replay.json', archive))
assert.equal(replay.build, previous.build)
const reports = {}
for (const api of ['webgl2', 'webgpu']) {
  const data = gunzipSync(readFileSync(new URL(api + '-report.json.gz', archive)))
  reports[api] = digest(data)
  assert.equal(reports[api], replay.hardware[api].sha256)
  assert.equal(JSON.parse(data).frames.length, 1359)
}

function comparable(record, path) {
  const edits = readFileSync(path('edits.json'))
  const log = readFileSync(path('recording.txt'))
  assert.equal(digest(edits), record.edits)
  assert.equal(digest(log), record.recording)
  const { revision, ...actions } = JSON.parse(edits)
  assert.equal(revision, record.outputs.find((o) => o.label === 'edited').revision)
  const { build, outputs, recording, edits: id, ...rest } = record
  return {
    ...rest,
    actions,
    outputs: outputs.map(({ revision, ...output }) => output),
    passed: log
      .toString()
      .split('\n')
      .filter((s) => s.startsWith('✔'))
      .map((s) => s.replace(/ \([\d.]+ms\)$/, '')),
  }
}
const data = comparable(current, (name) => join(root, name))
assert.ok(data.complete && data.passed.length > 0)
assert.deepEqual(
  data,
  comparable(previous, (name) => new URL(name, archive)),
)
console.log(
  JSON.stringify(
    {
      build: current.build,
      archive: previous.build,
      archivedReports: reports,
      node: current.node,
      schedule: data.schedule,
      checks: data.passed.length,
      outputs: data.outputs.map(({ label, prototypes, instances, triangles, glb }) => ({
        label,
        prototypes,
        instances,
        triangles,
        glb,
      })),
      masks: data.masks,
      motion: data.motion,
    },
    null,
    2,
  ),
)
