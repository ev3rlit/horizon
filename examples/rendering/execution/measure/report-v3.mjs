// Only closed visits count. Preserve per-browser costs, missing samples and evidence identity.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { audit } from './audit-v3.mjs'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function visits(rows) {
  const result = []
  const ids = new Set(),
    sessions = new Set(),
    files = new Set()
  let last = 0
  for (let i = 0; i < rows.length;) {
    const start = rows[i++]
    if (start.event === 'conflict') {
      // The process check stopped this call before opening a browser.
      assert(/^\d+$/.test(start.pid) && !start.run && !start.session)
      assert(Date.parse(start.time) >= last)
      last = Date.parse(start.time)
      continue
    }
    const end = rows[i++]
    assert(end && start.event === 'start' && end.event === 'complete', 'Incomplete visit')
    for (const k of ['file', 'api', 'scene', 'params']) assert.deepEqual(start[k], end[k])
    assert(/^[\w.[\]-]+\.json$/.test(start.file))
    assert(Date.parse(start.time) >= last && Date.parse(end.time) > Date.parse(start.time))
    last = Date.parse(end.time)
    assert(!ids.has(end.run) && !sessions.has(end.session) && !files.has(start.file))
    ids.add(end.run)
    sessions.add(end.session)
    files.add(start.file)
    result.push({ start, end })
  }
  return result
}

function attachments(path, data) {
  const count = data.runs.at(-1).sequence.length
  const pictures = path + '.frames'
  const expected = Array.from({ length: count }, (_, i) => i + '.png')
  assert.deepEqual(readdirSync(pictures).sort(), [...expected].sort())
  const hash = createHash('sha256')
  for (const file of expected) hash.update(readFileSync(join(pictures, file)))
  const png = hash.digest('hex')
  if (data.extent !== 'full') return { png }
  const bytes = readFileSync(path + '.regions.json')
  const masks = JSON.parse(bytes)
  assert.equal(masks.frames.length, count)
  const span = (role) => {
    const list = masks.frames.map((row) => row[role])
    return [Math.min(...list), Math.max(...list)]
  }
  return { png, masks: digest(bytes), shore: span('shore'), rock: span('rock') }
}

export function report(root) {
  const raw = readFileSync(join(root, 'visits.jsonl'), 'utf8')
  const rows = raw
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const log = visits(rows)
  const conflicts = rows.filter((r) => r.event === 'conflict')
  const runs = []
  for (const { start, end } of log) {
    const { file, api, scene, params } = start
    const path = join(root, file)
    const bytes = readFileSync(path)
    const { kind, api: actual, adapter, browser, data, stats } = JSON.parse(bytes)
    assert.equal(api, actual)
    assert.equal(kind, scene)
    for (const k of ['session', 'generation', 'run']) assert.equal(adapter.key[k], end[k])
    assert.equal(stats.textures, 0)
    assert.equal(stats.buffers, 0)
    const visit = { start: start.time, end: end.time, load: start.load[0] }
    if (kind !== 'day') {
      runs.push({
        ...visit,
        file,
        sha256: digest(bytes),
        api,
        scene,
        params,
        key: adapter.key,
        browser,
        adapter: adapter.adapter,
        ...(kind === 'gravel' ? {} : { data }),
      })
      continue
    }
    assert.deepEqual(params, [data.name, data.extent])
    const row = audit(path)
    const output = { ...visit, ...row }
    if (data.extent !== 'playback') output.files = attachments(path, data)
    if (data.extent === 'full') {
      const seq = data.runs.at(-1).sequence
      const wind = seq.find((f) => f.published >= 15)
      output.maxAge = Math.max(...seq.map((f) => f.age))
      output.windLag = wind ? wind.seq - 15 : null
      output.completed = seq.filter((f) => f.sky.completed === f.seq).map((f) => [f.published, f.seq])
      output.passes = Object.entries(data.passes)
        .sort((a, b) => b[1].p50 - a[1].p50)
        .slice(0, 5)
    }
    runs.push(output)
  }
  return { journal: digest(raw), conflicts, runs }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(report(process.argv[2]), null, 2))
