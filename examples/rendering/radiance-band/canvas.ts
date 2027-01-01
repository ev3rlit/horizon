/** Only the owner permanently discarding this canvas may retire its context.
 * A device or scene can close during recovery while the canvas is still in use. */
export function retireCanvas(canvas: HTMLCanvasElement, backend: 'webgpu' | 'webgl2') {
  if (backend !== 'webgl2') return
  const gl = canvas.getContext('webgl2')
  if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
}
