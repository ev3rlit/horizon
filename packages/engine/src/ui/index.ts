/**
 * Game screens and HUD: screen flow, layers, input, bindings to game values and confirmations.
 * @module
 */
import type { Frame } from '../time.js'
import { keyOf } from '../composition/model.js'
import type { GamePlan } from '../composition/simulation.js'
import { asIssue, attempt, EngineFault, issue, type EngineIssue } from '../result.js'
import { readUI, type UI, type ValueBinding } from './schema.js'
import { arrange, contains, type DisplayItem } from './layout.js'
import { bindings, empty, type ScreenSource } from './bindings.js'
import type { MeasureText, Presentation } from './presentation.js'
export * from './presentation.js'
export * from './messages.js'
export * from './schema.js'
export type { ScreenSource } from './bindings.js'
export type { DisplayItem, Rect } from './layout.js'
export type Pad = { next?: boolean; previous?: boolean; accept?: boolean; back?: boolean }
export type ScreenOptions = {
  measure?: MeasureText
  embedded?: boolean
  game?: GamePlan
  command?: (command: string) => void
  onError?: (error: EngineIssue) => void
  paint?: (items: readonly DisplayItem[]) => void
}
export type LocalInput = ReadonlyMap<string, () => void>

/** Serializable tree and a separate, mount-scoped input table. The frame
 * binding pass touches only existing widgets. It never runs React or a clock. */
export class Screen {
  private style?: Presentation
  private layoutCount = 0
  private data: UI = []
  private commands: DisplayItem[] = []
  private byId = new Map<string, DisplayItem>()
  private buttons: DisplayItem[] = []
  private bindings: DisplayItem[] = []
  private local: LocalInput = new Map()
  private width = 1280
  private height = 720
  private scale = 1
  private frame?: Frame
  private project = bindings([])
  private picture = empty()
  private focusId?: string
  private hoverId?: string
  private capture?: {
    id: string
    pointer: number
    command?: string
    handler?: () => void
    cancelled: boolean
  }
  private gamepad: Pad = {}
  constructor(private readonly options: ScreenOptions = {}) {}
  get tree(): readonly UI[number][] {
    return this.data
  }
  get items(): readonly DisplayItem[] {
    return this.commands
  }
  get focused() {
    return this.focusId
  }
  get presentation() {
    return this.style
  }
  get layouts() {
    return this.layoutCount
  }
  presentContext(frame: Presentation) {
    this.style = frame
    this.layout()
  }
  item(id: string) {
    return this.byId.get(id)
  }
  private paint() {
    for (const item of this.buttons) {
      const id = item.node.id
      item.focused = id === this.focusId
      item.hovered = id === this.hoverId
      item.pressed = id === this.capture?.id && !this.capture?.cancelled
    }
    try {
      this.options.paint?.(this.commands)
    } catch (error) {
      throw new EngineFault(
        issue('ui.paint', {
          phase: 'effect',
          context: { committed: true },
          cause: asIssue(error, 'effect', 'ui.host'),
        }),
      )
    }
  }
  private active(id: string) {
    const node = this.byId.get(id)?.node
    return node?.kind === 'button' && !node.disabled
  }
  private layout() {
    this.commands = arrange(
      this.data,
      this.width,
      this.height,
      this.scale,
      this.style,
      this.options.measure,
      this.options.embedded,
    )
    this.layoutCount++
    this.byId.clear()
    this.buttons = []
    this.bindings = []
    for (const item of this.commands) {
      const { node } = item
      if (node.id) this.byId.set(node.id, item)
      if (node.kind === 'button' && !node.disabled) this.buttons.push(item)
      if (node.kind === 'text' || node.kind === 'progress' || (node.kind === 'icon' && node.rotation))
        this.bindings.push(item)
    }
    if (this.focusId && !this.active(this.focusId)) this.focusId = undefined
    if (this.hoverId && !this.active(this.hoverId)) this.hoverId = undefined
    // Observe every committed binding, including A → B → A between pointer events.
    // Keep ownership of the cancelled release so it cannot reach a layer below.
    const press = this.capture
    if (press) {
      const node = this.byId.get(press.id)?.node
      if (
        node?.kind !== 'button' ||
        node.disabled ||
        node.command !== press.command ||
        this.local.get(press.id) !== press.handler
      )
        press.cancelled = true
    }
    this.resolve()
    this.paint()
  }
  private value(source: ValueBinding) {
    if (source.kind === 'frame') return this.picture.channels[source.path]
    return this.picture.values[keyOf(source)]
  }
  private resolve() {
    let dirty = false
    for (const item of this.bindings) {
      const { node } = item
      if (node.kind === 'icon') {
        const next = this.picture.angles.get(node)
        if (item.radians !== next) {
          item.radians = next
          dirty = true
        }
      } else if (node.kind === 'text') {
        const value = typeof node.value === 'string' ? node.value : this.value(node.value)
        const next =
          typeof value === 'string'
            ? value
            : value === undefined || !Number.isFinite(value)
              ? '—'
              : node.format === 'percent'
                ? Math.round(100 * value) + '%'
                : String(Math.round(value * 100) / 100)
        if (item.text !== next) {
          item.text = next
          dirty = true
        }
      } else if (node.kind === 'progress') {
        const value = typeof node.value === 'number' ? node.value : this.value(node.value)
        const next =
          value === undefined || !Number.isFinite(value)
            ? undefined
            : Math.max(0, Math.min(1, value / (node.max ?? 1)))
        if (item.ratio !== next) {
          item.ratio = next
          dirty = true
        }
      }
    }
    return dirty
  }
  commit(source: unknown, handlers: LocalInput = new Map()) {
    const data = readUI(source)
    const project = bindings(data, this.options.game)
    const picture = project(this.frame, this.picture.values, true)
    const local = new Map(handlers)
    this.data = data
    this.picture = picture
    this.project = project
    this.local = local
    this.layout()
  }
  tryCommit(source: unknown, handlers?: LocalInput) {
    return attempt(() => this.commit(source, handlers), 'compile', 'ui.commit')
  }
  resize(width: number, height: number, scale = Math.min(1.5, Math.max(1, height / 1000))) {
    if (![width, height, scale].every((n) => Number.isFinite(n) && n > 0))
      throw RangeError('잘못된 화면 크기입니다.')
    if (this.width === width && this.height === height && this.scale === scale) return
    this.width = width
    this.height = height
    this.scale = scale
    this.layout()
  }
  present(frame: Frame, source: ScreenSource = {}) {
    this.picture = this.project(frame, source)
    this.frame = frame
    if (this.resolve()) this.paint()
  }
  tryPresent(frame: Frame, source?: ScreenSource) {
    return attempt(() => this.present(frame, source), 'runtime', 'ui.present')
  }
  invalidate() {
    this.paint()
  }
  press(id: string) {
    const node = this.byId.get(id)?.node
    if (!node || node.kind !== 'button' || node.disabled) return false
    try {
      const handler = this.local.get(id)
      if (handler) handler()
      else if (node.command) this.options.command?.(node.command)
    } catch (error) {
      this.options.onError?.(asIssue(error, 'effect', 'ui.command'))
    }
    return true
  }
  focus(id?: string) {
    if (id !== undefined && !this.active(id)) return false
    if (this.focusId !== id) {
      this.focusId = id
      this.paint()
    }
    return true
  }
  hit(x: number, y: number) {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const item = this.buttons[i]
      if (contains(item.rect, x, y)) return item.node.id
    }
  }
  /** Cancel a captured command when an external target, authority or modal changes. */
  invalidatePress(id?: string) {
    if (!this.capture || this.capture.cancelled || (id && id !== this.capture.id)) return
    this.capture.cancelled = true
    this.paint()
  }
  pointer(kind: 'down' | 'up' | 'move' | 'cancel', x: number, y: number, pointer = 0): boolean {
    const id = this.hit(x, y)
    if (kind === 'down') {
      if (!id) {
        this.focus()
        return false
      }
      if (this.capture) return true
      const node = this.byId.get(id)?.node
      if (node?.kind !== 'button') return false
      this.capture = {
        id,
        pointer,
        command: node.command,
        handler: this.local.get(id),
        cancelled: false,
      }
      this.focusId = id
      this.hoverId = id
      this.paint()
      return true
    }
    if (kind === 'move') {
      if (this.capture?.pointer === pointer && this.capture.id !== id) this.capture.cancelled = true
      if (id !== this.hoverId) {
        this.hoverId = id
        this.paint()
      }
      return !!id || this.capture?.pointer === pointer
    }
    if (this.capture?.pointer !== pointer) return false
    const prev = this.capture
    this.capture = undefined
    this.hoverId = kind === 'up' ? id : undefined
    // Dispatch after consumption and before any re-entrant paint callback can retarget it.
    if (kind === 'up' && !prev.cancelled && prev.id === id) this.press(id)
    this.paint()
    return true
  }
  key(code: string, reverse = false): boolean {
    if (!this.buttons.length) return false
    const i = this.buttons.findIndex((item) => item.node.id === this.focusId)
    if (code === 'Escape') return i >= 0 && this.focus()
    if (code === 'Enter' || code === 'Space') return i >= 0 && this.press(this.focusId!)
    if (code !== 'Tab' && !['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(code))
      return false
    if (code !== 'Tab' && i < 0) return false
    const step = reverse || code === 'ArrowUp' || code === 'ArrowLeft' ? -1 : 1
    const next =
      i < 0
        ? step > 0
          ? 0
          : this.buttons.length - 1
        : (i + step + this.buttons.length) % this.buttons.length
    return this.focus(this.buttons[next].node.id)
  }
  pad(current: Pad) {
    const before = this.gamepad
    this.gamepad = { ...current }
    if (current.back && !before.back) return this.key('Escape')
    if (current.next && !before.next) return this.key('Tab')
    if (current.previous && !before.previous) return this.key('Tab', true)
    if (current.accept && !before.accept) return this.key('Enter')
    return false
  }
  clear() {
    this.style = undefined
    this.frame = undefined
    this.picture = empty()
    this.gamepad = {}
    this.focusId = this.hoverId = this.capture = undefined
    this.commit([])
  }
}
export * from './navigation.js'
export * from './flow.js'
import { declarations } from './definition.js'
import { compile as compileWidgets } from './run.js'
import { pack } from './authoring.js'
export type * from './definition-types.js'
export type { UIHost, UIScope, UISession, ViewNode, Effect } from './run.js'
/** Public, data-first composition and linking for widgets and editing tools. */
export const ui = Object.freeze({ ...declarations, compile: compileWidgets, pack })
export { migrateUI } from './migrate.js'
export { observeInterface, sampledRatio } from './observation.js'
