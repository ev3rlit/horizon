// Keep the benchmark variants out of the editor and production sample. Apply
// the recorded source deltas only in a private copy, then resolve imports
// from the original sample so all variants share the same engine modules.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const target = resolve(process.argv[2] || mkdtempSync(join(tmpdir(), 'seoul-demo-')))
const scene = 'examples/rendering/seoul-night/'
const work = mkdtempSync(join(tmpdir(), 'seoul-variants-'))
const read = (f) => readFileSync(f, 'utf8')
try {
  execFileSync(process.execPath, [scene + 'export.mjs', join(target, 'fixed.html')])
  for (const file of ['scene', 'power', 'viewer', 'film', 'paint', 'dream', 'street']) {
    copyFileSync(scene + file + '.ts', join(work, file + '.ts'))
  }
  for (const name of ['dynamic', 'walk']) {
    const patch = fileURLToPath(new URL('./' + name + '.patch', import.meta.url))
    execFileSync('git', ['apply', '--no-index', patch], { cwd: work })
    const out = await build({
      entryPoints: [scene + 'main.ts'],
      tsconfig: 'examples/rendering/tsconfig.joint.json',
      bundle: true,
      write: false,
      minify: true,
      format: 'iife',
      target: 'es2023',
      plugins: [
        {
          name,
          setup(builder) {
            builder.onLoad(
              { filter: /seoul-night\/(scene|film|viewer|power|street|paint|dream)\.ts$/ },
              (args) => ({ contents: read(join(work, basename(args.path))), loader: 'ts' }),
            )
          },
        },
      ],
    })
    const script = '<script type="module" src="./main.ts"></script>'
    const html = read(scene + 'index.html')
    if (!html.includes(script) || out.outputFiles.length !== 1) throw Error('Expected one inline entry')
    writeFileSync(
      join(target, name + '.html'),
      html.replace(
        script,
        () => '<script>' + out.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>',
      ),
    )
  }
  console.log(target)
} finally {
  rmSync(work, { recursive: true, force: true })
}
