// Import this example in a browser bundle. Both maps are supplied by the host.
// Use document names and recording IDs as exact keys, never as URLs or paths.
import { createRegistry } from '@everlight/cli'
import { runCli } from '@everlight/cli/cli'
import { offlineAudio } from '@everlight/cli/audio'

export function soundscapeCli(documents, recordings) {
  const registry = createRegistry(
    offlineAudio(async ({ assets, channels, frames, sampleRate, signal }) => {
      const context = new OfflineAudioContext(channels, frames, sampleRate)
      const clips = Object.create(null)
      for (const id of assets) {
        signal.throwIfAborted()
        const bytes = recordings.get(id)
        if (bytes) clips[id] = await context.decodeAudioData(bytes.slice(0))
      }
      return { context, recordings: clips }
    }),
  )
  const read = async (name) => {
    if (!documents.has(name)) throw new Error('Unknown document ' + name)
    return documents.get(name)
  }
  return (argv, signal) =>
    runCli(argv, registry, 'audition', () => ({
      project: '.',
      permissions: ['read', 'filesystem', 'execute'],
      signal,
      read,
      stdin: () => read('-'),
    }))
}
