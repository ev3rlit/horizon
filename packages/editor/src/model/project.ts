import { readManifest, verifyManifest } from '../../../cli/src/manifest.js'
import { declarationSource } from '../../../../src/engine/authoring'
import { EngineFault, issue } from '../../../../src/engine/result'
import { defineWorld } from '../../../../src/engine/world'
export type { Manifest } from '../../../cli/src/manifest.js'

export function checkProject(text: string | undefined, read: (path: string) => Promise<string>) {
  const manifest = readManifest(text)
  return manifest.ok ? verifyManifest(manifest.value, read) : Promise.resolve(manifest)
}

export function worldFormat(path: string) {
  if (/\.json$/i.test(path)) return 'json'
  if (/\.ya?ml$/i.test(path)) return 'yaml'
  throw new EngineFault(
    issue('document.format', {
      phase: 'validation',
      path: [path],
      message: 'JSON 또는 YAML 월드를 선택하세요.',
    }),
  )
}

export function openWorld(file: { path: string; text: string }) {
  const format = worldFormat(file.path)
  const source = declarationSource(file.text, format, file.path)
  const doc = source.read()
  if (!doc.ok) throw new EngineFault(doc.error)
  return { format, world: defineWorld(doc.value), original: { name: file.path, text: file.text } }
}
