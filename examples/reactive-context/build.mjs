import { build } from 'esbuild'
import { tsImport } from 'tsx/esm/api'
import { mkdir, readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const out = resolve(process.env.OUT ?? 'artifacts/reactive-context/demo')
await mkdir(out, { recursive: true })
const { inventoryDocument } = await tsImport('./workbench.ts', import.meta.url)
await writeFile(join(out, 'context.json'), JSON.stringify(inventoryDocument, null, 2) + '\n')
const voices = {
  'ko-KR': 'Yuna',
  'en-US': 'Samantha',
  'ja-JP': 'Kyoko',
  'de-DE': 'Anna',
  'ar-EG': 'Majed',
}
const catalog = JSON.parse(await readFile(join(here, 'catalog.json'), 'utf8'))
const caption = catalog.entries.find((item) => item.object === 'equipped')
const clips = {}
const muted = process.argv.includes('--text-only')
if (!muted && (process.env.VOICE_DIR || process.platform === 'darwin')) {
  // The clips stay in the local output directory and out of the source/package.
  const dir = process.env.VOICE_DIR ?? (await mkdtemp(join(out, 'voices-')))
  for (const [locale, voice] of Object.entries(voices)) {
    const path = join(dir, locale + '.wav')
    const text = locale === catalog.locale ? caption.source.text : caption.translations[locale].text
    if (!process.env.VOICE_DIR)
      execFileSync('say', [
        '-v',
        voice,
        '-o',
        path,
        '--file-format=WAVE',
        '--data-format=LEI16@22050',
        text,
      ])
    const bytes = await readFile(path)
    if (bytes.length <= 4096)
      throw Error(
        'Empty voice ' +
          locale +
          '. Enable local speech, set VOICE_DIR, or use --text-only for a silent preview.',
      )
    clips[locale] = 'data:audio/wav;base64,' + bytes.toString('base64')
  }
  console.log('Local speech', dir)
}
if (!Object.keys(clips).length)
  console.log('Silent preview. Supply five WAV files in VOICE_DIR for voice playback.')
const html = await readFile(join(here, 'index.html'), 'utf8')
const css = await readFile(join(here, 'style.css'), 'utf8')
async function bundle(verify) {
  const { outputFiles } = await build({
    entryPoints: [join(here, 'main.ts')],
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2023',
    minify: true,
    legalComments: 'inline',
    define: {
      __FORGE_CLIPS__: JSON.stringify(clips),
      __FORGE_TEST__: String(verify),
    },
  })
  const js = outputFiles[0].text.replaceAll('</script', '<\\/script')
  const dest = join(out, verify ? 'inventory-test.html' : 'index.html')
  await writeFile(
    dest,
    html
      .replace('<link rel="stylesheet" href="./style.css">', () => '<style>' + css + '</style>')
      .replace('<script type="module" src="./main.ts"></script>', () => '<script>' + js + '</script>'),
  )
  console.log(dest)
}
await bundle(false)
if (process.argv.includes('--verify')) await bundle(true)
