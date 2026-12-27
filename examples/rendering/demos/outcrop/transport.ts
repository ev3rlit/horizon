// D01's HTTP representation only. The renderer receives ordinary EVG1 pages, independent
// of the choice of server, compression or transport. Group the four byte lanes before gzip
// so adjacent exponents and the high zero bytes of local indices compress together.
export function bytePlanes(bytes: Uint8Array) {
  const result = new Uint8Array(bytes.length)
  const count = bytes.length / 4
  for (let i = 0; i < bytes.length; i++) result[(i % 4) * count + (i >> 2)] = bytes[i]
  return result
}

export async function readPage(response: Response, size: number) {
  if (!response.ok || !response.body) throw Error('Geometry request failed ' + response.status)
  const reader = response.body.pipeThrough(new DecompressionStream('gzip')).getReader()
  const result = new Uint8Array(size)
  const count = size / 4
  let at = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (at + value.length > size) {
        await reader.cancel()
        throw Error('Oversize geometry page')
      }
      for (let i = 0; i < value.length; i++, at++)
        result[(at % count) * 4 + Math.floor(at / count)] = value[i]
    }
    if (at !== size) throw Error('Truncated geometry page')
    return result
  } finally {
    reader.releaseLock()
  }
}
