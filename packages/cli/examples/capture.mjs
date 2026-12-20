// Import in a browser bundle. The host supplies a renderer factory and a
// closed set of documents. No argument is resolved as a URL or script.
import { createRegistry, reject, checkCancelled } from '@everlight/cli'
import { runCli } from '@everlight/cli/cli'
import { withCapture } from '@everlight/cli/capture'

async function revision(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return 'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function captureCli(open, documents, relief = new Map()) {
  const registry = withCapture(createRegistry(), open)
  const images = new Map()
  const read = (items, file) => {
    if (!items.has(file)) throw new Error('Unknown input ' + file)
    return items.get(file)
  }
  function verify(file, expected) {
    const current = images.get(file)?.revision ?? null
    if (current !== expected || documents.has(file) || relief.has(file))
      reject(
        'revision.conflict',
        ['context', 'expectedRevision'],
        'The image changed or this name belongs to an input.',
        { file, current },
      )
  }
  return {
    image(file) {
      return images.get(file)?.bytes.slice()
    },
    run(argv, signal) {
      return runCli(argv, registry, 'frame', () => ({
        project: '.',
        permissions: ['read', 'filesystem', 'execute', 'edit', 'preview'],
        signal,
        read: async (file) => read(documents, file),
        readBinary: async (file) => read(relief, file).slice(),
        stdin: async () => read(documents, '-'),
        binaryFiles: {
          revision,
          async check(file, expected) {
            verify(file, expected)
          },
          async commit(file, expected, view) {
            const bytes = view.slice()
            const next = await revision(bytes)
            checkCancelled(signal)
            // Compare and replace together after the last async operation.
            verify(file, expected)
            images.set(file, { bytes, revision: next })
          },
        },
      }))
    },
  }
}
