import {
  ui,
  type UISession,
  type Effect,
  type Fields,
  type ViewNode,
  type Ref,
} from 'everlight-engine/ui'
import { restore } from 'everlight-engine/ui/authoring'
import { EngineFault, type Result } from 'everlight-engine/result'
import { panelPorts, readBoundPanel, type BoundPanel, type Receipt, type Status } from '../panels'
import { Observations, type PanelCounters } from './panel-observation'
import type { PanelSource, PanelAccess } from './panel-source'

const take = <T>(r: Result<T>): T => {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
function link(source: BoundPanel) {
  const { bundle, plan } = take(readBoundPanel(source))
  const { effects } = take(panelPorts(plan))
  const providers = Object.values(effects).map((ref) => ({ ...ref, build: '1', target: 'editor' }))
  const releases = Object.fromEntries(
    Object.entries(bundle.manifest).map(([pkg, entry]) => [pkg, entry.version]),
  )
  const {
    roots: [root],
    catalog,
  } = take(restore(bundle, { catalog: bundle.catalog, providers, releases }))
  const tool = catalog[root.pkg].find((d) => d.id === root.id && d.version === root.version)!
  return take(ui.compile(tool, catalog, { providers }))
}

type Held = { session: UISession; key: number; revision: number }
type RecordOfRequest = { signature: string; receipt: Receipt }

/** A controller is owned by one canvas instance, not by a React mount or panel definition. */
export class PanelSession {
  readonly counters: PanelCounters = {
    reads: Object.create(null),
    publications: 0,
    requests: 0,
    applied: 0,
    discarded: 0,
  }
  private readonly compiled
  private live?: UISession
  private prefix = ''
  private observation!: Observations
  private last: Status['last'] = 'idle'
  private code = ''
  private signature = ''
  private dispatching = false
  private receiptId?: string
  private readonly receipts = new Map<string, RecordOfRequest>()
  private readonly listeners = new Set<() => void>()
  private view: ViewNode | null = null
  private closed = false
  private needsRefresh = false
  constructor(
    readonly panel: BoundPanel,
    private source: PanelSource,
    access: PanelAccess,
    private locks = new Set<string>(),
  ) {
    this.compiled = link(panel)
    this.connect(access)
  }
  read = () => this.view
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  inspect() {
    return {
      ...this.counters,
      reads: { ...this.counters.reads },
      subscribers: this.listeners.size,
      active: !!this.live,
      receipt: this.receiptId ? this.receipt(this.receiptId) : undefined,
      last: this.last,
      code: this.code,
    }
  }
  receipt(id: string) {
    return this.receipts.get(id)?.receipt
  }
  private render() {
    this.view = this.live?.read() ?? null
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        /* One disconnected adapter cannot block revocation. */
      }
    }
  }
  private inputs() {
    const busy = this.last === 'pending'
    const { canApply, canFocus, ...values } = this.observation.inputs(busy)
    return { ...values, status: { busy, canApply, canFocus, last: this.last, code: this.code } }
  }
  private connect(access: PanelAccess) {
    // Profiles can restore the same kit in different processes with identical local counters.
    const prefix = (this.prefix = 'panel-' + crypto.randomUUID())
    const o = (this.observation = new Observations(
      this.panel.plan,
      this.source,
      access,
      prefix,
      this.counters,
    ))
    if (!o.capture()) throw new Error('panel.stale')
    const inputs = this.inputs()
    this.signature = JSON.stringify(inputs)
    this.live = take(
      take(
        this.compiled.prepare(
          {
            inputs,
            id: prefix,
            emit: (name, args) => {
              if (prefix === this.prefix) this.emit(name, args)
            },
            allowed: (ref, args) => prefix === this.prefix && this.permits(ref, args),
            request: (effect) => this.request(effect),
          },
          { mode: 'live' },
        ),
      ).commit(),
    )
    this.render()
  }
  // Clear the cached snapshot without calling any view listener. Owners revoke
  // every sibling first, so callbacks cannot observe another panel's old values.
  suspend() {
    const previous = this.live
    this.prefix = ''
    this.live = undefined
    this.view = null
    this.receiptId = undefined
    this.receipts.clear()
    this.observation.clear()
    this.signature = this.code = ''
    this.needsRefresh = false
    this.last = 'idle'
    previous?.revoke()
    previous?.dispose()
  }
  changeAccess(access: PanelAccess) {
    if (this.closed) return
    if (this.live) this.suspend()
    try {
      this.connect(access)
    } catch (error) {
      this.suspend()
      this.render()
      throw error
    }
  }
  dispose() {
    if (this.closed) return
    this.closed = true
    this.suspend()
    this.render()
    this.listeners.clear()
  }
  sync = () => {
    const session = this.live
    if (!session || this.dispatching) return
    const before = this.observation.revision
    if (!this.observation.capture(this.needsRefresh) || session !== this.live) return
    this.needsRefresh = false
    if (before !== this.observation.revision) session.invalidate()
    const inputs = this.inputs()
    const signature = JSON.stringify(inputs)
    if (signature !== this.signature) {
      take(session.update(inputs))
      this.counters.publications++
      this.signature = signature
    }
    if (this.view !== session.read()) this.render()
  }
  begin(node: ViewNode): Held | undefined {
    this.sync()
    const session = this.live
    if (!this.contains(node)) return
    const key = session?.begin(node.key)
    if (session && key !== undefined) return { session, key, revision: this.observation.revision }
  }
  release(held: Held) {
    this.sync()
    if (this.live !== held.session || this.observation.revision !== held.revision) {
      held.session.cancel(held.key)
      return false
    }
    return this.interact(() => held.session.release(held.key))
  }
  dispatch(node: ViewNode, kind = 'activate', args: Fields = {}) {
    this.sync()
    const session = this.live
    return (
      !!session &&
      this.contains(node) &&
      this.interact(() => session.dispatch(node.key, kind, args, node.generation).ok)
    )
  }
  private contains(node: ViewNode, current = this.view): boolean {
    return (
      !!current && (current === node || current.children.some((child) => this.contains(node, child)))
    )
  }
  private interact(send: () => boolean) {
    if (this.dispatching || !this.live) return false
    this.dispatching = true
    try {
      return send()
    } finally {
      this.dispatching = false
      this.sync()
    }
  }
  private emit(name: string, args: Fields) {
    const keys = Object.keys(args)
    if (
      name === 'refresh' &&
      !keys.length &&
      Object.values(this.panel.plan.reads).some((r) => r.op === 'play.instances')
    ) {
      this.needsRefresh = true
      return
    }
    if (this.last === 'pending' || !this.panel.plan.edit) return
    if (name === 'cancel' && !keys.length) this.observation.cancel()
    else if (
      name !== 'edit' ||
      keys.length !== 2 ||
      typeof args.field !== 'string' ||
      typeof args.raw !== 'string' ||
      !this.observation.edit(args.field, args.raw)
    )
      return
    this.last = 'idle'
    this.code = ''
  }
  private permits(ref: Ref, args: Fields) {
    if (!this.live || !this.observation.current() || ref.pkg !== 'editor' || ref.version !== 1)
      return false
    const count = Object.keys(args).length
    switch (ref.id) {
      case 'apply':
        return !count && this.observation.draft().changes.length > 0
      case 'focus':
        return !count && !!this.observation.focus()
      case 'restartLatest':
        return count === 1 && typeof args.key === 'string' && !!this.observation.resolve(args.key)
      default:
        return false
    }
  }
  /** Retry a delivery only inside the issuing mount and against its original arguments. */
  request(effect: Effect): Receipt {
    const { id, ref, args } = effect
    const rejected = (code: string): Receipt => ({ id, state: 'rejected', code })
    if (!this.live || !id.startsWith(this.prefix + '/')) return rejected('panel.stale')
    const signature = JSON.stringify([ref.pkg, ref.id, ref.version, args])
    const known = this.receipts.get(id)
    if (known) return signature === known.signature ? known.receipt : rejected('panel.denied')
    this.counters.requests++
    const record: RecordOfRequest = { signature, receipt: { id, state: 'pending' } }
    this.receiptId = id
    this.receipts.set(id, record)
    const o = this.observation
    const target = ref.id === 'restartLatest' ? o.resolve(String(args.key)) : undefined
    const lock = ref.id + '/' + (target ?? '')
    const denied =
      this.last === 'pending' || this.locks.has(lock)
        ? 'panel.busy'
        : !this.permits(ref, args)
          ? 'panel.denied'
          : ''
    if (denied) return (record.receipt = rejected(denied))
    const revision = o.revision
    const valid = () => !!this.live && this.observation === o && o.revision === revision && o.current()
    this.locks.add(lock)
    this.last = 'pending'
    this.code = ''
    const finish = (result: Receipt) => {
      this.locks.delete(lock)
      record.receipt = result
      if (result.state === 'applied') this.counters.applied++
      if (this.live && this.observation === o) {
        if (result.state === 'applied' && ref.id === 'apply') o.cancel()
        this.last = result.state
        this.code = 'code' in result ? result.code : ''
        this.sync()
      }
      return result
    }
    const success = () => finish({ id, state: 'applied' })
    const failure = (error: unknown) => {
      const code =
        error instanceof EngineFault ? error.data.code : error instanceof Error ? error.message : ''
      return finish(
        !valid() || code === 'panel.stale'
          ? rejected('panel.stale')
          : code === 'revision.conflict' || code === 'panel.denied' || code === 'panel.busy'
            ? rejected(code)
            : { id, state: 'failed', code: 'panel.install' },
      )
    }
    try {
      if (ref.id === 'focus') {
        const dest = o.focus()!
        this.source.focus(dest.feature, dest.view)
        return success()
      }
      const job =
        ref.id === 'apply'
          ? this.source.apply(o.draft().changes, valid)
          : this.source.restart(target!, valid)
      void job.then(success, failure)
      return record.receipt
    } catch (error) {
      return failure(error)
    }
  }
}
