import type { Report } from '../battle'
import type { Journey } from '../journey'
import { draft } from './draft'
import { observe, space } from './task'

export type Policy = { task: string; bundleId: string; specSha256: string }
export type Answer = Policy & { requestId: string; action: number }

async function read(url: string, signal: AbortSignal, body?: object) {
  const reply = await fetch(url, {
    cache: 'no-store',
    signal,
    ...(body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
  if (!reply.ok) throw Error(String(reply.status))
  return reply.json()
}

// A click invalidates the entire operation even if an edit restores the old state.
// Abort is for prompt cleanup. The caller checks the identity again when publishing.
export async function suggest(
  game: Journey,
  report: Report,
  cancelled: AbortSignal,
  pinned?: Policy,
): Promise<Answer> {
  const stop = performance.now() + 2000
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(2000)])
  if (location.protocol === 'file:') throw Error('Offline')
  const { task, bundleId, specSha256 }: Policy = await read('/learning/model', signal)
  const validId = (id: string) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
  if (
    task !== space.task ||
    !validId(bundleId) ||
    !validId(specSha256) ||
    specSha256 !== document.documentElement.dataset.draftSpec ||
    (pinned && (bundleId !== pinned.bundleId || specSha256 !== pinned.specSha256))
  )
    throw Error('Policy changed')
  const requestId = crypto.randomUUID()
  const mask = draft(game).mask
  const reply: Answer = await read('/learning/recommend', signal, {
    task,
    requestId,
    specSha256,
    bundleId,
    observation: observe(game, report),
    mask,
  })
  signal.throwIfAborted()
  if (
    performance.now() >= stop ||
    reply?.requestId !== requestId ||
    reply.task !== task ||
    reply.bundleId !== bundleId ||
    reply.specSha256 !== specSha256 ||
    !Number.isInteger(reply.action) ||
    !mask[reply.action]
  )
    throw Error('Invalid recommendation')
  return { task, requestId, specSha256, bundleId, action: reply.action }
}
