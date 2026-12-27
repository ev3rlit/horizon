import type { WorldFrame } from '../client'

type Read = (after: number, signal: AbortSignal) => Promise<WorldFrame | undefined>

// An observer pulls the latest sample, never a queue of earlier frames. This
// loop is independent of the editor store and of the learner's control channel.
export function observeWorld(
  slot: string,
  read: Read,
  receive: (frame: WorldFrame) => void,
  failed: () => void,
  waiting: () => void,
) {
  let sequence = 0,
    generation = 0,
    episode = 0,
    decision = 0
  let pending: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let received = 0
  const poll = async () => {
    if (closed || document.hidden || pending) return
    const request = (pending = new AbortController())
    let delay = 32
    try {
      const next = await read(sequence, AbortSignal.any([request.signal, AbortSignal.timeout(2000)]))
      if (request.signal.aborted || closed) return
      if (!next) {
        if (!received) delay = 120
        else if (performance.now() - received > 1500) {
          waiting()
          delay = 160
        }
        return
      }
      if (
        next.slot !== slot ||
        next.sequence <= sequence ||
        next.generation < generation ||
        (next.generation === generation &&
          (next.episode < episode || (next.episode === episode && next.decision < decision)))
      )
        return
      receive(next)
      received = performance.now()
      ;({ sequence, generation, episode, decision } = next)
    } catch {
      if (!request.signal.aborted && !closed) failed()
      delay = 300
    } finally {
      if (request === pending) {
        pending = undefined
        if (!closed && !document.hidden) timer = setTimeout(poll, delay)
      }
    }
  }
  const suspend = () => {
    clearTimeout(timer)
    pending?.abort()
    pending = undefined
  }
  function visible() {
    suspend()
    if (!document.hidden) void poll()
  }
  document.addEventListener('visibilitychange', visible)
  void poll()
  return () => {
    closed = true
    document.removeEventListener('visibilitychange', visible)
    suspend()
  }
}
