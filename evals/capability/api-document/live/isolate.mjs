// Runs as stdin + stdout only, with both OS and Node permissions restricted.
// Nothing in this process is a verdict. The parent owns the cases, engine and checks.
import { readSync, writeSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const sleep = new Int32Array(new SharedArrayBuffer(4))
let pending = ''
function read() {
  const buffer = Buffer.alloc(65536)
  const chunks = []
  while (!pending.includes('\n')) {
    if (pending) chunks.push(pending)
    pending = ''
    let n
    try {
      n = readSync(0, buffer)
    } catch (e) {
      if (e.code !== 'EAGAIN') throw e
      Atomics.wait(sleep, 0, 0, 1)
      continue
    }
    if (!n) process.exit(0)
    pending = buffer.toString('latin1', 0, n)
  }
  const end = pending.indexOf('\n')
  chunks.push(pending.slice(0, end))
  pending = pending.slice(end + 1)
  return JSON.parse(Buffer.from(chunks.join(''), 'latin1').toString())
}
function send(value) {
  const b = Buffer.from(
    JSON.stringify(value, (_k, v) =>
      ArrayBuffer.isView(v)
        ? {
            $typed: v.constructor.name,
            bytes: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64'),
          }
        : v,
    ) + '\n',
  )
  for (let at = 0; at < b.length;) {
    try {
      at += writeSync(1, b, at)
    } catch (e) {
      if (e.code !== 'EAGAIN') throw e
      Atomics.wait(sleep, 0, 0, 1)
    }
  }
}
const grants = new Map()
const handles = new WeakMap()
function retain({ ref, data }) {
  if (!grants.has(ref)) {
    const grant = Object.freeze(data)
    grants.set(ref, grant)
    handles.set(grant, ref)
  }
  return grants.get(ref)
}
function call(id, op, arg) {
  send({ id, op, arg })
  return read()
}
const actors = new Map()
function actor(id) {
  if (!actors.has(id))
    actors.set(
      id,
      Object.freeze({
        id,
        readGrants: (q) => Object.freeze(call(id, 'readGrants', q).map(retain)),
        grant: (name) => {
          const answer = call(id, 'grant', name)
          return answer.status === 'Succeeded' ? { ...answer, value: retain(answer.value) } : answer
        },
        revoke: (grant) => call(id, 'revoke', handles.get(grant)),
        tryActivate: (grant) => call(id, 'tryActivate', handles.get(grant)),
      }),
    )
  return actors.get(id)
}
send({
  ready: true,
  read: process.permission.has('fs.read'),
  write: process.permission.has('fs.write'),
  exec: process.permission.has('child'),
  worker: process.permission.has('worker'),
})
try {
  const { code, task } = read()
  const api = runInNewContext(
    code,
    { TextEncoder, TextDecoder, structuredClone, performance, atob, btoa },
    {
      timeout: 5000,
      contextCodeGeneration: { strings: false, wasm: false },
    },
  )
  if (task === 'test') {
    send({ result: await api.test() })
    process.exit(0)
  }
  const step = task === 'T3' ? api.createPad() : null
  send({ loaded: true })
  for (;;) {
    const { id, input } = read()
    if (task === 'T3') {
      step(actor(id), Object.freeze(input))
      send({ stepped: true })
    } else {
      const { modules = [], ...scene } = api.build(input)
      send({ scene, modules: modules.map(api.describe) })
    }
  }
} catch (error) {
  send({ error: String(error).slice(0, 1000) })
}
