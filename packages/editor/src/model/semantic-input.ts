import { declarationSource } from '../../../engine/src/authoring'
import * as input from '../../../engine/src/input'
import * as device from '../../../engine/src/device'
import * as pattern from '../../../engine/src/pattern'
import { EngineFault, type Result } from '../../../engine/src/result'
import type { InputResponses } from '../../../cli/src/input-responses.js'

function checked<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

export function openExample() {
  const jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
  const sprint = input.action('Sprint', { type: 'boolean', aggregate: 'any' })
  const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
  const document = input.define({
    actions: [jump, sprint, move],
    contexts: [
      input.context('Character', {
        priority: 10,
        mappings: [
          input.bind('jumpKey', device.keyboard('Space'), jump, pattern.pressed()),
          input.bind('jumpPad', device.gamepad('South'), jump, pattern.pressed()),
          input.bind('sprint', device.keyboard('ShiftLeft'), sprint, pattern.hold({ ms: 200 })),
          input.bind('stick', device.gamepad('LeftStick'), move, {
            transform: { deadZone: 0.15, power: 2 },
          }),
        ],
      }),
    ],
  })
  return checked(
    input.open(checked(input.compile(document)), {
      player: 'p1',
      scope: 'editor',
      record: true,
      trace: true,
      authorize: () => true,
    }),
  )
}

export const pretty = (value: unknown) => JSON.stringify(value, null, 2)

export type InputOwner = {
  responses?: InputResponses
  devices?: () => readonly { id: string; kind: string; connected: boolean; assigned?: string }[]
  authorizeReplay?: input.Options['authorize']
}

/** One draft and one checked plan shared by every projection, including duplicated tools. */
export class InputDesk {
  private version = 0
  private listeners = new Set<() => void>()
  private sequence = 0
  private orphans: input.Profile['overrides'] = {}
  private pendingOrphans?: input.Profile['overrides']
  readonly session: input.Session
  readonly defaults: input.Document
  readonly defaultRevision: number
  base: number
  text: string
  selection = ''
  preview?: input.Plan
  fault = ''
  note = ''
  events: input.ActionEvent[] = []
  replayed?: input.ActionEvent[]
  readonly owner?: InputOwner
  constructor(session: input.Session, owner?: InputOwner) {
    this.session = session
    this.owner = owner
    this.defaults = session.plan.document
    this.base = session.revision
    this.defaultRevision = this.base
    this.text = pretty(this.defaults)
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.version
  publish() {
    this.version++
    this.listeners.forEach((fn) => fn())
  }
  get dirty() {
    return this.text !== pretty(this.session.plan.document) || this.base !== this.session.revision
  }
  get plan() {
    return this.preview ?? this.session.plan
  }
  run(fn: () => void) {
    this.fault = ''
    this.note = ''
    try {
      fn()
    } catch (error) {
      this.fault =
        error instanceof EngineFault
          ? [error.data.code, error.data.path.join('.')].filter(Boolean).join(' · ')
          : '선택한 데이터를 읽을 수 없습니다.'
    }
    this.publish()
  }
  draft(value: string) {
    this.text = value
    this.preview = undefined
    this.pendingOrphans = undefined
    this.note = this.fault = ''
    this.publish()
  }
  private parse() {
    return checked(declarationSource(this.text, 'yaml').read())
  }
  inspect() {
    this.run(() => {
      this.preview = checked(this.session.edit(this.parse(), this.base, true))
      this.note = '미리보기 · 실행 중인 판본은 유지됩니다.'
    })
  }
  patch(change: (next: input.Document) => void) {
    this.run(() => {
      const next = structuredClone(
        checked(input.compile(this.parse(), this.session.plan.catalog)).document,
      )
      change(next)
      // Form edits are atomic. A failed field must not strand every control on an invalid draft.
      const candidate = checked(this.session.edit(next, this.base, true))
      this.text = pretty(candidate.document)
      this.preview = candidate
      this.note = '미리보기 · 변경 적용 전'
    })
  }
  /** Only user preferences travel in this file. Action and Context edits belong to the declaration. */
  profile(): input.Profile {
    const overrides: input.Profile['overrides'] = structuredClone(this.pendingOrphans ?? this.orphans)
    for (const context of this.plan.document.contexts) {
      const base = this.defaults.contexts.find((item) => item.id === context.id)
      for (const rule of context.mappings) {
        const before = base?.mappings.find((item) => item.id === rule.id)
        if (!before) continue
        const diff: input.Profile['overrides'][string] = {}
        if (rule.from !== before.from) diff.channel = rule.from
        if (rule.trigger?.op === 'toggle' && before.trigger?.op !== 'toggle') diff.toggle = true
        for (const key of ['deadZone', 'power', 'scale'] as const) {
          const value = rule.transform?.[key]
          if (value !== undefined && value !== before.transform?.[key]) diff[key] = value
        }
        const invert = rule.transform?.invert
        if (invert !== undefined && invert !== before.transform?.invert) diff.invert = invert
        if (Object.keys(diff).length) overrides[context.id + '.' + rule.id] = diff
      }
    }
    return { version: 1, player: this.session.player, base: this.defaultRevision, overrides }
  }
  loadProfile(text: string) {
    this.run(() => {
      const user = input.profileSchema.parse(checked(declarationSource(text, 'yaml').read()))
      const { plan, orphans } = checked(
        input.profile(this.defaults, {
          player: this.session.player,
          base: this.defaultRevision,
          catalog: this.session.plan.catalog,
          user,
        }),
      )
      this.preview = checked(this.session.edit(plan.document, this.base, true))
      this.pendingOrphans = Object.fromEntries(orphans.map((key) => [key, user.overrides[key]!]))
      this.text = pretty(plan.document)
      this.note = orphans.length ? '연결되지 않은 매핑 · ' + orphans.join(', ') : '개인 설정 미리보기'
    })
  }
  cancel() {
    this.preview = undefined
    this.pendingOrphans = undefined
    this.base = this.session.revision
    this.text = pretty(this.session.plan.document)
    this.note = this.fault = ''
    this.publish()
  }
  commit(op: 'edit' | 'undo' | 'redo') {
    this.run(() => {
      if (op === 'edit') checked(this.session.edit(this.parse(), this.base))
      else checked(this.session[op](this.base))
      if (op === 'edit' && this.pendingOrphans) this.orphans = this.pendingOrphans
      this.cancel()
      this.note = '판본 ' + this.base + ' 적용'
      this.replayed = undefined
    })
  }
  step(ms: number, sample?: { channel: string; value: unknown }) {
    this.run(() => {
      const atUs = Math.max(0, this.session.throughUs) + Math.round(ms * 1000)
      if (sample) {
        checked(
          this.session.injectRaw({
            sourceId: 'inputEditor',
            sourceEpoch: this.session.generation,
            player: this.session.player,
            scope: this.session.scope,
            generation: this.session.generation,
            sequence: this.sequence + 1,
            atUs,
            ...sample,
          }),
        )
        this.sequence++
      }
      if (this.owner) {
        this.note = sample
          ? '접수됨 · 실행 중인 세션이 다음 경계를 확정합니다.'
          : '세션의 시계는 실행 소유자가 관리합니다.'
        return
      }
      const report = checked(this.session.advance(atUs))
      this.events = [...this.events, ...report.events].slice(-128)
      this.replayed = undefined
      this.note = report.events.length + '개 사건 · ' + atUs + ' µs'
    })
  }
  replay(kind: 'raw' | 'semantic', speed: number, throughUs?: number) {
    this.run(() => {
      const recording = this.session.recording()
      const origin = checked(input.compile(recording.document, this.session.plan.catalog))
      this.replayed = checked(
        input.replay(origin, recording, {
          scope: this.session.scope,
          player: this.session.player,
          generation: this.session.generation,
          // Only the isolated example owns its injected stream. Attached sessions supply their own grant.
          authorize: this.owner ? this.owner.authorizeReplay : () => true,
          kind,
          speed,
          throughUs,
        }),
      )
      this.note = kind + ' · ' + this.replayed.length + '개 사건 재생'
    })
  }
}
