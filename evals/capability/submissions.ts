/** Host-owned, serial mock writer. This is not a lock on an arbitrary live agent's filesystem. */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonical, compareKeys } from '../../packages/capability/src/canonical.js'
import { z } from 'zod'

const digest = (bytes: Buffer) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const ref = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const bundle = z.tuple([ref, z.array(z.tuple([z.string(), z.enum(['put', 'remove']), ref.nullable()]))])
type Bundle = z.infer<typeof bundle>
export type Files = Map<string, Buffer>
export type Capture = (
  { state: 'sealed'; bundle: string } | { state: 'gap' | 'rejected'; reason: string }
) & { dueMs: number | null; final: boolean; atMs: number; seq: number }
export type Attempt = {
  attemptId: string
  wallMs: number
  helpMs?: number
  endMs: number
  reason: 'finished' | 'timeout' | 'cancelled' | 'budget' | 'agentError' | 'infraError'
  samples: Capture[]
}
export type Finding = {
  bundle: string
  evaluation: string
  requirement: string
  status: 'pass' | 'fail' | 'unknown'
  code: string
}

export function store(dir: string) {
  mkdirSync(dir, { recursive: true })
  const get = (id: string) => {
    const path = join(dir, ref.parse(id).slice(7))
    const bytes = readFileSync(path)
    if (digest(bytes) !== id) throw Error('Corrupt artifact ' + id)
    return bytes
  }
  function put(bytes: Buffer) {
    const id = digest(bytes)
    try {
      writeFileSync(join(dir, id.slice(7)), bytes, { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !get(id).equals(bytes)) throw error
    }
    return id
  }
  const json = (data: unknown) => put(Buffer.from(canonical(data)))
  return { put, get, json }
}

function checkPaths(paths: Iterable<string>, allowed: (path: string) => boolean) {
  const names = new Map<string, string>()
  const files = new Set<string>()
  for (const path of paths) {
    const parts = path.split('/')
    if (
      !allowed(path) ||
      /[\\:\0]/.test(path) ||
      path.normalize('NFC') !== path ||
      parts.some((p) => !p || p === '..' || p === '.')
    )
      throw Error('Unexpected path ' + path)
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join('/')
      const key = prefix.toLowerCase()
      if (
        (names.has(key) && names.get(key) !== prefix) ||
        files.has(prefix) ||
        (i === parts.length && names.has(key))
      )
        throw Error('Conflicting path ' + path)
      names.set(key, prefix)
    }
    files.add(path)
  }
}

/** For fixtures imported into the single-writer host, reject links before reading them. */
export function readTree(dir: string) {
  const files: Files = new Map()
  function walk(path: string) {
    const absolute = join(dir, path)
    const st = lstatSync(absolute)
    if (st.isDirectory()) {
      for (const name of readdirSync(absolute)) walk(path ? path + '/' + name : name)
    } else if (st.isFile() && st.nlink === 1) files.set(path, readFileSync(absolute))
    else throw Error('Not an ordinary file: ' + path)
  }
  walk('')
  checkPaths(files.keys(), () => true)
  return files
}

export function submissions(dir: string, initial: Files, allowed: (path: string) => boolean) {
  const objects = store(dir)
  const baseFiles = new Map([...initial].map(([name, bytes]) => [name, objects.put(bytes)]))
  const base = objects.json([...baseFiles].sort(([a], [b]) => compareKeys(a, b)))
  let generation = 0
  let writers = 0
  const files: Files = new Map([...initial].map(([name, bytes]) => [name, Buffer.from(bytes)]))
  function writer() {
    writers++
    let open = true
    return {
      edit(path: string, value: string | null) {
        if (!open) throw Error('Writer was closed')
        generation++
        if (value === null) files.delete(path)
        else files.set(path, Buffer.from(value))
      },
      close() {
        if (open) writers--
        open = false
      },
    }
  }
  function seal(
    duringCopy?: () => void,
  ):
    | Omit<Extract<Capture, { state: 'sealed' }>, 'atMs' | 'seq' | 'dueMs' | 'final'>
    | { state: 'rejected' | 'gap'; reason: string } {
    const gap = { state: 'gap' as const, reason: 'writer still active or revision changed' }
    if (writers) return gap
    const version = generation
    const changes: Bundle[1] = []
    try {
      checkPaths(files.keys(), () => true)
      for (const path of [...new Set([...files.keys(), ...baseFiles.keys()])].sort(compareKeys)) {
        const content = files.get(path)
        const value = content ? objects.put(content) : null
        if (value !== (baseFiles.get(path) ?? null))
          changes.push([path, value ? 'put' : 'remove', value])
        duringCopy?.()
        if (version !== generation || writers) return gap
      }
      checkPaths(
        changes.map(([path]) => path),
        allowed,
      )
    } catch (error) {
      return { state: 'rejected', reason: String(error) }
    }
    return { state: 'sealed', bundle: objects.json([base, changes]) }
  }
  function restore(id: string) {
    const [original, changes] = bundle.parse(JSON.parse(objects.get(id).toString()))
    if (base !== original) throw Error('Wrong base')
    const out: Files = new Map([...baseFiles].map(([path, key]) => [path, objects.get(key)]))
    checkPaths(
      changes.map(([path]) => path),
      allowed,
    )
    for (const [path, op, hash] of changes) {
      if (op === 'remove' && hash === null && out.has(path)) out.delete(path)
      else if (op === 'put' && hash) out.set(path, objects.get(hash))
      else throw Error('Invalid change')
    }
    checkPaths(out.keys(), () => true)
    return out
  }
  return { base, writer, seal, restore }
}

/** Findings are content-addressed independently of capture time. Unknown is retryable. */
export function results(
  attempt: Attempt,
  evaluation: string,
  required: readonly string[],
  findings: Finding[],
) {
  const { wallMs, endMs, reason, helpMs = Infinity } = attempt
  if (
    !required.length ||
    new Set(required).size !== required.length ||
    !Number.isSafeInteger(wallMs) ||
    wallMs <= 0
  )
    throw Error('Invalid criteria')
  const rows = new Map<string, Map<string, Finding>>()
  for (const f of findings) {
    if (f.evaluation !== evaluation) continue
    const group = rows.get(f.bundle) ?? new Map<string, Finding>()
    const previous = group.get(f.requirement)
    if (previous && previous.status !== 'unknown') {
      if (f.status !== 'unknown' && canonical(previous) !== canonical(f))
        throw Error('Contradictory findings')
      continue
    }
    group.set(f.requirement, f)
    rows.set(f.bundle, group)
  }
  const eligible = attempt.samples
    .filter(
      (s) =>
        Number.isSafeInteger(s.atMs) &&
        s.atMs >= 0 &&
        s.atMs < wallMs &&
        s.atMs < helpMs &&
        (s.atMs < endMs || (s.atMs === endMs && reason === 'finished')),
    )
    .sort((a, b) => a.atMs - b.atMs || a.seq - b.seq)
  const outcome = (sample: Capture) => {
    if (sample.state !== 'sealed') return sample.state
    const group = rows.get(sample.bundle)
    const states = required.map((r) => group?.get(r)?.status ?? 'unknown')
    return states.includes('fail') ? 'fail' : states.includes('unknown') ? 'unknown' : 'pass'
  }
  const first = eligible.find((s) => outcome(s) === 'pass')
  const final = eligible.find((s) => s.final && s.atMs === endMs && reason === 'finished')
  const id = (s?: Capture) => (s?.state === 'sealed' ? attempt.attemptId + '/' + s.seq : null)
  return {
    attemptId: attempt.attemptId,
    first: id(first),
    attqMs: first?.atMs ?? null,
    final: id(final),
    passed: !!final && outcome(final) === 'pass',
    finalStatus: final ? outcome(final) : 'missing',
    gaps: eligible.filter((s) => s.state === 'gap').length,
  }
}
export function aggregate(rows: ReturnType<typeof results>[]) {
  const times = rows.flatMap((r) => (r.attqMs === null ? [] : [r.attqMs])).sort((a, b) => a - b)
  const n = times.length
  return {
    started: rows.length,
    reached: n,
    final: rows.filter((r) => r.passed).length,
    medianMs: n ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2 : null,
  }
}
