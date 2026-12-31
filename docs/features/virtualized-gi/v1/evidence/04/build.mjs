import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { build } from 'vite'

// Match workspace source aliases even in a checkout without package-manager symlinks.
export const resolveSources = {
  alias: Object.entries(JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths)
    .filter(([key]) => !key.includes('*'))
    .map(([name, [path]]) => ({ find: new RegExp('^' + name + '$'), replacement: resolve(path) })),
}
export function fingerprint(root) {
  const digest = createHash('sha256')
  for (const file of readdirSync(root, { recursive: true })
    .filter((f) => /\.(html|js|css|wasm)$/.test(f))
    .sort())
    digest
      .update(file)
      .update('\0')
      .update(readFileSync(join(root, file)))
  return digest.digest('hex')
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [label, ...hosts] = process.argv.slice(2)
  for (const host of hosts) {
    const root = resolve('artifacts/virtualized-gi/04', label, host)
    if (existsSync(root)) throw Error('Use a new build label')
    const target = { standalone: 'examples/rendering/spatial-scan', editor: 'packages/editor' }[host]
    await build({
      configFile: resolve(target, 'vite.config.ts'),
      resolve: resolveSources,
      logLevel: 'error',
      build: { emptyOutDir: false, outDir: root },
    })
    console.log(label, host, fingerprint(root))
  }
}
