import type { Report } from '../records/types'

type Folder = { id: string; files: { name: string; size: number }[] }
type Files = [string, Blob][]
export type Bridge = {
  run: (command: object) => Promise<unknown>
  subscribe: (listener: (data: unknown) => void) => () => void
}
export const bridge = (globalThis as { everlightRL?: Bridge }).everlightRL
export const isDesktop = !!bridge

function inspect(
  files: Files,
  sourceRef: string,
  replay: boolean,
  signal: AbortSignal,
): Promise<Report> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' })
    function release() {
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      release()
      reject(new Error('기록 열기를 취소했습니다.'))
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = () => {
      release()
      reject(Error('기록 검사기를 열 수 없습니다.'))
    }
    worker.onmessage = ({ data }) => {
      release()
      if (data.error) reject(Error(data.error))
      else resolve(data.report)
    }
    try {
      worker.postMessage({ files, sourceRef, replay })
    } catch (err) {
      release()
      reject(err)
    }
  })
}

// Only the owner of this import can replace the byte snapshot used for verification.
export function createImport(transport = bridge) {
  let active: AbortController | undefined
  let last: { files: Files; sourceRef: string } | undefined

  function closeImport() {
    globalThis.removeEventListener?.('pagehide', closeImport)
    active?.abort()
    active = undefined
    last = undefined
  }
  async function load<T>(read: (signal: AbortSignal) => Promise<T>) {
    active?.abort()
    const current = (active = new AbortController())
    globalThis.addEventListener?.('pagehide', closeImport)
    try {
      const value = await read(current.signal)
      current.signal.throwIfAborted()
      return value
    } finally {
      if (active === current) {
        active = undefined
        globalThis.removeEventListener?.('pagehide', closeImport)
      }
    }
  }
  async function open(files: Files, signal: AbortSignal) {
    const sourceRef = crypto.randomUUID()
    const report = await inspect(files, sourceRef, false, signal)
    signal.throwIfAborted()
    last = { files, sourceRef }
    return report
  }
  function verifyOffline() {
    return load((signal) => {
      if (!last) throw Error('기록을 먼저 여세요.')
      return inspect(last.files, last.sourceRef, true, signal)
    })
  }
  function openFiles(files: FileList | File[]) {
    return load((signal) => {
      let root: string | undefined
      const entries = Array.from(files, (file): [string, Blob] => {
        const path = file.webkitRelativePath || file.name
        const parts = path.split('/')
        if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('\\')))
          throw Error('잘못된 파일 경로입니다.')
        if (file.webkitRelativePath) {
          if (root && root !== parts[0]) throw Error('한 실행 폴더만 선택하세요.')
          root = parts.shift()
        }
        return [parts.join('/'), file]
      })
      return open(entries, signal)
    })
  }
  function openDesktop() {
    return load(async (signal) => {
      if (!transport) return
      const folder = (await transport.run({ kind: 'open' })) as Folder | undefined
      if (!folder) return
      const files: Files = []
      try {
        signal.throwIfAborted()
        for (const { name, size } of folder.files) {
          const chunks: BlobPart[] = []
          for (let start = 0; start < size; start += 65536) {
            chunks.push(
              (await transport.run({
                kind: 'readRange',
                id: folder.id,
                name,
                start,
                length: Math.min(size - start, 65536),
              })) as BlobPart,
            )
            signal.throwIfAborted()
          }
          files.push([name, new Blob(chunks)])
        }
      } finally {
        await transport.run({ kind: 'close', id: folder.id })
      }
      return open(files, signal)
    })
  }
  return { openFiles, openDesktop, verifyOffline, closeImport }
}
