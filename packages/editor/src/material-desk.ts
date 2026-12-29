import { z } from 'zod'
import { createMaterialLibrary, libraryFor } from './material-library'
import {
  catalogEntries,
  catalogVariants,
  openCatalogEntry,
  catalogHost,
} from '../../../examples/rendering/materials/catalog'
import { compileContexts, set } from '../../engine/src/context'
import {
  materialInputDefaults,
  packMaterialGraph,
  restoreMaterialGraph,
  type MaterialBundle,
  materialEnvironmentEventSchema,
  createMaterialGraph,
  restoreMaterial,
  type MaterialEnvironmentEvent,
  type MaterialGraphCommand,
  type MaterialGraphSnapshot,
  type MaterialToolReport,
  type MaterialTile,
  type MaterialGraphEntry,
  type MaterialGraphFile,
  type MaterialSampleSet,
} from '@everlight/rendering/material'
import {
  functions,
  functionPalette,
  familySource,
  materialFamilies,
} from '../../../examples/rendering/materials/recipes'
import peeling from '../../../examples/rendering/materials/peeling.source.json'
import wall from '../../../docs/features/procedural-material/verification/wall.source.json'
import type { Editor } from './model/editor'
import type { MaterialPanelName } from './panels/material'
import type { Result } from '../../engine/src/result'
export type Ref = { ref: string; port?: string }
export type Call = MaterialGraphSnapshot['calls'][number]
export type Frame = {
  digest: string
  extentM?: readonly [number, number]
  finish: string
  tile: MaterialTile
  report: MaterialToolReport
  ms: number
}
export type Image = NonNullable<MaterialToolReport['preview']>
type Point = [number, number]
type Layout = {
  xy: Record<string, Point>
  notes: Record<string, string>
  groups: Record<string, string>
}
const emptyLayout = (): Layout => ({ xy: {}, notes: {}, groups: {} })
function layoutFor(layout: Layout, names: Set<string>, commands: readonly MaterialGraphCommand[] = []) {
  function project<T>(values: Record<string, T>) {
    const entries = new Map(Object.entries(values))
    for (const op of commands) {
      if (op.op === 'rename' && op.name !== op.as && entries.has(op.as)) {
        entries.set(op.name, entries.get(op.as)!)
        entries.delete(op.as)
      } else if (op.op === 'remove') entries.delete(op.as)
    }
    for (const id of entries.keys()) if (!names.has(id)) entries.delete(id)
    return Object.fromEntries(entries)
  }
  return { xy: project(layout.xy), notes: project(layout.notes), groups: project(layout.groups) }
}
export const grid = { extentM: [1.15, 1.15] as const }
export const previewExtent = (state: Pick<MaterialGraphSnapshot, 'catalog'>) =>
  state.catalog ? state.catalog.extentM : grid.extentM
export const config = { functions, palette: functionPalette }
export function ref(value: unknown): Ref | undefined {
  return value && typeof value === 'object' && 'ref' in value && typeof value.ref === 'string'
    ? (value as Ref)
    : undefined
}
export function picture(tile: MaterialTile): Image {
  const rgba: number[] = []
  for (let i = 0; i < tile.width * tile.height; i++) {
    const { color } = restoreMaterial(tile, i)
    rgba.push(
      ...color.map((n) =>
        Math.max(
          0,
          Math.min(255, Math.round(255 * (n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055))),
        ),
      ),
      255,
    )
  }
  return { width: tile.width, height: tile.height, rgba }
}
export function draw(image: Image) {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas
    .getContext('2d')!
    .putImageData(new ImageData(Uint8ClampedArray.from(image.rgba), image.width, image.height), 0, 0)
  return canvas
}
export function download(name: string, content: unknown) {
  const blob =
    content instanceof Blob
      ? content
      : new Blob([
          content instanceof Uint8Array
            ? Uint8Array.from(content)
            : typeof content === 'string'
              ? content
              : JSON.stringify(content, null, 2),
        ])
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
export const presets: Record<string, unknown> = {
  wall,
  peeling,
  ...Object.fromEntries(materialFamilies.map((m) => [m, familySource(m)])),
}
const named = z.string().regex(/^[A-Za-z][\w.-]*$/)
const annotations = z.record(named, z.string().max(2048))
const coordinate = z.number().min(-1_000_000).max(1_000_000)
const position = z.tuple([coordinate, coordinate])
const savedLayout = z.strictObject({
  xy: z.record(named, position),
  notes: annotations,
  groups: annotations,
})
const savedAsset = z.strictObject({
  file: z.unknown(),
  layout: savedLayout,
  otherLayouts: z.record(named, savedLayout).optional(),
  favorites: z.array(z.string()).max(2048),
  inputs: z.record(z.string(), z.number()),
  events: materialEnvironmentEventSchema.array().max(4096).optional(),
})
const bindings = Object.entries(materialInputDefaults)
const environment = compileContexts({
  version: 1,
  inputs: bindings.map(([id, initial]) => ({
    id,
    type: 'number' as const,
    unit: 'ratio',
    default: initial,
  })),
})
const desks = new WeakMap<Editor, MaterialDesk>()
export const defaultLibrary = createMaterialLibrary({
  entries: catalogEntries,
  variants: catalogVariants,
  open: openCatalogEntry,
})
export function deskFor(editor: Editor) {
  let desk = desks.get(editor)
  if (!desk) {
    desk = new MaterialDesk(editor)
    desks.set(editor, desk)
    editor.instances.own(':material', () => {
      desk!.close()
      desks.delete(editor)
    })
  }
  return desk
}
export class MaterialDesk {
  graph = createMaterialGraph({ ...config, source: wall })
  catalog = this.graph.catalog()
  spherePreview = false
  selected = ['paint']
  output?: Ref
  layout = emptyLayout()
  favorites = new Set<string>()
  events: MaterialEnvironmentEvent[] = []
  history: string[] = []
  timing?: { digest: string; ms: number | null }
  current?: Frame
  previous?: Frame
  reference?: MaterialSampleSet
  private contexts = environment.create()
  readonly scope = this.contexts.open({ id: 'material' })
  private readings: Record<string, number> = Object.freeze({ ...materialInputDefaults })
  get inputs() {
    return this.readings
  }
  set inputs(next: Record<string, number>) {
    this.scope.apply(bindings.map(([id, base]) => set(id, next[id] ?? base)))
    // All preview jobs see a single committed context revision.
    this.readings = Object.freeze(
      Object.fromEntries(bindings.map(([id]) => [id, Number(this.scope.read(id))])),
    )
  }
  message = ''
  busy = false
  path = '벽/콘크리트'
  previewError = ''
  private seq = 0
  private listeners = new Set<() => void>()
  private worker?: Worker
  private timer?: ReturnType<typeof setTimeout>
  private epoch = 0
  private cache = new Map<string, Frame>()
  hits = 0
  get cacheInfo() {
    return {
      entries: this.cache.size,
      hits: this.hits,
      bytes: [...this.cache.values()].reduce((n, f) => n + f.tile.width * f.tile.height * 64, 0),
    }
  }
  subscribe = (listen: () => void) => {
    this.listeners.add(listen)
    return () => {
      this.listeners.delete(listen)
    }
  }
  snapshot = () => this.seq
  refresh = () => {
    this.seq++
    for (const listener of this.listeners) listener()
  }
  get state() {
    return this.graph.read()
  }
  get extentM() {
    return previewExtent(this.state)
  }
  get call() {
    return this.state.calls.find((c) => c.options.as === this.selected.at(-1))
  }
  get assets() {
    return this.editor.notes.materials ?? []
  }
  constructor(
    readonly editor: Editor,
    path?: string,
    readonly library = libraryFor(editor, defaultLibrary),
  ) {
    const first = path ? this.assets.find((a) => a.path === path) : this.assets[0]
    if (first) this.loadAsset(first.path)
    else this.schedule()
  }
  open(mode: MaterialPanelName) {
    const result = this.editor.openToolTab('material-' + mode)
    if (!result.ok) this.error(result.error.message ?? result.error.code)
  }
  entry(use: string) {
    return this.catalog.find((c) => c.use === use)
  }
  error(message: string) {
    this.message = message
    this.refresh()
  }
  select(as: string, multi = false) {
    this.output = undefined
    this.selected = !multi
      ? [as]
      : this.selected.includes(as)
        ? this.selected.filter((v) => v !== as)
        : [...this.selected, as]
    this.refresh()
  }
  /** Coordinates are in workspace units. A drag never edits the material or restarts a bake. */
  place(positions: ReadonlyMap<string, Point>) {
    const names = new Set(this.state.calls.map((c) => c.options.as))
    const xy = { ...this.layout.xy }
    let changed = false
    for (const [id, point] of positions) {
      if (!names.has(id)) continue
      const parsed = position.safeParse(point)
      if (!parsed.success) return this.error('캔버스 좌표 범위를 벗어났습니다.')
      if (xy[id]?.[0] === point[0] && xy[id]?.[1] === point[1]) continue
      xy[id] = parsed.data
      changed = true
    }
    if (changed) {
      this.layout = { ...this.layout, xy }
      this.refresh()
    }
  }
  // Only the graph owns undo steps. Retain attributes for calls it may bring back.
  private layouts = new WeakMap<MaterialGraphSnapshot['source'], Layout>()
  private otherLayouts = new Map<string, Layout>()
  private revisions = new WeakMap<
    MaterialGraphSnapshot['source'],
    {
      path: string
      selected: string[]
      inputs: Record<string, number>
      events: MaterialEnvironmentEvent[]
    }
  >()
  private switchLayout(previous: MaterialGraphSnapshot, names: Set<string>, restored?: Layout) {
    // Call names are local to a finish. Moving "damage" on steel cannot move it on plaster.
    if (previous.source.id === this.state.source.id) {
      this.otherLayouts.set(previous.finish, this.layout)
    } else this.otherLayouts.clear()
    const layout = this.otherLayouts.get(this.state.finish) ?? restored
    this.otherLayouts.delete(this.state.finish)
    this.layout = layout ? layoutFor(layout, names) : emptyLayout()
  }
  private update(
    previous: MaterialGraphSnapshot,
    result: Result<MaterialGraphSnapshot>,
    action: string,
    commands: readonly MaterialGraphCommand[] = [],
  ) {
    if (!result.ok) {
      this.error(result.error.message ?? result.error.code)
      return false
    }
    this.message = ''
    this.output = undefined
    this.catalog = this.graph.catalog()
    const { calls, diff } = result.value
    const names = new Set(calls.map((c) => c.options.as))
    if (previous.source !== this.state.source) {
      this.revisions.set(previous.source, {
        path: this.path,
        selected: [...this.selected],
        inputs: this.inputs,
        events: this.events.slice(),
      })
      this.layouts.set(previous.source, this.layout)
      const restored = this.layouts.get(this.state.source)
      if (previous.finish !== this.state.finish || previous.source.id !== this.state.source.id)
        this.switchLayout(previous, names, restored)
      else if (
        diff.removed.length ||
        (restored && diff.added.length) ||
        commands.some((c) => c.op === 'remove' || c.op === 'rename')
      ) {
        const next = layoutFor(this.layout, names, commands)
        if (restored) {
          for (const id of diff.added) {
            if (Object.hasOwn(restored.xy, id)) next.xy[id] = restored.xy[id]
            if (Object.hasOwn(restored.notes, id)) next.notes[id] = restored.notes[id]
            if (Object.hasOwn(restored.groups, id)) next.groups[id] = restored.groups[id]
          }
        }
        this.layout = next
      }
    }
    this.selected = this.selected.filter((a) => names.has(a))
    if (diff.added.length || !this.selected.length)
      this.selected = [diff.added.at(-1) ?? calls.at(-1)?.options.as ?? ''].filter(Boolean)
    const saved = this.revisions.get(this.state.source)
    if (saved) {
      this.path = saved.path
      this.selected = saved.selected.filter((name) => names.has(name))
      this.inputs = saved.inputs
      this.events = saved.events.slice()
    }
    this.history = [action + ' · ' + result.value.digest.slice(0, 10), ...this.history].slice(0, 100)
    this.schedule()
    return true
  }
  apply(command: MaterialGraphCommand | MaterialGraphCommand[], expectedDigest?: string) {
    const commands = Array.isArray(command) ? command : [command]
    return this.update(
      this.state,
      this.graph.apply(command, expectedDigest),
      commands.map((c) => c.op + ('as' in c ? ' ' + (c.as ?? '') : '')).join(' → '),
      commands,
    )
  }
  undo() {
    return this.update(this.state, this.graph.undo(), '실행 취소')
  }
  redo() {
    return this.update(this.state, this.graph.redo(), '다시 실행')
  }
  portable() {
    return packMaterialGraph(this.graph.save(), catalogHost)
  }
  load(source: unknown, finish?: string) {
    if (source && typeof source === 'object' && 'kind' in source && source.kind === 'material.bundle') {
      try {
        const bundle = source as MaterialBundle
        source = restoreMaterialGraph(bundle, catalogHost, bundle.digest).save()
      } catch (error) {
        this.error(String(error))
        return false
      }
    }
    const ok = this.apply({ op: 'load', source, ...(finish ? { finish } : {}) })
    if (ok) {
      this.events = []
      this.inputs = { ...materialInputDefaults }
      this.otherLayouts.clear()
      this.layout = emptyLayout()
      this.path = this.state.finish
      this.selected = this.state.calls.length ? [this.state.calls[0].options.as] : []
      this.schedule()
    }
    return ok
  }
  /** Validate the complete closed definition set before opening or importing anything. */
  private candidate(use: string, variant?: string) {
    const file = this.library.resolve(use, variant)
    const result = this.graph.propose({ op: 'load', source: file })
    if (!result.ok) throw Error(result.error.message ?? result.error.code)
    const { valid, issues, calls, out, definitions } = result.value
    const call = calls.find((c) => c.options.as === out?.ref)
    if (!valid || !call || calls.length !== 1 || call.use !== definitions.at(-1)?.use)
      throw Error(use + ' · ' + (issues[0]?.message ?? '버전과 최종 호출을 확인하세요.'))
    return { file, call, definitions }
  }
  openCatalog(use: string, variant?: string) {
    try {
      const { file } = this.candidate(use, variant)
      if (!this.load(file)) return false
      const base = this.library.get(use)!.id + (variant ? '-' + variant : '')
      let path = base
      for (let i = 2; this.assets.some((item) => item.path === path); i++) path = base + '-' + i
      this.path = path
      this.refresh()
      return true
    } catch (error) {
      this.error(use + ' · ' + String(error))
      return false
    }
  }
  /** Compose with the current graph, retaining its output until an explicit connection is chosen. */
  catalogCommands(use: string, variant?: string, target?: { as: string; input: string }) {
    const { file, call, definitions } = this.candidate(use, variant)
    if (!file.catalog?.extentM) throw Error('실물 치수를 확인할 때까지 초안으로만 열 수 있습니다.')
    const { as: originalName, ...options } = call.options
    if (
      !this.state.calls.length &&
      !this.state.definitions.length &&
      this.state.source.program.compose.length === 2 &&
      !this.state.catalog
    )
      return { as: originalName, commands: [{ op: 'load', source: file } as MaterialGraphCommand] }
    const additions = this.newDefinitions(definitions)
    const commands: MaterialGraphCommand[] = []
    if (additions.length)
      commands.push({
        op: 'load',
        source: {
          ...this.graph.save(),
          definitions: [...this.state.definitions, ...additions],
          ...(!this.state.out && !this.state.catalog && { catalog: file.catalog }),
        },
      })
    const as = this.unique(call.use.split('@')[0])
    commands.push({ op: 'add', use: call.use, as, options })
    if (target) commands.push({ op: 'connect', ...target, from: { ref: as, port: 'value' } })
    return { as, commands }
  }
  addCatalog(use: string, xy?: Point, variant?: string) {
    try {
      if (xy && !position.safeParse(xy).success) throw Error('캔버스 좌표 범위를 벗어났습니다.')
      const { as, commands } = this.catalogCommands(use, variant)
      const preview = this.graph.propose(commands)
      if (!preview.ok) throw Error(preview.error.message ?? preview.error.code)
      if (this.state.valid && !preview.value.valid)
        throw Error(preview.value.issues[0]?.message ?? '연결을 확인하세요.')
      if (!this.apply(commands)) return false
      this.select(as)
      if (xy) this.place(new Map([[as, xy]]))
      return true
    } catch (error) {
      this.error(use + ' · ' + String(error))
      return false
    }
  }
  add(use: string, options: Record<string, unknown> = {}, xy?: Point) {
    if (xy && !position.safeParse(xy).success) {
      this.error('캔버스 좌표 범위를 벗어났습니다.')
      return false
    }
    const entry = this.entry(use)
    const commands: MaterialGraphCommand[] = [{ op: 'add', use, options }]
    const input = entry?.inputs.find((i) => i.kind === 'surface' && i.connectable)
    const out = entry?.outputs.find((i) => i.kind === 'surface')
    const prior = this.state.out
    if (out && input && prior && !options[input.id]) {
      const name = this.unique(use.split('@')[0])
      commands[0] = { op: 'add', as: name, use, options: { ...options, [input.id]: prior } }
      commands.push({ op: 'output', as: name, port: out.id })
    }
    const ok = this.apply(commands)
    if (ok && xy && this.call) this.place(new Map([[this.call.options.as, xy]]))
    return ok
  }
  unique(prefix: string) {
    let name = prefix,
      n = 1
    while (this.state.calls.some((c) => c.options.as === name)) name = prefix + ++n
    return name
  }
  set(as: string, input: string, value: unknown) {
    return this.apply({ op: 'set', as, input, value })
  }
  connect(as: string, input: string, from: Ref) {
    return this.apply({ op: 'connect', as, input, from })
  }
  saveAsset(path: string) {
    const key = path.trim()
    if (!key) return this.error('폴더와 이름을 입력하세요.')
    const data = JSON.stringify({
      file: this.graph.save(),
      layout: this.layout,
      ...(this.otherLayouts.size && { otherLayouts: Object.fromEntries(this.otherLayouts) }),
      favorites: [...this.favorites],
      inputs: this.inputs,
      events: this.events,
    })
    let thumbnail: string | undefined
    if (this.current?.digest === this.state.digest) {
      const c = document.createElement('canvas')
      c.width = c.height = 48
      c.getContext('2d')!.drawImage(draw(picture(this.current.tile)), 0, 0, 48, 48)
      thumbnail = c.toDataURL()
    }
    const result = this.editor.saveMaterials([
      { path: key, data, ...(thumbnail ? { thumbnail } : {}) },
      ...this.assets.filter((a) => a.path !== key),
    ])
    if (result.ok) {
      this.path = key
      this.error('')
    } else this.error(result.error.message ?? result.error.code)
  }
  readAsset(path: string): {
    file: MaterialGraphFile
    layout: Layout
    otherLayouts?: Record<string, Layout>
    favorites: string[]
    events?: MaterialEnvironmentEvent[]
    inputs: Record<string, number>
  } {
    const asset = this.assets.find((a) => a.path === path)
    if (!asset) throw Error('저장된 에셋이 없습니다.')
    const record = savedAsset.parse(JSON.parse(asset.data))
    const file = createMaterialGraph({ ...config, source: record.file }).save()
    return { ...record, file }
  }
  loadAsset(path: string) {
    try {
      const item = this.readAsset(path)
      if (!this.load(item.file)) return
      this.layout = layoutFor(item.layout, new Set(this.state.calls.map((c) => c.options.as)))
      this.otherLayouts = new Map(Object.entries(item.otherLayouts ?? {}))
      this.otherLayouts.delete(this.state.finish)
      this.path = path
      this.favorites = new Set(item.favorites)
      this.inputs = { ...materialInputDefaults, ...item.inputs }
      this.events = item.events ?? []
      this.schedule()
    } catch (e) {
      this.error(String(e))
    }
  }
  private newDefinitions(definitions: MaterialGraphFile['definitions']) {
    const known = new Map(this.state.definitions.map((def) => [def.use, def]))
    return definitions.filter((d) => {
      const old = known.get(d.use)
      if (old && JSON.stringify(old) !== JSON.stringify(d))
        throw Error(d.use + ' 버전의 함수 정의가 다릅니다.')
      return !old
    })
  }
  importFunctions(path: string) {
    try {
      const imported = this.newDefinitions(this.readAsset(path).file.definitions)
      if (!imported.length) return this.error('새로 추가할 사용자 함수가 없습니다.')
      return this.apply(imported.map((definition) => ({ op: 'define', definition })))
    } catch (e) {
      this.error(String(e))
    }
  }
  bind(input: string, value: number) {
    this.inputs = { ...this.inputs, [input]: value }
    this.schedule()
  }
  close() {
    this.epoch++
    clearTimeout(this.timer)
    this.worker?.terminate()
    this.contexts.dispose()
    this.listeners.clear()
  }
  schedule() {
    const epoch = ++this.epoch
    clearTimeout(this.timer)
    // Idle workers retain bounded intermediate planes. Superseding an in-flight
    // bake terminates its CPU work as well as invalidating its completion.
    if (this.busy && this.worker) {
      this.worker.terminate()
      this.worker = undefined
    }
    const { finish, digest, valid } = this.state
    const extentM = this.extentM
    const key = JSON.stringify([digest, this.inputs])
    this.busy = valid && !!extentM
    this.previewError = extentM ? '' : '실물 치수가 확인되지 않아 미리보기와 굽기를 보류합니다.'
    if (!valid || !extentM) {
      this.refresh()
      return
    }
    const accept = (frame: Frame, final: boolean) => {
      if (this.current && this.current.digest !== frame.digest) this.previous = this.current
      this.current = frame
      this.busy = !final
      this.refresh()
    }
    const cached = this.cache.get(key)
    if (cached) {
      this.hits++
      accept(cached, true)
      return
    }
    this.refresh()
    this.timer = setTimeout(() => {
      const start = performance.now()
      const worker = (this.worker ??= new Worker(new URL('./material-worker.ts', import.meta.url), {
        type: 'module',
      }))
      const stop = () => {
        worker.terminate()
        this.worker = undefined
        this.busy = false
      }
      const fail = (error: string) => {
        if (epoch === this.epoch) {
          stop()
          this.previewError = error
          this.refresh()
        }
      }
      worker.onerror = (e) => fail(e.message || '미리보기 작업 실패')
      worker.onmessage = ({
        data: { result, final },
      }: MessageEvent<{ result: Result<MaterialToolReport>; final: boolean }>) => {
        if (epoch !== this.epoch) return
        if (!result.ok) return fail(result.error.message ?? result.error.code)
        const report = result.value
        if (report.digest !== digest) return fail('미리보기와 작업 중인 판이 다릅니다.')
        if (!report.preview || !report.planes) return fail('베이크 결과가 없습니다.')
        const { width, height } = report.preview
        const tile = {
          x: 0,
          y: 0,
          width,
          height,
          planes: report.planes.map((p) => Float32Array.from(p)),
        }
        const frame = { digest, finish, extentM, tile, report, ms: performance.now() - start }
        if (final) {
          worker.onmessage = null
          worker.onerror = null
          if (this.cache.size >= 6) this.cache.delete(this.cache.keys().next().value!)
          this.cache.set(key, frame)
        }
        accept(frame, final)
      }
      worker.postMessage({
        source: this.graph.save(),
        finish,
        expectedDigest: digest,
        extentM,
        action: 'bake',
        inputs: this.inputs,
        call: [],
      })
    }, 95)
  }
}
export const describe = (port: MaterialGraphEntry['outputs'][number]) =>
  [port.kind, port.unit].filter(Boolean).join(' · ')

// A saved asset stays fixed while the main graph changes. Its worker and revision
// belong to the panel instance, even when a tab temporarily hides the panel.
const observations = new WeakMap<
  Editor,
  Map<string, { path: string; data: string; desk: MaterialDesk; release: () => void }>
>()
export function observation(editor: Editor, id: string, path: string) {
  let group = observations.get(editor)
  if (!group) {
    group = new Map()
    observations.set(editor, group)
  }
  const current = group.get(id)
  const item = editor.notes.materials?.find((a) => a.path === path)
  if (item && current?.path === path && item.data === current.data) return current.desk
  current?.release()
  if (!item) return deskFor(editor)
  const desk = new MaterialDesk(editor, path)
  const release = editor.instances.own(id, () => {
    desk.close()
    group.delete(id)
  })
  group.set(id, { desk, path, data: item.data, release })
  return desk
}
