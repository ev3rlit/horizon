import { analyze } from '../records/analyze'
import { paths } from '../records/files'

self.onmessage = async ({
  data,
}: MessageEvent<{ files: [string, Blob][]; sourceRef: string; replay: boolean }>) => {
  try {
    const input = new Map<string, Uint8Array>()
    const names = new Set<string>()
    let total = 0
    for (const [name, blob] of data.files) {
      if (!paths.includes(name)) continue
      if (names.has(name.toLowerCase())) throw Error('중복된 기록 파일입니다.')
      names.add(name.toLowerCase())
      total += blob.size
      if (
        blob.size > (/\.(zip|ndjson)$/.test(name) ? 256 : 16) * 1024 ** 2 ||
        total > 1024 ** 3 ||
        names.size > 256
      )
        throw Error('기록 크기 한도를 넘었습니다.')
      const bytes = new Uint8Array(blob.size)
      for (let pos = 0; pos < blob.size; pos += 65536)
        bytes.set(new Uint8Array(await blob.slice(pos, pos + 65536).arrayBuffer()), pos)
      input.set(name, bytes)
    }
    if (!input.has('inputs.json') && !input.has('training.json'))
      throw Error('training.json 또는 inputs.json이 있는 실행 폴더를 선택하세요.')
    self.postMessage({
      report: await analyze(input, { sourceRef: data.sourceRef, replay: data.replay }),
    })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '기록 검사 실패' })
  }
}
