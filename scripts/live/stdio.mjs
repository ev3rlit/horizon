import { channel } from './peer.mjs'
import { lines, writeLine } from './lines.mjs'
import { unavailable } from './descriptor.mjs'

/** Unix sockets and dedicated parent/child pipes share framing, limits and write pressure. */
export function bindLines(host, kind, input, output) {
  if (!input?.readable || !output?.writable || input.isTTY || output.isTTY) throw unavailable()
  const peer = channel(host, kind, {
    write: (text) => writeLine(output, text),
    disconnect() {
      input.destroy()
      if (input !== output) output.end()
    },
  })
  output.on('error', peer.close)
  output.once('close', peer.close)
  return (async () => {
    try {
      let mark
      const boundary =
        host.frame &&
        (() => {
          mark = host.frame(kind, input)
        })
      for await (const text of lines(input, boundary)) await peer.receive(text, mark)
    } catch (error) {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE')
        host.report(kind, error.code ?? 'live.transportUnavailable')
    } finally {
      peer.close()
      output.off('close', peer.close)
    }
  })()
}
