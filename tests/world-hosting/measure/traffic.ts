// Count payloads at the same boundary that consumes them. A chunked HTTP/1.1
// response need not have a Content-Length. Never read a second copy for timing.
export function meteredFetch(
  bytes: { sent: number; received: number },
  transport: typeof fetch = fetch,
): typeof fetch {
  return async (input, init) => {
    if (typeof init?.body !== 'string') throw TypeError('expected a JSON request')
    bytes.sent += Buffer.byteLength(init.body)
    const response = await transport(input, init)
    response.json = async () => {
      const body = await response.bytes()
      bytes.received += body.byteLength
      return JSON.parse(new TextDecoder().decode(body))
    }
    return response
  }
}
