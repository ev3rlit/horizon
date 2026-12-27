import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chmod, readFile } from 'node:fs/promises'
import { profileName } from '../../../../desktop/project-profile.cjs'
import { writePanelKit } from '../../src/panels.ts'
import { readKit } from '../../src/panels/library.ts'
import { source, take } from '../bound-sample.ts'
import { click, tool, shot } from '../actions.mjs'
import { sharing } from '../panels/exchange-steps.mjs'
import { openProject, select } from '../panels/steps.mjs'
import { settle, stats } from '../launch.mjs'
import { scenario, save } from './electron.mjs'
import { fixture, manifestName, forest, control } from './fixture.mjs'
import { opened, idle, quit, resumeState } from './steps.mjs'

const file = 'everlight.authoring.json'
const sample = [source(), source('fixture-reader', 2)]
const update = source('fixture-reader', 3)
const key = (p) => p.id + '@' + p.version
const kit = (items) => JSON.parse(take(writePanelKit(items)))
const projects = [new Map(), new Map()]
// A and B can install different expressions of the same exact package address.
for (const name of process.argv.slice(2)) {
  const data = readKit(JSON.parse(await readFile(name, 'utf8')))
  assert.ok(data.boundPanels?.length, name)
  for (const p of data.boundPanels) {
    const target = projects.find((group) => !group.has(key(p)))
    assert.ok(target, 'A third implementation of ' + key(p) + ' requires a separate run')
    target.set(key(p), p)
  }
}
if (!projects[1].size) projects[1] = projects[0]
async function prepare(tmp, id, entry) {
  const f = await fixture(tmp, id)
  const manifest = { ...JSON.parse(f.bytes[manifestName]), id, name: id, entrypoints: { world: entry } }
  await f.write(manifestName, JSON.stringify(manifest))
  return { ...f, manifest, entry }
}
async function review(page, data) {
  const dialog = await sharing(page)
  await dialog.getByLabel('패널 공유 파일', { exact: true }).setInputFiles({
    name: 'kit.library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  return dialog
}
async function install(page, items) {
  const dialog = await review(page, kit(items))
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  await click(dialog, '닫기')
  assert.deepEqual((await stats(page)).notes.boundPanels, items)
}
async function place(page, p) {
  await click(page, '도구 추가')
  const dialog = page.getByRole('dialog', { name: '도구 추가' })
  await dialog.getByLabel('도구 종류').fill(p.id)
  await click(dialog, p.title + ' v' + p.version + ' 추가')
  await settle(page)
  const placed = (await stats(page)).notes.tools.find((t) => t.kind === p.id && t.version === p.version)
  assert.ok(placed, key(p))
  const item = tool(page, placed.id)
  await item.locator('.bound-panel [data-part]').first().waitFor({ state: 'attached' })
  return item
}
async function refuses(page, f, dir) {
  const before = resumeState(await stats(page))
  const original = await f.read(file)
  const bad = await review(page, {
    ...kit([update]),
    boundPanels: [{ ...update, renderer: 'controls' }],
  })
  await bad
    .getByRole('alert')
    .getByText(/panel[.]schema · boundPanels[.]0[.]renderer/)
    .waitFor()
  await click(bad, '닫기')
  assert.deepEqual(await f.read(file), original)
  assert.deepEqual(resumeState(await stats(page)), before)
  const fail = async (code) => {
    const dialog = await review(page, kit([update]))
    await click(dialog, '공유 선언 등록')
    await dialog
      .getByRole('alert')
      .getByText(new RegExp('project[.]' + code))
      .waitFor()
    await shot(page, dir, code)
    await click(dialog, '등록 취소')
    await click(dialog, '닫기')
    assert.deepEqual(resumeState(await stats(page)), before)
  }
  await chmod(f.path(file), 0o444)
  await fail('readonly')
  assert.deepEqual(await f.read(file), original)
  await chmod(f.path(file), 0o600)
  const other = original.toString() + '\n'
  await f.write(file, other)
  await fail('conflict')
  assert.equal((await f.read(file)).toString(), other)
}
await scenario('bound-panels', async ({ tmp, dir, profile, start }) => {
  const pids = new Set()
  const restart = (suffix, work) =>
    start(async (ctx) => {
      assert.ok(!pids.has(ctx.child.pid))
      pids.add(ctx.child.pid)
      await work(ctx)
      assert.equal(ctx.app.windows().length, 1)
      await quit(ctx)
    }, profile + suffix)
  const evidence = []
  for (const [i, group] of projects.entries()) {
    const id = 'bound-' + (i ? 'b' : 'a')
    const f = await prepare(tmp, id, i ? control : forest)
    const items = [...sample, ...group.values()]
    let expected
    await restart(id, async (ctx) => {
      await openProject(ctx, f)
      const { page } = ctx
      assert.equal((await stats(page)).notes.boundPanels, undefined)
      await install(page, items)
      let previous
      for (const p of items) {
        const item = await place(page, p)
        if (p === sample[0]) {
          await select(item, '편집 뷰', 'view')
          await select(item, '대상 엔티티', 'Corona')
          await select(item, '대상 구조물', 'west-guard')
        }
        // A long single row restores in overview mode, where there is no scene draw
        // for the shared Electron GPU readiness check. Restore a normal tab group.
        const placed = await item.getAttribute('data-tool')
        if (previous) {
          await click(item, '도구 메뉴')
          const dialog = page.getByRole('dialog')
          await select(dialog, '도킹 기준', previous)
          await click(dialog, '탭에 도킹')
          await dialog.waitFor({ state: 'hidden' })
          await settle(page)
        }
        previous = placed
      }
      await click(page, '전체 배치 맞춤')
      await settle(page)
      await page.locator('canvas.scene').waitFor({ state: 'visible' })
      const saved = JSON.parse(await f.read(file))
      assert.equal(saved.version, 2)
      assert.equal(saved.project, id)
      assert.deepEqual(saved.library, kit(items))
      expected = resumeState(await stats(page))
      const t = expected.notes.tools.find((x) => x.kind === sample[0].id && x.version === 1)
      assert.deepEqual(t.properties, { view: 'view', target: 'Corona' })
      await save(dir, id + '-before', expected)
      await shot(page, dir, id + '-before')
      if (i === 0) await refuses(page, f, dir)
    })
    const record = JSON.parse(await readFile(join(profile + id, profileName), 'utf8'))
    assert.equal(record.state.layout.version, 3)
    assert.equal(record.state.layout.notes.boundPanels, undefined)
    assert.ok(!JSON.stringify(record.state).includes('everlight.panel'))
    await restart(id, async ({ page }) => {
      await opened(page, f.entry)
      await idle(page)
      const restored = resumeState(await stats(page))
      await save(dir, id + '-after', restored)
      assert.deepEqual(restored, expected)
      await shot(page, dir, id + '-after')
    })
    await restart(id + '-clean', async (ctx) => {
      await openProject(ctx, f)
      const { notes } = await stats(ctx.page)
      assert.deepEqual(notes.boundPanels, items)
      assert.ok(notes.tools.every((t) => !items.some((p) => p.id === t.kind)))
      await place(ctx.page, items.at(-1))
    })
    assert.deepEqual(await f.read(f.entry), f.bytes[f.entry])
    evidence.push({
      id,
      versions: items.map(key),
      sameLayout: true,
      cleanProfile: true,
      worldUnchanged: true,
    })
  }
  const summary = {
    pids: [...pids],
    projects: evidence,
    refused: ['panel.schema', 'project.readonly', 'project.conflict'],
  }
  await save(dir, 'accepted', summary)
  console.log('PX05', JSON.stringify(summary))
})
