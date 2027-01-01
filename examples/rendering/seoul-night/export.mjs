// From the repository root, build the same entry point for a local file URL.
import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const output = process.argv[2]
if (!output) throw Error('Supply a destination HTML path')
const entry = new URL('main.ts', import.meta.url)
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(entry)],
  tsconfig: 'examples/rendering/tsconfig.joint.json',
  bundle: true,
  write: false,
  minify: true,
  format: 'iife',
  target: 'es2023',
})
const source = await readFile(new URL('index.html', import.meta.url), 'utf8')
const script = '<script type="module" src="./main.ts"></script>'
if (!source.includes(script) || outputFiles.length !== 1) throw Error('Expected a single inline entry')
await writeFile(
  output,
  source.replace(
    script,
    () => '<script>' + outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>',
  ),
)
