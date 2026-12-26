import { execFileSync } from 'node:child_process'
import { relative } from 'node:path'
import type { Plugin } from 'esbuild'
import { digest } from './freeze'

/** The renderer in this revision produced the original reference images. Select the
 * product sources before bundling. A comparison never checks out files in the shared tree. */
const revisions: Record<string, string> = {
  baseline: '03eab09ca264c61b7268d9ce54d35b2768cef539',
}

export function revisionFor(version: string) {
  if (!Object.hasOwn(revisions, version)) throw Error('Unknown build ' + version)
  return revisions[version]
}

export function sourceFor(version: string) {
  const revision = revisionFor(version)
  const changed = execFileSync(
    'git',
    [
      'diff',
      '--name-only',
      '-z',
      '--diff-filter=MD',
      revision,
      '--',
      'packages/rendering/src',
      'packages/engine/src',
      'examples/rendering/graphics/page.ts',
    ],
    { encoding: 'utf8' },
  )
  const files = new Set(changed.split('\0').filter(Boolean))
  const info = { version, revision, script: '' }
  const plugin: Plugin = {
    name: 'measurement-source',
    setup(build) {
      if (files.size)
        build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
          const file = relative(process.cwd(), path)
          if (!files.has(file)) return
          return { contents: execFileSync('git', ['show', revision + ':' + file]), loader: 'ts' }
        })
      build.onEnd(({ outputFiles, errors }) => {
        if (errors.length || !outputFiles?.length) return
        const script = outputFiles[0].text.replace(/\/\/# sourceMappingURL=[^\n]*\n?$/, '')
        info.script = digest(script)
      })
    },
  }
  return { info, plugin }
}
