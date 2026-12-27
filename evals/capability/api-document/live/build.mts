import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { build } from 'esbuild'
import type { Files } from '../../submissions.js'
import type { Task } from '../tasks.js'

export type Copy = { root: string; files: Record<string, string> }
const host = 'packages/rendering/src/host/index.ts'
const features = 'packages/rendering/src/features/index.ts'
const factories = new Map([
  [host, ['sceneHost']],
  [
    features,
    ['cloudHost', 'fieldHost', 'shadowHost', 'terrainHost', 'waterHost', 'probeHost', 'colorLutHost'],
  ],
])
const registry = `const seen = new WeakMap()
export function record(name, create) {
  return (...args) => {
    const module = Object.freeze(create(...args))
    seen.set(module, [name, args])
    return module
  }
}
export function describe(module) {
  if (!seen.has(module)) throw Error('Unregistered host module')
  return seen.get(module)
}`

function aliases(root: string) {
  const names = new Map<string, string>([
    ['zod', 'node_modules/zod/index.js'],
    ['jsonc-parser', 'node_modules/jsonc-parser/lib/esm/main.js'],
    ['yaml', 'node_modules/yaml/browser/index.js'],
    ['temporal-polyfill', 'node_modules/temporal-polyfill/index.js'],
  ])
  for (const file of ['tsconfig.json', 'examples/rendering/tsconfig.json']) {
    const { paths } = JSON.parse(readFileSync(join(root, file), 'utf8')).compilerOptions
    for (const [name, [target]] of Object.entries(paths as Record<string, string[]>))
      names.set(name, posix.join(posix.dirname(file), target))
  }
  return names
}

/** All module resolution is virtual, including relative imports. No user path reaches the disk.
 * A host module may include callbacks. Transfer its public factory name and original arguments
 * instead of evaluating any of those callbacks in the trusted renderer. */
export async function compile(task: Task | 'test', copy: Copy, files: Files) {
  const source =
    task === 'test' ? 'solution/test.ts' : task === 'T2' ? 'solution/scene.ts' : 'solution/pad.ts'
  const symbol = task === 'test' ? 'test' : task === 'T2' ? 'build' : 'createPad'
  if (!files.has(source)) throw Error('Missing ' + source)
  const paths = aliases(copy.root)
  const generated = new Map([
    [':entry', `export { ${symbol} } from "./${source}"; export { describe } from ":records"`],
    [':records', registry],
  ])
  for (const [path, names] of factories) {
    generated.set(
      ':' + path,
      `import * as original from "./${path}"
      import { record } from ":records"
      export * from "./${path}"
      ${names.map((n) => `export const ${n} = record("${n}", original.${n})`).join('\n')}`,
    )
  }
  const out = await build({
    entryPoints: [':entry'],
    bundle: true,
    platform: 'neutral',
    format: 'iife',
    globalName: 'answer',
    write: false,
    target: 'es2023',
    tsconfigRaw: {},
    logLevel: 'silent',
    plugins: [
      {
        name: 'public-files',
        setup(api) {
          api.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
            if (kind === 'entry-point' || (importer.startsWith(':') && path === ':records'))
              return { path, namespace: 'virtual' }
            if (kind !== 'import-statement') throw Error('Static imports only')
            const generatedImport = importer.startsWith(':')
            const from = generatedImport ? '.' : posix.dirname(importer)
            const candidate =
              paths.get(path) ??
              (path.startsWith('./') || path.startsWith('../')
                ? posix.join(from, path.replace(/\?raw$/, ''))
                : '')
            const stem = candidate.replace(/\.js$/, '')
            const selected = [
              candidate,
              stem + '.ts',
              candidate + '.ts',
              candidate + '.js',
              candidate + '/index.ts',
              candidate + '/index.js',
            ].find((p) => files.has(p) || Object.hasOwn(copy.files, p))
            if (!selected || !/\.(?:js|ts|wgsl)$/.test(selected))
              throw Error('Import outside public sources: ' + path)
            return {
              path: !generatedImport && factories.has(selected) ? ':' + selected : selected,
              namespace: 'virtual',
            }
          })
          api.onLoad({ filter: /.*/, namespace: 'virtual' }, ({ path }) => ({
            contents: generated.get(path) ?? files.get(path) ?? readFileSync(join(copy.root, path)),
            loader: path.endsWith('.wgsl') ? 'text' : path.endsWith('.js') ? 'js' : 'ts',
          }))
        },
      },
    ],
  })
  return out.outputFiles[0].text + '\nanswer'
}
