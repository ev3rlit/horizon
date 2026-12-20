// Only intentional retirement of an idle view is reversible here. A real
// renderer loss is reported by ThreeRenderer's own lost signal.
async function transition(
  canvas: HTMLCanvasElement,
  lifetime: AbortSignal,
  event: 'webglcontextlost' | 'webglcontextrestored',
  request: () => void,
) {
  if (lifetime.aborted) return
  const listeners = new AbortController()
  const timeout = AbortSignal.timeout(8000)
  const options = { signal: listeners.signal, once: true }
  try {
    await new Promise<void>((resolve, reject) => {
      lifetime.addEventListener('abort', () => resolve(), options)
      timeout.addEventListener(
        'abort',
        () => reject(new Error('WebGL 장치 전환 시간 초과 · ' + event)),
        options,
      )
      canvas.addEventListener(
        event,
        (e) => {
          if (event === 'webglcontextlost') e.preventDefault()
          resolve()
        },
        options,
      )
      request()
    })
  } finally {
    listeners.abort()
  }
}

export async function suspendContext(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  release: () => Promise<void>,
) {
  const gl = canvas.getContext('webgl2')
  const extension = gl?.getExtension('WEBGL_lose_context')
  if (!gl || !extension || gl.isContextLost()) return
  // The editor provides the DOM canvas, so disposing its Three renderer
  // alone leaves the native WebGL context active. Retire it explicitly
  // after renderer listeners have detached. Reuse the same canvas on return.
  await release()
  if (signal.aborted) return
  await transition(canvas, signal, 'webglcontextlost', () => extension.loseContext())
  return () => transition(canvas, signal, 'webglcontextrestored', () => extension.restoreContext())
}
