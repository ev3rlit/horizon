import { z } from 'zod'
import { eventValueSchema } from '../composition/schema.js'
import { outputSchema } from '../composition/events.js'
import { ticks } from '../chrono/ticks.js'
import type { LinkedProject } from '../worlds/definition.js'
import { id } from '../identifier.js'
import { worldSnapshotSchema, type WorldSnapshot } from '../worlds/snapshot.js'
import { deadline } from '../worlds/clock.js'
import { submit } from './commands.js'
import { sampleSchema } from './time.js'
import { deny } from './execution-port.js'
import type { LinkedRoom } from './link.js'
import { sameData } from '../declarations.js'

const number = z.int().nonnegative()
const positive = number.positive()
const point = z.strictObject({ steps: positive, positionUs: number })
const consumed = { kind: z.literal('final'), step: positive, inputUs: number, point }
const entry = z.strictObject({
  request: submit,
  order: positive,
  outcome: z
    .discriminatedUnion('status', [
      z.strictObject({ ...consumed, status: z.literal('applied') }),
      z.strictObject({ ...consumed, status: z.literal('rejected'), code: z.string() }),
      z.strictObject({
        kind: z.literal('final'),
        step: positive,
        point,
        status: z.literal('cancelled'),
        code: z.literal('hosting.cancelled'),
      }),
    ])
    .or(z.strictObject({ kind: z.literal('accepted'), step: positive })),
})
const player = z.strictObject({
  participantId: id,
  seat: id,
  peer: id,
  epoch: positive,
  retired: z.boolean(),
  accepted: number,
  finalized: number,
  entries: z.array(entry),
})
const reservation = z.strictObject({ order: positive, receivedUs: number, receivedOrder: positive })
const held = z.tuple([
  z.string(),
  z.strictObject({ participantId: id, until: positive, value: eventValueSchema.optional() }),
])
const delivery = z.strictObject({ slot: id, revision: positive, index: number, output: outputSchema })
const joint = z.strictObject({
  number: positive,
  after: number,
  rows: z.array(z.strictObject({ participantId: id, actions: z.array(submit) })),
})
const receipt = z.strictObject({ seq: positive, steps: number, positionUs: number, elapsedUs: number })
const archive = z.strictObject({
  world: worldSnapshotSchema as z.ZodType<WorldSnapshot>,
  participants: z.array(player),
  reservations: z.array(reservation),
  held: z.array(held),
  order: number,
  decision: joint.optional(),
  last: z.strictObject({ sample: sampleSchema, receipt }).optional(),
  outbox: z.array(delivery),
  acknowledged: number,
  halted: z.boolean(),
})
export type Archive = z.infer<typeof archive>
export type Participant = z.infer<typeof player>
export type Delivery = Readonly<z.infer<typeof delivery>>
export function keys(room: LinkedRoom, seat: string, action: string) {
  const channel = room.timing?.channel(action)
  return channel
    ? [seat + ':' + channel, ...(channel.startsWith('group:') ? ['action:' + action] : [])]
    : []
}
export function activeDecision(state: Archive, room: LinkedRoom) {
  return (
    !!state.decision &&
    state.world.clock.steps < state.decision.after + room.timing!.policy.decisionSteps
  )
}

// Validate relationships as well as field types before claiming a revision.
// In particular an accepted entry must have one and only one funding stamp.
export function decode(
  raw: unknown,
  project: LinkedProject,
  room: LinkedRoom,
  roomId: string,
  slot: string,
  term: number,
  revision: number,
) {
  const { data: s, success } = archive.safeParse(raw)
  if (!success) deny('incompatible')
  const {
    clock: { steps, elapsed },
    simulation,
    mode,
    status,
    definition,
    inbox,
  } = s.world
  const { source, hz } = room.definition.spec.clock
  const history = room.spec.commands!.history
  if (
    mode !== 'live' ||
    (status !== 'running' && !(status === 'paused' && source !== 'manual' && s.last)) ||
    definition !== room.spec.world ||
    s.world.scenes.length !== room.definition.spec.scenes.length ||
    s.world.scenes.some(({ id, scene, origin }, i) => {
      const placement = room.definition.spec.scenes[i]
      return origin !== 0 || id !== placement.id || scene !== placement.scene
    }) ||
    inbox.length ||
    simulation.tick !== deadline(steps, hz) ||
    s.acknowledged > revision ||
    s.reservations.length > room.definition.spec.capacity
  )
    deny('incompatible')
  const ids = new Set<string>(),
    seats = new Set<string>(),
    orders = new Set<number>(),
    occupied = new Set<string>()
  const stamps = new Map(s.reservations.map((r) => [r.order, r]))
  if (stamps.size !== s.reservations.length) deny('incompatible')
  for (const p of s.participants) {
    if (
      ids.has(p.participantId) ||
      (!p.retired && seats.has(p.seat)) ||
      (room.timing && !room.timing.policy.seats.includes(p.seat))
    )
      deny('incompatible')
    ids.add(p.participantId)
    if (!p.retired) seats.add(p.seat)
    const floor = Math.max(0, p.finalized - history)
    if (
      p.finalized > p.accepted ||
      p.accepted - p.finalized > history ||
      p.entries.length !== p.accepted - floor
    )
      deny('incompatible')
    let previous = 0
    for (const [i, e] of p.entries.entries()) {
      const { request: q, order, outcome: r } = e
      if (
        q.sequence !== floor + i + 1 ||
        q.scope.participantId !== p.participantId ||
        q.scope.roomId !== roomId ||
        q.scope.ownerTerm >= term ||
        q.scope.generation !== q.scope.ownerTerm ||
        q.epoch > p.epoch ||
        order > s.order ||
        (i > 0 && order <= p.entries[i - 1].order) ||
        orders.has(order) ||
        r.step < previous
      )
        deny('incompatible')
      orders.add(order)
      previous = r.step
      const codes = room.actions.authorize(p.peer, q)
      if (r.kind === 'final') {
        if (
          q.sequence > p.finalized ||
          r.step > steps ||
          r.point.steps !== r.step ||
          r.point.positionUs !== deadline(r.step, hz) ||
          (r.status !== 'cancelled' && r.inputUs !== deadline(r.step - 1, hz)) ||
          (r.status === 'rejected' && !codes.has(r.code) && r.code !== 'network.actionRejected')
        )
          deny('incompatible')
      } else {
        const stamp = stamps.get(order)
        if (
          q.sequence <= p.finalized ||
          r.step <= steps ||
          !stamp ||
          stamp.receivedOrder !== order ||
          stamp.receivedUs < deadline(r.step - 1, hz) ||
          stamp.receivedUs >= deadline(r.step, hz)
        )
          deny('incompatible')
        stamps.delete(order)
        for (const key of keys(room, p.seat, q.id)) {
          const name = r.step + ':' + key
          if (occupied.has(name)) deny('incompatible')
          occupied.add(name)
        }
      }
    }
  }
  if (stamps.size || new Set(s.held.map(([key]) => key)).size !== s.held.length) deny('incompatible')
  for (const [key, h] of s.held) {
    const p = s.participants.find((p) => p.participantId === h.participantId && !p.retired)
    const [seat, action] = key.split(':')
    const spec = room.timing?.levels.get(action)
    if (
      !p ||
      seat !== p.seat ||
      key !== seat + ':' + action ||
      !spec ||
      h.until < steps ||
      h.until > steps + Math.max(spec.holdSteps, room.timing!.policy.decisionSteps)
    )
      deny('incompatible')
    room.actions.authorize(p.peer, { id: action, value: h.value })
  }
  if (room.timing && source === 'manual' && !s.decision && (steps || s.reservations.length))
    deny('incompatible')
  if (s.decision) {
    const span = room.timing?.policy.decisionSteps
    const { number, after, rows } = s.decision
    if (
      !span ||
      source !== 'manual' ||
      (number - 1) * span !== after ||
      steps < after ||
      steps > after + span ||
      rows.length !== room.timing!.policy.seats.length ||
      new Set(rows.map((r) => r.participantId)).size !== rows.length
    )
      deny('incompatible')
    const used = new Set<string>()
    const expected = s.participants
      .flatMap((p) => p.entries.filter((e) => e.outcome.step === after + 1).map((e) => e.order))
      .sort((a, b) => a - b)
    const originals: number[] = []
    for (const row of rows) {
      const p = s.participants.find((p) => p.participantId === row.participantId)
      if (!p || (p.retired && steps < after + span)) deny('incompatible')
      if (used.has(p.seat)) deny('incompatible')
      used.add(p.seat)
      for (const q of row.actions) {
        const e = p.entries.find((e) => e.request.sequence === q.sequence)
        if (!e || !sameData(q, e.request) || e.outcome.step !== after + 1) deny('incompatible')
        originals.push(e.order)
      }
    }
    if (!sameData(originals, expected)) deny('incompatible')
  }
  if (s.last) {
    const { sample, receipt } = s.last
    if (
      sample.source !== source ||
      (sample.pause?.length ?? 0) + (sample.resume?.length ?? 0) > 1 ||
      (sample.pause?.length && (sample.pause[0] !== roomId || status !== 'paused')) ||
      (sample.resume?.length && (sample.resume[0] !== roomId || status !== 'running')) ||
      sample.seq !== receipt.seq ||
      receipt.elapsedUs !== elapsed ||
      receipt.steps > steps ||
      receipt.positionUs !== deadline(receipt.steps, hz)
    )
      deny('incompatible')
  } else if (source !== 'manual' && elapsed) deny('incompatible')
  if (!s.outbox.length) return s
  // Placed scenes can emit too. Only declarations bound to this world are valid.
  const plans = new Set([room.definition.plan])
  for (const scene of room.definition.spec.scenes) plans.add(project.scene(scene.scene))
  const allowed = new Set<string>()
  for (const plan of plans)
    for (const rule of plan.graph.rules)
      for (const name of rule.emits) allowed.add(JSON.stringify([rule.id, rule.entity, name]))
  // These fixed placements all start at zero. Each advances to the same
  // boundary, in placement order rather than time order within one step.
  let version = s.acknowledged,
    index = 0,
    priorMax = 0,
    latest = 0
  for (const out of s.outbox) {
    const { time, rule, entity, name } = out.output
    if (out.revision > version) {
      priorMax = latest
      index = 0
      version = out.revision
    }
    if (
      time < priorMax ||
      time > simulation.tick / 1e6 ||
      ticks(time) / 1e6 !== time ||
      !allowed.has(JSON.stringify([rule, entity, name])) ||
      out.revision <= s.acknowledged ||
      out.revision > revision ||
      out.revision < version ||
      out.slot !== slot
    )
      deny('incompatible')
    if (out.index !== index++) deny('incompatible')
    latest = Math.max(latest, time)
  }
  return s
}
