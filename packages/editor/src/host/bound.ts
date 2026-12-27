import { ticks } from '../../../engine/src/chrono/ticks'
import { ref } from '../../../engine/src/composition/dsl'
import type { Editor } from '../model/editor'
import { beginField, type Property, type WorldCommand } from '../model/edit'
import { shaderPaths, surfacePaths, type Parameter } from '../model/parameters'
import type { Cause, EventWindow, NumberField, Plan, Read, RunMetrics, Sample } from '../panels'
import { fieldInfo } from '../panels/controls'
import { entityTarget } from '../panels/game-tools'
import type { Playback } from '../panels/playback'
import { featureCamera } from './bound-focus'
import { unavailable, type PanelSource, type Samples } from './panel-source'
import type { Scene } from './scene'
import type { Sessions } from './sessions'

const ready = <T>(value: T): Sample<T> => ({ state: 'ready', ready: true, value })
const unsupported = { state: 'unsupported', ready: false } as const
const stopped = { state: 'stopped', ready: false } as const
const empty = { state: 'empty', ready: false } as const

type Numeric = Extract<Read, { op: 'feature.number' | 'world.parameter' }>

function numeric(editor: Editor, read: Numeric, feature?: string): Sample<NumberField> {
  const path = read.op === 'world.parameter' ? (read.path as Parameter) : undefined
  if (path && surfacePaths.includes(path) && !shaderPaths(editor.game.world).includes(path))
    return unsupported
  try {
    const { value, unit, min, max } = fieldInfo(
      editor.game,
      read.op === 'feature.number'
        ? { source: 'feature', field: read.field }
        : { source: 'parameter', field: read.path },
      feature,
    )
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      unit &&
      min !== undefined &&
      max !== undefined
    )
      return ready({ current: value, unit, min, max })
  } catch {
    // An optional field can disappear when the selected structure changes.
  }
  return unsupported
}

function events(run: Playback, entity: string, limit: number): Sample<EventWindow> {
  const recent = run.recent
  const rows: EventWindow['rows'] = []
  let matching = 0
  for (const [index, event] of recent.entries()) {
    if (event.entity !== entity) continue
    matching++
    if (rows.length >= limit) continue
    rows.push({
      key: 'e' + run.session + '-' + (run.eventCount - index),
      tick: ticks(event.time),
      kind: event.kind,
      name: event.name,
      value: JSON.stringify(event.value),
    })
  }
  return ready({ rows, retained: recent.length, omitted: run.eventCount - recent.length, matching })
}
function name(values: Samples, key: string) {
  const sample = values[key]
  return sample?.ready && typeof sample.value === 'string' ? sample.value : undefined
}
function cause(run: Playback, read: Read, values: Samples): Sample<Cause> {
  if (read.op !== 'run.number') return unsupported
  const entity = name(values, read.entity)
  if (!entity) return empty
  const result = run.explainCause(ref(entity, read.component, ...(read.path ?? [])))
  if (!result?.ok) return unsupported
  const { coverage, omitted, entries, target } = result.value
  const changes: Cause['changes'] = []
  for (const { state, seq, tick, data } of entries) {
    if (state === 'committed' && data.kind === 'change' && data.target === target)
      changes.push({ key: 'c' + run.session + '-' + seq, tick, before: data.before, after: data.after })
  }
  return ready({ coverage, omitted, changes })
}

function visibleView(editor: Editor, scene: Scene, id: string) {
  const key = editor.propertiesOf(id).view
  if (typeof key !== 'string' || !key) return
  const view = scene.views.get(key)
  if (!view?.visible || !view.canvas.isConnected || view.parked || view.abort.signal.aborted) return
  const target = editor.workspace.objects.find((t) => t.id === key)
  if (
    target?.kind !== 'viewport' ||
    target.document !== editor.game.id ||
    editor.renderer(key) !== 'viewport' ||
    editor.canvasOf(id) !== editor.canvasOf(key)
  )
    return
  return view
}

/** Bind exactly the current editor instance. Reading does not own a player or start a clock. */
export function editorSource(
  editor: Editor,
  scene: Scene,
  sessions: Sessions,
  id: string,
  plan: Plan,
): PanelSource {
  const requested = Object.values(plan.reads)
  const entity = requested.find((r) => r.op === 'selection.entity')
  const feature = requested.some((r) => r.op === 'selection.feature')
  const camera = requested.some((r) => r.op === 'view.target')
  const playing = requested.some((r) => r.op.startsWith('run.'))
  const copies = requested.some((r) => r.op === 'play.instances')
  const run = editor.playback
  const selected = (scope: 'canvas' | 'tool' | 'workspace') => {
    const target = entityTarget(editor, id, 'target', scope)
    return target && editor.game.world.simulation?.game.entities.some((e) => e.id === target)
      ? target
      : undefined
  }
  const structure = () => {
    const target = editor.target(id)
    return target
      ? editor.game.world.architecture.features.find((item) => item.id === target)
      : undefined
  }
  const mounted = () => !editor.leaving && editor.workspace.objects.some((t) => t.id === id)
  const guard = () => {
    if (!mounted()) return 'closed'
    const view = camera ? visibleView(editor, scene, id) : undefined
    return JSON.stringify([
      editor.game.id,
      editor.game.revision,
      entity && (entity.scope === 'canvas' ? editor.canvasOf(id) : entity.scope),
      entity && selected(entity.scope),
      feature && editor.target(id),
      view?.id,
      view?.instance,
    ])
  }
  const playersStamp = () => (copies ? sessions.playersStamp() : '')
  return {
    guard,
    playersStamp,
    stamp() {
      return JSON.stringify([
        guard(),
        playersStamp(),
        playing && [!!run.baseline, run.session, run.time, run.eventCount],
      ])
    },
    read(read, reads, values) {
      if (!mounted()) return unavailable
      if (read.op.startsWith('run.') && !run.baseline) return stopped
      switch (read.op) {
        case 'selection.entity': {
          const target = selected(read.scope)
          return target ? ready(target) : empty
        }
        case 'selection.feature': {
          const target = structure()
          return target?.id ? ready(target.id) : empty
        }
        case 'feature.number':
          return numeric(editor, read, name(values, read.feature))
        case 'world.parameter':
          return numeric(editor, read)
        case 'view.target': {
          const view = visibleView(editor, scene, id)
          return view ? ready(view.id) : empty
        }
        case 'document.revision':
          return ready(editor.game.revision)
        case 'play.instances':
          return ready(sessions.snapshotPlayers())
        case 'run.number': {
          const actor = name(values, read.entity)
          if (!actor) return empty
          try {
            const value = run.value(actor, read.component, read.path)
            return typeof value === 'number' && Number.isFinite(value) ? ready(value) : unsupported
          } catch {
            return unsupported
          }
        }
        case 'run.cause':
          return cause(run, reads[read.field], values)
        case 'run.metrics': {
          const metrics = run.level === 'off' ? undefined : run.telemetry()?.metrics
          if (!metrics) return unavailable
          const { stages, evaluations, changes, outputs, failures, omitted } = metrics
          return ready<RunMetrics>({ stages, evaluations, changes, outputs, failures, omitted })
        }
        case 'run.events': {
          const actor = name(values, read.entity)
          return actor ? events(run, actor, read.limit) : empty
        }
      }
    },
    async apply(changes, valid) {
      const current = editor.game
      const start = guard()
      const owns = () => mounted() && current === editor.game && start === guard() && valid()
      if (!owns()) throw Error('panel.stale')
      if (editor.busy) throw Error('panel.busy')
      const editable = new Set(plan.edit?.fields.map((key) => plan.reads[key]))
      const edits = changes.map(({ read, value }): WorldCommand => {
        if (!editable.delete(read)) throw Error('panel.denied')
        if (read.op !== 'feature.number' && read.op !== 'world.parameter') throw Error('panel.denied')
        const feature = read.op === 'feature.number' ? editor.target(id) : undefined
        const info = numeric(editor, read, feature)
        if (!info.ready || !Number.isFinite(value) || value < info.value.min || value > info.value.max)
          throw Error('panel.denied')
        if (read.op === 'world.parameter')
          return {
            kind: 'parameter',
            document: current.id,
            revision: current.revision,
            path: read.path as Parameter,
            unit: info.value.unit,
            value,
          }
        if (!feature) throw Error('panel.stale')
        return { ...beginField(current, feature, read.field as Property), value }
      })
      const result = await editor.edit(edits, owns)
      if (!result.ok) throw Error(owns() ? result.error.code : 'panel.stale')
    },
    focus(target, key) {
      if (!plan.focus || !mounted()) throw Error('panel.stale')
      const feature = structure()
      const view = visibleView(editor, scene, id)
      if (!feature || feature.id !== target || !view || view.id !== key) throw Error('panel.stale')
      view.camera = featureCamera(feature)
      scene.invalidate()
    },
    async restart(key, valid) {
      if (!plan.restartLatest) throw Error('panel.denied')
      try {
        await sessions.restartLatest(key, () => mounted() && valid())
      } catch (error) {
        if (error instanceof Error && ['panel.stale', 'panel.busy'].includes(error.message)) throw error
        throw Error('panel.install', { cause: error })
      }
    },
  }
}
