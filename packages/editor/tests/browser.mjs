import assert from 'node:assert/strict'
import { join } from 'node:path'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { run, root, stats, ready, settle } from './launch.mjs'
import { button, click, tool, field, loaded, shot, download, inputFile, drag, pick } from './actions.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const source = JSON.parse(await readFile(join(root, 'examples/studio/worlds/01-boreal.json')))
const reference = JSON.parse(
  await readFile(join(root, 'docs/features/spatial-editor/boreal.workspace.json')),
)
const pair = (game) => game.architecture.features.slice(2).map((f) => f.height)
const id = 'view'
const state = (s) => ({
  pose: s.views[0].pose,
  instance: s.views[0].instance,
  playing: s.playing,
  time: s.time,
  compiles: s.compiles,
  installations: s.installations,
  created: s.created,
  loops: s.loops,
  subscriptions: s.subscriptions,
  listeners: s.views[0].listeners,
  generation: s.generation,
  targets: s.targets,
  drafts: s.drafts,
})

await run(async ({ open, dir, save, log }) => {
  const page = await open()
  await ready(page)
  const initial = await stats(page)
  assert.equal(initial.views.length, 1)
  assert.deepEqual(initial.targets, { pinned: 'east-guard', following: 'west-guard' })
  assert.deepEqual(initial.workspace, reference)
  assert.equal(initial.loops, 1)
  const viewport = tool(page, id),
    pin = tool(page, 'pinned'),
    follow = tool(page, 'following')
  const east = field(page, 'pinned'),
    west = field(page, 'following'),
    canvas = viewport.locator('canvas.scene')
  const element = await canvas.elementHandle()
  const selection = viewport.getByLabel('장면 선택')
  assert.equal(await east.inputValue(), '470')
  assert.equal(await west.inputValue(), '470')
  await shot(page, dir, 'initial')
  const before = await canvas.screenshot({ path: join(dir, 'before.png') })
  await east.fill('510')
  await east.press('Enter')
  // Start the save immediately after Enter, without an artificial generation delay.
  const stored = await download(page, dir, button(page, '월드 저장'), 'first.json')
  assert.deepEqual(pair(stored), [510, 470])
  const expected = structuredClone(source)
  expected.architecture.features[2].height = 510
  assert.deepEqual(stored, expected)
  await settle(page)
  const after = await canvas.screenshot({ path: join(dir, 'after.png') })
  const pixels = measureRGB(before, after)
  assert.ok(pixels.sigma > 12 && pixels.max > 4, JSON.stringify(pixels))
  assert.deepEqual((await stats(page)).targets, initial.targets)
  await west.fill('530')
  await west.press('ArrowLeft')
  assert.equal((await stats(page)).time, 0)
  await selection.selectOption('east-guard')
  assert.equal(await west.inputValue(), '510')
  await page.waitForTimeout(260)
  const draft = (await stats(page)).drafts.following
  assert.equal(draft.text, '530')
  assert.equal(draft.field.id, 'west-guard')
  assert.equal((await stats(page)).revision, 1)
  await viewport.getByRole('slider').fill('120')
  await settle(page)
  await drag(page, canvas, 26, 9)
  const posed = await stats(page)
  assert.equal(posed.time, 5)
  assert.notEqual(posed.views[0].pose.eye[0], initial.views[0].pose.eye[0])
  const moved = []
  for (const name of ['탭 배치', '분할 배치', '전체 화면', '전체 화면 닫기', '캔버스 배치']) {
    await click(name.includes('전체 화면') ? viewport : page, name)
    await settle(page)
    const change = await stats(page)
    assert.deepEqual(state(change), state(posed), name)
    assert.equal(await canvas.evaluate((el, other) => el === other, element), true)
    if (name === '분할 배치') await shot(page, dir, 'docked')
    if (name === '전체 화면') await shot(page, dir, 'full')
    moved.push({ name, kind: change.workspace.layout.kind, ...state(change) })
  }
  await click(page, '배치 실행 취소')
  assert.equal((await stats(page)).workspace.layout.kind, 'split')
  assert.equal(await east.inputValue(), '510')
  await click(page, '게임 실행 취소')
  await loaded(page, 2)
  assert.equal(await east.inputValue(), '470')
  assert.equal((await stats(page)).workspace.layout.kind, 'split')
  await click(page, '배치 다시 실행')
  assert.equal((await stats(page)).workspace.layout.kind, 'canvas')
  await click(page, '게임 다시 실행')
  await loaded(page, 3)
  assert.equal(await east.inputValue(), '510')
  await click(follow, '초안 적용')
  const alert = page.getByRole('alert')
  assert.match(await alert.innerText(), /revision.conflict.*west-guard.height/)
  await click(follow, '초안 취소')
  await selection.selectOption('west-guard')
  await west.fill('530')
  await selection.selectOption('east-guard')
  await click(follow, '초안 적용')
  await loaded(page, 4)
  const both = await download(page, dir, button(page, '월드 저장'), 'both.json')
  assert.deepEqual(pair(both), [510, 530])
  assert.ok(!('layout' in both))
  await click(viewport, '경로 카메라로 복귀')
  await click(viewport, '처음으로')
  await settle(page)
  await click(page, '확대')
  await settle(page)
  const picks = []
  for (const feature of both.architecture.features.slice(2).reverse()) {
    const p = await pick(page, feature)
    picks.push(p)
    assert.equal(p.target, feature.id, JSON.stringify(p))
    assert.equal((await stats(page)).targets.pinned, 'east-guard')
  }
  await click(page, '전체 배치 맞춤')
  await selection.selectOption('west-guard')
  await east.fill('540')
  await east.press('Escape')
  assert.equal(await east.inputValue(), '510')
  console.log('Verified editing, placement and picking', pixels, picks)
  await click(pin, '도구 메뉴')
  await click(page, '구조물 삭제')
  await click(page, '삭제 확정')
  await loaded(page, 5)
  assert.match(await pin.innerText(), /대상 없음/)
  assert.equal(await east.count(), 0)
  assert.equal(await west.inputValue(), '530')
  await shot(page, dir, 'missing')
  await click(page, '게임 실행 취소')
  await loaded(page, 6)
  for (const edit of [
    (doc) => doc.objects.push(doc.objects[1]),
    (doc) => (doc.layout.children[1].content.children[1].ref = 'not-a-tool'),
    (doc) => (doc.layout.children[1].content.ratio = 1),
  ]) {
    const doc = structuredClone(reference)
    edit(doc)
    await inputFile(page, doc)
    await alert.waitFor()
    assert.deepEqual((await stats(page)).workspace, reference)
    assert.equal((await stats(page)).revision, 6)
    await click(page, '오류 닫기')
  }
  const preChurn = await stats(page)
  for (let i = 0; i < 4; i++) {
    await click(pin, '도구 메뉴')
    await click(page, '도구 복제')
    const copy = tool(page, 'inspector-1')
    await click(copy, '고정 해제')
    assert.equal(await field(page, 'inspector-1').inputValue(), '530')
    await click(copy, '도구 메뉴')
    await click(page, '도구 닫기')
    assert.equal(await copy.count(), 0)
    await click(page, '탭 배치')
    await click(page, '분할 배치')
    await click(page, '캔버스 배치')
  }
  await settle(page)
  const postChurn = await stats(page)
  assert.deepEqual(state(postChurn), state(preChurn))
  assert.deepEqual(postChurn.views[0].size, preChurn.views[0].size)
  assert.equal(postChurn.views[0].memory.renderTargets, preChurn.views[0].memory.renderTargets)
  assert.equal(postChurn.views[0].memory.textures, preChurn.views[0].memory.textures)
  await drag(page, viewport.locator('.handle'), 16, 21)
  await drag(page, page.getByRole('separator'), 0, 30)
  await click(pin, '도구 메뉴')
  await click(page, '도구 복제')
  const saved = await download(page, dir, button(page, '배치 저장'), 'saved.workspace.json')
  assert.notDeepEqual(saved.layout.children[0].position, [0, 0])
  assert.notEqual(saved.layout.children[1].content.ratio, 0.5)
  assert.equal(saved.layout.children[1].content.children[0].kind, 'tabs')
  // Resolve the saved document relative to a real project, just as the editor does.
  await mkdir(join(dir, 'worlds'))
  await copyFile(join(root, 'examples/studio/worlds/01-boreal.json'), join(dir, 'worlds/01-boreal.json'))
  const cli = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/cli/src/main.ts',
        'inspect',
        'workspace',
        '-f',
        'saved.workspace.json',
        '--project',
        dir,
        '--workspace',
        '--selection',
        'scene=west-guard',
        '--json',
      ],
      { cwd: root, encoding: 'utf8' },
    ),
  )
  assert.deepEqual(cli.value.workspace, saved)
  await save('cli', cli)
  await shot(page, dir, 'saved')
  await page.context().close()
  const fresh = await open()
  await ready(fresh)
  await fresh
    .locator('input[aria-label="작업 공간 파일"]')
    .setInputFiles(join(dir, 'saved.workspace.json'))
  await tool(fresh, 'inspector-1').waitFor()
  await shot(fresh, dir, 'restored')
  const restored = await stats(fresh)
  assert.deepEqual(restored.workspace, saved)
  assert.equal(await field(fresh, 'following').inputValue(), '470')
  assert.deepEqual(restored.drafts, {})
  assert.equal(restored.views.length, 1)
  for (const [width, height] of [
    [768, 790],
    [375, 750],
  ]) {
    await fresh.setViewportSize({ width, height })
    await settle(fresh)
    await shot(fresh, dir, 'screen-' + width)
    await click(fresh.locator('nav'), '선택 추적')
    const input = field(fresh, 'following')
    await input.focus()
    assert.ok(await input.evaluate((e) => e.matches(':focus-visible')))
    await input.fill('472')
    await input.press('Escape')
    assert.equal(await input.inputValue(), '470')
    await shot(fresh, dir, 'inspector-' + width)
    assert.equal(await fresh.evaluate(() => document.documentElement.scrollWidth), width)
    await fresh.locator('nav button').first().click()
  }
  const workers = log.filter((entry) => entry[1] === 'worker')
  assert.equal(workers.length, 2)
  assert.deepEqual(
    JSON.parse(await readFile(join(root, 'examples/studio/worlds/01-boreal.json'))),
    source,
  )
  await save('report', { initial, pixels, picks, moved, preChurn, postChurn, restored, workers })
  console.log('Saved, inspected by CLI and reopened in a new profile', restored.views[0].device.name)
})
