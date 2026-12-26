// Exercise the actual dialog without loading a world or creating a GPU device.
// One headless process, one screenshot. This is not an API timing or rendering run.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '../../..')
const bundle = await build({
  absWorkingDir: root,
  bundle: true,
  write: false,
  outdir: join(root, 'artifacts/editor/model-preview'),
  minify: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  stdin: {
    loader: 'tsx',
    resolveDir: root,
    contents: `
    import {createRoot} from 'react-dom/client'
    import {ModelInspector} from './packages/editor/src/ui/ModelInspector'
    import source from './docs/features/procedural-modeling/armor.source.json'
    import './packages/editor/src/editor.css'
    const root=createRoot(document.getElementById('root'))
    root.render(<ModelInspector source={source} scope="editor/armor" format="json"
      apply={text=>{document.querySelector('output').textContent=text;return true}} close={()=>root.unmount()} />)
  `,
  },
})
if (process.argv.includes('--bundle-only')) {
  console.log(
    'Model inspector bundled',
    bundle.outputFiles.map((f) => f.path),
  )
  process.exit(0)
}
const output = resolve(process.argv[2] ?? 'artifacts/editor/model-preview.png')
await mkdir(dirname(output), { recursive: true })
const executablePath =
  process.env.CHROMIUM_PATH ??
  (existsSync(chromium.executablePath())
    ? chromium.executablePath()
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
const browser = await chromium.launch({
  headless: true,
  chromiumSandbox: true,
  executablePath,
  timeout: 25000,
  args: ['--disable-gpu', '--disable-webgl'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 700 }, locale: 'ko-KR' })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.setContent(
    '<!doctype html><html lang="ko"><meta charset="utf-8"><body><div id="root"></div><output></output></body></html>',
  )
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    else if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text })
  }
  const ready = page.locator('canvas[aria-busy=false]')
  const canvas = await ready.boundingBox()
  assert.ok(canvas)
  await page.mouse.click(canvas.x + canvas.width * 0.7, canvas.y + canvas.height * 0.44)
  assert.equal(await page.getByLabel('선택한 부품').inputValue(), 'starboard')
  assert.equal(await page.getByLabel('선택한 면').textContent(), '["plate","face","+Y"]')
  const width = page.getByLabel('인수 값')
  assert.equal(await width.inputValue(), '10')
  await width.fill('8')
  await page.getByRole('button', { name: '인수 적용' }).click()
  await page.getByText('평가 v1 · 표시 v1').waitFor()
  assert.equal(await width.inputValue(), '8')
  await page.getByText('192 m³').waitFor()
  await page.screenshot({ path: output })
  await page.getByRole('button', { name: '모델 편집 되돌리기' }).click()
  await page.getByText('평가 v2 · 표시 v2').waitFor()
  assert.equal(await width.inputValue(), '10')
  await page.getByText('240 m³').waitFor()
  await page.getByRole('button', { name: '선언에 반영' }).click()
  const restored = JSON.parse(await page.locator('output').textContent())
  assert.equal(restored.program.compose[0].options.width, 10)
  assert.deepEqual(errors, [])
  console.log('P3-D · starboard +Y · 10 → 8 → 10 m · 240 → 192 → 240 m³', output)
} finally {
  await browser.close()
}
