import { z } from 'zod'
import { timeline, type Timeline } from '../../../engine/src/composition/frame'
import { eventValueSchema, id, type EventValue } from '../../../engine/src/composition/schema'
import { ref } from '../../../engine/src/composition/dsl'
import { telemetryOptionsSchema, type TelemetryOptions } from '../../../engine/src/composition/telemetry'
import type { Ref } from '../../../engine/src/composition/schema'
import { attempt, EngineFault, type EngineIssue } from '../../../engine/src/result'
import { checkTree } from '../../../engine/src/declarations'
import { reject, type DocumentState } from '../model/edit'
export const runCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['start', 'latest']), telemetry: telemetryOptionsSchema.optional() }),
  z.strictObject({ kind: z.enum(['stop', 'pause', 'resume', 'restart']) }),
  z.strictObject({ kind: z.literal('step'), seconds: z.number().positive().max(60) }),
  z.strictObject({ kind: z.literal('send'), entity: id, event: id, value: eventValueSchema.default(1) }),
])
type Recent = { kind: 'input' | 'output'; time: number; entity: string; name: string; value: EventValue }
type Action = Extract<
  ReturnType<Timeline['inspect']>['graph']['rules'][number]['trigger'],
  { kind: 'event' }
>

export class Playback {
  baseline?: DocumentState
  private runtime?: Timeline
  private collection?: TelemetryOptions
  private runId = 0
  get session() {
    return this.runId
  }
  get level() {
    return this.collection?.level ?? 'off'
  }
  telemetry() {
    return this.runtime?.telemetry()
  }
  explainCause(target: Ref) {
    return this.runtime?.explainCause(target)
  }
  recording() {
    return this.runtime?.recording()
  }
  private cleanups: Array<() => void> = []
  recent: Recent[] = []
  private seen = 0
  // Row i in the newest-first window is sequence (eventCount - i).
  get eventCount() {
    return this.seen
  }
  private inputs = 0
  private releases = 0
  time = 0
  rate = 1
  pauseAt?: number
  playing = false
  error?: EngineIssue
  last?: string
  private routes = new Map<string, Map<string, Action>>()
  constructor(private notify: () => void) {}
  events(entity?: string) {
    return entity ? [...(this.routes.get(entity)?.values() ?? [])] : []
  }
  private note(entry: Recent) {
    this.seen++
    this.recent.unshift(entry)
    if (this.recent.length > 32) this.recent.pop()
  }
  private start(baseline: DocumentState, telemetry?: TelemetryOptions) {
    const { simulation: score, seed } = baseline.world
    if (!score || score.enabled === false)
      reject('runtime.disabled', ['simulation'], '시뮬레이션이 활성화된 게임을 여세요.')
    const next = timeline(score, seed, { telemetry })
    const routes = new Map<string, Map<string, Action>>()
    for (const { entity, trigger } of next.inspect(0).graph.rules) {
      if (trigger.kind !== 'event') continue
      const registered = routes.get(entity) ?? new Map<string, Action>()
      registered.set(trigger.name, trigger)
      routes.set(entity, registered)
    }
    this.dispose()
    this.baseline = baseline
    this.runtime = next
    this.collection = telemetry
    this.runId++
    this.routes = routes
    this.playing = true
    this.cleanups = [
      next.subscribeOutput((e) =>
        this.note({ kind: 'output', time: e.time, entity: e.entity, name: e.name, value: e.value }),
      ),
      next.subscribeError((error) => {
        this.error = error
      }),
    ]
  }
  command(document: DocumentState, input: unknown) {
    this.error = undefined
    const result = attempt(
      () => {
        checkTree(input)
        const cmd = runCommand.parse(input)
        if (cmd.kind === 'stop') {
          this.dispose()
          return '실행 사본을 닫았습니다.'
        }
        if (cmd.kind === 'start' || cmd.kind === 'latest') {
          this.start(document, cmd.telemetry ?? (cmd.kind === 'latest' ? this.collection : undefined))
          return '편집본 v' + document.revision + ' 실행'
        }
        if (!this.runtime || !this.baseline) reject('runtime.stopped', [], '먼저 플레이를 시작하세요.')
        if (cmd.kind === 'restart') {
          this.start(this.baseline, this.collection)
          return '실행 기준 v' + this.baseline.revision + '에서 다시 시작'
        }
        if (cmd.kind === 'send') {
          if (!this.routes.get(cmd.entity)?.has(cmd.event))
            reject(
              'input.unbound',
              ['event'],
              '이 대상에 등록되지 않은 이벤트입니다. ' + cmd.entity + ' · ' + cmd.event,
            )
          const rev = this.runtime.recordingRevision
          const delivered = this.runtime.trySend(this.time, cmd.event, cmd.value, cmd.entity)
          if (this.runtime.recordingRevision !== rev) {
            this.inputs++
            this.note({
              kind: 'input',
              time: this.time,
              entity: cmd.entity,
              name: cmd.event,
              value: cmd.value,
            })
          }
          if (!delivered.ok) throw new EngineFault(delivered.error)
          return cmd.entity + ' · ' + cmd.event + ' 전달 · 입력 ' + this.inputs + '회'
        }
        if (cmd.kind === 'step') {
          this.playing = false
          this.advance(cmd.seconds)
          return this.time.toFixed(3) + '초'
        }
        this.playing = cmd.kind === 'resume'
        return this.playing ? '계속 실행' : '일시 정지'
      },
      'validation',
      'runtime.command',
    )
    this.last = result.ok ? result.value : undefined
    if (!result.ok) this.error = result.error
    this.notify()
    return result
  }
  private advance(dt: number) {
    if (!this.runtime) return
    const result = this.runtime.tryPlayTo(this.time + dt)
    if (!result.ok) throw new EngineFault(result.error)
    this.time = result.value
  }
  tick(seconds: number) {
    if (!this.playing) return
    const result = attempt(
      () => {
        const end = this.pauseAt
        const dt = seconds * this.rate
        if (end === undefined || this.time + dt < end) this.advance(dt)
        else {
          if (end > this.time) this.advance(end - this.time)
          this.playing = false
          this.pauseAt = undefined
        }
      },
      'runtime',
      'runtime.advance',
    )
    if (!result.ok) {
      this.error = result.error
      this.playing = false
    }
    this.notify()
  }
  read(entity: string, field: string, path: string[] = []) {
    if (!this.runtime) reject('runtime.stopped', [], '먼저 플레이를 시작하세요.')
    return this.runtime.read(this.time, ref(entity, field, ...path))
  }
  value(entity: string, component: string, path: string[] = []) {
    if (!this.runtime) reject('runtime.stopped', [], '먼저 플레이를 시작하세요.')
    return this.runtime.value(this.time, ref(entity, component, ...path))
  }
  metrics() {
    return {
      revision: this.baseline?.revision,
      playing: this.playing,
      time: this.time,
      inputs: this.inputs,
      subscriptions: this.cleanups.length,
      releases: this.releases,
      recent: this.recent,
      error: this.error,
    }
  }
  dispose() {
    this.playing = false
    for (const stop of this.cleanups) stop()
    this.cleanups = []
    if (this.runtime) {
      this.runtime.dispose()
      this.releases++
    }
    this.baseline = undefined
    this.runtime = undefined
    this.collection = undefined
    this.error = undefined
    this.last = undefined
    this.time = 0
    this.pauseAt = undefined
    this.inputs = 0
    this.seen = 0
    this.recent = []
    this.routes.clear()
  }
}
