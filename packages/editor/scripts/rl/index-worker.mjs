import { parentPort, workerData } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import { register } from 'tsx/esm/api'
import { catalog, readRange } from '../../../../desktop/rl-records.cjs'
register()
const { analyze, paths } = await import('../../src/rl/records/index.ts')
const { folder, id, attemptId, hostId, sourceRef } = workerData
const signature = (bytes) => createHash('sha256').update(bytes).digest('hex')
let previous = new Map(),
  stamp = '',
  generation = 0,
  closed = false
async function refresh() {
  const files = await catalog(folder)
  if (!files.has('inputs.json')) {
    if (previous.size) throw Error('missing inputs')
    return
  }
  const next = JSON.stringify(Array.from(files, ([name, { st }]) => [name, st.ino, st.size, st.mtimeMs]))
  if (next === stamp) return
  const inputs = new Map()
  let replaced = false
  const final = ['completed.json', 'failed.json', 'interrupted.json'].some((name) => files.has(name))
  for (const name of paths) {
    const f = files.get(name)
    if (!f) continue
    if (!final && name.endsWith('model.zip')) continue
    const { size, ino, mtimeMs } = f.st
    const old = previous.get(name)
    if (old && old.ino === ino && old.size === size && old.mtimeMs === mtimeMs && !final) {
      inputs.set(name, old)
      continue
    }
    const bytes = Buffer.alloc(size)
    for (let pos = 0; pos < size; pos += 65536)
      bytes.set(await readRange(f, pos, Math.min(65536, size - pos)), pos)
    if (
      old &&
      (ino !== old.ino || size < old.size || signature(bytes.subarray(0, old.size)) !== old.hash)
    )
      replaced = true
    inputs.set(name, { ino, size, mtimeMs, bytes, hash: signature(bytes) })
  }
  if (Array.from(previous.keys()).some((name) => !inputs.has(name))) replaced = true
  if (replaced) generation++
  const meta = JSON.parse(inputs.get('inputs.json').bytes)
  if (meta.id !== id) throw Error('different run')
  const options = { live: !final, attemptId, hostId, sourceRef: sourceRef + '-' + generation }
  const data = new Map(Array.from(inputs, ([name, x]) => [name, x.bytes]))
  function publish(report) {
    // The reader emits public keys only. Strip any unexpected credentials or native identifiers.
    const safe = JSON.stringify(report, (k, v) => {
      if (['session', 'address', 'credential', 'endpoint', 'args', 'path', 'tokenSecret'].includes(k))
        return
      if (typeof v === 'string') return v.replace(/training-[0-9a-f-]{36}/gi, 'training-session')
      return v
    })
    parentPort.postMessage({ report: JSON.parse(safe), generation, final })
  }
  publish(await analyze(data, options))
  previous = inputs
  stamp = next
  if (final && files.has('completed.json')) {
    publish(await analyze(data, { ...options, replay: true }))
  }
}
async function tick() {
  if (closed) return
  try {
    await refresh()
  } catch (error) {
    if (
      previous.size &&
      (error.message === 'missing inputs' ||
        error.message === 'different run' ||
        error instanceof SyntaxError ||
        error.code === 'ENOENT')
    ) {
      previous.clear()
      stamp = ''
      generation++
      parentPort.postMessage({ error: 'invalid', invalidate: true, generation })
    } else parentPort.postMessage({ error: error.code === 'ENOENT' ? 'waiting' : 'invalid' })
  }
  if (!closed) setTimeout(tick, previous.has('completed.json') ? 1500 : 160)
}
parentPort.on('message', () => {
  closed = true
})
tick()
