import type { Issue } from './types'

export const required = [
  'pair.ndjson',
  'probes.json',
  'probes.json.ndjson',
  'run/records.ndjson',
  'run/records.ndjson.attempts.ndjson',
  'check-before/evaluation.json',
  'check-after/evaluation.json',
  'comparison/auto.ndjson',
  'run/transitions.json',
  'run/train.json',
  'finals.ndjson',
  'comparison/scores.json',
]
export const bundled = [
  'space.json',
  'spec.json',
  'model.zip',
  'normalization.json',
  'training.json',
  'probes.json',
]
export const paths = [
  'training.json',
  ...required,
  'inputs.json',
  'completed.json',
  'failed.json',
  'interrupted.json',
  'spec/space.json',
  'spec/spec.json',
  'editor/manifest.json',
  'editor/timing.json',
  'editor/trainer.ndjson',
  'editor/trainer-end.json',
  'editor/hosts.ndjson',
  'editor/end.json',
  ...['before', 'after'].flatMap((stage) => [
    'check-' + stage + '/records.ndjson',
    'check-' + stage + '/records.ndjson.attempts.ndjson',
    ...[...bundled, 'hashes.json', 'bundle.id'].map((name) => 'run/' + stage + '/' + name),
  ]),
]
const decoder = new TextDecoder('utf-8', { fatal: true })
const lineLimit = 256 * 1024
export type Line = { line: number; startByte: number; endByte: number; value: unknown }

// Only a complete LF-terminated line advances the cursor. UTF-8 decoding is
// deliberately after framing, even when a multibyte character spans reads.
export class LineReader {
  private buffer = new Uint8Array(lineLimit)
  private length = 0
  private line = 0
  cursor = 0
  constructor(
    private readonly file: string,
    private readonly issues: Issue[],
  ) {}
  get pending() {
    return this.length
  }
  push(chunk: Uint8Array, accept: (entry: Line) => void) {
    let pos = 0
    while (pos < chunk.length) {
      const end = chunk.indexOf(10, pos)
      const part = chunk.subarray(pos, end < 0 ? undefined : end)
      if (this.length + part.length < lineLimit) this.buffer.set(part, this.length)
      this.length += part.length
      if (end < 0) return
      const startByte = this.cursor
      this.cursor += this.length + 1
      this.line++
      if (this.issues.length >= 128) throw Error('오류가 128건에 도달해 기록 검사를 중단했습니다.')
      let value: unknown
      if (this.length >= lineLimit)
        this.issues.push({ file: this.file, line: this.line, message: '행 크기 초과' })
      else {
        try {
          value = JSON.parse(decoder.decode(this.buffer.subarray(0, this.length)))
        } catch {
          this.issues.push({ file: this.file, line: this.line, message: '잘못된 UTF-8 또는 JSON' })
        }
      }
      this.length = 0
      if (value !== undefined) accept({ line: this.line, startByte, endByte: this.cursor, value })
      pos = end + 1
    }
  }
}
export async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}

export const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && equal(Reflect.get(a, k), Reflect.get(b, k)))
  )
}

export class Source {
  readonly issues: Issue[] = []
  readonly files = new Map<string, Uint8Array>()
  private hashes = new Map<string, Promise<string>>()
  constructor(
    files: Map<string, Uint8Array>,
    readonly live: boolean,
  ) {
    let sum = 0
    if (files.size > 256) throw Error('파일 개수 초과')
    for (const [name, bytes] of files) {
      if (!paths.includes(name)) throw Error('승인하지 않은 파일')
      sum += bytes.byteLength
      if (sum > 1024 ** 3 || bytes.length > (/\.(ndjson|zip)$/.test(name) ? 256 : 16) * 1024 ** 2)
        throw Error('파일 크기 초과')
      this.files.set(name, bytes)
    }
  }
  problem(file: string, message: string, line?: number) {
    if (this.issues.length < 128) this.issues.push({ file, message, line })
  }
  text(name: string) {
    const bytes = this.files.get(name)
    if (!bytes) return
    try {
      return decoder.decode(bytes)
    } catch {
      this.problem(name, '잘못된 UTF-8')
    }
  }
  json(name: string): unknown {
    const text = this.text(name)
    if (text === undefined) return
    try {
      return JSON.parse(text)
    } catch {
      this.problem(name, '문서가 잘렸거나 JSON 형식이 다릅니다.')
    }
  }
  hash(name: string) {
    const bytes = this.files.get(name)
    if (!bytes) return
    if (!this.hashes.has(name)) this.hashes.set(name, digest(bytes))
    return this.hashes.get(name)!
  }
  lines(name: string, accept: (entry: Line) => void) {
    const data = this.files.get(name)
    if (!data) return
    const reader = new LineReader(name, this.issues)
    for (let i = 0; i < data.length; i += 65536) reader.push(data.subarray(i, i + 65536), accept)
    if (reader.pending && !this.live)
      this.problem(name, '마지막 줄 잘림 · ' + reader.cursor + '바이트 이후')
  }
}
