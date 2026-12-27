import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads'
import { z } from 'zod'
import { sceneHost, type RenderScene } from '../../../../packages/rendering/src/host/index.ts'
import {
  cloudHost,
  fieldHost,
  shadowHost,
  terrainHost,
  waterHost,
  probeHost,
  colorLutHost,
} from '../../../../packages/rendering/src/features/index.ts'
import { gradePad } from '../pad.js'
import { gradeScene, diagnose } from '../render.mts'
import { assessClaims, requirements, type Task } from '../tasks.js'
import type { Files } from '../../submissions.js'
import { compile, type Copy } from './build.mts'

const factories = {
  sceneHost,
  cloudHost,
  fieldHost,
  shadowHost,
  terrainHost,
  waterHost,
  probeHost,
  colorLutHost,
}
const types = {
  Float32Array,
  Float64Array,
  Uint32Array,
  Uint16Array,
  Uint8Array,
  Int32Array,
  Int16Array,
  Int8Array,
}
const bad = (error: unknown) => String(error).slice(0, 800)
const scene = z.object({
  scene: z
    .object({
      document: z.object({}).passthrough(),
      world: z.object({}).passthrough(),
      camera: z.object({}).passthrough(),
    })
    .passthrough(),
  modules: z.array(
    z.tuple([z.enum(Object.keys(factories) as (keyof typeof factories)[]), z.array(z.unknown())]),
  ),
})
function readScene(raw: unknown) {
  const data = scene.parse(raw)
  const modules = data.modules.map(([name, args]) => Reflect.apply(factories[name], undefined, args))
  return { ...data.scene, modules } as unknown as RenderScene
}

const pause = new Int32Array(new SharedArrayBuffer(4))
/** Neither the submission nor any module imported by it runs in this process.
 * Only regular data and calls on the current actor cross the boundary. */
function isolated(timeout = 45_000) {
  if (process.platform !== 'darwin') throw Error('macOS submission sandbox required')
  const profile = `(version 1)(allow default)(deny file-write* process-fork network*)
    (deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp")
      (subpath "/private/var/folders") (subpath "/usr/local") (subpath "/opt"))
    (allow file-read* (literal ${JSON.stringify(realpathSync(process.execPath))}))`
  const { port1, port2 } = new MessageChannel()
  const worker = new Worker(new URL('./relay.mjs', import.meta.url), {
    workerData: { port: port2, profile },
    transferList: [port2],
    execArgv: [],
    env: {},
  })
  const deadline = performance.now() + timeout
  const send = (v: unknown) => port1.postMessage(JSON.stringify(v))
  function receive() {
    while (performance.now() < deadline) {
      const data = receiveMessageOnPort(port1)?.message
      if (data?.closed)
        throw Error('Isolated process stopped: ' + (data.error || data.signal || data.code))
      if (!data) {
        Atomics.wait(pause, 0, 0, 2)
        continue
      }
      const value = JSON.parse(data.line, (_k, v) => {
        if (!v?.$typed) return v
        if (!Object.hasOwn(types, v.$typed) || typeof v.bytes !== 'string') throw Error('Invalid array')
        const { buffer, byteLength, byteOffset } = Buffer.from(v.bytes, 'base64')
        return new types[v.$typed as keyof typeof types](
          buffer.slice(byteOffset, byteOffset + byteLength),
        )
      })
      if (typeof value?.error === 'string') throw Error(value.error)
      return value
    }
    throw Error('Submission observation timed out')
  }
  const close = () => {
    port1.postMessage(null)
    port1.close()
    worker.unref()
  }
  try {
    assert.deepEqual(receive(), { ready: true, read: false, write: false, exec: false, worker: false })
    return { send, receive, close }
  } catch (e) {
    close()
    throw e
  }
}

export async function selfTest(copy: Copy, files: Files, timeout: number) {
  const code = await compile('test', copy, files)
  const port = isolated(timeout)
  try {
    port.send({ task: 'test', code })
    return port.receive().result
  } finally {
    port.close()
  }
}

type Step = ReturnType<Parameters<typeof gradePad>[0]>
type Grant = ReturnType<Parameters<Step>[0]['readGrants']>[number]
const op = z.object({
  id: z.string(),
  op: z.enum(['readGrants', 'grant', 'revoke', 'tryActivate']),
  arg: z.unknown().optional(),
})
function replay(port: ReturnType<typeof isolated>): Step {
  const grants: Grant[] = []
  function retained(data: Grant) {
    let ref = grants.indexOf(data)
    if (ref === -1) ref = grants.push(data) - 1
    return { ref, data }
  }
  return (actor, input) => {
    port.send({ id: actor.id, input })
    for (let n = 0; n < 100; n++) {
      const event = port.receive()
      if (event.stepped === true) return
      const { id, op: name, arg } = op.parse(event)
      if (id !== actor.id) throw Error('Wrong actor')
      if (name === 'readGrants') {
        const query = z
          .strictObject({ definition: z.literal('Charge').optional() })
          .optional()
          .parse(arg)
        port.send(actor.readGrants(query).map(retained))
      } else if (name === 'grant') {
        const answer = actor.grant(z.literal('Charge').parse(arg))
        port.send(answer.status === 'Succeeded' ? { ...answer, value: retained(answer.value) } : answer)
      } else {
        const handle = grants[z.number().int().nonnegative().parse(arg)]
        if (!handle) throw Error('Unknown handle')
        port.send(actor[name](handle))
      }
    }
    throw Error('Unbounded calls in one step')
  }
}

async function behavior(task: Task, copy: Copy, files: Files, answer: unknown) {
  if (task === 'T1') return diagnose(answer)
  let code
  try {
    code = await compile(task, copy, files)
  } catch (e) {
    return ['build: ' + bad(e)]
  }
  const port = isolated() // Failures to establish the sandbox are infrastructure failures.
  try {
    port.send({ task, code })
    assert.deepEqual(port.receive(), { loaded: true })
    return task === 'T2'
      ? await gradeScene((input) => {
          port.send({ input })
          return readScene(port.receive())
        })
      : gradePad(() => replay(port))
  } catch (e) {
    return ['module: ' + bad(e)]
  } finally {
    port.close()
  }
}

/** The same predicates as the scripted run, with explicit failed observations
 * for real submissions. A missing module cannot substantiate a supported claim. */
export async function judge(task: Task, copy: Copy, files: Files) {
  let answer
  try {
    answer = JSON.parse(files.get('solution/claims.json')?.toString() ?? 'null')
  } catch {
    answer = null
  }
  const errors = await behavior(task, copy, files, answer)
  const truth = requirements(task)
  const observed = errors.join('\n')
  for (const item of truth) {
    const [path, symbol] = item.refs[0].split('#')
    const source =
      files.get(path) ??
      (Object.hasOwn(copy.files, path) ? readFileSync(join(copy.root, path)) : undefined)
    if (!source || !new RegExp('\\b' + symbol + '\\b').test(source.toString())) item.refs = []
    if (task === 'T1') continue
    const defect = {
      elevation: /Error: (elevation|sun)$/,
      ground: /terrain selection/,
      resolve: /resolve selection/,
      frames: /incomplete recording|pass: |link: /,
      grants: /grant count|grant replaced/,
      ledger: /payment ledger/,
      reentry: /removed grant reused/,
    }[item.subject]
    if (defect?.test(observed)) item.value = false
    if (/^(build|module|step):/.test(observed)) item.refs = []
  }
  return { errors, support: assessClaims(truth, answer?.claims) }
}
export type Verdict = Awaited<ReturnType<typeof judge>>
