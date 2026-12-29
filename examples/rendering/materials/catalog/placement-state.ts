import { z } from 'zod'
import {
  replayMaterialEnvironment,
  materialEnvironmentEventSchema,
  restoreSurfaceState,
  snapshotSurfaceState,
  type MaterialClimate,
  type MaterialEnvironmentEvent,
  type SurfaceSnapshot,
} from '@everlight/rendering/material'

const delivery = z.strictObject({ id: z.string().min(1), event: materialEnvironmentEventSchema })
export type PlacementEvent = Readonly<{ id: string; event: MaterialEnvironmentEvent }>
export type PlacementCheckpoint = Readonly<{
  version: 1
  placement: string
  climate: MaterialClimate
  frames: readonly (readonly PlacementEvent[])[]
  water: SurfaceSnapshot
}>

// Advance the journal once per simulation tick. Views are readers, never clocks.
// State is reconstructed with the same physical ledger used by independent baking.
export function createPlacementHistory(
  placement: string,
  climate: MaterialClimate,
  checkpoint?: PlacementCheckpoint,
) {
  const frames: PlacementEvent[][] = []
  const consumed = new Map<string, string>()
  const config = Object.freeze({ ...climate })
  let state = replayMaterialEnvironment(config, [], 0)
  let paused = false
  function validate(tick: number, deliveries: readonly PlacementEvent[]) {
    if (!Number.isSafeInteger(tick) || tick < 1 || tick > 1e6) throw Error('Invalid material tick')
    const frame: PlacementEvent[] = []
    const pending = new Map<string, string>()
    for (const input of deliveries) {
      const value = delivery.parse(input)
      const payload = JSON.stringify(value.event)
      const known = pending.get(value.id) ?? consumed.get(value.id)
      if (known !== undefined && known !== payload) throw Error('Conflicting material event ' + value.id)
      if (value.event.tick !== tick) throw Error('Event belongs to another tick')
      if (pending.has(value.id)) continue
      pending.set(value.id, payload)
      frame.push(value)
    }
    return { frame, pending }
  }
  function commit(tick: number, events: readonly PlacementEvent[]) {
    const { frame, pending } = validate(tick, events)
    if (tick === frames.length) {
      if (JSON.stringify(frame) !== JSON.stringify(frames[tick - 1]))
        throw Error('Conflicting committed tick')
      return false
    }
    if (tick !== frames.length + 1) throw Error('Expected the next material tick')
    if (paused) return false
    const next = replayMaterialEnvironment(
      config,
      [...frames.flat(), ...frame].map((e) => e.event),
      tick,
    )
    frames.push(frame)
    for (const [key, value] of pending) consumed.set(key, value)
    state = next
    return true
  }
  if (checkpoint) {
    if (
      checkpoint.version !== 1 ||
      checkpoint.placement !== placement ||
      Object.keys({ ...config, ...checkpoint.climate }).some(
        (k) => config[k as keyof MaterialClimate] !== checkpoint.climate[k as keyof MaterialClimate],
      )
    )
      throw Error('Placement snapshot does not belong to these inputs')
    const verified = restoreSurfaceState(checkpoint.water)
    if (verified.tick !== checkpoint.frames.length) throw Error('Snapshot tick mismatch')
    for (const [index, events] of checkpoint.frames.entries()) {
      const { frame, pending } = validate(index + 1, events)
      frames.push(frame)
      for (const [id, payload] of pending) consumed.set(id, payload)
    }
    state = replayMaterialEnvironment(
      config,
      frames.flat().map((e) => e.event),
      frames.length,
    )
    if (
      JSON.stringify(snapshotSurfaceState(state.water)) !==
      JSON.stringify(snapshotSurfaceState(verified))
    )
      throw Error('Replayed water differs from the checkpoint')
  }
  return {
    commit,
    pause(value: boolean) {
      paused = value
    },
    read: () => structuredClone(state),
    checkpoint: (): PlacementCheckpoint =>
      structuredClone({
        version: 1 as const,
        placement,
        climate: config,
        frames,
        water: snapshotSurfaceState(state.water),
      }),
  }
}
