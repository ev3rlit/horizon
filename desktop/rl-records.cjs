// Read-only capabilities shared by the desktop picker and the local run manager.
const { open, lstat, realpath, readdir } = require('node:fs/promises')
const { constants } = require('node:fs')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')

const folders = new Set([
  'spec',
  'run',
  'run/before',
  'run/after',
  'editor',
  'comparison',
  'check-before',
  'check-after',
])
const allowed =
  /^(?:(?:inputs|training|completed|interrupted|failed|probes)\.json|(?:pair|finals|probes\.json|comparison\/auto)\.ndjson|(?:comparison\/scores|spec\/(?:space|spec))\.json|(?:run|check-before|check-after)\/records\.ndjson(?:\.attempts\.ndjson)?|check-(?:before|after)\/evaluation\.json|run\/(?:train|transitions)\.json|run\/(?:before|after)\/(?:bundle\.id|model\.zip|(?:hashes|normalization|probes|space|spec|training)\.json)|editor\/(?:(?:manifest|end|timing|trainer-end)\.json|(?:hosts|trainer)\.ndjson))$/
async function catalog(path) {
  const root = await realpath(path)
  const files = new Map()
  let total = 0
  async function scan(dir) {
    for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
      const name = dir ? dir + '/' + item.name : item.name
      if (!folders.has(name) && !allowed.test(name)) continue
      if (item.isSymbolicLink()) throw Error('링크는 열 수 없습니다.')
      if (folders.has(name)) {
        if (!item.isDirectory()) throw Error('기록 폴더가 올바르지 않습니다.')
        await scan(name)
        continue
      }
      const full = join(root, name)
      const st = await lstat(full)
      const max = /\.(ndjson|zip)$/.test(name) ? 256 : 16
      total += st.size
      if (
        !st.isFile() ||
        st.nlink !== 1 ||
        st.size > max * 1024 ** 2 ||
        total > 1024 ** 3 ||
        files.size >= 256 ||
        (await realpath(full)) !== full
      )
        throw Error('기록 파일 형식 또는 크기를 확인하세요.')
      files.set(name, { full, st })
    }
  }
  await scan('')
  return files
}
async function readRange(file, start, length) {
  if (
    !file ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(length) ||
    start < 0 ||
    length < 1 ||
    length > 65536 ||
    start + length > file.st.size
  )
    throw Error('잘못된 읽기 범위입니다.')
  const { full, st } = file
  if ((await realpath(full)) !== full) throw Error('기록 경로가 변경됐습니다.')
  const handle = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const now = await handle.stat()
    if (
      now.ino !== st.ino ||
      now.dev !== st.dev ||
      now.size !== st.size ||
      now.mtimeMs !== st.mtimeMs ||
      now.nlink !== 1
    )
      throw Error('기록이 변경됐습니다.')
    const bytes = Buffer.alloc(length)
    if ((await handle.read(bytes, 0, length, start)).bytesRead !== length)
      throw Error('기록이 잘렸습니다.')
    return bytes
  } finally {
    await handle.close()
  }
}
function picker(select) {
  // A picker belongs to one trusted window. Separate imports may finish out of order.
  const selections = new Map()
  let generation = 0
  const clear = () => {
    generation++
    selections.clear()
  }
  async function run({ kind, id, name, start, length }) {
    if (kind === 'open') {
      const token = generation
      const root = await select()
      if (!root) return
      const files = await catalog(root)
      if (token !== generation) throw Error('만료된 선택입니다.')
      const handle = randomUUID()
      selections.set(handle, files)
      return { id: handle, files: Array.from(files, ([name, f]) => ({ name, size: f.st.size })) }
    }
    const files = selections.get(id)
    if (!files) throw Error('만료된 기록입니다.')
    if (kind === 'close') {
      selections.delete(id)
      return
    }
    if (kind === 'readRange') {
      const bytes = await readRange(files.get(name), start, length)
      if (selections.get(id) !== files) throw Error('만료된 기록입니다.')
      return bytes
    }
    throw Error('지원하지 않는 읽기 요청입니다.')
  }
  return { run, clear }
}
module.exports = { picker, catalog, readRange }
