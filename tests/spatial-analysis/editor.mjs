import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const bundle = await build({
  logOverride: { 'duplicate-object-key': 'silent' },
  bundle: true,
  platform: 'browser',
  write: false,
  jsx: 'automatic',
  target: 'esnext',
  tsconfig: 'tsconfig.json',
  define: { 'process.env.NODE_ENV': '"production"' },
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
 import {createRoot} from 'react-dom/client'
 import {SpatialObservation} from './packages/editor/src/SpatialObservation.tsx'
 import {grid} from 'everlight-engine/observation/analysis'
 import {authorize} from './packages/engine/src/observation'
 const grant=authorize({id:'observer',scope:'static',generation:0,fields:['elevation'],span:[0,1]})
 const log=window.log=[]
 const cells=Array.from({length:100},(_,i)=>(i%10+.5)/10)
 const h=grid({width:10,height:10,role:'elevation',quantity:'height',unit:'m',values:cells},{grant,onRead:region=>log.push(['read',region])})
 const v=grid({width:10,height:10,role:'moisture',quantity:'ratio',unit:'normalized',values:cells.map(x=>1-x)},{onRead:region=>log.push(['read-value',region])})
 window.revoke=()=>{grant.revoke();log.push(['revoke']);v.guard()}
 function settle(generation){
 log.push(['ready',generation])
 if(generation===1&&!window.immediate)return new Promise(resolve=>{window.resume=()=>{log.push(['resume']);resolve()}})
 }
 createRoot(document.querySelector('main')).render(<SpatialObservation surface={{h,v}} settle={settle} onPublish={v=>log.push(['publish',v.generation,v.delta])}/>)
 `,
  },
})
const chrome = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const errors = []
  async function fixture(immediate = false) {
    const page = await chrome.newPage({ viewport: { width: 480, height: 760 } })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setContent(
      '<!doctype html><html lang="ko"><meta charset="utf-8"><title>Spatial Analysis</title><style>body{font:16px sans-serif;color:#172d30}main{margin:24px}button,output{margin:12px 8px 12px 0}output{display:block}svg{display:block;margin-bottom:8px;background:#f5f7f6}</style><main></main></html>',
    )
    await page.evaluate((value) => (window.immediate = value), immediate)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.locator('summary').click()
    return page
  }
  const page = await fixture()
  const input = ['전체', '서쪽 절반']
  await page.getByText(input[0], { exact: true }).click()
  await page.waitForFunction(() => window.resume !== undefined)
  await page.getByText(input[1], { exact: true }).click()
  await page.locator('output').waitFor()
  await page.evaluate(() => window.resume())
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  const views = await page
    .locator('[data-region]')
    .evaluateAll((items) =>
      items.map((x) => [
        x.getAttribute('aria-label'),
        x.dataset.generation,
        x.dataset.region,
        x.childElementCount,
      ]),
    )
  assert.equal(views.length, 4)
  assert.ok(views.every(([, g, r]) => g === '2' && r === '0,0,5,10'))
  const output = await page.locator('output').innerText()
  assert.match(output, /-0.400000/)
  const evidence = 'docs/features/spatial-analysis/evidence-03/'
  const screenshot = await page.locator('main').screenshot()
  const readCount = await page.evaluate(() => window.log.length)
  const choice = page.getByLabel('추가 보기')
  const extra = page.locator('[data-projection]')
  const projections = [],
    images = []
  async function select(mode) {
    await choice.selectOption(mode)
    await page.locator('[data-projection="' + mode + '"]').waitFor()
    const stamp = await extra.evaluate((el) => [el.dataset.generation, el.dataset.region])
    assert.deepEqual(stamp, ['2', '0,0,5,10'])
    return { mode, stamp, label: await extra.getAttribute('aria-label') }
  }
  const error = await select('error')
  const cells = extra.locator('rect')
  assert.equal(await cells.count(), 50)
  const initial = Number(await cells.first().getAttribute('data-delta'))
  await page.getByLabel('셀 목표').press('End')
  const adjusted = Number(await cells.first().getAttribute('data-delta'))
  assert.ok(Math.abs(initial - 0.45) < 1e-12 && Math.abs(adjusted + 0.05) < 1e-12)
  projections.push({ ...error, initial, adjusted })
  images.push(['error', await page.locator('main').screenshot()])
  const vector = await select('vector')
  const arrows = await extra
    .locator('path')
    .evaluateAll((nodes) => nodes.map((n) => [Number(n.dataset.dx), Number(n.dataset.dy)]))
  assert.equal(arrows.length, 24)
  assert.ok(arrows.every(([dx, dy]) => Math.abs(dx + 0.1) < 1e-12 && dy === 0))
  projections.push({ ...vector, count: arrows.length, first: arrows[0] })
  images.push(['vector', await page.locator('main').screenshot()])
  const contour = await select('contour')
  const levels = await extra
    .locator('path')
    .evaluateAll((nodes) => nodes.map((n) => [Number(n.dataset.level), Number(n.dataset.segments)]))
  assert.deepEqual(levels, [[0.75, 10]])
  projections.push({ ...contour, levels })
  images.push(['contour', await page.locator('main').screenshot()])
  const compare = await select('compare')
  const rows = await extra.locator('tbody tr').allTextContents()
  assert.equal(rows.length, 2)
  assert.match(rows[0], /0\.950$/)
  assert.match(rows[1], /0\.550$/)
  projections.push({ ...compare, rows })
  images.push(['compare', await page.locator('main').screenshot()])
  const spectrum = await select('spectrum')
  const reason = await extra.getByRole('status').innerText()
  assert.match(reason, /5 × 10.*FFT.*2의 거듭제곱/)
  assert.equal(await extra.locator('svg').count(), 0)
  projections.push({ ...spectrum, reason })
  images.push(['unavailable', await page.locator('main').screenshot()])
  assert.equal(await page.evaluate(() => window.log.length), readCount)
  assert.equal(await page.locator('output').innerText(), output)
  await page.evaluate(() => window.revoke())
  const denial = await page.getByRole('alert').innerText({ timeout: 3000 })
  assert.equal(await page.locator('[data-region]').count(), 0)
  assert.match(denial, /권한 없음/)
  const records = await page.evaluate(() => window.log)
  assert.deepEqual(
    records.filter(([op]) => op === 'publish').map((x) => x[1]),
    [2],
  )
  // An explicit crop is a new selection. Other projections must follow its generation.
  const second = await fixture(true)
  await second.getByText('전체', { exact: true }).click()
  await second.getByLabel('추가 보기').selectOption('spectrum')
  await second.getByRole('button', { name: '왼쪽 위 8 × 8 선택' }).click()
  const bins = second.locator('[data-power]')
  await bins.first().waitFor()
  const power = await bins.evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.power)))
  assert.equal(power.length, 64)
  const total = power.reduce((sum, n) => sum + n, 0)
  assert.ok(Math.abs(total - 0.0525) < 1e-10)
  assert.equal(power[0], 0)
  assert.equal(power.indexOf(Math.max(...power)) % 2, 1)
  const synced = await second
    .locator('[data-region]')
    .evaluateAll((items) => items.map((e) => [e.dataset.generation, e.dataset.region]))
  assert.equal(synced.length, 5)
  assert.ok(synced.every(([g, r]) => g === '2' && r === '0,0,8,8'))
  projections.push({
    mode: 'spectrum',
    stamp: synced[0],
    bins: power.length,
    total,
    DC: power[0],
    records: await second.evaluate(() => window.log),
  })
  images.push(['spectrum', await second.locator('main').screenshot()])
  assert.deepEqual(errors, [])
  const report = { browser: chrome.version(), input, views, output, denial, records, projections }
  if (process.argv.includes('--record')) {
    await writeFile(evidence + 'editor.png', screenshot)
    for (const [name, image] of images) await writeFile(evidence + 'editor-' + name + '.png', image)
    await writeFile(evidence + 'editor.json', JSON.stringify(report, null, 2) + '\n')
  }
  console.log(report)
} finally {
  await chrome.close()
}
