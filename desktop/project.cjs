const fs = process.versions.electron ? require('original-fs') : require('node:fs')
const {
  manifest,
  ProjectFault,
  fail,
  inspectRoot,
  resolveInside,
  list,
  readLibrary,
  publishLibrary,
  read,
  write,
  saveCopy,
  relink,
} = require('./project-io.cjs')

function problem(error) {
  if (error instanceof ProjectFault) return error.issue
  const [code, message] = {
    ENOENT: ['missing', '파일 또는 폴더를 찾을 수 없습니다.'],
    EACCES: ['permission', '파일 또는 폴더에 접근할 권한이 없습니다.'],
    EPERM: ['permission', '파일 또는 폴더에 접근할 권한이 없습니다.'],
    EROFS: ['readonly', '파일 시스템이 읽기 전용입니다.'],
    EEXIST: ['exists', '이미 존재하는 파일입니다. 다른 이름으로 사본을 저장하세요.'],
    ENOSPC: ['space', '디스크에 여유 공간이 없습니다.'],
    ELOOP: ['scope', '링크 경로는 열 수 없습니다.'],
  }[error?.code] ??
    {
      create: ['create', '임시 파일을 만들 수 없습니다. 폴더의 쓰기 권한을 확인하세요.'],
      write: ['write', '임시 파일에 쓰지 못했습니다. 원본을 유지합니다.'],
      sync: ['sync', '임시 파일을 디스크에 동기화하지 못했습니다. 원본을 유지합니다.'],
      check: ['check', '교체 전에 파일 상태를 확인할 수 없습니다. 다시 시도하세요.'],
      replace: ['replace', '원본을 교체하지 못했습니다. 파일을 사용하는 앱을 확인하세요.'],
    }[error?.stage] ?? ['io', '프로젝트 파일 작업을 완료하지 못했습니다. 다시 시도하세요.']
  return new ProjectFault(code, message).issue
}
function observe(root, notify) {
  return fs.watch(root, { recursive: true, persistent: false }, notify)
}
// Each instance belongs to exactly one trusted main frame. Frame reload,
// window disposal and session changes all revoke previous capabilities.
function createProjectHost({
  startup,
  select,
  copy,
  notify,
  profile,
  io = fs.promises,
  watch = observe,
}) {
  let active,
    candidate,
    closed = false,
    choosing = false
  let writes = Promise.resolve()
  function stop(project) {
    const watcher = project?.watcher
    if (!watcher) return
    project.watcher = undefined
    watcher.close()
  }
  function requireSession(id, allowCandidate = false) {
    if (!closed && typeof id === 'string') {
      if (active?.session === id) return active
      if (allowCandidate && candidate?.session === id) return candidate
    }
    fail('expired', '프로젝트 연결이 만료되었습니다. 다시 선택하세요.')
  }
  async function choose(restore = false, sample) {
    if (choosing) fail('busy', '폴더 선택이 진행 중입니다.')
    choosing = true
    try {
      const requested = restore && startup
      const saved = restore && !requested ? await profile?.load() : undefined
      if (restore && !requested && !saved) return null
      const folder = requested || (saved ? saved.root : await select(sample))
      if (!folder) fail('cancelled', '폴더 선택을 취소했습니다.')
      const next = await inspectRoot(io, folder)
      if (saved && (next.root !== saved.root || next.key !== saved.key))
        fail('moved', '이전 프로젝트의 폴더가 바뀌었습니다. 폴더를 다시 선택하세요.')
      const file = await read(io, next, manifest).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      if (closed) fail('expired', '닫힌 창입니다.')
      if (saved) {
        let id
        try {
          id = JSON.parse(file.text.replace(/^\uFEFF/, ''))?.id
        } catch {}
        if (!id || id !== saved.projectId)
          fail('manifest', '이전 프로젝트 설정을 확인할 수 없습니다. 폴더를 다시 선택하세요.')
        next.recent = { path: saved.state.path, documentId: saved.documentId }
      }
      next.manifest = file
      const library = await readLibrary(io, next).catch((error) => ({ error: problem(error) }))
      if (closed) fail('expired', '닫힌 창입니다.')
      candidate = next
      return {
        session: next.session,
        manifest: file?.text,
        ...(saved && { state: saved.state }),
        ...(library && { library }),
      }
    } finally {
      choosing = false
    }
  }
  async function activate(id) {
    const next = requireSession(id, true)
    if (next !== candidate || !next.manifest) fail('document', '검증할 프로젝트 설정이 필요합니다.')
    await writes
    const file = await read(io, next, manifest)
    if (file.hash !== next.manifest.hash) fail('changed', '프로젝트 설정이 바뀌었습니다. 다시 여세요.')
    const data = JSON.parse(file.text.replace(/^\uFEFF/, ''))
    const world = data?.entrypoints?.world
    next.projectId = data?.id
    if (!world || world === manifest || !next.documents.has(world))
      fail('document', '먼저 월드 진입점을 확인하세요.')
    requireSession(id, true)
    if (next !== candidate) fail('expired', '선택한 프로젝트가 만료되었습니다.')
    stop(active)
    active = next
    candidate = undefined
  }
  function subscribe(project) {
    if (project.watcher) return
    const { session } = project
    const watcher = watch(project.root, () => {
      if (project === active && watcher === project.watcher) notify({ kind: 'changed', session })
    })
    project.watcher = watcher
    watcher.on('error', (error) => {
      if (project !== active || watcher !== project.watcher) return
      stop(project)
      notify({ kind: 'error', session, error: problem(error) })
    })
  }
  async function execute(command) {
    if (closed) fail('expired', '닫힌 창입니다.')
    if (command?.kind === 'choose') return choose(false, command.sample)
    if (command?.kind === 'resume' && !active && !candidate) return choose(true)
    if (command?.kind === 'forget' && !active && !candidate && profile) return profile.clear()
    const id = command?.session
    if (command?.kind === 'activate') return activate(id)
    const canPreview = ['read', 'list', 'release'].includes(command?.kind)
    const project = requireSession(id, canPreview)
    switch (command.kind) {
      case 'release':
        if (project === candidate) candidate = undefined
        else {
          stop(active)
          active = undefined
        }
        return
      case 'list':
        return list(io, project)
      case 'remember':
        await writes
        return profile.remember(requireSession(id), command)
      case 'read':
        return read(io, project, command.path)
      case 'copy':
        return saveCopy(io, project, command, copy, () => requireSession(id))
      case 'relink':
        await writes
        return relink(io, requireSession(id), command, () => requireSession(id))
      case 'publish-library':
      case 'write': {
        const save = command.kind === 'publish-library' ? publishLibrary : write
        const job = writes.then(() => save(io, requireSession(id), command, () => requireSession(id)))
        writes = job.catch(() => {})
        return job
      }
      case 'watch':
        await resolveInside(io, project)
        return subscribe(requireSession(id))
      case 'unwatch':
        return stop(project)
      default:
        fail('command', '지원하지 않는 작업입니다.')
    }
  }
  return {
    async run(command) {
      try {
        const value = await execute(command)
        if (command?.kind === 'list' || command?.kind === 'read') requireSession(command.session, true)
        return { ok: true, value }
      } catch (error) {
        return { ok: false, error: problem(error) }
      }
    },
    dispose() {
      closed = true
      stop(active)
      active = candidate = undefined
    },
  }
}
module.exports = { createProjectHost }
