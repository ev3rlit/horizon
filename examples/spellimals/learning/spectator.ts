import { randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BroadcastChannel } from 'node:worker_threads'
import type { Battle } from '../battle'
import { project, type GameFrame } from './frame'

type Sample = { episode: number; scene: GameFrame }
type Snapshot = Sample & { slot: string; generation: number; decision: number; sequence: number }

// Called in a worker's synchronous combat loop. The RPC cannot wait on rendering,
// file IO or an acknowledgement. A closed viewer may drop the entire stream.
export function observeRoom(channelName: string, episode: () => number) {
  try {
    const channel = new BroadcastChannel(channelName)
    channel.unref()
    let next = 0
    return {
      tick(fight: Battle) {
        const now = performance.now()
        if (fight.frame !== 1 && !fight.outcome && now < next) return
        next = now + 16
        try {
          channel.postMessage({
            episode: episode(),
            scene: project(fight),
          } satisfies Sample)
        } catch {
          // A projection failure never invalidates an otherwise valid action.
        }
      },
      close: () => channel.close(),
    }
  } catch {
    return undefined
  }
}

// One private channel per room assignment. An old room cannot publish to a
// reassigned slot. Only the host knows the filesystem path and the slot mapping.
export function spectators(directory: string) {
  const lanes = new Map<string, { sequence: number; busy: boolean; next?: Snapshot }>()
  function bind(slot: string, owns: (episode: number, decision: number) => boolean) {
    if (!['A', 'B', 'C', 'D'].includes(slot)) return
    const lane = lanes.get(slot) ?? { sequence: 0, busy: false, next: undefined }
    lanes.set(slot, lane)
    const target = join(directory, slot + '.json')
    async function flush() {
      if (lane.busy) return
      lane.busy = true
      try {
        while (lane.next) {
          const sample = lane.next
          lane.next = undefined
          const json = JSON.stringify(sample)
          if (Buffer.byteLength(json) > 512 * 1024) continue
          await writeFile(target + '.tmp', json, { mode: 0o600 })
          await rename(target + '.tmp', target)
        }
      } catch {
        // Disposable display output never enters the mandatory evidence sink.
      } finally {
        lane.busy = false
      }
    }
    try {
      const name = randomUUID()
      const channel = new BroadcastChannel(name)
      channel.unref()
      channel.onmessage = ({ data }) => {
        const sample = data as Sample | undefined
        if (!sample?.scene || !Number.isSafeInteger(sample.scene.round)) return
        const { episode, scene } = sample
        const decision = scene.round - 1
        if (!owns(episode, decision)) return
        lane.next = { slot, episode, generation: episode, decision, sequence: ++lane.sequence, scene }
        void flush()
      }
      return { name, close: () => channel.close() }
    } catch {
      return undefined
    }
  }
  return { bind }
}
