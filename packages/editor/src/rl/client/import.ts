import type { Report } from '../records/types'

type Folder = { id: string; files: { name: string; size: number }[] }
type Bridge = {
  run: (command: object) => Promise<unknown>
  subscribe: (listener: (data: unknown) => void) => () => void
}
export const bridge = (window as Window & { everlightRL?: Bridge }).everlightRL
export const isDesktop = !!bridge
let cancel: (() => void) | undefined
let last: { files: [string, Blob][]; sourceRef: string } | undefined
export function closeImport() {
  cancel?.()
  last = undefined
}
export async function verifyOffline() {
  if (!last) throw Error('기록을 먼저 여세요.')
  return inspect(last.files, last.sourceRef, true)
}
function inspect(
  files: [string, Blob][],
  sourceRef = String(crypto.randomUUID()),
  replay = false,
): Promise<Report> {
  cancel?.()
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' })
    function release() {
      worker.terminate()
      window.removeEventListener('pagehide', abort)
      if (cancel === abort) cancel = undefined
    }
    function abort() {
      release()
      reject(new Error('기록 열기를 취소했습니다.'))
    }
    cancel = abort
    window.addEventListener('pagehide', abort)
    worker.onerror = () => {
      release()
      reject(Error('기록 검사기를 열 수 없습니다.'))
    }
    worker.onmessage = ({ data }) => {
      release()
      if (data.error) reject(Error(data.error))
      else {
        last = { files, sourceRef }
        resolve(data.report)
      }
    }
    worker.postMessage({ files, sourceRef, replay })
  })
}
export async function openFiles(files: FileList | File[]): Promise<Report> {
  let root: string | undefined
  return inspect(
    Array.from(files, (file) => {
      const path = file.webkitRelativePath || file.name
      const parts = path.split('/')
      if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('\\')))
        throw Error('잘못된 파일 경로입니다.')
      if (file.webkitRelativePath) {
        if (root && root !== parts[0]) throw Error('한 실행 폴더만 선택하세요.')
        root = parts.shift()
      }
      return [parts.join('/'), file]
    }),
  )
}
export async function openDesktop(): Promise<Report | undefined> {
  if (!bridge) return
  const folder = (await bridge.run({ kind: 'open' })) as Folder | undefined
  if (!folder) return
  const files: [string, Blob][] = []
  try {
    for (const { name, size } of folder.files) {
      const chunks: BlobPart[] = []
      for (let start = 0; start < size; start += 65536)
        chunks.push(
          (await bridge.run({
            kind: 'readRange',
            id: folder.id,
            name,
            start,
            length: Math.min(size - start, 65536),
          })) as BlobPart,
        )
      files.push([name, new Blob(chunks)])
    }
  } finally {
    await bridge.run({ kind: 'close', id: folder.id })
  }
  return inspect(files)
}
