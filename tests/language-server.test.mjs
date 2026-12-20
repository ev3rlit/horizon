import test from 'node:test'
import { exerciseLanguageServer } from './language-protocol.mjs'

test(
  'LSP stdio validates UTF-16 edits, completes two documents, ignores stale versions and clears closed URIs',
  { timeout: 20_000 },
  async () => {
    await exerciseLanguageServer(process.execPath, [
      '--import',
      'tsx',
      'scripts/language-server.ts',
      '--stdio',
    ])
  },
)

for (const id of ['simulation.forest', 'simulation.missing', 'gameplay.abilities']) {
  test(
    'LSP initializes from a pinned selection or returns the typed error for ' + id,
    { timeout: 20000 },
    async () => {
      await exerciseLanguageServer(
        process.execPath,
        ['--import', 'tsx', 'scripts/language-server.ts', '--stdio'],
        process.cwd(),
        {
          kind: 'plugins',
          version: 1,
          requires: [{ id, version: 1 }],
        },
      )
    },
  )
}

for (const key of ['music', 'unknown']) {
  test(
    'LSP takes a project schema set over stdio and reports exact unresolved bindings · ' + key,
    { timeout: 20000 },
    async () => {
      await exerciseLanguageServer(
        process.execPath,
        ['--import', 'tsx', 'scripts/language-server.ts', '--stdio'],
        process.cwd(),
        undefined,
        {
          kind: 'schemaSet',
          version: 1,
          id: key === 'unknown' ? 'Unavailable' : 'Music',
          parts: [
            { kind: 'useSchema', id: 'arrangement', key, tags: ['music'] },
            { kind: 'useSchema', id: 'visual', key: 'vfx', tags: ['vfx'] },
            { kind: 'useSchema', id: 'schemaSet', key: 'schemaSet', tags: ['schemaSet'] },
          ],
        },
      )
    },
  )
}
