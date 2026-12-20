// Re-open the exact saved game and authoring bytes from a successful
// acceptance run. Only the manifest is rebuilt. No layout or user profile
// is carried across to these portable projects.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { manifest, manifestName, forest, control } from '../project/fixture.mjs'
import { choose, quit } from '../project/steps.mjs'
import { add, click, reveal, shot, tool } from '../actions.mjs'
import { example, alternate, field, select } from './steps.mjs'
import { reading } from './composer-steps.mjs'
import { library } from './canvas-steps.mjs'
import { sheet, stamp } from './exchange-steps.mjs'
process.env.EDITOR_MODE ??= 'standalone'
const { scenario } = await import('../project/electron.mjs')
assert.ok(process.argv[2], 'Pass the evidence folder from test:panel-acceptance')
const source = resolve(process.env.INIT_CWD || process.cwd(), process.argv[2])
assert.ok(JSON.parse(await readFile(join(source, 'verified.json'))).originalOffline)
const filename = 'everlight.authoring.json'
async function verify({ start, dir, profile }) {
  const folder = join(dir, 'Completed')
  await mkdir(folder)
  const results = []
  for (const [name, game, entry, ext] of [
    ['A', example, forest, 'yaml'],
    ['B', alternate, control, 'json'],
  ]) {
    const project = join(folder, name)
    const world = await readFile(join(source, name, 'saved.world.' + ext))
    const libraryBytes = await readFile(join(source, name, filename))
    const config = JSON.parse(libraryBytes)
    assert.equal(config.documents[0].world, entry)
    assert.equal(config.project, 'project-' + name.toLowerCase())
    await mkdir(project)
    await mkdir(join(project, 'worlds'))
    const put = (file, data) => writeFile(join(project, file), data, { flag: 'wx' })
    await put(entry, world)
    await put(filename, libraryBytes)
    await put(
      manifestName,
      JSON.stringify(
        { ...manifest, name: 'Project ' + name, id: config.project, entrypoints: { world: entry } },
        null,
        2,
      ) + '\n',
    )
    await start(
      async (ctx) => {
        const { page } = ctx
        assert.equal(await page.evaluate(() => typeof window.editorMetrics), 'undefined')
        await choose(ctx, project)
        await page.getByRole('treeitem', { name: entry, exact: true }).waitFor()
        const dialog = await library(page)
        await click(dialog, sheet + ' v1 선택')
        await shot(page, dir, name + '-open')
        await click(dialog, '캔버스 새 탭에서 열기')
        await dialog.waitFor({ state: 'hidden' })
        const first = tool(page, 'vitals-1'),
          second = tool(page, 'vitals-2')
        await reveal(page, 'vitals-1')
        assert.equal(await field(first, '대상 엔티티').inputValue(), game.owner)
        await click(first, '플레이 시작')
        assert.equal(await reading(first), 100)
        await click(first, '피해')
        assert.equal(await reading(first), 80)
        await shot(page, dir, name + '-damage')
        await reveal(page, 'vitals-2')
        assert.equal(await field(second, '대상 엔티티').inputValue(), game.other)
        assert.equal(await reading(second), 100)
        if (name === 'B') {
          await add(page, '체력 실험실 v2')
          const next = tool(page, 'vitals-3')
          await select(next, '대상 엔티티', game.owner)
          assert.equal(await field(next, '이름').textContent(), game.owner)
          assert.equal(await field(next, '현재 수치').textContent(), '80')
          await shot(page, dir, 'B-version')
        }
        await quit(ctx)
        assert.deepEqual(await readFile(join(project, entry)), world)
        assert.deepEqual(await readFile(join(project, filename)), libraryBytes)
        results.push({
          name,
          entry,
          owner: game.owner,
          other: game.other,
          values: [80, 100],
          versions: config.library.panels.map((p) => p.version),
          exit: ctx.report.normalExit,
        })
      },
      profile + '-' + name,
    )
  }
  await writeFile(
    join(folder, 'vitals.library.yaml'),
    await readFile(join(source, 'A', 'everlight.library.yaml')),
    { flag: 'wx' },
  )
  await stamp(dir, 'examples', results)
  console.log('PASS two clean launcher profiles, saved A+B, preconnected targets, both versions', folder)
}
await scenario('panel-examples', verify, { userLaunch: true })
