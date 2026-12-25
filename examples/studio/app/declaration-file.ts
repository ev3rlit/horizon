import type { SourceSpan } from '../../../packages/engine/src/authoring'
import type { DeclarationText } from '../../../packages/engine/src/review'
import { download } from '../host/download'

export const limit = 4 * 1024 * 1024
export async function draft(input: File): Promise<DeclarationText> {
  if (input.size > limit) throw Error('파일 하나의 크기는 4 MiB 이하여야 합니다.')
  if (!/\.(json|ya?ml)$/i.test(input.name)) throw Error('JSON 또는 YAML 파일을 선택하세요.')
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await input.arrayBuffer(),
    )
    return { text, name: input.name, format: /\.json$/i.test(input.name) ? 'json' : 'yaml' }
  } catch {
    throw Error('UTF-8 원문을 읽지 못했습니다.')
  }
}
export function saveDraft(doc: DeclarationText) {
  const name = doc.name.replace(/\.(json|ya?ml)$/i, '') + '.' + doc.format
  download(new Blob([doc.text], { type: 'text/plain;charset=utf-8' }), name)
}

// Textareas normalize CRLF. Source spans and unedited downloads keep the original file offsets.
export function selectionOffsets(text: string, where: SourceSpan) {
  const offset = (n: number) => text.slice(0, n).replace(/\r\n/g, '\n').length
  return { start: offset(where.start.offset), end: offset(where.end.offset) }
}
