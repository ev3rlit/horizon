import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { withWorkspace } from './model-browser.mjs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { exportSlots } from '../../scripts/live/export.mjs'
import { recordViewport, encodeViewport } from './record.mjs'
const api = process.argv[2] ?? 'webgpu'
// A second recording keeps the saddle edit through the next assembly and exports
// the result after a round trip through history. These are scripted inputs.
const continuation = process.argv[3] === 'continue'
const stages = continuation
  ? ['frame', 'engine', 'body', 'saddle', 'finish', 'lamp', 'undo', 'redo', 'front', 'box', 'side']
  : process.argv.length > 3
    ? process.argv.slice(3)
    : ['frame', 'engine', 'body', 'finish', 'front', 'box', 'side', 'edit']
const dir = 'artifacts/live-runtime/motorcycle-' + (continuation ? 'continuation-' : '') + api
await mkdir(dir, { recursive: true })
const exportsDir = await mkdtemp(dir + '/export-')
let open
await withWorkspace(
  'canvas',
  api,
  async ({ host, page, read, shown, url }) => {
    const decide = async (action, value, transport = 'http') => {
      const { stdout } = await promisify(execFile)(process.execPath, [
        '--import',
        'tsx',
        'examples/procedural-modeling/motorcycle/author.mts',
        host.file,
        action,
        ...(value ? [String(value)] : []),
        '--transport',
        transport,
      ])
      const result = JSON.parse(stdout)
      assert.equal((await read()).revision, result.revision)
      return result
    }
    await shown(null)
    let stop = process.env.LIVE_RECORD === '1' ? await recordViewport(page, dir) : undefined
    await decide('wheels')
    await shown(0, 'wheels')
    const timeline = new Map()
    for (const stage of stages) {
      if (['front', 'box', 'side'].includes(stage)) {
        if (stop) {
          console.log('natural time', await stop())
          stop = undefined
        }
        await page.goto(url + '&shot=' + stage)
      } else if (stage === 'saddle') {
        const result = await decide('saddle', 840, 'ws')
        assert.equal(result.groups, 15)
        assert.equal(result.values.saddleHeight, 840)
      } else if (stage === 'lamp') {
        const result = await decide('lamp', 865, process.platform === 'win32' ? 'http' : 'unix')
        assert.deepEqual(result.values, { saddleHeight: 840, lampHeight: 865 })
      } else if (stage === 'edit') {
        const { digest } = await read()
        const raised = await decide('lamp', 880, 'ws')
        assert.equal(raised.values.lampHeight, 880)
        await shown(raised.revision, 'raised')
        const adjusted = await decide('saddle', 815, process.platform === 'win32' ? 'http' : 'unix')
        assert.equal(adjusted.values.saddleHeight, 815)
        assert.equal(adjusted.values.lampHeight, 880)
        await shown(adjusted.revision, 'adjusted')
        await decide('undo')
        await decide('undo')
        assert.equal((await read()).digest, digest)
      } else {
        await decide(stage)
      }
      const { revision, digest, placements, values } = await read()
      await shown(revision, stage)
      if (continuation) {
        timeline.set(stage, { revision, digest, placements, values })
        if (stage === 'finish') {
          assert.equal(values.saddleHeight, 840)
          assert.equal(placements, 112)
        }
        if (stage === 'undo') assert.equal(digest, timeline.get('finish').digest)
        if (stage === 'redo') assert.equal(digest, timeline.get('lamp').digest)
      }
    }
    if (stop) console.log('natural time', await stop())
    const { digest } = await read()
    const { output } = await decide('export')
    assert.equal(output, 'ember.model.package')
    const packageText = await readFile(exportsDir + '/' + output, 'utf8')
    for (const value of [host.config.session, host.config.token, host.file, process.cwd()])
      assert(!packageText.includes(value))
    const parsed = readModelProjectSync({ packageText })
    assert.ok(parsed.ok)
    assert.equal(parsed.value.digest, digest)
    if (continuation) {
      assert.deepEqual(parsed.value.root.values, { saddleHeight: 840, lampHeight: 865 })
      await writeFile(dir + '/edits.json', JSON.stringify(Object.fromEntries(timeline), null, 2) + '\n')
    }
    open = parsed.value
    await writeFile(dir + '/ember.model.package', packageText)
    assert.equal(await page.locator('button,input,aside,header,dialog').count(), 0)
    assert.equal(await page.locator('body').innerText(), '')
  },
  { dir, host: { model: 'ember', slots: exportSlots(exportsDir) } },
)
if (process.env.LIVE_RECORD === '1') encodeViewport(dir)
if (stages.includes('finish')) {
  await withWorkspace(
    'editor-game',
    api,
    async ({ page, shown, read, apply }) => {
      await shown(0)
      const field = (name) => page.locator('[data-field="' + name + '"]')
      assert.equal((await read()).digest, open.digest)
      await apply({ values: { lampHeight: 880 } })
      await shown(1)
      assert.equal(await field('lampHeight').inputValue(), '880')
      await field('saddleHeight').fill('815')
      await field('saddleHeight').press('Enter')
      await shown(2)
      assert.deepEqual((await read()).values, { lampHeight: 880, saddleHeight: 815 })
      const select = page.locator('[aria-label="모델 구성"]')
      await select.selectOption(
        await select.locator('option').filter({ hasText: '가죽 시트' }).first().getAttribute('value'),
      )
      await page
        .locator('[data-live-owner=ember]')
        .getByText(/정의.*parts\.json/)
        .waitFor()
      await shown(2, 'saddle')
      await page.getByText('편집 취소', { exact: true }).click()
      await shown(3)
      assert.equal((await read()).values.saddleHeight, open.root.values.saddleHeight)
      await page.getByText('다시 적용', { exact: true }).click()
      await shown(4)
      assert.equal((await read()).values.saddleHeight, 815)
    },
    { dir: dir + '/editor', host: { model: 'ember', project: open } },
  )
}
