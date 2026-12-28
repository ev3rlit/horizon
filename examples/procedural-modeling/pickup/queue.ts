// Own exactly one in-flight render and a replaceable pending state. Input arriving
// during an async update invalidates that submission. Settling never delays input.
export function frameQueue<T>(
  paint: (task: T, sample: number, current: () => boolean) => Promise<boolean>,
  fail: (cause: unknown) => void,
  schedule: (run: () => void) => void = requestAnimationFrame,
) {
  let active = false,
    requested = false,
    closed = false,
    generation = 0,
    sample = 0
  let task: T
  let settled: Promise<void> = Promise.resolve()
  function start() {
    if (active || closed || requested) return
    requested = true
    schedule(() => {
      requested = false
      if (closed) return
      active = true
      const token = generation
      const current = () => !closed && token === generation
      settled = paint(task, sample, current).then(
        (more) => {
          active = false
          if (current()) {
            if (!more) return
            ++sample
          }
          start()
        },
        (e) => {
          active = false
          if (closed) return
          closed = true
          fail(e)
        },
      )
    })
  }
  return {
    set(next: T) {
      if (closed) return
      task = next
      sample = 0
      generation++
      start()
    },
    stop() {
      closed = true
      return settled
    },
  }
}

type View = {
  input: { preview: boolean }
  camera: object
  size: readonly [number, number]
  matte: boolean
}

// Only for a frame already submitted and confirmed by the active document.
// A subsequent value waiting in this queue has not replaced that frame yet.
export function continuesPreview(submitted: View, pending: View) {
  return (
    submitted.input.preview &&
    pending.input.preview &&
    submitted.camera === pending.camera &&
    submitted.size === pending.size &&
    submitted.matte === pending.matte
  )
}
