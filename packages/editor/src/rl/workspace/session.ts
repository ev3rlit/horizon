import { trainingPanels } from '../../panels/training'
import type { Editor } from '../../model/editor'
import { connect, type Run, type Connection, type SelectionReport, type TimelineRow } from '../client'
import { createImport } from '../client/import'
import { history as fromSpellimals } from '../spellimals/history'
import type { Step, TrainingHistory } from '../platform/types'
import { arenaHistory, arenaRows } from '../tasks/arena'
import type { ArenaRow } from '../records/types'
import { ordered, resolveSelection } from './selection'

type Manager = Parameters<Parameters<typeof connect>[0]>[0]
type Importer = ReturnType<typeof createImport>
const initial = (): Manager => ({ runs: [], owner: false, connected: false, skipped: 0 })
const reason = (e: unknown) => (e instanceof Error ? e.message : '기록을 열 수 없습니다.')

// Only the explicitly selected inputs hold a reference to a source. A wire
// reads the provider's current value, never a copy of a folder permission.
export type Source = {
  id: number
  revision: number
  managed?: { instance?: string; id: string; attemptId: string }
  file?: Importer
  arena?: ArenaRow[]
  report?: SelectionReport
  history?: TrainingHistory
  rows: TimelineRow[]
  close?: () => void
  verifying?: boolean
  error?: string
}
type Cursor = {
  slot?: string
  key?: string
  follow?: boolean
  fixed?: boolean
  index?: number
  frame?: number
  speed?: number
  alternative?: number
}
type Node = {
  id: string
  kind: string
  direct?: Source
  manager?: boolean
  loading?: Importer
  error?: string
  runFrom?: string
  decisionFrom?: string
  origin?: string
  cursor: Cursor
}
export type View = {
  node: Node
  source?: Source
  run?: Run
  selected?: TimelineRow
  step?: Step
  slot?: string
  live?: boolean
  index: number
  mismatch: boolean
  arenaIndex: number
}

function record(source: Source, report: SelectionReport) {
  source.report = report
  source.history =
    report.training ?? (report.adapter === 'spellimals' ? fromSpellimals(report) : undefined)
  source.rows = ordered<TimelineRow>(report.timeline ?? report.rows)
}
// Attached CLI jobs have no owning live monitor. A zero in their transport
// summary is not evidence that no transition reached the learner.
export function trainingCounts(report?: SelectionReport, run?: Run) {
  const live = run?.phase === 'attached' ? undefined : run
  const events = report?.trainer ?? []
  const buffered = events.findLast((e) => e.kind === 'Buffered')?.buffered
  const updates = events.filter((e) => e.kind === 'UpdateSucceeded').length
  return {
    steps: live?.steps ?? report?.counts.steps ?? run?.steps,
    buffered: report?.training?.buffered ?? live?.buffered ?? buffered,
    updates:
      report?.training?.updates ??
      live?.updates ??
      (updates || (buffered !== undefined && !events.some((e) => e.kind === 'Gap') ? 0 : undefined)),
  }
}
export const dual = (kind: string) => kind === 'rl-trainer' || kind === 'rl-rewards'
export const needsDecision = (kind: string) =>
  [
    'rl-environment',
    'rl-hand',
    'rl-replay',
    'rl-mask',
    'rl-observation',
    'rl-seats',
    'rl-fork',
  ].includes(kind)

const sessions = new WeakMap<Editor, TrainingSession>()
export function trainingSession(editor: Editor) {
  const existing = sessions.get(editor)
  if (existing) return existing
  const created = new TrainingSession(editor)
  sessions.set(editor, created)
  return created
}

/** Session data survives portal removal and tab switching. The editor owns
 * tool identities (including the lifetime of an id reused after deletion). */
export class TrainingSession {
  private readonly nodes = new Map<string, Node>()
  private readonly listeners = new Set<() => void>()
  private stop?: () => void
  private revision = 0
  private nextId = 1
  private connection?: Connection
  private epoch = 0
  private notes?: Editor['notes']
  private views = new Map<string, View>()
  status = initial()
  lastSeen = ''
  busy = ''
  fault = ''
  started = ''
  constructor(
    private editor: Pick<Editor, 'notes' | 'subscribe' | 'instances'>,
    private openManager = connect,
    private importer = createImport,
  ) {}
  snapshot = () => this.revision
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    if (!this.stop) {
      this.stop = this.editor.subscribe(this.sync)
      this.sync()
    }
    return () => {
      this.listeners.delete(fn)
    }
  }
  private sync = () => {
    if (this.notes === this.editor.notes) return
    this.notes = this.editor.notes
    const wires = this.notes.bindings ?? []
    for (const tool of this.notes.tools) {
      if (!trainingPanels.some((p) => p.id === tool.kind && (tool.version ?? 1) === p.version)) continue
      const { id, kind } = tool
      let node = this.nodes.get(id)
      if (!node) {
        node = { id, kind, cursor: {} }
        this.nodes.set(id, node)
        this.editor.instances.own(id, () => this.drop(id))
      }
      const input = (port: string) =>
        wires.find((w) => w.to.tool === id && w.to.port === port)?.from.tool
      const run = input('run'),
        decision = input('decision')
      if (node.runFrom !== run || node.decisionFrom !== decision) {
        if (node.runFrom !== run || needsDecision(kind)) this.release(node)
        node.runFrom = run
        node.decisionFrom = decision
        node.cursor = {}
      }
    }
    this.disconnectUnused()
    this.publish()
  }
  private release(node: Node) {
    node.loading?.closeImport()
    node.loading = undefined
    node.error = undefined
    const previous = node.direct
    node.direct = undefined
    node.manager = false
    if (previous && !this.sources().includes(previous)) previous.close?.()
  }
  private drop(id: string) {
    const node = this.nodes.get(id)
    if (!node) return
    this.nodes.delete(id)
    this.release(node)
    this.disconnectUnused()
    this.views.clear()
    this.notes = undefined
    if (!this.nodes.size) {
      this.stop?.()
      this.stop = undefined
    }
  }
  private disconnectUnused() {
    if (!this.connection || Array.from(this.nodes.values()).some((n) => n.manager)) return
    this.epoch++
    this.connection.close()
    this.connection = undefined
    this.status = initial()
    this.busy = this.started = this.lastSeen = this.fault = ''
  }
  sources() {
    return Array.from(
      new Set(Array.from(this.nodes.values()).flatMap((n) => (n.direct ? [n.direct] : []))),
    )
  }
  private publish() {
    this.views.clear()
    // Resolve hidden providers too. A selection change in a hidden tab
    // must clear stale pins before the same source becomes visible again.
    for (const { id } of this.nodes.values()) this.view(id)
    this.revision++
    this.listeners.forEach((fn) => fn())
  }
  view(id: string): View | undefined {
    const cached = this.views.get(id)
    if (cached) return cached
    const node = this.nodes.get(id)
    if (!node) return
    const upstream = node.decisionFrom ? this.view(node.decisionFrom) : undefined
    const source = node.runFrom
      ? this.view(node.runFrom)?.source
      : node.decisionFrom && needsDecision(node.kind)
        ? upstream?.source
        : node.direct
    const origin = source && source.id + '/' + source.revision
    if (node.origin !== origin) {
      node.origin = origin
      node.cursor = {}
    }
    const mismatch = !!source && !!upstream?.source && source !== upstream.source
    const rows = source?.rows ?? []
    const cursor = node.cursor
    const run =
      source?.managed &&
      this.status.runs.find(
        (r) => r.id === source.managed!.id && r.attemptId === source.managed!.attemptId,
      )
    let selected: TimelineRow | undefined
    let arenaIndex = cursor.index ?? 1
    if (node.decisionFrom && !cursor.fixed) {
      if (!mismatch && source === upstream?.source) {
        selected = upstream?.selected
        arenaIndex = upstream?.arenaIndex ?? 1
      }
    } else if (needsDecision(node.kind) || node.kind === 'rl-decisions' || dual(node.kind)) {
      selected = resolveSelection(rows, cursor.key, cursor.follow ?? (!!run && !cursor.fixed))
    }
    // Both wire providers publish the same selection. Browsing an environment
    // must not change the active run or any other observer's local cursor.
    const steps = source?.history?.steps ?? []
    let step: Step | undefined
    if (node.decisionFrom && !cursor.fixed) {
      if (!mismatch && source === upstream?.source) step = upstream?.step
    } else if (
      node.kind === 'rl-environments' ||
      node.kind === 'rl-environment' ||
      (!rows.length && (needsDecision(node.kind) || node.kind === 'rl-decisions' || dual(node.kind)))
    ) {
      if (source?.arena && node.kind !== 'rl-environments' && node.kind !== 'rl-environment') {
        step = steps[arenaIndex - 1]
      } else if (cursor.slot && cursor.follow) {
        // Managed live rooms are selectable before the first transition commits.
        step = steps.findLast((row) => row.slot === cursor.slot)
        if (rows.length) selected = rows.find((row) => row.key === step?.key)
      } else {
        step = resolveSelection(
          steps,
          cursor.key,
          cursor.follow ?? (node.kind === 'rl-environments' || node.kind === 'rl-environment' || !!run),
        )
      }
    } else if (selected) step = steps.find((s) => s.key === selected?.key)
    if (step && rows.length && selected?.key !== step.key)
      selected = rows.find((r) => r.key === step!.key)
    if (source?.arena && step) arenaIndex = step.decision
    const nextKey = step?.key ?? selected?.key
    if (cursor.key !== nextKey) {
      cursor.frame = cursor.alternative = undefined
      if (nextKey || (node.decisionFrom && !cursor.fixed)) cursor.key = nextKey
    }
    const fromWire = !!node.decisionFrom && !cursor.fixed
    const slot = fromWire ? upstream?.slot : (cursor.slot ?? step?.slot ?? run?.worldView?.slots[0])
    const live =
      !!slot &&
      !!run?.worldView?.slots.includes(slot) &&
      !mismatch &&
      (fromWire
        ? !!upstream?.live
        : (node.kind === 'rl-environments' || node.kind === 'rl-environment') && cursor.follow !== false)
    const view = {
      slot,
      live,
      node,
      source,
      run,
      selected,
      step,
      mismatch,
      arenaIndex,
      index: selected ? rows.indexOf(selected) : -1,
    }
    this.views.set(id, view)
    return view
  }
  select(view: View, row: TimelineRow, follow = false) {
    if (
      this.nodes.get(view.node.id) !== view.node ||
      this.view(view.node.id)?.source !== view.source ||
      !view.source?.rows.includes(row)
    )
      return
    Object.assign(view.node.cursor, {
      key: row.key,
      follow,
      fixed: !!view.node.decisionFrom,
      frame: undefined,
      alternative: undefined,
    })
    this.publish()
  }
  selectWorld(view: View, slot: string) {
    const current = this.view(view.node.id)
    if (
      current?.node !== view.node ||
      current.source !== view.source ||
      !current.run?.worldView?.slots.includes(slot)
    )
      return
    view.node.cursor = { slot, follow: true }
    this.publish()
  }
  async worldFrame(view: View, slot: string, after: number, signal: AbortSignal) {
    const { node, run, source } = view
    const connection = this.connection
    if (!connection?.worldFrame || !run || !this.status.connected) return
    const matches = () => {
      const current = this.view(node.id)
      return (
        current?.node === node &&
        current.source === source &&
        current.slot === slot &&
        current.live &&
        current.run?.id === run.id &&
        current.run.attemptId === run.attemptId &&
        connection === this.connection
      )
    }
    if (signal.aborted || !matches()) return
    const result = await connection.worldFrame(run, slot, after, signal)
    if (!signal.aborted && matches() && result?.slot === slot && result.sequence > after) return result
  }
  selectStep(view: View, step: Step, follow = false) {
    const current = this.view(view.node.id)
    if (
      current?.node !== view.node ||
      current.source !== view.source ||
      !current.source?.history?.steps.includes(step)
    )
      return
    view.node.cursor = {
      key: step.key,
      follow,
      fixed: !!view.node.decisionFrom,
      index: current.source.arena ? step.decision : undefined,
    }
    this.publish()
  }
  follow(view: View) {
    if (this.view(view.node.id)?.node !== view.node) return
    view.node.cursor = { follow: true, key: view.step?.key }
    this.publish()
  }
  selectArena(view: View, index: number) {
    view.node.cursor = { index, fixed: !!view.node.decisionFrom }
    this.publish()
  }
  pin(view: View, fixed: boolean) {
    const { cursor } = view.node
    cursor.fixed = fixed
    cursor.index = view.arenaIndex
    cursor.follow = false
    this.publish()
  }
  private fresh(): Source {
    return { id: this.nextId++, revision: 0, rows: [] }
  }
  choose(node: Node, source?: Source) {
    if (node.direct === source && source) return
    this.release(node)
    node.direct = source
    node.manager = !!source?.managed
    this.disconnectUnused()
    this.publish()
  }
  arena(node: Node) {
    try {
      const arena = arenaRows()
      this.choose(node, { ...this.fresh(), arena, history: arenaHistory(arena) })
    } catch (e) {
      node.error = reason(e)
      this.publish()
    }
  }
  async open(node: Node, files?: File[]) {
    node.loading?.closeImport()
    node.error = undefined
    const file = (node.loading = this.importer())
    this.publish()
    try {
      const report = await (files ? file.openFiles(files) : file.openDesktop())
      if (node.loading !== file || !report) return
      const source = this.fresh()
      source.file = file
      source.close = () => file.closeImport()
      record(source, report)
      node.loading = undefined
      this.choose(node, source)
    } catch (e) {
      if (node.loading === file) node.error = reason(e)
    } finally {
      if (node.loading === file) {
        file.closeImport()
        node.loading = undefined
        this.publish()
      }
    }
  }
  async verify(source: Source) {
    if (source.verifying || !source.file || source.report?.adapter !== 'spellimals') return
    source.verifying = true
    source.error = undefined
    this.publish()
    try {
      const report = await source.file.verifyOffline()
      if (this.sources().includes(source)) record(source, report)
    } catch (e) {
      source.error = reason(e)
    } finally {
      source.verifying = false
      if (this.sources().includes(source)) this.publish()
    }
  }
  connect(node: Node) {
    node.manager = true
    if (this.connection) {
      if (this.status.instance || !this.status.error) return
      this.connection.close()
      this.status = initial()
    }
    const epoch = ++this.epoch
    this.connection = this.openManager((status) => {
      if (epoch !== this.epoch) return
      if (this.status.instance && this.status.instance !== status.instance)
        this.busy = this.started = this.fault = this.lastSeen = ''
      this.status = status
      if (status.connected) {
        this.lastSeen = new Date().toLocaleTimeString('ko')
        for (const source of this.sources()) {
          const m = source.managed
          if (!m) continue
          if (
            m.instance !== status.instance ||
            !status.runs.some((r) => r.id === m.id && r.attemptId === m.attemptId)
          ) {
            for (const owner of this.nodes.values())
              if (owner.direct === source) {
                owner.direct = undefined
                owner.error = '관리자 또는 실행 시도가 바뀌었습니다. 다시 선택하세요.'
              }
            source.close?.()
          }
        }
      }
      this.publish()
    })
    this.publish()
  }
  load(node: Node, run: Run) {
    const connection = this.connection
    if (!connection || !this.status.connected || !this.status.runs.includes(run)) return
    const existing = this.sources().find(
      (s) => s.managed?.id === run.id && s.managed.attemptId === run.attemptId,
    )
    if (existing) return this.choose(node, existing)
    const source = this.fresh()
    source.managed = { instance: this.status.instance, id: run.id, attemptId: run.attemptId }
    this.choose(node, source)
    source.close = connection.select(
      run,
      (report) => {
        if (!this.sources().includes(source) || report.runId !== run.id) return
        record(source, report)
        this.publish()
      },
      () => {
        if (!this.sources().includes(source)) return
        source.revision++
        source.report = undefined
        source.history = undefined
        source.rows = []
        this.publish()
      },
    )
  }
  viewStarted(node: Node) {
    const destination = this.nodes.get(node.runFrom ?? node.id)
    const run = this.status.runs.find((r) => r.id === this.started)
    if (destination && run) this.load(destination, run)
  }
  async control(
    node: Node,
    action: 'claim' | 'start' | 'pause' | 'resume' | 'stop',
    code = '',
    run?: Run,
    preset?: string,
  ) {
    const c = this.connection
    if (
      !c ||
      this.busy ||
      !this.status.connected ||
      this.nodes.get(node.id) !== node ||
      (node.kind !== 'rl-control' && node.kind !== 'rl-session')
    )
      return
    if (action !== 'claim' && !this.status.owner) return
    const manager = this.status.instance
    const current = () => c === this.connection && manager === this.status.instance
    node.manager = true
    this.fault = ''
    this.busy = action === 'claim' ? '소유권 확인 중' : '접수 확인 중'
    this.publish()
    try {
      if (action === 'claim') await c.claim(code.trim())
      else if (action === 'start') {
        const id = await c.start(preset)
        if (current()) this.started = id
      } else {
        const target = this.view(node.id)?.run
        if (
          !run?.canControl ||
          run.pending ||
          !target?.canControl ||
          target.pending ||
          target.id !== run.id ||
          target.attemptId !== run.attemptId ||
          target.revision !== run.revision
        )
          throw Error('대상 또는 실행 상태가 변경됐습니다. 다시 확인하세요.')
        await c.command(run, action)
      }
    } catch (e) {
      if (current()) this.fault = reason(e)
    } finally {
      if (current()) {
        this.busy = ''
        this.publish()
      }
    }
  }
}
