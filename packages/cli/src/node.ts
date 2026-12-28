/**
 * Give CLI commands access to local project files and standard input on Node.js.
 * @module
 */
import { constants, watchFile, unwatchFile } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import {
  link,
  lstat,
  open,
  readdir,
  readFile as readText,
  realpath,
  rename,
  stat,
  unlink,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { asIssue, EngineFault, issue } from './core.js'
import { nodeWorkers } from './core-node.js'
import {
  checkCancelled,
  reject,
  type ApiIndexSource,
  type Environment,
  type Permission,
  type DocumentStamp,
} from './protocol.js'

const size = 4 * 1024 * 1024
const binarySize = 16 * 1024 * 1024
type Content = string | Uint8Array<ArrayBuffer>
const permissions: readonly Permission[] = [
  'read',
  'filesystem',
  'execute',
  'preview',
  'edit',
  'control',
]
function checkSize(bytes: number, limit = size) {
  if (bytes > limit)
    reject('input.limit', ['arguments', 'file'], '입력 크기가 한도를 초과했습니다.', { limit })
}
function within(root: string, file: string) {
  const path = relative(root, file)
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep))
    reject('file.scope', ['arguments', 'file'], '프로젝트 밖의 경로입니다.', { file })
}
const revision = (value: Content) => 'sha256:' + createHash('sha256').update(value).digest('hex')
function hasCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code
}
async function openInput(base: string, file: string, limit: number) {
  const path = resolve(base, file)
  within(base, path)
  const resolved = await realpath(path)
  within(await realpath(base), resolved)
  const handle = await open(resolved, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) reject('input.file', ['arguments', 'file'], '일반 파일을 지정하세요.', { file })
    checkSize(stat.size, limit)
    return handle
  } catch (error) {
    await handle.close()
    throw error
  }
}

async function* readChunks(base: string, file: string, limit: number, signal: AbortSignal) {
  checkCancelled(signal)
  const handle = await openInput(base, file, limit)
  try {
    let total = 0
    while (true) {
      checkCancelled(signal)
      const block = Buffer.alloc(64 * 1024)
      const { bytesRead } = await handle.read(block)
      if (!bytesRead) break
      checkSize((total += bytesRead), limit)
      yield block.subarray(0, bytesRead)
    }
  } finally {
    await handle.close()
  }
}

async function readBytes(base: string, file: string, limit: number, signal?: AbortSignal) {
  const handle = await openInput(base, file, limit)
  try {
    const data = await handle.readFile({ signal })
    checkSize(data.length, limit)
    return data
  } finally {
    await handle.close()
  }
}

async function readFile(base: string, file: string, signal?: AbortSignal, limit = size) {
  const data = await readBytes(base, file, limit, signal)
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
}

async function entryAt(path: string) {
  return lstat(path).catch((error) => {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  })
}

function busy(file: string): never {
  return reject('revision.busy', ['context', 'expectedRevision'], '다른 쓰기가 진행 중입니다.', { file })
}

function identity(stat: { dev: bigint; ino: bigint; birthtimeNs: bigint }) {
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':')
}

// Files in a project snapshot must be reachable by a single logical path.
// In particular resolving a symlink inside the workspace still changes ownership.
async function directPath(base: string, file: string) {
  const root = await realpath(base)
  const path = resolve(root, file)
  within(root, path)
  if (isAbsolute(file) || (await realpath(path)) !== path)
    reject('model.project.path', ['arguments', 'file'], '모델 의존 파일은 직접 경로로 여세요.', { file })
  return path
}
async function snapshot(base: string, file: string, signal?: AbortSignal, limit = size) {
  checkCancelled(signal)
  const path = await directPath(base, file)
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile())
      reject('input.file', ['arguments', 'file'], '일반 파일만 읽을 수 있습니다.', { file })
    checkSize(Number(stat.size), limit)
    const bytes = await handle.readFile({ signal })
    checkSize(bytes.length, limit)
    return {
      file,
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
      identity: identity(stat),
      revision: revision(bytes),
    }
  } finally {
    await handle.close()
  }
}

async function publishRoot(
  base: string,
  file: string,
  reads: readonly DocumentStamp[],
  next: string,
  guard: () => void,
  signal?: AbortSignal,
) {
  const root = reads.find((entry) => entry.file === file)
  if (!root || reads.length > 128 || new Set(reads.map((row) => row.identity)).size !== reads.length)
    reject('model.project.path', ['arguments', 'file'], '중복되거나 불완전한 원본 목록입니다.', { file })
  const locks: (() => Promise<void>)[] = []
  try {
    // Use the same exclusive lock protocol as all other local writes. The
    // root lock and atomic rename are owned by save(). No dependency is written.
    for (const row of reads) {
      if (row === root) continue
      const path = await directPath(base, row.file)
      const lockPath = join(dirname(path), '.' + basename(path) + '.everlight.lock')
      const lock = await open(lockPath, 'wx', 0o600).catch((error) => {
        if (hasCode(error, 'EEXIST')) busy(row.file)
        throw error
      })
      locks.push(() => lock.close().finally(() => unlink(lockPath)))
    }
    let staged = ''
    await save(base, file, root.revision, next, true, signal, guard, async (handle) => {
      staged = identity(await handle.stat({ bigint: true }))
      for (const row of reads) {
        const current = await snapshot(base, row.file, signal)
        if (current.revision !== row.revision || current.identity !== row.identity)
          reject(
            'model.project.conflict',
            ['context', 'expectedRevision'],
            '의존 파일이 변경되었습니다.',
            { file: row.file, expected: row.revision, current: current.revision },
          )
      }
    })
    return { file, identity: staged, revision: revision(next) }
  } finally {
    await Promise.all(locks.map((release) => release()))
  }
}

/** Both previews and commits verify the projected bytes and destination.
 * A preview holds no lock. A writer always repeats the check under its own lock. */
async function save(
  base: string,
  file: string,
  expected: string | null,
  next: Content,
  apply: boolean,
  signal?: AbortSignal,
  guard?: () => void,
  validateReadSet?: (temp: import('node:fs/promises').FileHandle) => Promise<void>,
) {
  checkCancelled(signal)
  checkSize(Buffer.byteLength(next), typeof next === 'string' ? size : binarySize)
  // A caller may recycle the backing buffer as soon as commit returns a
  // promise. Copy the visible bytes before yielding to the filesystem.
  if (apply && typeof next !== 'string') next = Uint8Array.from(next)
  const absolute = resolve(base, file)
  within(base, absolute)
  const root = await realpath(base)
  const path = resolve(root, relative(base, absolute))
  const dir = dirname(path)
  within(root, dir)
  if ((await realpath(dir)) !== dir)
    reject('file.link', ['arguments', 'file'], '링크를 통한 쓰기는 허용하지 않습니다.', { file })
  const lockPath = join(dir, '.' + basename(path) + '.everlight.lock')

  async function validateDestination() {
    const stat = await entryAt(path)
    if (stat && !stat.isFile())
      reject('file.link', ['arguments', 'file'], '일반 파일만 변경할 수 있습니다.', { file })
    if (!!stat !== (expected !== null))
      reject(
        'revision.conflict',
        ['context', 'expectedRevision'],
        '파일의 존재 여부가 변경되었습니다.',
        { file },
      )

    return stat
  }
  async function validateRevision() {
    if (expected !== null) {
      const current = revision(
        typeof next === 'string'
          ? await readFile(root, path, signal)
          : await readBytes(root, path, binarySize, signal),
      )
      if (current !== expected)
        reject('revision.conflict', ['context', 'expectedRevision'], '파일이 변경되었습니다.', {
          file,
          expected,
          current,
        })
    }
    checkCancelled(signal)
  }
  if (!apply) {
    if (await entryAt(lockPath)) busy(file)
    await validateDestination()
    return validateRevision()
  }
  const lock = await open(lockPath, 'wx', 0o600).catch((error) => {
    if (hasCode(error, 'EEXIST')) busy(file)
    throw error
  })
  const temp = join(dir, '.everlight-' + randomUUID() + '.tmp')
  let staged = false
  try {
    const stat = await validateDestination()
    const handle = await open(temp, 'wx', 0o600)
    staged = true
    try {
      await handle.writeFile(next, { signal })
      if (stat) await handle.chmod(stat.mode & 0o777)
      await handle.sync()
      await validateReadSet?.(handle)
    } finally {
      await handle.close()
    }

    await validateRevision()
    guard?.()
    checkCancelled(signal)
    if (expected !== null) {
      await rename(temp, path)
      staged = false
    } else {
      await link(temp, path).catch((error) => {
        if (hasCode(error, 'EEXIST'))
          reject('revision.conflict', ['context', 'expectedRevision'], '저장 대상이 이미 존재합니다.', {
            file,
          })
        throw error
      })
    }
  } finally {
    if (staged) await unlink(temp).catch(() => {})
    await lock.close().finally(() => unlink(lockPath))
  }
}
/** Watch the name across atomic renames. Coalesce wake-ups while a receiver is busy.
 * The cursor in the document, rather than OS notification counts, determines delivery. */
function subscribe(base: string, file: string) {
  const path = resolve(base, file)
  within(base, path)
  if (dirname(path) !== base) reject('file.scope', ['context', 'session'], '세션 경로를 확인하세요.')
  let dirty = false,
    closed = false,
    wake: (() => void) | undefined
  function change() {
    if (wake) {
      const notify = wake
      wake = undefined
      notify()
    } else dirty = true
  }
  watchFile(path, { interval: 50 }, change)
  return {
    async next() {
      if (dirty || closed) {
        dirty = false
        return
      }
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    },
    close() {
      if (closed) return
      closed = true
      unwatchFile(path, change)
      change()
    },
  }
}

/** Only a checkout's own index can promise that the entry files are local.
 * Derive candidates from the local manifest, never from an installed index. */
async function workspaceEntries(base: string, path: string) {
  try {
    const root = await realpath(base)
    if (join(root, 'dist/core/api.json') !== path) return []
    const dir = join(root, 'examples')
    const manifest = join(dir, 'catalog.json')
    if ((await realpath(manifest)) !== manifest) return []
    const { projects } = JSON.parse(await readText(manifest, 'utf8'))
    const available: string[] = []
    for (const { project, entries } of projects) {
      for (const { file } of entries) {
        const entry = resolve(root, dirname(project), file)
        within(dir, entry)
        if ((await realpath(entry).catch(() => undefined)) === entry && (await stat(entry)).isFile())
          available.push(relative(root, entry).split(sep).join('/'))
      }
    }
    return available
  } catch {
    // The published index stays readable even without a source checkout.
    return []
  }
}

/** Prefer the project. Once a file is selected, never mask damage by
 * falling back to a different version of the engine. */
async function readApiIndex(base: string): Promise<ApiIndexSource> {
  const attempts: ApiIndexSource['attempts'] = []
  for (const origin of ['project', 'cli'] as const) {
    const from = origin === 'project' ? join(base, 'package.json') : import.meta.url
    try {
      const path = await realpath(createRequire(from).resolve('everlight-engine/api.json'))
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readText(path))
      attempts.push({ origin, code: 'ok' })
      return {
        raw,
        origin,
        path,
        attempts,
        ...(origin === 'project' && { workspaceEntries: await workspaceEntries(base, path) }),
      }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'invalid'
      attempts.push({ origin, code })
      if (!['MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED', 'ENOENT'].includes(code))
        return { raw: '', origin, attempts }
    }
  }
  return { origin: 'cli', attempts }
}

export function localEnvironment(
  project = '.',
  options: Partial<
    Pick<
      Environment,
      | 'permissions'
      | 'stdin'
      | 'stdinBytes'
      | 'signal'
      | 'timeoutMs'
      | 'onEvent'
      | 'migrations'
      | 'trialPool'
    >
  > & { maxInputBytes?: number } = {},
): Environment {
  const base = resolve(project)
  const { maxInputBytes = size, ...host } = options
  if (!Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1)
    reject('input.limit', ['maxInputBytes'], '읽을 수 있는 최대 바이트 수는 양의 정수여야 합니다.')
  const writer =
    (apply: boolean, binary = false) =>
    async (file: string, expected: string | null, next: Content, guard?: () => void) => {
      try {
        if (binary ? !(next instanceof Uint8Array) : typeof next !== 'string')
          reject('file.content', ['arguments', 'file'], '저장할 데이터 형식을 확인하세요.', { file })
        await save(base, file, expected, next, apply, options.signal, guard)
      } catch (error) {
        if (error instanceof EngineFault) throw error
        checkCancelled(options.signal)
        throw new EngineFault(
          issue('file.write', {
            phase: 'effect',
            path: ['arguments', 'file'],
            context: { file },
            cause: asIssue(error, 'effect', 'file.io'),
          }),
        )
      }
    }
  return {
    project,
    permissions,
    trialPool: nodeWorkers,
    ...host,
    subscribeFile: (file) => subscribe(base, file),
    apiIndex: async () => (await readApiIndex(base)).raw,
    apiIndexSource: () => readApiIndex(base),
    async listFiles() {
      const entries = await readdir(base, { withFileTypes: true })
      return entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
    },
    async checkProject() {
      const dir = await stat(base).catch((error) =>
        reject(
          'context.project',
          ['context', 'project'],
          '프로젝트 경로를 열 수 없습니다.',
          { project },
          asIssue(error),
        ),
      )
      if (!dir.isDirectory())
        reject('context.project', ['context', 'project'], '프로젝트 디렉터리를 지정하세요.', { project })
    },
    read: (file) => readFile(base, file, options.signal, maxInputBytes),
    readBinary: (file) => readBytes(base, file, binarySize, options.signal),
    readChunks: (file, limit, signal) => readChunks(base, file, limit, signal),
    documents: {
      revision,
      snapshot: (file) => snapshot(base, file, options.signal, maxInputBytes),
      commitFrom: (file, reads, next, guard) =>
        publishRoot(base, file, reads, next, guard, options.signal),
      check: writer(false),
      commit: writer(true),
    },
    binaryFiles: {
      revision,
      check: writer(false, true),
      commit: writer(true, true),
    },
  }
}

// The process adapter has a single stdin consumer. Close the pipe on
// cancellation so a producer that never sends EOF cannot hold it open.
export async function* readStdinBytes(signal: AbortSignal): AsyncIterable<Uint8Array> {
  checkCancelled(signal)
  const stream = process.stdin
  if (stream.isTTY)
    reject('input.stdin', ['arguments', 'stdin'], '파이프 또는 리다이렉션으로 입력하세요.')
  const stop = () => stream.destroy()
  signal.addEventListener('abort', stop, { once: true })
  try {
    for await (const chunk of stream) yield chunk
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

export function readStdin(timeout: number, signal?: AbortSignal, limit = size): Promise<string> {
  checkCancelled(signal)
  const stream = process.stdin
  if (stream.isTTY)
    reject('input.stdin', ['arguments', 'stdin'], '파이프 또는 리다이렉션으로 입력하세요.')
  return new Promise((resolve, rejectInput) => {
    const chunks: Buffer[] = []
    let bytes = 0
    const timer = setTimeout(() => {
      cleanup()
      try {
        reject('input.timeout', ['arguments', 'stdin'], '입력 대기 시간이 지났습니다.', { timeout })
      } catch (error) {
        rejectInput(error)
      }
    }, timeout)
    function cancelled() {
      try {
        checkCancelled(signal)
      } catch (error) {
        onError(error)
      }
    }
    signal?.addEventListener('abort', cancelled, { once: true })
    function cleanup() {
      signal?.removeEventListener('abort', cancelled)
      clearTimeout(timer)
      stream.off('data', onData).off('error', onError).off('end', onEnd)
      stream.pause()
    }
    function onError(error: unknown) {
      cleanup()
      rejectInput(error)
    }
    function onData(chunk: Buffer) {
      try {
        checkSize((bytes += chunk.length), limit)
        chunks.push(chunk)
      } catch (error) {
        onError(error)
      }
    }
    function onEnd() {
      cleanup()
      try {
        resolve(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)))
      } catch (error) {
        rejectInput(error)
      }
    }
    stream.on('error', onError).on('end', onEnd).on('data', onData)
  })
}
