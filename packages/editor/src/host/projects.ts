import { asIssue, EngineFault, issue, type EngineIssue } from '../../../engine/src/result'
import { sameData } from '../../../engine/src/declarations'
import type { World } from '../../../engine/src/world'
import type { Editor } from '../model/editor'
import { checkpoint } from '../model/changes'
import { encodeWorld, planSave } from '../model/storage'
import { pendingPlan } from '../model/pending'
import { capture, starter, resumeDesk, missingPins, type Restored } from '../model/personal'
import { inspectDisk, invalid, locate, missing, type Conflict, type External } from '../model/reconcile'
import { reject, type DocumentState } from '../model/edit'
import { checkProject, openWorld, type Manifest } from '../model/project'
import { initialExplorer, parents, type ExplorerState } from '../model/explorer'
import {
  projectText,
  parseProject,
  forDocument,
  withPublished,
  type Collection,
} from '../panels/library'
import { validateNotes } from '../model/package'
import {
  request,
  type FileEntry,
  type ProjectHost,
  type Snapshot,
  type LibraryStamp,
} from './project-host'

export type Folder = {
  game?: import('./presentation').GameSource
  session: string
  manifest: Manifest
  entries: FileEntry[]
  explorer: ExplorerState
  library?: Collection
  stamp?: LibraryStamp
  libraryIssue?: EngineIssue
  libraryReadOnly?: boolean
}
export type Staged = { editor: Editor; publish: () => void; dispose: () => void }
type Stage = (
  input: ReturnType<typeof openWorld>,
  path?: string,
  restored?: Restored,
  projectId?: string,
  game?: import('./presentation').GameSource,
) => Promise<Staged>
type Prompt = { target: string; resolve: (allow: boolean) => void; closing: boolean }

export class Projects {
  folder?: Folder
  file?: Snapshot
  error?: EngineIssue
  recovery?: { code: string; message: string }
  profileFailure?: { error: EngineIssue; resolve: (skip: boolean) => void }
  retryPath?: string
  focusPath?: string
  opening = false
  savedRevision = 0
  external?: External
  private timer?: ReturnType<typeof setTimeout>
  private scanning?: Promise<void>
  private rescan = false
  private refreshing = false
  private writes?: Promise<boolean>
  get saving() {
    return !!this.writes
  }
  failedSave = false
  copyName?: string
  closing = false
  prompt?: Prompt
  private saved: World
  private layout: ReturnType<typeof checkpoint>
  private lastGame?: { saved: World; world: World; dirty: boolean }
  private lastDesk?: {
    saved: ReturnType<typeof checkpoint>
    workspace: Editor['workspace']
    notes: Editor['notes']
    dirty: boolean
  }
  private generation = 0
  private stop?: () => void
  constructor(
    public editor: Editor,
    readonly host: ProjectHost | undefined,
    private stage: Stage,
  ) {
    this.saved = editor.game.world
    this.layout = checkpoint(editor)
    this.stop = host?.subscribe((event) => {
      if (event.kind === 'close') {
        void this.close(event)
        return
      }
      if (event.session !== this.folder?.session) return
      if (event.kind === 'error') this.report(new EngineFault(event.error))
      else this.changed()
    })
  }
  get dirty() {
    const { world } = this.editor.game
    if (!this.lastGame || this.lastGame.saved !== this.saved || this.lastGame.world !== world)
      this.lastGame = { saved: this.saved, world, dirty: !sameData(this.saved, world) }
    return this.lastGame.dirty
  }
  get layoutChanged() {
    const { workspace, notes } = this.editor
    const last = this.lastDesk
    if (last && last.saved === this.layout && last.workspace === workspace && last.notes === notes)
      return last.dirty
    this.lastDesk = {
      saved: this.layout,
      workspace,
      notes,
      dirty: !sameData(this.layout, checkpoint(this.editor)),
    }
    return this.lastDesk.dirty
  }
  get drafts() {
    return this.editor.pendingCount + this.editor.unsavedWidgets
  }
  get unsaved() {
    return this.saving || this.dirty || this.layoutChanged || this.drafts > 0 || this.editor.busy
  }
  async copy() {
    const { editor, host, file, folder } = this
    if (
      !host ||
      !file ||
      !folder ||
      !(await editor.settled()).ok ||
      editor.leaving ||
      editor !== this.editor
    )
      return false
    try {
      const { path, documentId } = file
      const text = encodeWorld(path, pendingPlan(editor).world)
      const name = await request(host, { kind: 'copy', session: folder.session, path, documentId, text })
      if (editor !== this.editor) return false
      this.copyName = name
      this.editor.notify()
      return true
    } catch (error) {
      if (editor === this.editor && asIssue(error).kind !== 'cancelled') this.report(error)
      return false
    }
  }
  async save(): Promise<boolean> {
    const { editor, host, folder, file } = this
    if (!host || !folder || !file || editor.leaving) return false
    if (editor.busy) {
      if (!(await editor.settled()).ok || editor !== this.editor) return false
      return this.save()
    }
    const state = editor.game
    const previous = this.writes
    const current = () =>
      folder === this.folder &&
      editor === this.editor &&
      file.documentId === this.file?.documentId &&
      file.path === this.file.path
    const write = async (game: DocumentState) => {
      // Only a successful write to this same open document can advance
      // the queued request's base. A watcher must never silently rebase it.
      if (previous && !(await previous)) throw new EngineFault(this.error ?? issue('project.previous'))
      if (!current()) reject('project.expired', [], '저장할 문서가 바뀌었습니다.')
      const base = previous ? this.file! : file
      if (sameData(game.world, this.saved)) return
      const plan = planSave(folder.session, base, game)
      const receipt = await request(host, { kind: 'write', ...plan })
      if (
        !current() ||
        receipt.revision !== plan.revision ||
        receipt.path !== plan.path ||
        receipt.documentId !== plan.documentId
      )
        reject('project.response', [], '저장 결과가 현재 문서와 일치하지 않습니다.')
      this.file = {
        ...base,
        text: plan.text,
        hash: receipt.hash,
        identity: receipt.identity,
        readOnly: false,
      }
      this.external = undefined
      this.saved = game.world
      editor.original = { name: plan.path, text: plan.text }
      this.savedRevision = plan.revision
    }
    const work = async () => {
      try {
        if (this.drafts) {
          const result = await editor.saveInputs(write)
          if (!result.ok) throw new EngineFault(result.error)
        } else await write(state)
        return true
      } catch (error) {
        if (current()) {
          this.failedSave = true
          this.report(error)
        }
        return false
      }
    }
    if (!previous) this.report()
    // Capture the input set in the shortcut's own turn, before a second
    // keystroke can introduce a draft at the following revision.
    const job = work()
    this.writes = job
    editor.notify()
    try {
      return await job
    } finally {
      if (this.writes === job) {
        this.writes = undefined
        this.changed()
      }
      editor.notify()
    }
  }
  exportedWorld() {
    if (!this.file) this.saved = this.editor.game.world
    this.editor.notify()
  }
  exportedLayout() {
    this.layout = checkpoint(this.editor)
    this.editor.notify()
  }
  report(error?: unknown) {
    this.retryPath = undefined
    this.copyName = undefined
    if (!error) this.failedSave = false
    if (!error && this.error?.code === this.editor.error?.code) this.editor.error = undefined
    this.error = error ? asIssue(error, 'effect', 'project.failure') : undefined
    this.editor.notify()
  }
  updateExplorer(change: Partial<ExplorerState>) {
    if (!this.folder || this.editor.leaving) return
    this.folder.explorer = { ...this.folder.explorer, ...change }
    this.editor.notify()
  }
  async open(path: string) {
    const folder = this.folder
    if (!this.host || !folder || this.opening || this.closing || this.editor.leaving) return
    this.report()
    if (this.file?.path === path) {
      if (this.external) await this.refresh()
      return
    }
    const generation = ++this.generation
    this.opening = true
    this.editor.notify()
    try {
      const file = await request(this.host, { kind: 'read', session: folder.session, path })
      if (generation !== this.generation || folder !== this.folder) return
      if (await this.replace(file, folder, generation)) {
        this.updateExplorer({ expanded: [...new Set([...folder.explorer.expanded, ...parents(path)])] })
      }
    } catch (error) {
      if (generation !== this.generation || folder !== this.folder) return
      this.report(error)
      this.retryPath = path
    } finally {
      this.opening = false
      this.editor.notify()
      if (this.refreshing) this.changed()
    }
  }
  private async close({ id, reason }: { id: string; reason: string }) {
    const host = this.host!
    if (this.opening || this.prompt || this.closing || this.editor.leaving) {
      await request(host, { kind: 'leave', id, allow: false }).catch((error) => this.report(error))
      return
    }
    let allow = false
    let resume: (() => void) | undefined
    try {
      this.closing = true
      if (!(await this.leave(reason === 'quit' ? '앱 종료' : '창 닫기', true))) return
      const { folder, file, editor } = this
      resume = editor.beginLeave()
      if (folder && file) {
        const version = editor.game
        const pending = this.drafts
        try {
          const state = capture(editor, file.path, folder.explorer, folder.library)
          await request(host, {
            kind: 'remember',
            session: folder.session,
            documentId: file.documentId,
            state,
          })
        } catch (error) {
          const skip = await new Promise<boolean>((resolve) => {
            this.profileFailure = { error: asIssue(error, 'effect', 'profile.save'), resolve }
            editor.notify()
          })
          this.profileFailure = undefined
          editor.notify()
          if (!skip) return
        }
        if (
          editor !== this.editor ||
          version !== editor.game ||
          pending !== this.drafts ||
          this.saving ||
          !editor.leaving
        )
          return
      }
      allow = true
    } catch (error) {
      this.report(error)
    } finally {
      try {
        await request(host, { kind: 'leave', id, allow })
      } catch (error) {
        allow = false
        this.report(error)
      }
      this.closing = false
      if (!allow) resume?.()
      if (this.refreshing && !allow) this.changed()
    }
  }
  private async leave(target: string, closing = false) {
    if (this.writes && !(await this.writes)) return false
    if (!(await this.editor.settled()).ok) return false
    if (!this.unsaved || (closing && this.folder && !this.dirty && !this.drafts)) return true
    return new Promise<boolean>((resolve) => {
      this.prompt = { target, resolve, closing }
      this.editor.notify()
    })
  }
  async answer(allow: boolean | 'save') {
    const prompt = this.prompt
    if (!prompt || this.saving) return
    const proceed = allow === 'save' ? (await this.save()) && !this.dirty && !this.drafts : allow
    prompt.resolve(proceed)
    this.prompt = undefined
    this.editor.notify()
  }
  private changed() {
    // Coalesce filesystem bursts, including our own temporary-file changes.
    if (this.timer || !this.folder) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.refresh()
    }, 85)
  }
  async refresh() {
    this.rescan = true
    if (this.scanning) return this.scanning
    const reconcile = async () => {
      while (this.rescan) {
        this.rescan = false
        await this.scan()
      }
    }
    this.scanning = reconcile()
    try {
      await this.scanning
    } finally {
      this.scanning = undefined
    }
  }
  private async scan() {
    const { folder, host, editor } = this
    let base = this.file
    if (!folder || !host || !base) return
    const current = () => this.folder === folder && this.file === base && this.editor === editor
    const blocked = () => {
      if (!current()) return true
      if (!this.saving && !this.opening && !this.closing && !editor.busy) return false
      this.refreshing = true
      if (editor.busy)
        void editor.settled().then(() => {
          if (current()) this.changed()
        })
      return true
    }
    if (blocked()) return
    this.refreshing = false
    try {
      const { session } = folder
      const entries = await request(host, { kind: 'list', session })
      if (blocked()) return
      if (!sameData(folder.entries, entries)) {
        folder.entries = entries
        editor.notify()
      }
      const path = locate(base, entries)
      if (!path) {
        this.external = missing(base.path)
        return
      }
      let disk: Snapshot
      if (path !== base.path) {
        const { documentId, identity } = base
        disk = await request(host, {
          kind: 'relink',
          session,
          path,
          from: base.path,
          documentId,
          identity,
        })
        if (!current()) return
        this.file = base = { ...base, path }
        editor.relink(path)
        this.layout = {
          ...this.layout,
          workspace: {
            ...this.layout.workspace,
            documents: { ...this.layout.workspace.documents, world: path },
          },
        }
        folder.explorer.expanded = [...new Set([...folder.explorer.expanded, ...parents(path)])]
        if (blocked()) return
      } else disk = await request(host, { kind: 'read', session, path })
      if (blocked()) return
      const change = inspectDisk(base, disk, this.dirty || this.drafts > 0)
      switch (change.kind) {
        case 'same':
          this.file = disk
          this.external = undefined
          break
        case 'update':
          await this.installDisk(disk, change.world)
          break
        default:
          this.external = change
      }
    } catch (error) {
      if (current()) this.external = invalid(error)
    } finally {
      if (this.editor === editor) editor.notify()
    }
  }
  private async installDisk(file: Snapshot, world: World) {
    const { editor } = this
    const result = await editor.reload(world, { name: file.path, text: file.text })
    if (editor !== this.editor) return false
    if (!result.ok) {
      this.external = invalid(new EngineFault(result.error))
      return false
    }
    this.file = file
    this.saved = editor.game.world
    this.savedRevision = editor.game.revision
    this.external = undefined
    this.report()
    return true
  }
  async reload(review: Conflict) {
    const { folder, host, file } = this
    if (
      !folder ||
      !host ||
      !file ||
      !review ||
      this.opening ||
      this.closing ||
      this.saving ||
      this.editor.busy
    )
      return false
    this.opening = true
    this.editor.notify()
    try {
      const disk = await request(host, { kind: 'read', session: folder.session, path: file.path })
      if (file !== this.file || folder !== this.folder) return false
      if (
        review.disk.documentId !== disk.documentId ||
        review.disk.hash !== disk.hash ||
        review.disk.identity !== disk.identity
      ) {
        const current = inspectDisk(file, disk, true)
        this.external = current.kind === 'same' || current.kind === 'update' ? undefined : current
        return false
      }
      return await this.installDisk(disk, openWorld(disk).world)
    } catch (error) {
      if (this.file === file) this.external = invalid(error)
      return false
    } finally {
      this.opening = false
      this.editor.notify()
      if (this.refreshing) this.changed()
    }
  }
  restore() {
    return this.connect(true)
  }
  choose(sample?: 'motion-deformation') {
    return this.connect(false, sample)
  }
  async reset() {
    const { host, file, folder, editor } = this
    if (!host) return
    try {
      if (folder && file) {
        const result = editor.openLayout(starter(editor.game.world, file.path, file.path).workspace)
        if (!result.ok) throw new EngineFault(result.error)
        folder.explorer = initialExplorer(file.path)
      } else await request(host, { kind: 'forget' })
      this.recovery = undefined
      this.report()
    } catch (error) {
      this.report(error)
    }
  }
  private async connect(restore: boolean, sample?: 'motion-deformation') {
    if (!this.host || this.opening || this.closing || this.editor.leaving) return
    const host = this.host
    const generation = ++this.generation
    this.opening = true
    this.report()
    let candidate: string | undefined
    try {
      const selected = restore
        ? await request(host, { kind: 'resume' })
        : await request(host, { kind: 'choose', ...(sample ? { sample } : {}) })
      if (!selected) return
      const { session, manifest } = selected
      const state = 'state' in selected ? selected.state : undefined
      candidate = session
      const snapshots = new Map<string, Snapshot>()
      const checked = await checkProject(manifest, async (path) => {
        const file = await request(host, { kind: 'read', session, path })
        snapshots.set(path, file)
        return file.text
      })
      if (!checked.ok) throw new EngineFault(checked.error)
      const entries = await request(host, { kind: 'list', session })
      const folder: Folder = {
        session,
        manifest: checked.value,
        game: checked.value.entrypoints.game ? snapshots.get(checked.value.entrypoints.game) : undefined,
        entries,
        explorer: initialExplorer(checked.value.entrypoints.world),
      }
      if (selected.library) {
        try {
          if ('error' in selected.library) throw new EngineFault(selected.library.error)
          const { hash, identity, text } = selected.library
          folder.library = parseProject(text, checked.value.id)
          folder.stamp = { hash, identity }
          folder.libraryReadOnly = selected.library.readOnly
        } catch (error) {
          folder.libraryIssue = asIssue(error, 'validation', 'library.open')
        }
      }
      const path = state?.path ?? checked.value.entrypoints.world
      const file = snapshots.get(path) ?? (await request(host, { kind: 'read', session, path }))
      if (generation !== this.generation) return
      let restored: Restored | undefined
      if (state) {
        try {
          restored = resumeDesk(state, path, entries, folder.library)
          folder.explorer = restored.explorer
        } catch {
          folder.explorer = initialExplorer(path)
        }
      }
      const opened = await this.replace(file, folder, generation, restored)
      if (opened) {
        candidate = undefined
        if (state && !restored)
          this.recovery = {
            code: 'profile.layout',
            message: '개인 배치가 유효하지 않아 기본 배치로 열었습니다.',
          }
        if (restored) {
          const missing = missingPins(restored.desk, this.editor.game.world)
          if (missing.length)
            this.recovery = {
              code: 'profile.pin',
              message: '고정한 대상을 찾지 못했습니다. ' + missing.join(', '),
            }
        }
      }
    } catch (error) {
      if (generation === this.generation) {
        const problem = asIssue(error, 'effect', 'profile.open')
        if (restore)
          this.recovery = {
            code: problem.code,
            message:
              '지난 프로젝트를 다시 열 수 없습니다. ' +
              (problem.message ?? '파일과 접근 권한을 확인하세요.'),
          }
        else if (problem.kind !== 'cancelled') this.report(error)
      }
    } finally {
      if (candidate) await host.run({ kind: 'release', session: candidate }).catch(() => {})
      this.opening = false
      this.editor.notify()
      if (this.refreshing) this.changed()
    }
  }
  async single(file: File) {
    if (this.opening || this.closing || this.editor.leaving) return
    this.opening = true
    this.report()
    const generation = ++this.generation
    try {
      if (file.size > 1024 * 1024)
        throw new EngineFault(
          issue('project.limit', { message: '단일 월드 사본은 1 MiB 이하여야 합니다.' }),
        )
      const text = await file.text()
      await this.replace({ path: file.name, text }, undefined, generation)
    } catch (error) {
      if (generation === this.generation) this.report(error)
    } finally {
      this.opening = false
      this.editor.notify()
      if (this.refreshing) this.changed()
    }
  }
  private async replace(
    file: Pick<Snapshot, 'path' | 'text'> | Snapshot,
    folder: Folder | undefined,
    generation: number,
    restored?: Restored,
  ) {
    const source = openWorld(file)
    const next = await this.stage(
      source,
      folder ? file.path : undefined,
      restored,
      folder?.manifest.id,
      folder?.manifest.entrypoints.world === file.path ? folder.game : undefined,
    )
    const previous = this.folder
    let published = false
    let resume: (() => void) | undefined
    try {
      if (folder?.library && !restored)
        next.editor.notes = validateNotes(
          next.editor.workspace,
          withPublished(
            {
              ...next.editor.notes,
              ...forDocument(folder.library, file.path),
            },
            next.editor.projectTools?.editorLibrary,
          ),
        )
      if (generation !== this.generation || !(await this.leave(file.path))) return false
      if (generation !== this.generation) return false
      if (folder !== previous && this.host) {
        resume = this.editor.beginLeave()
        if (folder) await request(this.host, { kind: 'activate', session: folder.session })
        else if (previous) await request(this.host, { kind: 'release', session: previous.session })
      }
      if (generation !== this.generation) return false
      this.folder = folder
      this.focusPath = folder && folder === previous ? file.path : undefined
      this.file = 'documentId' in file ? file : undefined
      this.external = undefined
      this.editor = next.editor
      this.recovery = undefined
      if (folder && this.host) {
        const editor = this.editor,
          host = this.host
        if (folder.library) editor.published = forDocument(folder.library, file.path)
        if (folder.libraryIssue)
          this.recovery = {
            code: folder.libraryIssue.code,
            message:
              '패널 파일을 확인할 수 없습니다. 월드만 열었습니다. ' +
              (folder.libraryIssue.message ?? ''),
          }
        // This is an observation at open time. The host checks permissions again on every save.
        if (folder.libraryIssue)
          editor.libraryNotice = '프로젝트의 패널 파일을 읽을 수 없습니다. 제작본을 따로 내보내세요.'
        else if (folder.libraryReadOnly)
          editor.libraryNotice =
            '프로젝트를 열 때 패널 파일이 읽기 전용이었습니다. 저장 시 권한을 다시 확인합니다.'
        editor.writeLibrary = async (notes) => {
          if (folder.libraryIssue) throw new EngineFault(folder.libraryIssue)
          const current = this.file
          if (
            !current ||
            this.editor !== editor ||
            this.folder !== folder ||
            this.closing ||
            this.opening
          )
            reject('library.expired', [], '패널을 저장할 프로젝트를 다시 확인하세요.')
          const text = projectText(folder.manifest.id, current.path, notes, folder.library)
          const collection = parseProject(text, folder.manifest.id)
          const stamp = await request(host, {
            kind: 'publish-library',
            session: folder.session,
            documentId: current.documentId,
            text,
            expected: folder.stamp ?? null,
          })
          folder.stamp = stamp
          folder.libraryReadOnly = false
          editor.libraryNotice = undefined
          folder.library = collection
          editor.published = forDocument(collection, current.path)
        }
      }
      this.saved = this.editor.game.world
      this.savedRevision = 0
      this.failedSave = false
      this.copyName = undefined
      this.layout = checkpoint(this.editor)
      this.error = undefined
      next.publish()
      published = true
      if (folder && folder !== previous && this.host) {
        try {
          await request(this.host, { kind: 'watch', session: folder.session })
          this.changed()
        } catch (error) {
          this.report(error)
        }
      }
      return true
    } finally {
      if (!published) {
        resume?.()
        next.dispose()
      }
    }
  }
  dispose() {
    this.generation++
    if (this.timer) clearTimeout(this.timer)
    this.stop?.()
    this.profileFailure?.resolve(false)
    this.answer(false)
    const folder = this.folder
    this.folder = undefined
    if (folder && this.host)
      void this.host.run({ kind: 'release', session: folder.session }).catch(() => {})
  }
}
