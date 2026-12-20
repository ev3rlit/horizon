import { declarationSource, declarationWriter } from '../../../../src/engine/authoring'
import { sameData } from '../../../../src/engine/declarations'
import { EngineFault } from '../../../../src/engine/result'
import { defineWorld, type World } from '../../../../src/engine/world'
import type { Snapshot, Write } from '../host/project-host'
import { reject, type DocumentState } from './edit'
import { worldFormat } from './project'

function contents(path: string, text: string) {
  const parsed = declarationSource(text, worldFormat(path), path).read()
  if (!parsed.ok) throw new EngineFault(parsed.error)
  return parsed.value
}

export function encodeWorld(path: string, world: World, original = '') {
  const encoded = declarationWriter(worldFormat(path))(world)
  if (!encoded.ok) throw new EngineFault(encoded.error)
  let text = encoded.value
  if (original.startsWith('\uFEFF')) text = '\uFEFF' + text
  if (original.includes('\r\n') && !/(^|[^\r])\n/.test(original)) text = text.replaceAll('\n', '\r\n')
  const parsed = contents(path, text)
  if (!sameData(world, parsed) || !sameData(world, defineWorld(parsed)))
    reject('document.roundtrip', [path], '직렬화한 선언이 편집 내용과 다릅니다. 원본을 유지합니다.')
  return text
}

export function planSave(session: string, base: Snapshot, game: DocumentState): Write {
  const { documentId, path, identity, hash } = base
  const source = contents(path, base.text)
  if (!sameData(source, defineWorld(source)))
    reject('document.lossy', [path], '원본과 해석된 월드에 차이가 있습니다. 사본으로 저장하세요.')
  return {
    session,
    documentId,
    path,
    identity,
    revision: game.revision,
    hash,
    text: encodeWorld(path, game.world, base.text),
  }
}
