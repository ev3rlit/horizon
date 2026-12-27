const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { constants } = require('node:fs')
const { parseDocument, visit, isAlias } = require('yaml')
const { replaceFile } = require('./files.cjs')

const manifest = 'everlight.project.json'
const libraryName = 'everlight.authoring.json'
const limit = 4 * 1024 * 1024
const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const identity = (stat) => [stat.dev, stat.ino, stat.birthtimeNs].join(':')
const excluded = (name) =>
  ['.git', '.everlight', 'node_modules'].includes(name) || /^\.everlight-.*\.tmp$/.test(name)
const declaration = (file) => /\.(json|ya?ml)$/i.test(file)
class ProjectFault extends Error {
  constructor(code, message, location = []) {
    super(message)
    this.issue = {
      kind: code === 'cancelled' ? 'cancelled' : 'failure',
      phase: 'effect',
      code: 'project.' + code,
      message,
      path: location,
      context: {},
    }
  }
}
function fail(...args) {
  throw new ProjectFault(...args)
}
function refuseScope() {
  fail('scope', '프로젝트 내부의 일반 경로만 열 수 있습니다.', ['path'])
}
function checkPath(file) {
  if (
    typeof file !== 'string' ||
    file.length > 4096 ||
    /[\\:\x00-\x1f\x7f]/.test(file) ||
    file.split('/').some((p) => !p || p === '..' || p === '.' || excluded(p)) ||
    path.isAbsolute(file) ||
    path.win32.isAbsolute(file)
  )
    refuseScope()
}
async function inspectRoot(io, selected) {
  const root = await io.realpath(selected)
  const stat = await io.lstat(root, { bigint: true })
  if (!stat.isDirectory()) refuseScope()
  await io.access(root, constants.R_OK | constants.X_OK)
  return { root, key: identity(stat), session: randomUUID(), documents: new Map() }
}
// Reject links in every component, not just at the leaf. Also pin the
// selected directory identity in case a different tree replaces it.
async function resolveInside(io, project, file) {
  const { root, key } = project
  if (file !== undefined) checkPath(file)
  const base = await io.lstat(root, { bigint: true })
  if (!base.isDirectory() || identity(base) !== key || (await io.realpath(root)) !== root) refuseScope()
  let target = root
  for (const name of file?.split('/') ?? []) {
    target = path.join(target, name)
    if ((await io.lstat(target)).isSymbolicLink()) refuseScope()
  }
  if (file !== undefined && (await io.realpath(target)) !== target) refuseScope()
  return target
}

async function listFolder(io, project, parent) {
  const entries = []
  const folder = await resolveInside(io, project, parent)
  for (const item of await io.readdir(folder, { withFileTypes: true })) {
    if (excluded(item.name) || item.isSymbolicLink() || /[\\:\x00-\x1f\x7f]/.test(item.name)) continue
    if (!parent && item.name === libraryName) continue
    const relative = parent ? parent + '/' + item.name : item.name
    if (item.isDirectory()) {
      entries.push({ kind: 'folder', path: relative })
    } else if (item.isFile()) {
      const entry = { kind: 'file', path: relative }
      if (declaration(item.name)) {
        const stat = await io.lstat(path.join(folder, item.name), { bigint: true })
        if (!stat.isFile()) continue
        if (stat.nlink === 1n) entry.identity = identity(stat)
        entry.readOnly = (stat.mode & 0o222n) === 0n || stat.nlink !== 1n
      }
      entries.push(entry)
    }
  }
  return entries
}
async function list(io, project) {
  const entries = []
  const folders = [undefined]
  while (folders.length) {
    const parent = folders.pop()
    try {
      const children = await listFolder(io, project, parent?.path)
      for (const child of children) {
        entries.push(child)
        if (child.kind === 'folder') folders.push(child)
      }
    } catch (error) {
      // A partial listing cannot prove that a folder is empty or a file was removed.
      // Refuse the whole operation for the root and for any scope or identity failure.
      if (!parent || !['EACCES', 'EPERM'].includes(error.code)) throw error
      parent.denied = true
    }
  }
  return entries
}

async function snapshot(io, project, file) {
  const target = await resolveInside(io, project, file)
  if (!declaration(file)) fail('format', 'JSON 또는 YAML 파일을 선택하세요.', ['path'])
  const handle = await io.open(target, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile()) refuseScope()
    if (stat.size > limit) fail('limit', '4 MiB 이하의 선언을 선택하세요.')
    const buffer = Buffer.alloc(Number(stat.size) + 1)
    let size = 0
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size)
      if (!bytesRead) break
      size += bytesRead
    }
    const current = await io.lstat(await resolveInside(io, project, file), { bigint: true })
    if (
      identity(current) !== identity(stat) ||
      BigInt(size) !== stat.size ||
      current.mtimeNs !== stat.mtimeNs
    )
      fail('changed', '읽는 동안 파일이 변경되었습니다. 다시 시도하세요.')
    let text
    const bytes = buffer.subarray(0, size)
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      fail('encoding', 'UTF-8로 저장한 선언이 필요합니다.')
    }
    return {
      target,
      stat,
      value: {
        path: file,
        text,
        hash: hash(bytes),
        identity: identity(stat),
        readOnly: (stat.mode & 0o222n) === 0n || stat.nlink !== 1n,
      },
    }
  } finally {
    await handle.close()
  }
}
async function read(io, project, file) {
  const { value } = await snapshot(io, project, file)
  const recent = project.recent?.path === file ? project.recent.documentId : undefined
  const documentId = project.documents.get(file)?.documentId ?? recent ?? 'doc-' + randomUUID()
  if (recent) project.recent = undefined
  project.documents.set(file, { documentId, identity: value.identity })
  return { ...value, documentId }
}
// Relink a handle after an external move. There is no file move operation
// exposed to the renderer. Equal contents and filenames are insufficient.
async function relink(io, project, command, active) {
  const { documentId, from, path: file } = command
  const prior = project.documents.get(from)
  const invalid = () => fail('identity', '이동한 파일의 동일성을 확인할 수 없습니다. 다시 열어 주세요.')
  if (
    !prior ||
    prior.documentId !== documentId ||
    prior.identity !== command.identity ||
    from === manifest ||
    file === manifest ||
    /\.json$/i.test(from) !== /\.json$/i.test(file)
  )
    invalid()
  const { value, stat } = await snapshot(io, project, file)
  if (stat.nlink !== 1n || !stat.ino || value.identity !== prior.identity) invalid()
  try {
    await resolveInside(io, project, from)
    invalid()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  active()
  if (prior !== project.documents.get(from)) invalid()
  project.documents.delete(from)
  project.documents.set(file, prior)
  return { ...value, documentId }
}
function hasAnnotations(doc) {
  if (doc.comment != null || doc.commentBefore != null || doc.directives.yaml.explicit) return true
  let annotated = false
  visit(doc, (_key, node) => {
    if (
      node?.comment != null ||
      node?.commentBefore != null ||
      node?.anchor ||
      node?.tag ||
      isAlias(node)
    ) {
      annotated = true
      return visit.BREAK
    }
  })
  return annotated
}
function world(text, file, original = false) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > limit)
    fail('limit', '4 MiB 이하의 월드만 저장할 수 있습니다.')
  let data, lossy
  try {
    if (/\.json$/i.test(file)) data = JSON.parse(text.replace(/^\uFEFF/, ''))
    else {
      const doc = parseDocument(text, { schema: 'core', uniqueKeys: true, stringKeys: true })
      if (original) lossy = hasAnnotations(doc)
      if (!doc.errors.length && !doc.warnings.length) data = doc.toJS({ maxAliasCount: 0 })
    }
  } catch {}
  if (lossy)
    fail('lossy', 'YAML 주석, 태그, 앵커 또는 지시문을 보존할 수 없습니다. 사본으로 저장하세요.')
  if (
    data?.version !== 1 ||
    typeof data.name !== 'string' ||
    !Array.isArray(data.architecture?.features)
  )
    fail('format', '월드 선언만 원래 형식으로 저장할 수 있습니다.')
}
async function write(io, project, request, active) {
  const { path: file, documentId, revision, text } = request
  await resolveInside(io, project, file)
  if (
    file === manifest ||
    file === libraryName ||
    typeof documentId !== 'string' ||
    project.documents.get(file)?.documentId !== documentId ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    fail('document', '열어 둔 문서의 저장 요청만 허용합니다.')
  world(text, file)
  const check = async () => {
    const current = await snapshot(io, project, file)
    if (current.value.hash !== request.hash || current.value.identity !== request.identity)
      fail('conflict', '디스크에서 파일이 변경되었습니다. 내용을 비교하세요.')
    if (current.value.readOnly) fail('readonly', '파일이 읽기 전용입니다.')
    await io.access(current.target, constants.W_OK)
    active()
    return current
  }
  const { target, stat, value } = await check()
  world(value.text, file, true)
  const stored = await replaceFile(target, text, { mode: Number(stat.mode) }, check, io)
  project.documents.set(file, { documentId, identity: identity(stored) })
  return { documentId, revision, path: file, hash: hash(text), identity: identity(stored) }
}
async function saveCopy(io, project, command, select, active) {
  const { path: file, documentId, text } = command
  if (!documentId || project.documents.get(file)?.documentId !== documentId || file === manifest)
    fail('document', '현재 월드의 사본만 저장할 수 있습니다.')
  world(text, file)
  const ext = path.extname(file)
  const name = path.basename(file, ext) + '.copy' + ext
  const target = await select(name, ext.slice(1))
  if (!target) fail('cancelled', '사본 저장을 취소했습니다.')
  if (path.extname(target).toLowerCase() !== ext.toLowerCase())
    fail('format', ext + ' 확장자를 사용하세요.')
  active()
  // Only the system dialog can choose a destination. Never replace an
  // existing file, including an alias of the conflicted original.
  const handle = await io.open(target, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch (error) {
    await io.rm(target, { force: true }).catch(() => {})
    throw error
  }
  return path.basename(target)
}
// The renderer never names the destination. A library contains plain
// declarations and logical document keys, never file-system capabilities.
async function readLibrary(io, project) {
  await resolveInside(io, project)
  try {
    return (await snapshot(io, project, libraryName)).value
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await resolveInside(io, project)
    return null
  }
}
function libraryDocument(text, projectId) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > limit)
    fail('limit', '패널 파일은 4 MiB 이하여야 합니다.')
  let value
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {}
  const kit = value?.library
  if (
    value?.kind !== 'everlight.authoring' ||
    ![1, 2].includes(value.version) ||
    value.project !== projectId ||
    !Array.isArray(value.documents) ||
    kit?.kind !== 'everlight.library' ||
    kit.version !== value.version ||
    Object.keys(kit).some(
      (key) =>
        !['kind', 'version', 'panels', 'boundPanels', 'canvases', 'requires', 'inputs'].includes(key),
    ) ||
    (kit.version === 1
      ? Object.hasOwn(kit, 'boundPanels')
      : !Array.isArray(kit.boundPanels) ||
        !kit.boundPanels.length ||
        !kit.boundPanels.every(
          (panel) =>
            panel?.kind === 'everlight.panel' &&
            panel.schema === 1 &&
            typeof panel.id === 'string' &&
            Number.isSafeInteger(panel.version) &&
            panel.version > 0 &&
            typeof panel.title === 'string' &&
            Array.isArray(panel.size) &&
            panel.plan?.reads &&
            panel.bundle?.catalog &&
            Object.keys(panel).every((k) =>
              ['kind', 'schema', 'id', 'version', 'title', 'size', 'plan', 'bundle'].includes(k),
            ),
        )) ||
    !Array.isArray(kit.panels) ||
    kit.panels.length + (kit.boundPanels?.length ?? 0) > 256 ||
    !Array.isArray(kit.canvases) ||
    !kit.panels.every(
      (p) =>
        p?.renderer === 'controls' &&
        (p.base === 'inspector' ||
          (p.base === 'viewport' &&
            ['viewport', 'play'].includes(p.adapter?.id) &&
            p.adapter.version === 1)),
    ) ||
    !kit.canvases.every((c) => c?.kind === 'everlight.canvas') ||
    Object.keys(value).some((k) => !['kind', 'version', 'project', 'documents', 'library'].includes(k))
  )
    fail('library', '이 프로젝트의 패널과 캔버스 선언을 확인하세요.')
  for (const doc of value.documents) checkPath(doc?.world)
}
async function publishLibrary(io, project, cmd, active) {
  const { documentId, text, expected } = cmd
  if (
    Object.keys(cmd).some((k) => !['kind', 'session', 'documentId', 'text', 'expected'].includes(k)) ||
    typeof documentId !== 'string' ||
    ![...project.documents.entries()].some(
      ([key, d]) => key !== manifest && key !== libraryName && d.documentId === documentId,
    )
  )
    fail('document', '열어 둔 프로젝트의 패널 파일만 저장할 수 있습니다.')
  libraryDocument(text, project.projectId)
  const check = async () => {
    const config = await snapshot(io, project, manifest)
    if (
      config.value.hash !== project.manifest.hash ||
      config.value.identity !== project.manifest.identity
    )
      fail('changed', '프로젝트 설정이 변경되었습니다. 폴더를 다시 선택하세요.')
    const current = await readLibrary(io, project)
    if (
      current
        ? current.hash !== expected?.hash || current.identity !== expected?.identity
        : expected !== null
    )
      fail('conflict', '다른 곳에서 패널 파일을 변경했습니다. 폴더를 다시 열어 변경 내용을 확인하세요.')
    let old
    if (current) {
      if (current.readOnly) fail('readonly', '패널 파일이 읽기 전용입니다. 쓰기 권한을 확인하세요.')
      libraryDocument(current.text, project.projectId)
      const target = await resolveInside(io, project, libraryName)
      await io.access(target, constants.W_OK)
      old = await io.lstat(target, { bigint: true })
      if (identity(old) !== current.identity || old.nlink !== 1n || !old.isFile()) refuseScope()
    }
    const root = await resolveInside(io, project)
    if (((await io.lstat(root, { bigint: true })).mode & 0o222n) === 0n)
      fail('readonly', '프로젝트 폴더가 읽기 전용입니다.')
    await io.access(root, constants.W_OK | constants.X_OK)
    active()
    return old
  }
  const old = await check()
  const stored = await replaceFile(
    path.join(project.root, libraryName),
    text,
    old && { mode: Number(old.mode) },
    check,
    io,
    !old,
  )
  return { hash: hash(text), identity: identity(stored) }
}

module.exports = {
  readLibrary,
  publishLibrary,
  checkPath,
  relink,
  manifest,
  ProjectFault,
  fail,
  inspectRoot,
  resolveInside,
  list,
  read,
  write,
  saveCopy,
}
