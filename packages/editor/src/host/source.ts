import { readFile } from './files'
import { declarationSource } from '../../../engine/src/authoring'
import { EngineFault } from '../../../engine/src/result'

export async function decode(file: File) {
  const source = await readFile(file)
  const result = declarationSource(
    source.text,
    /\.ya?ml$/i.test(source.name) ? 'yaml' : 'json',
    source.name,
  ).read()
  if (!result.ok) throw new EngineFault(result.error)
  return { source, data: result.value }
}
