/** Browser integration for the public editor component and CLI on the same journal. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { openEdits } from '@everlight/cinematic-production'
import { editedOutput } from './production-edited.js'
const dir = mkdtempSync(join(tmpdir(), 'cine-browser-'))
const root = resolve(import.meta.dirname, '../..')
const response = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: root,
    contents: `
  import {createRoot} from 'react-dom/client'
  import {CinematicEditor} from './packages/editor/src/cinematic'
  import {source,header,chunk} from './tests/cinematic/production-source'
  const input={header,grant:()=>true,subscribe:append=>{append(chunk);return ()=>{}}}
  createRoot(document.querySelector('main')).render(<CinematicEditor initial={source()} source={input}/>)
  `,
  },
  tsconfig: join(root, 'tsconfig.json'),
  jsx: 'automatic',
  bundle: true,
  write: false,
  outdir: dir,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ acceptDownloads: true })
  page.setDefaultTimeout(4000)
  page.on('pageerror', (e) => console.error(e))
  await page.route('https://cinematic.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<main></main>' }),
  )
  await page.goto('https://cinematic.test/')
  for (const file of response.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    else await page.addScriptTag({ content: file.text })
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const save = async (name: string, action: string) => {
    const download = page.waitForEvent('download')
    await button(action).click()
    const path = join(dir, name)
    await (await download).saveAs(path)
    return path
  }
  await button('역할 녹화').click()
  const take = await save('record.json', '녹화 종료')
  assert.equal(JSON.parse(readFileSync(take, 'utf8')).chunks[0].value.role, 'actor')
  await page.getByRole('spinbutton').fill('24')
  await button('분할').click()
  const roll = page.getByRole('slider', { name: /경계 롤/ })
  await roll.focus()
  await page.keyboard.down('ArrowRight')
  await page.keyboard.down('ArrowRight')
  assert.equal(await roll.inputValue(), '2')
  assert.match(await page.locator('footer').innerText(), /미리보기/)
  assert.match(await page.locator('strong').innerText(), /판 8/)
  await page.keyboard.up('ArrowRight')
  assert.match(await page.locator('strong').innerText(), /판 9/)
  const input = await save('from-editor.json', '사본 저장')
  const selection = JSON.parse(readFileSync(input, 'utf8'))
  assert.deepEqual(selection.document.placements[1].source, [26, 48])
  assert.deepEqual(selection.document.placements[0].source, [0, 26])
  assert.deepEqual(selection.document.placements[2].source, [0, 48])
  const output = join(dir, 'from-cli.json')
  const patch = join(dir, 'slip.json')
  writeFileSync(
    patch,
    JSON.stringify({
      id: 'slip',
      base: selection.stamp,
      change: { op: 'slip', target: selection.document.placements[1].id, by: 3 },
    }),
  )
  const cmd = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'packages/cli/src/main.ts',
      'cinematic',
      'edit',
      '--input',
      input,
      '--patch',
      patch,
      '--out',
      output,
      '--apply',
    ],
    { cwd: root, encoding: 'utf8' },
  )
  assert.equal(cmd.status, 0, cmd.stderr + cmd.stdout)
  await page.locator('input[type=file]').setInputFiles(output)
  await page.getByText('cuts · 판 10').waitFor()
  await page.getByRole('button', { name: /foreground \/ clip3/ }).click()
  assert.match(await page.locator('h2').innerText(), /\[29, 51\)/)
  await page.getByRole('combobox', { name: /actor/ }).selectOption('take8')
  const changed = JSON.parse(readFileSync(await save('replaced.json', '사본 저장'), 'utf8'))
  assert.equal(changed.stamp.revision, 11)
  assert.deepEqual(
    changed.document.placements.map((p: { bindings: { actor: string } }) => p.bindings.actor),
    ['take7', 'take8', 'take7'],
  )
  await button('실행 취소').click()
  const done = await save('final.json', '사본 저장')
  const final = openEdits(JSON.parse(readFileSync(done, 'utf8')))
  assert.ok(final.ok)
  assert.equal(final.value.stamp.revision, 12)
  const { decoded } = editedOutput(dir, done, final.value.stamp)
  assert.deepEqual(
    final.value.document.placements,
    JSON.parse(readFileSync(output, 'utf8')).document.placements,
  )
  console.log(
    JSON.stringify({
      roll: selection.document.placements,
      replacement: changed.document.placements,
      final: final.value.document.placements,
      revision: final.value.stamp.revision,
      decoded,
    }),
  )
  console.log(
    'P5-A/B editor → CLI → editor → output, timed preview, recording, restore, undo and decode passed',
    browser.version(),
  )
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
