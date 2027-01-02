// From the repository root, build the same entry point for a local file URL.
import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const [output, look] = process.argv.slice(2)
if (look && !/^[a-z]+$/.test(look)) throw Error('Expected a lowercase look name')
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
  source
    .replace('<main id="root"', look ? '<main id="root" data-look="' + look + '"' : '<main id="root"')
    .replace(
      script,
      () => '<script>' + outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>',
    ),
)
