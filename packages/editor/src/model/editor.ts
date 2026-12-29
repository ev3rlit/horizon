import { rendererOf } from '../panels/definition'
import { rememberLayout } from './layout-history'
import type { ProjectTools } from '../panels/project'
import { updateLibrary, withPublished, type Inventory, type LibraryChange } from '../panels/library'
import { insertRecipe, launchSheet, type Targets } from '../panels/sheets'
import type { DefinitionRef } from '../panels/definition'
import { recipeSchema } from '../panels/recipes'
import { resolveSettings, type SettingDraft } from '../panels/settings'
import { Playback } from '../panels/playback'
import { draftFor, resolveForm, type GameForm, type FormDraft } from '../panels/forms'
import { chooseEntity } from '../panels/game-tools'
import { sameInput, type Wire } from '../panels/bindings'
import type { TextView } from './reading'
import { checkTree, sameData } from '../../../engine/src/declarations'
import { baseOf, checkBase, prepare, type Plan, type Permissions, type Review } from './commands'
import type { Pose } from '../../../engine/src/world'
import type { Parameter } from './parameters'
import { copyChanges, fieldChange, parameterChanges, pendingPlan } from './pending'
import { beginPosition, positionChange, type Motion, type Axis } from './position'
import { WidgetFile } from './widgets'
import { bindSignals } from './signals'
import { readDeclaration, worldInput } from './declaration'
import { changeTabs, deckOf, pageFor, scopeOf, visibleSheets, type TabCommand } from './canvases'
import { boundSource, newId, registryFor, type Kind } from './registry'
import { Instances, featurePort, panelSchema, type Values } from '../panels/definition'
import {
  asIssue,
  attempt,
  err,
  issue,
  ok,
  type EngineIssue,
  type Result,
} from '../../../engine/src/result'
import { defineWorld, type World } from '../../../engine/src/world'
import { History, type Direction } from './history'
import {
  beginField,
  planWorld,
  reject,
  resolveTarget,
  type DocumentState,
  type Property,
  type WorldCommand,
} from './edit'
import { defineWorkspace, type Workspace, type WorkspaceChange } from './workspace'

import {
  annotate,
  addInSheet,
  emptyNotes,
  openPackage,
  savePackage,
  editSheet,
  validateNotes,
  type Annotation,
  type Desk,
} from './package'

export type InsertTarget = {
  sheet: string
  revision: number
  path?: readonly number[]
  position?: [number, number]
}

export type CopyDraft = {
  id: string
  as: string
  offset: string
  document: string
  revision: number
  scope?: string
}
export type Draft = { field: ReturnType<typeof beginField>; text: string }
export type ParameterDraft = {
  document: string
  revision: number
  values: Partial<Record<Parameter, string>>
}
export type Context =
  | { kind: 'rule'; owner: string; rule: string }
  | { kind: 'lens'; at: number; pose: Pose }
  | { kind: 'ui'; revision: number }
export type SourceDraft = {
  document: string
  revision: number
  format: 'json' | 'yaml'
  text: string
  context?: Context
}
type Event = {
  action: string
  area: 'workspace' | 'game' | 'session' | 'commands'
  revision: number
  error?: EngineIssue
}
export class Editor {
  game: DocumentState
  workspace: Workspace
  notes: Desk['notes']
  layoutRevision = 0
  layoutLoad = 0
  private focusedTab = 'canvas-1'
  canvasOf(tool: string) {
    return pageFor(this, tool).id
  }
  get activeTab() {
    const sheets = visibleSheets(deckOf(this))
    return sheets.find((s) => s.id === this.focusedTab) ?? sheets[0]
  }
  focusTab(id: string) {
    if (this.leaving) return
    if (id === this.focusedTab || !visibleSheets(deckOf(this)).some((t) => t.id === id)) return
    this.focusedTab = id
    this.notify()
  }
  tab(command: TabCommand) {
    if (this.atomic) return this.locked()
    return this.log(
      'workspace',
      'canvas.' + command.kind,
      attempt(
        () => {
          const { desk, focus } = changeTabs(this, command)
          this.commitDesk(this.checkedDesk(desk), undefined, command.kind === 'select')
          this.focusedTab = focus
        },
        'validation',
        'canvas.invalid',
      ),
    )
  }
  private reviews = new WeakMap<Review, Plan>()
  private atomic?: 'publish' | 'leave'
  get leaving() {
    return this.atomic === 'leave'
  }
  // Hold the approved state only during the final host call. Failed
  // activation or a canceled close gives the original editor back intact.
  beginLeave() {
    if (this.busy) reject('document.busy', [], '이전 변경 적용 중입니다.')
    this.atomic = 'leave'
    this.notify()
    return () => {
      this.atomic = undefined
      this.notify()
    }
  }
  private group?: {
    id: string
    direction: Direction
    layout: boolean
    game: boolean
    base: Review['base']
  }
  private past: Desk[] = []
  private future: Desk[] = []
  readonly history = new History()
  readonly instances = new Instances()
  readonly playback = new Playback(() => this.notify())
  readonly selections: Record<string, string> = Object.create(null)
  private widgets = new Map<string, WidgetFile>()
  readonly forms = new Map<string, FormDraft>()
  readonly entities = new Map<string, string>()
  form(id: string, form: GameForm) {
    if (this.atomic) return this.locked()
    this.forms.set(id, draftFor(this.forms.get(id) ?? this.game, form))
    this.notify()
  }
  async commitForm(id: string) {
    const draft = this.forms.get(id)
    if (!draft) return ok(undefined)
    const command = resolveForm(draft)
    if (!command.ok) return this.log<void>('game', 'game.form', command)
    const result = await this.edit([command.value])
    if (result.ok && this.forms.get(id) === draft) {
      this.discard(id)
      if (draft.form.kind === 'entity') chooseEntity(this, id, draft.form.name)
    }
    return result
  }
  readonly copies = new Map<string, CopyDraft>()
  readonly motions = new Map<string, Motion>()
  readonly drafts = new Map<string, Draft>()
  readonly sources = new Map<string, SourceDraft>()
  readonly settings = new Map<string, SettingDraft>()
  readonly properties = new Map<string, ParameterDraft>()
  readonly signalSources = new Map<string, string>()
  readonly textViews = new Map<string, TextView>()
  readonly scroll = new Map<string, [number, number]>()
  readonly events: Event[] = []
  hasPending(id: string) {
    return (
      this.motions.has(id) ||
      this.drafts.has(id) ||
      this.sources.has(id) ||
      this.settings.has(id) ||
      this.properties.has(id) ||
      this.forms.has(id) ||
      this.copies.has(id) ||
      !!this.widgets.get(id)?.dirty
    )
  }
  get pendingCount() {
    return (
      this.forms.size +
      this.drafts.size +
      this.sources.size +
      this.settings.size +
      this.properties.size +
      this.copies.size +
      this.motions.size
    )
  }
  get unsavedWidgets() {
    return [...this.widgets.values()].filter((f) => f.dirty).length
  }
  widget(id: string) {
    const existing = this.widgets.get(id)
    if (existing) return existing
    if (this.renderer(id) !== 'ui') reject('tool.unsupported', ['objects', id], 'UI 도구를 선택하세요.')
    const file = new WidgetFile()
    this.widgets.set(id, file)
    return file
  }
  beginCopy(tool: string) {
    if (this.atomic) return this.locked()
    const id = this.target(tool)
    const slot = this.workspace.objects.find((t) => t.id === tool)
    if (
      !id ||
      slot?.kind !== 'inspector' ||
      this.renderer(tool) !== 'hierarchy' ||
      this.copies.has(tool)
    )
      return
    const scope = slot.target.kind === 'selection' ? slot.target.scope : undefined
    this.copies.set(tool, {
      id,
      as: id + '-copy',
      offset: '180',
      document: slot.document,
      revision: this.game.revision,
      scope,
    })
    this.notify()
  }
  updateCopy(tool: string, change: Partial<Pick<CopyDraft, 'as' | 'offset'>>) {
    if (this.atomic) return this.locked()
    const draft = this.copies.get(tool)
    if (!draft) return
    this.copies.set(tool, { ...draft, ...change })
    this.notify()
  }
  async commitCopy(tool: string) {
    const draft = this.copies.get(tool)
    if (!draft) return ok(undefined)
    const { scope } = draft
    const as = draft.as.trim()
    const result = await this.edit(copyChanges(draft))
    if (result.ok && this.copies.get(tool) === draft) {
      this.discard(tool)
      if (scope) this.select(scope, as)
      else this.chooseFeature(tool, as)
    }
    return result
  }
  setParameter(id: string, path: Parameter, value: string, basis = this.game) {
    if (this.atomic) return this.locked()
    const draft = this.properties.get(id) ?? { document: basis.id, revision: basis.revision, values: {} }
    this.properties.set(id, { ...draft, values: { ...draft.values, [path]: value } })
    this.notify()
  }
  previewParameters(id: string) {
    const draft = this.properties.get(id)
    return draft ? planWorld(this.game, parameterChanges(draft)) : ok(this.game)
  }
  async commitParameters(id: string) {
    const draft = this.properties.get(id)
    if (!draft) return ok(undefined)
    const result = await this.edit(parameterChanges(draft))
    if (result.ok && this.properties.get(id) === draft) this.discard(id)
    return result
  }
  async connect(id: string, initial: string) {
    if (this.renderer(id) !== 'signals')
      return this.log<void>('game', 'connect', err(issue('tool.unsupported')))
    const source = this.sources.get(id)
    const text = source?.text ?? this.signalSources.get(id) ?? initial
    const change = bindSignals(
      { ...this.game, ...(source && { revision: source.revision, id: source.document }) },
      text,
    )
    if (!change.ok) return this.log<void>('game', 'connect', change)
    const result = await this.edit([change.value])
    if (
      result.ok &&
      this.workspace.objects.some((t) => t.id === id) &&
      this.renderer(id) === 'signals'
    ) {
      this.signalSources.set(id, text)
      if (this.sources.get(id) === source) this.discard(id)
    }
    return result
  }
  renderer(id: string) {
    return rendererOf(this.definition(id))
  }
  definition(id: string) {
    const instance = this.notes.tools.find((t) => t.id === id)
    return registryFor(this.notes).get(this.kind(id), instance?.version)
  }
  propertiesOf(id: string): Values {
    return this.notes.tools.find((t) => t.id === id)?.properties ?? {}
  }
  setSetting(id: string, name: string, raw: string | boolean) {
    if (this.atomic) return this.locked()
    const draft = this.settings.get(id) ?? { original: this.propertiesOf(id), inputs: {} }
    this.settings.set(id, { ...draft, inputs: { ...draft.inputs, [name]: raw } })
    this.notify()
  }
  previewSettings(id: string) {
    const draft = this.settings.get(id)
    if (draft)
      return attempt(
        () => resolveSettings(this.definition(id), this.propertiesOf(id), draft),
        'validation',
        'settings.invalid',
      )
  }
  commitSettings(id: string): Result<void> {
    const plan = this.previewSettings(id)
    if (!plan) return ok(undefined)
    if (!plan.ok) return this.log<void>('workspace', 'panel.configure', plan)
    const result = this.configurePanel(id, plan.value)
    if (result.ok) {
      this.settings.delete(id)
      this.notify()
    }
    return result
  }
  saveMaterials(materials: NonNullable<Desk['notes']['materials']>) {
    return this.replaceLayout(
      () => ({
        workspace: this.workspace,
        notes: { ...this.notes, materials },
      }),
      'material.save',
    )
  }
  configurePanel(id: string, properties: Values) {
    return this.replaceLayout(() => {
      const def = this.definition(id)
      const tools = this.notes.tools.filter((t) => t.id !== id)
      tools.push({ id, kind: def.id, version: def.version, properties })
      return { workspace: this.workspace, notes: { ...this.notes, tools } }
    }, 'panel.configure')
  }
  installPanels(entries: unknown[]) {
    return this.installLibrary(entries, [])
  }
  // Resolve each history snapshot before publishing. The disk write is
  // the single fallible effect. Registration itself cannot fail afterwards.
  published?: Inventory
  libraryNotice?: string
  writeLibrary?: (notes: Desk['notes']) => Promise<void>
  private prepareLibrary(change: LibraryChange) {
    checkTree(change)
    const update = (desk: Desk) => validateNotes(desk.workspace, updateLibrary(desk.notes, change))
    const notes = update(this)
    const history = [...this.past, ...this.future].map((d) => [d, update(d)] as const)
    return {
      notes,
      commit: () => {
        this.notes = notes
        for (const [desk, next] of history) desk.notes = next
        this.layoutRevision++
      },
    }
  }
  installLibrary(entries: unknown[], recipes: unknown[]) {
    if (this.atomic) return this.locked()
    const result = attempt(
      () => {
        checkTree(entries)
        checkTree(recipes)
        this.prepareLibrary({
          panels: entries.map((e) => panelSchema.parse(e)),
          recipes: recipes.map((e) => recipeSchema.parse(e)),
        }).commit()
      },
      'validation',
      'panel.invalid',
    )
    return this.log('workspace', 'panel.register', result)
  }
  async publishLibrary(change: LibraryChange): Promise<Result<void>> {
    if (this.busy) return this.locked()
    const plan = attempt(() => this.prepareLibrary(change), 'validation', 'library.invalid')
    if (!plan.ok) return this.log<void>('workspace', 'library.publish', plan)
    // A reviewed reimport that contributed no definitions or new assignments has no effect.
    if (sameData(plan.value.notes, this.notes)) return ok(undefined)
    this.atomic = 'publish'
    const run = async () => {
      try {
        await this.writeLibrary?.(plan.value.notes)
        plan.value.commit()
        return ok(undefined)
      } catch (error) {
        return err(asIssue(error, 'effect', 'library.publish'))
      }
    }
    this.pending = run().then((result) => {
      this.atomic = undefined
      this.pending = undefined
      return this.log('workspace', 'library.publish', result)
    })
    this.notify()
    return this.pending
  }
  kind(id: string): Kind {
    const custom = this.notes.tools.find((t) => t.id === id)
    if (custom) return custom.kind
    const tool = this.workspace.objects.find((t) => t.id === id)
    if (!tool) reject('workspace.tool', ['objects', id], '도구를 찾을 수 없습니다.')
    return tool.kind
  }
  chooseFeature(tool: string, id: string) {
    const slot = this.workspace.objects.find((t) => t.id === tool)
    if (slot?.kind !== 'inspector' || !this.game.world.architecture.features.some((f) => f.id === id))
      return
    if (slot.target.kind === 'selection') this.select(slot.target.scope, id)
    else if (this.renderer(tool) === 'hierarchy') {
      this.layout(
        [{ kind: 'target', id: tool, target: { kind: 'feature', id } }],
        pageFor(this, tool).id,
      )
    }
  }
  openToolTab(name: Kind, version?: number): Result<string> {
    const page = this.activeTab.id
    const { objects } = scopeOf(this, page)
    const view = objects.find((t) => t.kind === 'viewport' && this.renderer(t.id) === 'viewport')
    const id = newId(this.workspace, name)
    const current =
      view?.kind === 'viewport'
        ? this.selections[view.document + '/' + view.selectionScope]
        : objects.length
          ? this.target(objects[0].id)
          : undefined
    const pin = featurePort(registryFor(this.notes).get(name, version))
      ? (current ?? this.game.world.architecture.features[0]?.id)
      : undefined
    const result = this.tab({
      kind: 'open',
      at: page,
      tool: name,
      version,
      as: id,
      pin,
      title: name === 'inspector' ? pin?.slice(0, 64) : undefined,
    })
    return result.ok ? ok(id) : result
  }
  private checkTarget(target: InsertTarget) {
    if (target.sheet !== this.activeTab.id || target.revision !== this.layoutRevision)
      reject('canvas.stale', ['sheet'], '배치가 바뀌었습니다. 삽입 위치를 다시 선택하세요.')
  }
  // Library authors can explicitly open a whole derived sheet, preserving its provenance.
  openCanvasCopy(recipe: DefinitionRef, targets: Targets) {
    let sheet = ''
    const result = this.replaceLayout(() => {
      const next = launchSheet(this, this.activeTab.id, recipe, targets, this.game.world)
      sheet = next.sheet
      return next.desk
    }, 'canvas.copy')
    if (result.ok) this.focusTab(sheet)
    return result.ok ? ok(sheet) : result
  }
  insertCanvas(recipe: DefinitionRef, targets: Targets, target: InsertTarget) {
    let ids = new Map<string, string>()
    const result = this.replaceLayout(() => {
      this.checkTarget(target)
      const next = insertRecipe(
        this,
        target.sheet,
        recipe,
        targets,
        this.game.world,
        target.position,
        target.path,
      )
      ids = next.ids
      return next.desk
    }, 'canvas.insert')
    return result.ok ? ok(ids) : result
  }
  addTool(
    name: string,
    position?: [number, number],
    as?: string,
    version?: number,
    target?: InsertTarget,
  ): Result<string> {
    let id = ''
    const result = this.replaceLayout(() => {
      const kind = registryFor(this.notes).get(name, version).id
      id = as ?? newId(this.workspace, kind)
      if (target) this.checkTarget(target)
      return addInSheet(
        this,
        this.activeTab.id,
        kind,
        id,
        target?.position ?? position,
        version,
        target?.path,
      )
    }, 'add.' + name)
    return result.ok ? ok(id) : result
  }
  text(id: string, format: SourceDraft['format'], text: string, context?: Context) {
    if (this.atomic) return this.locked()
    const before = this.sources.get(id)
    this.sources.set(id, {
      document: before?.document ?? this.game.id,
      revision: before?.revision ?? this.game.revision,
      format,
      text,
      context: before?.context ?? context,
    })
    this.notify()
  }
  async commitText(id: string) {
    if (this.renderer(id) !== 'declaration')
      return this.log<void>('game', 'replace', err(issue('tool.unsupported')))
    const source = this.sources.get(id)
    if (!source) return ok(undefined)
    const parsed = worldInput(readDeclaration(source.text, source.format))
    if (!parsed.ok) return this.log<void>('game', 'parse', parsed)
    const result = await this.edit([
      { kind: 'replace', revision: source.revision, document: source.document, world: parsed.value },
    ])
    if (result.ok && this.sources.get(id) === source) this.discard(id)
    return result
  }
  private listeners = new Set<() => void>()
  private version = 0
  private pending?: Promise<Result<void>>
  get busy() {
    return this.leaving || !!this.pending
  }
  error?: EngineIssue
  constructor(
    workspace: Workspace,
    world: World,
    private install: (world: World, valid?: () => boolean) => Promise<void>,
    public original?: { name: string; text: string },
    notes = emptyNotes(),
    readonly projectTools?: ProjectTools,
  ) {
    this.workspace = defineWorkspace(workspace)
    this.notes = validateNotes(this.workspace, withPublished(notes, projectTools?.editorLibrary))
    this.game = { id: 'world', revision: 0, world: defineWorld(world) }
    this.syncSelections(this.workspace)
  }
  private syncSelections(workspace: Workspace) {
    const scopes = new Set(
      workspace.objects.flatMap((t) =>
        t.kind === 'viewport' ? [t.document + '/' + t.selectionScope] : [],
      ),
    )
    for (const key of Object.keys(this.selections)) if (!scopes.has(key)) delete this.selections[key]
    const features = this.game.world.architecture.features
    const initial = features.find((f) => f.id === 'west-guard') ?? features[1] ?? features[0]
    if (initial?.id) for (const key of scopes) this.selections[key] ??= initial.id
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.version
  notify = () => {
    this.version++
    this.listeners.forEach((fn) => fn())
  }
  private log<T>(area: Event['area'], action: string, outcome: Result<T>): Result<T> {
    this.error = outcome.ok ? undefined : outcome.error
    this.events.push({
      area,
      action,
      revision: this.game.revision,
      ...(this.error && { error: this.error }),
    })
    if (this.events.length > 100) this.events.shift()
    this.notify()
    return outcome
  }
  report(error: unknown) {
    this.log('session', 'report', err(asIssue(error, 'effect', 'editor.failure')))
  }
  wire(edge: Wire) {
    return this.replaceLayout(
      () => ({
        workspace: this.workspace,
        notes: { ...this.notes, bindings: [...(this.notes.bindings ?? []), edge] },
      }),
      'panel.wire',
    )
  }
  unwire(input: Wire['to']) {
    return this.replaceLayout(() => {
      const notes = { ...this.notes }
      notes.bindings = notes.bindings?.filter((w) => !sameInput(w.to, input))
      if (!notes.bindings?.length) delete notes.bindings
      return { workspace: this.workspace, notes }
    }, 'panel.unwire')
  }
  target(id: string): string | undefined {
    const source = this.notes.bindings?.find(
      (w) => w.to.tool === id && w.to.port === featurePort(this.definition(id)),
    )?.from
    if (source) {
      const provider = this.workspace.objects.find((t) => t.id === source.tool)
      if (provider?.kind === 'viewport')
        return this.selections[provider.document + '/' + provider.selectionScope]
      if (provider) return this.target(provider.id)
    }
    const tool = this.workspace.objects.find((t) => t.id === id)
    return tool && resolveTarget(tool, this.selections)
  }
  select(scope: string, id: string) {
    if (this.leaving) return
    if (!this.game.world.architecture.features.some((f) => f.id === id)) return
    this.selections[this.game.id + '/' + scope] = id
    this.notify()
  }
  beginMotion(tool: string) {
    if (this.atomic) return this.locked()
    return this.log(
      'session',
      'position.begin',
      attempt(
        () => {
          if (this.hasPending(tool))
            reject('draft.pending', ['objects', tool], '열린 초안을 먼저 적용하거나 취소하세요.')
          const slot = this.workspace.objects.find((t) => t.id === tool)
          if (
            !slot ||
            (this.renderer(tool) !== 'viewport' && this.definition(tool).presentation !== 'inspector')
          )
            reject('tool.unsupported', ['objects', tool], '위치를 편집할 도구가 없습니다.')
          const target =
            slot.kind === 'viewport'
              ? this.selections[slot.document + '/' + slot.selectionScope]
              : this.target(tool)
          const feature = this.game.world.architecture.features.find((f) => f.id && f.id === target)
          if (!feature)
            reject('feature.missing', ['architecture', 'features', target ?? ''], '구조물을 선택하세요.')
          this.motions.set(tool, beginPosition(this.game, feature))
        },
        'validation',
        'position.invalid',
      ),
    )
  }
  moveAxis(tool: string, axis: Axis, text: string) {
    if (this.atomic) return this.locked()
    const current = this.motions.get(tool)
    if (!current) return
    const values: Motion['values'] = [...current.values]
    values[axis] = text
    this.motions.set(tool, { ...current, values })
    this.notify()
  }
  async commitMotion(tool: string) {
    const draft = this.motions.get(tool)
    if (!draft) return ok(undefined)
    const change = positionChange(draft)
    const invalid = change.by.findIndex((n) => !Number.isFinite(n))
    if (invalid !== -1)
      return this.log<void>(
        'game',
        'position',
        err(
          issue('position.number', {
            kind: 'rejection',
            phase: 'validation',
            path: ['architecture', 'features', draft.id, draft.property, invalid],
            message: 'XYZ'[invalid] + ' 좌표를 m 단위 숫자로 입력하세요.',
          }),
        ),
      )
    const result = await this.edit([change])
    if (result.ok && this.motions.get(tool) === draft) this.discard(tool)
    return result
  }
  input(tool: string, property: Property, text: string, binding?: Draft['field']) {
    if (this.atomic) return this.locked()
    const draft = this.drafts.get(tool)
    const id = this.target(tool)
    if (!id || this.motions.has(tool) || (draft && draft.field.property !== property)) return
    this.drafts.set(tool, {
      field: draft?.field ?? binding ?? beginField(this.game, id, property),
      text,
    })
    this.notify()
  }
  discard(tool: string) {
    if (this.atomic) return this.locked()
    this.motions.delete(tool)
    this.forms.delete(tool)
    this.copies.delete(tool)
    this.settings.delete(tool)
    this.properties.delete(tool)
    this.drafts.delete(tool)
    this.sources.delete(tool)
    this.error = undefined
    this.notify()
  }
  async commit(tool: string) {
    const draft = this.drafts.get(tool)
    if (!draft) return ok(undefined)
    const result = await this.edit([fieldChange(draft)])
    if (result.ok && this.drafts.get(tool) === draft) this.discard(tool)
    return result
  }
  async settled() {
    return this.pending ?? ok(undefined)
  }
  relink(path: string) {
    const update = (ws: Workspace) => ({ ...ws, documents: { ...ws.documents, world: path } })
    this.workspace = defineWorkspace(update(this.workspace))
    for (const snapshot of [...this.past, ...this.future])
      snapshot.workspace = update(snapshot.workspace)
    if (this.original) this.original = { ...this.original, name: path }
    this.layoutRevision++
    this.group = undefined
    this.notify()
  }
  reload(world: World, original: { name: string; text: string }) {
    if (this.busy) return this.locked()
    const next = { ...this.game, world, revision: this.game.revision + 1 }
    return this.publish(next, 'reload', undefined, () => {
      this.clearDrafts()
      this.history.clear()
      this.signalSources.clear()
      this.group = undefined
      this.original = original
    })
  }
  private clearDrafts() {
    this.drafts.clear()
    this.forms.clear()
    this.copies.clear()
    this.motions.clear()
    this.sources.clear()
    this.settings.clear()
    this.properties.clear()
  }
  async saveInputs(write: (state: DocumentState) => Promise<void>) {
    if (this.busy) return this.locked()
    const plan = attempt(() => pendingPlan(this), 'validation', 'draft.invalid')
    if (!plan.ok) return this.log<void>('game', 'save', plan)
    return this.publish(
      plan.value,
      'save',
      undefined,
      () => {
        for (const [id, source] of this.sources)
          if (this.renderer(id) === 'signals') this.signalSources.set(id, source.text)
        this.clearDrafts()
      },
      write,
    )
  }
  private publish(
    next: DocumentState,
    action: string,
    direction?: Direction,
    complete?: () => void,
    persist?: (next: DocumentState) => Promise<void>,
    valid?: () => boolean,
  ) {
    const before = this.game.world
    const area = complete ? 'commands' : 'game'
    const changed = !sameData(next.world, before)
    if (!changed && !persist) {
      complete?.()
      return Promise.resolve(this.log(area, action, ok(undefined)))
    }
    this.atomic = complete ? 'publish' : undefined
    const run = async (): Promise<Result<void>> => {
      try {
        if (valid && !valid()) reject('panel.stale', [], '편집 대상이 변경되었습니다.')
        if (changed) {
          await this.install(next.world, valid)
          // An external installer may ignore the optional commit guard.
          if (valid && !valid()) {
            await this.install(before)
            reject('panel.stale', [], '편집 대상이 변경되었습니다.')
          }
        }
        if (persist) {
          try {
            await persist(next)
          } catch (error) {
            // Leave the inputs and history at their original revision if
            // durable publication fails after the visual preview.
            if (changed) await this.install(before)
            throw error
          }
        }
        if (changed) {
          if (direction) this.history.commit(direction, before)
          else this.history.remember(before)
          this.game = next
        }
        complete?.()
        return ok(undefined)
      } catch (error) {
        return err(asIssue(error, 'effect', 'world.install'))
      }
    }
    this.pending = run().then((result) => {
      this.pending = undefined
      this.atomic = undefined
      return this.log(area, action, result)
    })
    this.notify()
    return this.pending
  }
  private locked() {
    return this.log<void>(
      'game',
      'busy',
      err(issue('document.busy', { kind: 'rejection', message: '이전 변경 적용 중입니다.' })),
    )
  }
  async edit(changes: readonly WorldCommand[], valid?: () => boolean) {
    if (this.busy) return this.locked()
    const plan = planWorld(this.game, changes)
    if (!plan.ok) return this.log<void>('game', 'edit', plan)
    return this.publish(plan.value, 'edit', undefined, undefined, undefined, valid)
  }
  async travelGame(direction: Direction) {
    if (this.busy) return this.locked()
    const item = this.history.peek(direction)
    if (!item) return ok(undefined)
    return this.publish(
      { ...this.game, revision: this.game.revision + 1, world: defineWorld(JSON.parse(item)) },
      direction,
      direction,
    )
  }
  canLayout(direction: Direction) {
    return !!(direction === 'undo' ? this.past : this.future).length
  }
  layout(changes: readonly WorkspaceChange[], page = this.activeTab.id) {
    return this.replaceLayout(
      () => editSheet(this, page, changes),
      changes.map((c) => c.kind).join(','),
      undefined,
      changes.every((c) => c.kind === 'activate'),
    )
  }
  annotate(command: Annotation) {
    return this.replaceLayout(
      () => ({ workspace: this.workspace, notes: annotate(this, command) }),
      command.kind,
    )
  }
  exportLayout() {
    return savePackage(this)
  }
  openLayout(input: unknown) {
    return this.replaceLayout(() => openPackage(input), 'open', undefined, false, true)
  }
  replacePanel(resolve: () => Desk) {
    return this.replaceLayout(resolve, 'panel.replace')
  }
  travelLayout(direction: Direction) {
    const stack = direction === 'undo' ? this.past : this.future
    if (!stack.length) return ok(undefined)
    return this.replaceLayout(() => stack.at(-1)!, direction, direction)
  }
  private retainsPanel(id: string, workspace: Workspace, notes: Desk['notes']) {
    const saved = notes.tools.find((t) => t.id === id)
    const kind = saved?.kind ?? workspace.objects.find((t) => t.id === id)?.kind
    if (!kind || kind !== this.kind(id)) return false
    const current = this.definition(id)
    const incoming = registryFor(notes).get(kind, saved?.version)
    return (
      current === incoming ||
      (sameData(current, incoming) && sameData(boundSource(current), boundSource(incoming)))
    )
  }
  private checkedDesk({ workspace: next, notes }: Desk): Desk {
    const metadata = validateNotes(
      next,
      withPublished(withPublished(notes, this.published), this.projectTools?.editorLibrary),
    )
    if (!sameData(next.documents, this.workspace.documents))
      reject('workspace.document', ['documents'], '열린 월드와 작업 공간의 문서 참조가 다릅니다.')
    for (const [id, file] of this.widgets) {
      if (file.dirty && !this.retainsPanel(id, next, metadata))
        reject('ui.unsaved', ['objects', id], 'UI에서 선언을 저장하거나 이전 저장본으로 복원하세요.')
    }
    for (const id of [
      ...this.motions.keys(),
      ...this.drafts.keys(),
      ...this.sources.keys(),
      ...this.settings.keys(),
      ...this.properties.keys(),
      ...this.forms.keys(),
      ...this.copies.keys(),
    ]) {
      if (!this.retainsPanel(id, next, metadata))
        reject('draft.pending', ['objects', id], '먼저 입력을 적용하거나 취소하세요.')
    }
    return { workspace: next, notes: metadata }
  }
  private commitDesk(
    { workspace: next, notes: metadata }: Desk,
    direction?: Direction,
    navigation = false,
  ) {
    const current = this.workspace
    if (sameData(next, current) && sameData(metadata, this.notes)) return
    if (!navigation)
      rememberLayout({ workspace: current, notes: this.notes }, this.past, this.future, direction)
    for (const { id } of current.objects) {
      if (!this.retainsPanel(id, next, metadata)) {
        this.instances.release(id)
        this.entities.delete('tool/' + id)
        this.widgets.delete(id)
        this.signalSources.delete(id)
        this.scroll.delete(id)
        this.textViews.delete(id)
      }
    }
    this.syncSelections(next)
    this.workspace = next
    this.notes = metadata
    if (
      this.playback.baseline &&
      !next.objects.some((t) => {
        const panel = this.definition(t.id)
        return panel.capabilities.includes('run') && panel.base !== 'viewport'
      })
    )
      this.playback.dispose()
    // Selection is serialized, so an earlier approval must be reviewed
    // again. It has no undo entry and cannot supersede an applied group.
    if (
      navigation &&
      this.group?.base.layout === this.layoutRevision &&
      this.group.base.game === this.game.revision
    ) {
      this.group = { ...this.group, base: { ...this.group.base, layout: this.layoutRevision + 1 } }
    }
    this.layoutRevision++
  }
  private replaceLayout(
    resolve: () => Desk,
    action: string,
    direction?: Direction,
    navigation = false,
    loading = false,
  ) {
    if (this.atomic) return this.locked()
    return this.log(
      'workspace',
      action,
      attempt(
        () => {
          const checked = this.checkedDesk(resolve())
          if (loading) {
            // A reopened document cannot retain a live record handle or a command authority.
            for (const { id } of this.workspace.objects) {
              const { renderer } = this.definition(id)
              if (renderer === 'training' || renderer === 'bound') this.instances.release(id)
            }
            this.layoutLoad++
          }
          this.commitDesk(checked, direction, navigation)
        },
        'validation',
        'workspace.invalid',
      ),
    )
  }
  review(input: unknown, permissions: Permissions, steps?: readonly string[]): Result<Review> {
    const plan = prepare(this, input, permissions, steps)
    if (!plan.ok) return plan
    const checked = attempt(() => this.checkedDesk(plan.value.desk), 'validation', 'commands.invalid')
    if (!checked.ok) return checked
    this.reviews.set(plan.value.review, plan.value)
    return ok(plan.value.review)
  }
  cancelReview(review: Review) {
    this.reviews.delete(review)
  }
  applyReview(review: Review): Promise<Result<void>> {
    if (this.busy) return Promise.resolve(this.locked())
    const plan = this.reviews.get(review)
    this.reviews.delete(review)
    const validated = attempt(
      () => {
        if (!plan) reject('commands.approval', ['steps'], '승인을 취소했거나 이미 처리한 명령입니다.')
        checkBase(baseOf(this), review.base)
        return { game: plan.game, desk: this.checkedDesk(plan.desk) }
      },
      'validation',
      'commands.invalid',
    )
    if (!validated.ok) return Promise.resolve(this.log<void>('commands', 'approve', validated))
    const { game, desk } = validated.value
    return this.publish(game, 'apply.' + review.id, undefined, () => {
      this.commitDesk(desk)
      const base = baseOf(this)
      if (base.layout !== review.base.layout || base.game !== review.base.game)
        this.group = {
          id: review.id,
          direction: 'undo',
          base,
          layout: base.layout !== review.base.layout,
          game: base.game !== review.base.game,
        }
    })
  }
  canGroup(direction: Direction) {
    const g = this.group
    return (
      !!g &&
      g.direction === direction &&
      g.base.game === this.game.revision &&
      g.base.layout === this.layoutRevision &&
      (!g.layout || this.canLayout(direction)) &&
      (!g.game || !!this.history.peek(direction))
    )
  }
  async travelGroup(direction: Direction) {
    if (this.busy) return this.locked()
    const saved = this.group
    const state = attempt(
      () => {
        if (!saved || !this.canGroup(direction))
          reject('commands.intervening', ['base'], '이후 변경이 있어 그룹으로 되돌릴 수 없습니다.')
        const desk = saved.layout
          ? this.checkedDesk((direction === 'undo' ? this.past : this.future).at(-1)!)
          : undefined
        const game = saved.game
          ? {
              ...this.game,
              revision: this.game.revision + 1,
              world: defineWorld(JSON.parse(this.history.peek(direction)!)),
            }
          : this.game
        return { game, desk, group: saved }
      },
      'validation',
      'commands.invalid',
    )
    if (!state.ok) return this.log<void>('commands', direction, state)
    const { game, desk, group } = state.value
    return this.publish(game, direction + '.' + group.id, direction, () => {
      if (desk) this.commitDesk(desk, direction)
      this.group = { ...group, base: baseOf(this), direction: direction === 'undo' ? 'redo' : 'undo' }
    })
  }
}
