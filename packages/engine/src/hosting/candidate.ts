import { WorldRuntime, type WorldHandle, type WorldOutput } from '../worlds/runtime.js'
import { captureWorld, bindWorldInputs } from '../worlds/capture.js'
import type { LinkedProject } from '../worlds/definition.js'
import { EngineFault } from '../result.js'
import { createBatch, outcome } from './batch.js'
import { CommandLedger, type Entry } from './ledger.js'
import type { LinkedRoom } from './link.js'
import type { Archive, Participant } from './archive.js'
import type { CommandFinal } from './commands.js'
import { deny } from './execution-port.js'

export type Due = { player: Participant; entry: Entry }

// One candidate is live only inside this call. No public subscriber, routes,
// persistent writes or asynchronous waits occur inside the world's commit hook.
export function candidate(
  project: LinkedProject,
  room: LinkedRoom,
  roomId: string,
  seed: number,
  state?: Archive,
  action?: 'step' | { seconds: number; change?: 'pause' | 'resume' },
) {
  const live = new WorldRuntime(project, {})
  const outputs: WorldOutput['output'][] = []
  try {
    let h: WorldHandle
    if (!state) {
      h = live.instantiate(room.spec.world, roomId, seed)
      live.subscribe(h, (m) => outputs.push(m.output))
      live.start(h)
    } else h = live.restore(state.world, roomId)
    const columns = [...room.fields.values()]
    const capture = captureWorld(
      live,
      h,
      columns.map((c) => c.field.signal),
      () => {},
    )
    const source = room.definition.spec.clock.source
    if (state && action === 'step') {
      // A pause takes effect at the end of this sample. The saved state
      // already fences later drains, but this sample may spend its own budget.
      const pausing = state.world.status === 'paused'
      if (pausing) live.resume(h)
      const players = state.participants
      const actors = new Map(
        players
          .filter((p) => !p.retired)
          .map((p) => [p.seat, { ...p, scope: { participantId: p.participantId } }]),
      )
      const held = new Map(state.held)
      const batch = room.timing && createBatch(room.timing, room.actions, actors, held)
      const next = state.world.clock.steps + 1
      const point = { steps: next, positionUs: 0 }
      const finals = new Map<Entry, CommandFinal>()
      const channel = bindWorldInputs<unknown, Due>(live, h, {
        source,
        batch(slots, port, inputUs, step) {
          const entries = slots.flatMap(({ player, entry }) => {
            if (player.retired) {
              finals.set(entry, {
                kind: 'final',
                step,
                point,
                status: 'cancelled',
                code: 'hosting.cancelled',
              })
              return []
            }
            return [
              {
                player: actors.get(player.seat)!,
                request: entry.request,
                finish(result: ReturnType<typeof outcome>) {
                  const base = { kind: 'final' as const, point, inputUs, step }
                  finals.set(
                    entry,
                    result.ok
                      ? { ...base, status: 'applied' }
                      : { ...base, status: 'rejected', code: result.error.code },
                  )
                },
              },
            ]
          })
          if (batch)
            batch(
              entries,
              port,
              inputUs,
              step,
              state.decision && state.decision.after + room.timing!.policy.decisionSteps,
            )
          else
            for (const { request, player, finish } of entries) {
              const codes = room.actions.authorize(player.peer, request)
              const domain = room.actions.connect?.(port) ?? deny('authority')
              finish(outcome(domain.act(request.id, request.value), codes))
            }
        },
        commit(done, messages) {
          point.positionUs = done.positionUs
          for (const m of messages) outputs.push(m.output)
        },
        fail() {},
      })
      const due: Due[] = []
      for (const player of players)
        for (const entry of player.entries) {
          if (entry.outcome.kind === 'accepted' && entry.outcome.step === next)
            due.push({ player, entry })
        }
      due.sort((a, b) => a.entry.order - b.entry.order)
      for (const slot of due) channel.enqueue(slot, next)
      if (source === 'manual') live.step(h)
      else {
        const failures = live.advance(0, source, { maxSteps: 1 })
        if (failures.length) throw new EngineFault(failures[0])
      }
      if (!point.positionUs || finals.size !== due.length) deny('unavailable')
      for (const { player, entry } of due) {
        const ledger = CommandLedger.restore(room.spec.commands!.history, player)
        ledger.finish(entry.request.sequence, finals.get(entry)!)
        Object.assign(player, ledger.save())
      }
      const consumed = new Set(due.map((d) => d.entry.order))
      state.reservations = state.reservations.filter((r) => !consumed.has(r.order))
      state.held = [...held]
      if (pausing) live.pause(h)
    } else if (typeof action === 'object') {
      if (source === 'manual') deny('driver')
      const failures = live.advance(action.seconds, source, { maxSteps: 0 })
      if (failures.length) throw new EngineFault(failures[0])
      if (action.change) live[action.change](h)
    }
    return { world: live.snapshot(h), values: capture.read().values, outputs }
  } finally {
    live.close()
  }
}
