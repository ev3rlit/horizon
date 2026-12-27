import {
  Component,
  createContext,
  createElement,
  type Attributes,
  type ReactNode,
  type Ref,
} from 'react'
import reconciler from 'react-reconciler'
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js'
import {
  Screen,
  widgetSchema,
  type Widget,
  type Group,
  type Rect,
  type Rotation,
} from '../../engine/src/ui'
import { asIssue, type EngineIssue } from '../../engine/src/result'

export type WidgetHandle = { readonly id?: string; readonly rect?: Rect; focus: () => boolean }
type Kind = Widget['kind']
type Props<K extends Kind> = Attributes &
  Omit<Extract<Widget, { kind: K }>, 'kind'> & { ref?: Ref<WidgetHandle> } & (K extends Group['kind']
    ? { children?: ReactNode }
    : { children?: never }) &
  (K extends 'button' ? { onPress?: () => void } : { onPress?: never }) &
  (K extends 'icon' ? { rotation?: Rotation } : {})
function element<K extends Kind>(kind: K) {
  return (props: Props<K>) => createElement('everlight-' + kind, props)
}
export const Panel = element('panel')
export const Stack = element('stack')
export const Button = element('button')
export const Text = element('text')
export const Icon = element('icon')
export const Progress = element('progress')

export class UIBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

type HostProps = {
  children?: ReactNode
  ref?: Ref<WidgetHandle>
  onPress?: () => void
  [name: string]: unknown
}
type Parent = { children: Instance[] }
type Instance = Parent & {
  widget: Widget
  press?: () => void
  hidden?: boolean
  handle: WidgetHandle
}
type Container = Parent & {
  screen: Screen
  active: Set<Instance>
  flush: () => void
}
function attributes(type: string, props: HostProps) {
  const { children, ref, onPress, ...raw } = props
  if (!type.startsWith('everlight-')) throw Error('게임 UI 노드가 필요합니다.')
  const values = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined))
  const widget = widgetSchema.parse({ ...values, kind: type.slice('everlight-'.length) })
  if (
    onPress !== undefined &&
    (widget.kind !== 'button' || typeof onPress !== 'function' || widget.command)
  )
    throw Error('버튼에는 동작 하나만 지정하세요.')
  return { widget, press: onPress }
}
function make(type: string, props: HostProps, root: Container): Instance {
  const item: Instance = {
    ...attributes(type, props),
    children: [],
    handle: {
      get id() {
        return item.widget.id
      },
      get rect() {
        return item.widget.id && root.active.has(item)
          ? root.screen.item(item.widget.id)?.rect
          : undefined
      },
      focus: () => !!item.widget.id && root.active.has(item) && root.screen.focus(item.widget.id),
    },
  }
  return item
}
function remove(parent: Parent, child: Instance) {
  const at = parent.children.indexOf(child)
  if (at >= 0) parent.children.splice(at, 1)
}
function insert(parent: Parent, child: Instance, before?: Instance) {
  if (before === child) return
  remove(parent, child)
  const at = before ? parent.children.indexOf(before) : -1
  if (at < 0) parent.children.push(child)
  else parent.children.splice(at, 0, child)
}
// Stable by handler identity so a cosmetic reconciler update preserves a held press.
const synchronous = new WeakMap<() => void, () => void>()
function collect(parent: Parent, handlers: Map<string, () => void>, live: Set<Instance>): unknown[] {
  return parent.children
    .filter((child) => !child.hidden)
    .map((child) => {
      live.add(child)
      const node = child.widget
      if (node.kind === 'button' && child.press) {
        const action = child.press
        let handler = synchronous.get(action)
        if (!handler) {
          handler = () => renderer.flushSyncFromReconciler(action)
          synchronous.set(action, handler)
        }
        handlers.set(node.id, handler)
      }
      if (node.kind === 'panel' || node.kind === 'button' || node.kind === 'stack')
        return { ...node, children: collect(child, handlers, live) }
      if (child.children.length) throw Error('잎 노드에는 자식을 둘 수 없습니다.')
      return node
    })
}
let priority: number = NoEventPriority
const noop = () => {}
const host = Object.freeze({})
// Keep the experimental reconciler protocol in one adapter. This is a
// secondary renderer, with no DOM, hydration, persistence or portal services.
type Config = reconciler.HostConfig<
  string,
  HostProps,
  Container,
  Instance,
  never,
  never,
  never,
  never,
  never,
  WidgetHandle,
  typeof host,
  never,
  ReturnType<typeof setTimeout>,
  -1,
  null,
  null,
  never,
  never,
  never,
  never
>
const config: Config = {
  rendererVersion: '0.2.0',
  rendererPackageName: 'everlight-engine',
  extraDevToolsConfig: null,
  bindToConsole: (_name, args) => () => console.error(...args),
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  isPrimaryRenderer: false,
  getRootHostContext: () => host,
  getChildHostContext: () => host,
  getPublicInstance: (item) => item.handle,
  prepareForCommit: () => null,
  resetAfterCommit: (root) => root.flush(),
  preparePortalMount: noop,
  createInstance: make,
  createTextInstance() {
    throw Error('글자는 Text의 value로 지정하세요.')
  },
  appendInitialChild: insert,
  appendChild: insert,
  appendChildToContainer: insert,
  insertBefore: insert,
  insertInContainerBefore: insert,
  removeChild: remove,
  removeChildFromContainer: remove,
  clearContainer: (root) => {
    root.children.length = 0
  },
  finalizeInitialChildren: () => false,
  shouldSetTextContent: () => false,
  commitUpdate(item, type, _before, after) {
    Object.assign(item, attributes(type, after))
  },
  hideInstance: (item) => {
    item.hidden = true
  },
  unhideInstance: (item) => {
    item.hidden = false
  },
  scheduleTimeout: (fn, ms) => setTimeout(fn, ms),
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: noop,
  afterActiveInstanceBlur: noop,
  prepareScopeUpdate: noop,
  getInstanceFromScope: () => null,
  detachDeletedInstance: (item) => {
    item.press = undefined
  },
  NotPendingTransition: null,
  HostTransitionContext: createContext(null),
  setCurrentUpdatePriority: (next) => {
    priority = next
  },
  getCurrentUpdatePriority: () => priority,
  resolveUpdatePriority: () => priority || DefaultEventPriority,
  resetFormInstance: noop,
  requestPostPaintCallback: (callback) => setTimeout(() => callback(performance.now()), 0),
  shouldAttemptEagerTransition: () => false,
  trackSchedulerEvent: noop,
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1,
  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: () => null,
  suspendInstance: noop,
  suspendOnActiveViewTransition: noop,
  waitForCommitToBeReady: () => null,
  getSuspendedCommitReason: () => null,
}
const renderer = reconciler(config)
export function gameRoot(screen: Screen, options: { onError?: (issue: EngineIssue) => void } = {}) {
  let closed = false,
    commits = 0
  const report = (error: unknown) => options.onError?.(asIssue(error, 'effect', 'ui.render'))
  const container: Container = {
    screen,
    children: [],
    active: new Set(),
    flush() {
      const actions = new Map<string, () => void>(),
        live = new Set<Instance>()
      try {
        const data = collect(container, actions, live)
        const outcome = screen.tryCommit(data, actions)
        if (
          outcome.ok ||
          (outcome.error.code === 'ui.paint' && outcome.error.context.committed === true)
        ) {
          container.active = live
          commits++
        }
        if (!outcome.ok) options.onError?.(outcome.error)
      } catch (error) {
        report(error)
      }
    },
  }
  const root = renderer.createContainer(
    container,
    ConcurrentRoot,
    null,
    false,
    null,
    'ev',
    report,
    report,
    report,
    noop,
    null,
  )
  function render(node: ReactNode) {
    if (closed) throw Error('닫힌 UI 루트입니다.')
    renderer.updateContainerSync(node, root, null, null)
    renderer.flushSyncWork()
    renderer.flushPassiveEffects()
  }
  return {
    render,
    get commits() {
      return commits
    },
    dispose() {
      if (closed) return
      render(null)
      closed = true
      container.active.clear()
      screen.clear()
    },
  }
}
