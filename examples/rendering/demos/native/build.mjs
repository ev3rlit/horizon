import { build } from 'vite'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
const code = readFileSync(new URL('probe.mjs', import.meta.url), 'utf8')
for (const [name, source] of [
  ['before', 'artifacts/v2/original'],
  ['after', '.'],
]) {
  const file = resolve(source, 'examples/rendering/demos/app.ts')
  let injected = false
  await build({
    configFile: resolve(source, 'examples/rendering/demos/vite.config.ts'),
    plugins: [
      {
        name: 'paired-native',
        enforce: 'pre',
        transform(text, id) {
          if (id === file) {
            injected = true
            return code
          }
        },
      },
    ],
    build: { outDir: resolve('artifacts/v2/pair', name) },
  })
  if (!injected) throw Error('Missing measurement entry')
}
