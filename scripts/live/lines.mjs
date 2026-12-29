import { limit, unavailable } from './descriptor.mjs'

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

// Invalid UTF-8 is a malformed message, never substitute U+FFFD in executable input.
export function decode(bytes) {
  try {
    return decoder.decode(bytes)
  } catch {
    return ''
  }
}

/** Split byte streams on LF without decoding incomplete Unicode or executing a truncated tail. */
export async function* lines(input, boundary) {
  let bytes = Buffer.allocUnsafe(4096)
  let length = 0
  for await (const chunk of input) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    for (let start = 0; start < part.length;) {
      const lf = part.indexOf(10, start)
      const end = lf === -1 ? part.length : lf
      const size = length + end - start
      // A single extra CR before LF is the only byte outside the message budget.
      if (
        size > limit + 1 ||
        (size === limit + 1 && (end > start ? part[end - 1] : bytes[length - 1]) !== 13)
      )
        throw unavailable('live.messageTooLarge')
      if (size > bytes.length) {
        const grown = Buffer.allocUnsafe(Math.min(limit + 1, Math.max(bytes.length * 2, size)))
        bytes.copy(grown, 0, 0, length)
        bytes = grown
      }
      part.copy(bytes, length, start, end)
      length = size
      if (lf === -1) break
      boundary?.()
      yield decode(bytes.subarray(0, length - (bytes[length - 1] === 13 ? 1 : 0)))
      length = 0
      start = lf + 1
    }
  }
}

export function writeLine(output, text) {
  return new Promise((resolve, reject) => {
    if (!output.writable) return reject(unavailable())
    output.write(text + '\n', (error) => (error ? reject(error) : resolve()))
  })
}
