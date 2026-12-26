/** WebGL's native flush is the final operation of Backend.submit. End a whole-frame query
 * immediately before that hand-off. No extra sync, readback or wait is injected. Fail if
 * the backend stops using exactly one native flush inside submit. */
export function timedSubmit(gl: WebGL2RenderingContext, stop: () => void, submit: () => void) {
  const flush = gl.flush
  let count = 0
  const own = Object.getOwnPropertyDescriptor(gl, 'flush')
  try {
    gl.flush = () => {
      count++
      stop()
      flush.call(gl)
    }
    submit()
    if (count !== 1) throw Error('Expected exactly one flush at submission, got ' + count)
  } finally {
    if (own) Object.defineProperty(gl, 'flush', own)
    else Reflect.deleteProperty(gl, 'flush')
  }
}
