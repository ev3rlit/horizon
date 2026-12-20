import { readManifest, verifyManifest } from '../../../cli/src/manifest.js'
export type { Manifest } from '../../../cli/src/manifest.js'

export function checkProject(text: string | undefined, read: (path: string) => Promise<string>) {
  const manifest = readManifest(text)
  return manifest.ok ? verifyManifest(manifest.value, read) : Promise.resolve(manifest)
}
