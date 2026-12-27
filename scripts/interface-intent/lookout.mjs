// Build with npm run package:core first. Open artifacts/interface-lookout/index.html offline.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const src = 'examples/interface-intent/lookout'
const out = resolve('artifacts/interface-lookout')
const archive = resolve(
  'artifacts/everlight-engine-' + JSON.parse(readFileSync('package.json')).version + '.tgz',
)
mkdirSync(out, { recursive: true })
const dir = mkdtempSync(join(out, 'widget-'))
const installed = join(dir, 'node_modules/everlight-engine')
const paths = ['everlight-engine/ui', 'everlight-engine/interface', 'three', 'zod', './scene.js']
const format = { bundle: true, format: 'iife', target: 'es2023', platform: 'browser', minify: true }
try {
  mkdirSync(installed, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', installed])
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', private: true }))
  writeFileSync(join(dir, 'tsconfig.json'), '{}')
  const imports = new Set()
  for (const name of ['consumer.ts', 'scene.ts']) {
    copyFileSync(join(src, name), join(dir, name))
    for (const [, fileName] of readFileSync(join(dir, name), 'utf8').matchAll(
      /(?:from\s+|import\s*\(?\s*)['"]([^'"]+)['"]/g,
    )) {
      assert.ok(paths.includes(fileName), fileName)
      imports.add(fileName)
    }
  }
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/typescript/bin/tsc'),
      '--ignoreConfig',
      '--strict',
      '--noEmit',
      '--skipLibCheck',
      '--module',
      'NodeNext',
      '--target',
      'ES2023',
      '--lib',
      'ES2023,DOM',
      'consumer.ts',
    ],
    { cwd: dir, stdio: 'inherit' },
  )
  const bundle = await build({
    ...format,
    entryPoints: ['consumer.ts'],
    absWorkingDir: dir,
    plugins: [
      {
        name: 'public-api',
        setup(ctx) {
          ctx.onResolve({ filter: /.*/ }, ({ path, importer }) => {
            if ([join(dir, 'consumer.ts'), join(dir, 'scene.ts')].includes(importer))
              assert.ok(paths.includes(path), path)
          })
        },
      },
    ],
    globalName: 'EverlightLookout',
    outfile: join(out, 'consumer.js'),
    metafile: true,
  })
  const files = Object.keys(bundle.metafile.inputs)
  assert.ok(files.some((f) => f.startsWith('node_modules/everlight-engine/')))
  for (const file of files) {
    assert.ok(
      ['consumer.ts', 'scene.ts'].includes(file) ||
        file.startsWith('node_modules/everlight-engine/') ||
        /^(\.\.\/)+node_modules\/(?!everlight-engine\/)/.test(file),
      file,
    )
  }
  console.log(JSON.stringify({ imports: [...imports].sort(), privateImports: 0, inputs: files.length }))
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// Trusted local game. Keep it separate from the portable widget and its public dependency audit.
await build({
  ...format,
  stdin: {
    contents: `
  import {openLookout} from './examples/interface-intent/lookout-owner.ts'
  const game=openLookout()
  const dispose=EverlightLookout.mountLookout(game.client)
  addEventListener('pagehide',()=>{dispose();game.close()},{once:true})
`,
    resolveDir: process.cwd(),
  },
  outfile: join(out, 'example.js'),
})
for (const name of ['index.html', 'lookout.css']) copyFileSync(join(src, name), join(out, name))
console.log(join(out, 'index.html'))
