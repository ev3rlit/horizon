import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openNative, openSelection } from './project-files'
import type { ProjectHost } from '../../../packages/editor/src/host/project-host'

const base = new URL('../../../docs/features/procedural-modeling/verification/v5/', import.meta.url)
const originals = async () =>
  Promise.all(
    ['project.yaml', 'layout.yaml'].map(
      async (path) => new File([await readFile(new URL('axles/' + path, base))], path),
    ),
  )
test('the browser can select original files or a folder without reading unrelated members', async () => {
  const files = await originals()
  const expected = await readFile(new URL('axles.model.json', base), 'utf8')
  assert.equal(await openSelection(files), expected)
  await assert.rejects(openSelection([files[0]]))
  await assert.rejects(openSelection([...files, files[0]]))
  files.push(new File(['{}'], 'unrelated.json'))
  for (const f of files) Object.defineProperty(f, 'webkitRelativePath', { value: 'axles/' + f.name })
  assert.equal(await openSelection(files.reverse()), expected)
})
test('a native folder import verifies all identities and releases the session even after a conflict', async () => {
  const files = await originals()
  let released = 0,
    read = 0
  const host = {
    run: async ({ kind, path }: { kind: string; path: string }) => {
      if (kind === 'release') released++
      const value =
        kind === 'choose'
          ? { session: 'test' }
          : kind === 'list'
            ? files.map((f) => ({ kind: 'file', path: f.name }))
            : kind === 'read'
              ? {
                  path,
                  text: await files.find((f) => f.name === path)!.text(),
                  identity: ++read > 2 ? 'changed' : path,
                }
              : undefined
      return { ok: true, value }
    },
  } as unknown as ProjectHost
  await assert.rejects(openNative(host))
  assert.equal(read, 3)
  assert.equal(released, 1)
})
