import { readFile } from '../../../../src/host/platform'
import { declarationSource } from '../../../../src/engine/authoring'
import { EngineFault } from '../../../../src/engine/result'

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
