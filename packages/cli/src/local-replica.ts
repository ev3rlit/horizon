import { z } from 'zod'
import { err, issue, ref, remote, replica, type NetworkEndpoint } from './core.js'
import { checkCancelled } from './protocol.js'

export const lostReplies = z
  .int()
  .min(0)
  .max(3)
  .describe('Drop the first N receipts on this in-process link')
  .optional()

export function signal(key: string) {
  const [entity, component, ...path] = key.split('.')
  return ref(entity, component, ...path)
}

/** Replies can be lost only after a real host has issued a receipt.
 * The engine owns retry policy, sequence reuse and authorization. */
export function localReplica(host: NetworkEndpoint, peer: string) {
  const client = replica(peer)
  let names: string[] = []
  let lost = 0,
    deliveries = 0
  const link = remote(client, async (message, signal) => {
    checkCancelled(signal)
    const reply = await host.exchange(peer, message)
    if (reply.ok && reply.value.kind === 'receipt') {
      deliveries++
      if (lost > 0) {
        lost--
        return err(issue('network.unavailable', { phase: 'effect' }))
      }
    }
    if (reply.ok && reply.value.kind === 'snapshot') names = reply.value.fields.map((row) => row.field)
    return reply
  })
  return {
    client,
    link,
    begin(count = 0) {
      deliveries = 0
      lost = count
    },
    get deliveries() {
      return deliveries
    },
    values() {
      return Object.fromEntries(names.map((name) => [name, client.authoritative(signal(name))]))
    },
  }
}
