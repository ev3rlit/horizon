import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const out = resolve(process.env.OUT ?? 'artifacts/metrics')
const read = (file) => readFile(join(root, file), 'utf8')
const { outputFiles } = await build({
  entryPoints: [join(root, 'main.ts')],
  write: false,
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2023',
  legalComments: 'inline',
})
const css = await read('style.css')
const html = (await read('index.html'))
  .replace(/<link rel="stylesheet" href="\.\/style\.css"\s*\/?\s*>/, () => '<style>' + css + '</style>')
  .replace(
    '<script type="module" src="./main.ts"></script>',
    () => '<script>' + outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>',
  )
if (!html.includes('<style>') || !html.includes('<script>'))
  throw Error('Missing offline style or script in metrics demo')
await mkdir(out, { recursive: true })
await writeFile(join(out, 'index.html'), html)
console.log(join(out, 'index.html'))
