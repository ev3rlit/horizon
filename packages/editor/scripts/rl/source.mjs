import { readRange } from '../../../../desktop/rl-records.cjs'

// A selected directory keeps one source format for the lifetime of its watcher.
export function sourceFile(files) {
  if (files.has('training.json')) {
    if (files.size !== 1) throw Error('Ambiguous recording')
    return 'training.json'
  }
  if (files.has('inputs.json')) return 'inputs.json'
}

export function sourceId(name, bytes) {
  const meta = JSON.parse(bytes)
  if (name === 'inputs.json') return meta.id
  if (meta.kind !== 'everlight.training' || meta.version !== 1) throw Error('Invalid training history')
  return meta.runId
}

export async function readBytes(file) {
  // catalog caps each JSON file at 16 MiB. Validate each chunk against the same file.
  const bytes = Buffer.alloc(file.st.size)
  for (let pos = 0; pos < bytes.length; pos += 65536)
    bytes.set(await readRange(file, pos, Math.min(65536, bytes.length - pos)), pos)
  return bytes
}
