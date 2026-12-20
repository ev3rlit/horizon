import { asIssue, EngineFault, issue, type EngineIssue } from '../../../../src/engine/result'
import { sameData } from '../../../../src/engine/declarations'
import type { World } from '../../../../src/engine/world'
import type { Editor } from '../model/editor'
import { checkpoint } from '../model/changes'
import { checkProject, openWorld, type Manifest } from '../model/project'
import { initialExplorer, parents, type ExplorerState } from '../model/explorer'
import { request, type FileEntry, type ProjectHost, type Snapshot } from './project-host'

export type Folder = {
  session: string
  manifest: Manifest
  entries: FileEntry[]
  explorer: ExplorerState
}
export type Staged = { editor: Editor; publish: () => void; dispose: () => void }
type Stage = (input: ReturnType<typeof openWorld>, path?: string) => Promise<Staged>
type Prompt = { target: string; resolve: (discard: boolean) => void }

export class Projects {
  folder?: Folder
  file?: Snapshot
  error?: EngineIssue
  retryPath?: string
  focusPath?: string
  opening = false
  prompt?: Prompt
  private saved: World
  private layout: ReturnType<typeof checkpoint>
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
      if (event.session !== this.folder?.session) return
      if (event.kind === 'error') this.report(new EngineFault(event.error))
      else void this.refresh()
    })
  }
  get dirty() {
    return !sameData(this.saved, this.editor.game.world)
  }
  get layoutChanged() {
    return !sameData(this.layout, checkpoint(this.editor))
  }
  get drafts() {
    return this.editor.pendingCount + this.editor.unsavedWidgets
  }
  get unsaved() {
    return this.dirty || this.layoutChanged || this.drafts > 0 || this.editor.busy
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
    this.error = error ? asIssue(error, 'effect', 'project.failure') : undefined
    this.editor.notify()
  }
  updateExplorer(change: Partial<ExplorerState>) {
    if (!this.folder) return
    this.folder.explorer = { ...this.folder.explorer, ...change }
    this.editor.notify()
  }
  async open(path: string) {
    const folder = this.folder
    if (!this.host || !folder || this.opening) return
    this.report()
    if (this.file?.path === path) return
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
    }
  }
  private async leave(target: string) {
    if (!(await this.editor.settled()).ok) return false
    if (!this.unsaved) return true
    return new Promise<boolean>((resolve) => {
      this.prompt = { target, resolve }
      this.editor.notify()
    })
  }
  answer(discard: boolean) {
    this.prompt?.resolve(discard)
    this.prompt = undefined
    this.editor.notify()
  }
  async refresh() {
    const folder = this.folder
    if (!folder || !this.host) return
    try {
      const entries = await request(this.host, { kind: 'list', session: folder.session })
      if (folder !== this.folder) return
      folder.entries = entries
      this.editor.notify()
    } catch (error) {
      if (folder === this.folder) this.report(error)
    }
  }
  async choose() {
    if (!this.host || this.opening) return
    const host = this.host
    const generation = ++this.generation
    this.opening = true
    this.report()
    let candidate: string | undefined
    try {
      const { session, manifest } = await request(host, { kind: 'choose' })
      candidate = session
      const snapshots = new Map<string, Snapshot>()
      const checked = await checkProject(manifest, async (path) => {
        const file = await request(host, { kind: 'read', session, path })
        snapshots.set(path, file)
        return file.text
      })
      if (!checked.ok) throw new EngineFault(checked.error)
      const entries = await request(host, { kind: 'list', session })
      const folder = {
        session,
        manifest: checked.value,
        entries,
        explorer: initialExplorer(checked.value.entrypoints.world),
      }
      const file = snapshots.get(checked.value.entrypoints.world)!
      if (generation !== this.generation) return
      const opened = await this.replace(file, folder, generation)
      if (opened) candidate = undefined
    } catch (error) {
      if (generation === this.generation && asIssue(error).kind !== 'cancelled') this.report(error)
    } finally {
      if (candidate) await host.run({ kind: 'release', session: candidate }).catch(() => {})
      this.opening = false
      this.editor.notify()
    }
  }
  async single(file: File) {
    if (this.opening) return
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
    }
  }
  private async replace(
    file: Pick<Snapshot, 'path' | 'text'> | Snapshot,
    folder: Folder | undefined,
    generation: number,
  ) {
    const source = openWorld(file)
    const next = await this.stage(source, folder ? file.path : undefined)
    const previous = this.folder
    let published = false
    try {
      if (generation !== this.generation || !(await this.leave(file.path))) return false
      if (generation !== this.generation) return false
      if (folder !== previous && this.host) {
        if (folder) await request(this.host, { kind: 'activate', session: folder.session })
        else if (previous) await request(this.host, { kind: 'release', session: previous.session })
      }
      if (generation !== this.generation) return false
      this.folder = folder
      this.focusPath = folder && folder === previous ? file.path : undefined
      this.file = 'documentId' in file ? file : undefined
      this.editor = next.editor
      this.saved = this.editor.game.world
      this.layout = checkpoint(this.editor)
      this.error = undefined
      next.publish()
      published = true
      if (folder && folder !== previous && this.host) {
        try {
          await request(this.host, { kind: 'watch', session: folder.session })
        } catch (error) {
          this.report(error)
        }
      }
      return true
    } finally {
      if (!published) next.dispose()
    }
  }
  dispose() {
    this.generation++
    this.stop?.()
    this.answer(false)
    const folder = this.folder
    this.folder = undefined
    if (folder && this.host)
      void this.host.run({ kind: 'release', session: folder.session }).catch(() => {})
  }
}
