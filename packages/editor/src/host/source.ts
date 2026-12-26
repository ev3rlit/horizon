import { readFile } from './files'
import { readDeclaration, worldInput } from '../model/declaration'
import { EngineFault } from '../../../engine/src/result'

export async function decode(file: File, target?: 'world') {
  const source = await readFile(file)
  const parsed = readDeclaration(
    source.text,
    /\.ya?ml$/i.test(source.name) ? 'yaml' : 'json',
    source.name,
  )
  const result = target === 'world' ? worldInput(parsed) : parsed.input
  if (!result.ok) {
    const where = parsed.model && parsed.source.diagnose(result.error)[0]
    if (!where) throw new EngineFault(result.error)
    const position = source.name + ' · ' + where.start.line + '행 ' + where.start.column + '열'
    throw new EngineFault({
      ...result.error,
      message: [position, result.error.message].filter(Boolean).join(' · '),
    })
  }
  return { source, data: result.value }
}
