import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { reject, type Environment, type Permission } from './protocol.js'

const size = 4 * 1024 * 1024
const permissions: readonly Permission[] = ['read', 'filesystem', 'execute', 'preview', 'edit']
function checkSize(bytes: number) {
  if (bytes > size)
    reject('input.limit', ['arguments', 'file'], '입력은 4 MiB 이내여야 합니다.', { limit: size })
}
function within(root: string, file: string) {
  const path = relative(root, file)
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep))
    reject('file.scope', ['arguments', 'file'], '프로젝트 밖의 경로입니다.', { file })
}
export function localEnvironment(
  project = '.',
  options: Partial<Pick<Environment, 'permissions' | 'stdin' | 'signal'>> = {},
): Environment {
  const base = resolve(project)
  return {
    project,
    permissions,
    ...options,
    async read(file) {
      const path = resolve(base, file)
      within(base, path)
      const resolved = await realpath(path)
      within(await realpath(base), resolved)
      const handle = await open(
        resolved,
        constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
      )
      try {
        const stat = await handle.stat()
        if (!stat.isFile())
          reject('input.file', ['arguments', 'file'], '일반 파일을 지정하세요.', { file })
        checkSize(stat.size)
        const data = await handle.readFile({ signal: options.signal })
        checkSize(data.length)
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
      } finally {
        await handle.close()
      }
    },
  }
}

export function readStdin(stream: NodeJS.ReadStream, timeout: number): Promise<string> {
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
    function cleanup() {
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
        checkSize((bytes += chunk.length))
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
