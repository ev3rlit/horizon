import type { Editor } from '../model/editor'

// One clock per document. Views are observers and never own simulation steps.
export function playClock(editor: Editor) {
  let frame = 0,
    last = 0
  const run = editor.playback
  const wake = () => {
    if (!run.playing) {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      last = 0
    } else if (!frame) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  function tick(now: number) {
    if (!run.playing) {
      frame = 0
      return
    }
    // Cap host refreshes. The engine advances on its own tick grid.
    if (now - last >= 80) {
      const dt = (now - last) / 1000
      last = now
      run.tick(dt)
    }
    if (run.playing) frame = requestAnimationFrame(tick)
  }
  const stop = editor.subscribe(wake)
  return () => {
    stop()
    if (frame) cancelAnimationFrame(frame)
    run.dispose()
  }
}
