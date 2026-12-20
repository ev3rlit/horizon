const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { constants } = require('node:fs')

const limit = 1024 * 1024
async function readWorld(file) {
  if (!file || path.extname(file).toLowerCase() !== '.json') throw new Error('JSON 파일을 선택하세요.')
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > limit) throw new Error('1 MiB 이하의 일반 JSON 파일이 필요합니다.')
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(limit + 1)
    let bytesRead = 0
    while (bytesRead <= limit) {
      const part = await handle.read(buffer, bytesRead, buffer.length - bytesRead)
      if (!part.bytesRead) break
      bytesRead += part.bytesRead
    }
    if (bytesRead > limit) throw new Error('월드 문서는 1 MiB 이하여야 합니다.')
    try {
      return {
        name: path.basename(file),
        text: new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead)),
      }
    } catch (cause) {
      throw new Error('월드 문서를 UTF-8로 저장하세요.', { cause })
    }
  } finally {
    await handle.close()
  }
}
// The renderer performs schema validation. The main process independently
// checks the dialog payload and accepts no paths from the renderer.
function checkExport(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > limit)
    throw new Error('월드 문서는 1 MiB 이하여야 합니다.')
  const data = JSON.parse(source)
  if (!data || data.version !== 1 || typeof data.name !== 'string') throw new Error('월드 형식 오류')
}
async function saveWorld(file, source) {
  if (path.extname(file).toLowerCase() !== '.json') throw new Error('확장자는 .json이어야 합니다.')
  checkExport(source)
  const existing = await fs.lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing) {
    if (!existing.isFile()) throw new Error('일반 파일에만 저장할 수 있습니다.')
    await fs.access(file, constants.W_OK)
  }
  await replaceFile(file, source, existing)
}
async function replaceFile(file, source, existing, beforePublish, io = fs, exclusive = false) {
  // A sibling temporary file keeps rename on the target volume. Only
  // publish a complete, flushed document. Keep the old copy on failure.
  const temp = path.join(path.dirname(file), '.everlight-' + randomUUID() + '.tmp')
  let handle, identity
  let stage = 'create'
  try {
    handle = await io.open(temp, 'wx', 0o600)
    try {
      stage = 'write'
      await handle.writeFile(source, 'utf8')
      if (existing && process.platform !== 'win32') await handle.chmod(existing.mode & 0o777)
      stage = 'sync'
      await handle.sync()
      if (beforePublish) identity = await handle.stat({ bigint: true })
    } finally {
      await handle.close()
    }
    stage = 'check'
    if (beforePublish) {
      const actual = await io.lstat(temp, { bigint: true })
      if (
        !actual.isFile() ||
        actual.nlink !== 1n ||
        actual.dev !== identity.dev ||
        actual.ino !== identity.ino ||
        actual.mtimeNs !== identity.mtimeNs
      )
        throw new Error('임시 파일이 변경되었습니다.')
      await beforePublish()
    }
    stage = 'replace'
    if (exclusive) {
      // Publishing a previously absent library must fail if another window
      // created the destination after the last identity check.
      await io.link(temp, file)
      await io.unlink(temp)
    } else await io.rename(temp, file)
    return identity
  } catch (error) {
    if (handle) await io.rm(temp, { force: true }).catch(() => {})
    if (beforePublish && error instanceof Error) error.stage = stage
    throw error
  }
}
module.exports = { readWorld, checkExport, saveWorld, replaceFile }
