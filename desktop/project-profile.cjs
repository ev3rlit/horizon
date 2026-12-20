const fs = process.versions.electron ? require('original-fs') : require('node:fs')
const path = require('node:path')
const { fail, checkPath } = require('./project-io.cjs')
const { replaceFile } = require('./files.cjs')
const profileName = 'everlight-editor-v1.json'
const header = { kind: 'everlight.editor.profile', version: 1 }
const limit = 2 * 1024 * 1024
const corrupt = () =>
  fail('profile', '개인 설정을 읽을 수 없습니다. 폴더를 다시 선택하거나 기본 배치로 시작하세요.')
function stateOf(data) {
  if (!data || typeof data.path !== 'string') corrupt()
  checkPath(data.path)
  const { path, layout, explorer, activeTab, selections } = data
  return { path, layout, explorer, activeTab, selections }
}
// Only main chooses the profile location, root and directory identity.
// The project folder never receives a copy of these private fields.
function createProfile(directory, io = fs.promises) {
  const file = path.join(directory, profileName)
  async function status() {
    const stat = await io.lstat(file, { bigint: true }).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (stat && (!stat.isFile() || stat.nlink !== 1n)) corrupt()
    return stat
  }
  async function load() {
    const stat = await status()
    if (!stat) return null
    if (stat.size > limit) corrupt()
    const handle = await io.open(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    )
    let data
    try {
      const actual = await handle.stat({ bigint: true })
      if (actual.ino !== stat.ino || actual.dev !== stat.dev || actual.size !== stat.size) corrupt()
      const bytes = Buffer.alloc(Number(stat.size) + 1)
      let length = 0
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length)
        if (!bytesRead) break
        length += bytesRead
      }
      if (length !== Number(stat.size)) corrupt()
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
    } catch {
      corrupt()
    } finally {
      await handle.close()
    }
    if (data?.kind !== header.kind || data.version !== header.version) corrupt()
    if (data.root === null) return null
    if (
      typeof data.root !== 'string' ||
      !path.isAbsolute(data.root) ||
      data.root.includes('\0') ||
      typeof data.key !== 'string' ||
      !/^\d+:\d+:-?\d+$/.test(data.key) ||
      typeof data.projectId !== 'string' ||
      typeof data.documentId !== 'string' ||
      !/^doc-[a-f0-9-]{36}$/.test(data.documentId)
    )
      corrupt()
    return { ...data, state: stateOf(data.state) }
  }
  async function publish(data) {
    const text = JSON.stringify({ ...header, ...data }) + '\n'
    if (Buffer.byteLength(text) > limit)
      fail('profileSize', '개인 배치가 2 MiB를 넘습니다. 배치를 별도로 저장하세요.')
    const old = await status()
    await replaceFile(
      file,
      text,
      { mode: 0o600 },
      async () => {
        const next = await status()
        if (old?.dev !== next?.dev || old?.ino !== next?.ino || old?.mtimeNs !== next?.mtimeNs)
          fail('profileChanged', '다른 창에서 복원 설정을 변경했습니다. 다시 시도하세요.')
      },
      io,
    )
  }
  async function remember(project, command) {
    const state = stateOf(command.state)
    const { documentId } = command
    if (
      !documentId ||
      project.documents.get(state.path)?.documentId !== documentId ||
      state.path === 'everlight.project.json'
    )
      fail('document', '열어 둔 문서의 배치만 기억할 수 있습니다.')
    const { root, key, projectId } = project
    await publish({ root, key, projectId, documentId, state })
  }
  return { load, remember, clear: () => publish({ root: null }) }
}
module.exports = { createProfile, profileName }
