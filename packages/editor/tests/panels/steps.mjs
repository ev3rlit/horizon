import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { stringify } from 'yaml'
import { fixture, forest, control, manifestName } from '../project/fixture.mjs'
import { choose, opened, idle } from '../project/steps.mjs'
import { add, button, click, loaded, reveal, shot, tool } from '../actions.mjs'
import { settle, stats } from '../launch.mjs'

export const example = {
  owner: 'Player',
  other: 'Enemy',
  field: 'Health',
  trigger: 'damage',
  rule: 'wound',
}
export const alternate = {
  owner: 'Skiff',
  other: 'Raft',
  field: 'Hull',
  trigger: 'impact',
  rule: 'collision',
}
export async function observeGame(ctx, path, { owner, field, trigger, other }) {
  const { stdout } = await promisify(execFile)(process.execPath, [
    '--import',
    'tsx',
    fileURLToPath(new URL('./read-game.mjs', import.meta.url)),
    path,
    owner,
    field,
    trigger,
    ...(other ? [other] : []),
  ])
  const result = JSON.parse(stdout)
  assert.notEqual(result.pid, process.pid)
  assert.notEqual(result.pid, ctx.child.pid)
  return result
}
export async function emptyProject(tmp, name = 'Project A', entry = forest) {
  const f = await fixture(tmp, name)
  const { simulation, ...world } = f.world
  await f.write(forest, stringify(world, { lineWidth: 0 }))
  await f.write(control, JSON.stringify(world, null, 2) + '\n')
  const manifest = {
    ...JSON.parse(f.bytes[manifestName]),
    name,
    id: name.toLowerCase().replaceAll(' ', '-'),
    entrypoints: { world: entry },
  }
  await f.write(manifestName, JSON.stringify(manifest, null, 2) + '\n')
  return { ...f, world, manifest, entry }
}
export async function openProject(ctx, f) {
  await choose(ctx, f.root)
  await opened(ctx.page, f.entry)
  await idle(ctx.page)
  assert.equal((await stats(ctx.page)).project, f.manifest.id)
}
export const field = (panel, name) => panel.getByLabel(name, { exact: true })
export const fill = (panel, name, value) => field(panel, name).fill(String(value))
export const select = (panel, name, value) => field(panel, name).selectOption(value)
export async function createGame(page, dir, names = example, views, checkErrors = true) {
  const { owner, field: attribute, trigger, rule } = names
  const ids = views ?? { tree: 'game-hierarchy-1', props: 'entity-inspector-1', rules: 'rule-editor-1' }
  const panels = [
    ['tree', '게임 계층'],
    ['props', '엔티티 속성'],
    ['rules', '규칙 편집기'],
  ]
  if (!views) for (const [, label] of panels) await add(page, label)
  const before = await stats(page)
  let revision = before.revision
  const locate = async (key) => {
    if (!views || !(await tool(page, ids[key]).isVisible())) await reveal(page, ids[key])
    return tool(page, ids[key])
  }
  const tree = await locate('tree')
  await click(tree, '새 엔티티')
  await fill(tree, '엔티티 ID', owner)
  await click(tree, '엔티티 만들기')
  await loaded(page, ++revision)
  const props = await locate('props')
  await click(props, '컴포넌트 추가')
  await fill(props, '컴포넌트 ID', attribute)
  await fill(props, '초기값', 100)
  await click(props, '컴포넌트 적용')
  await loaded(page, ++revision)
  assert.equal(await field(props, attribute + ' 값').textContent(), '100')
  const rules = await locate('rules')
  await click(rules, '규칙 추가')
  await fill(rules, '규칙 ID', rule)
  await fill(rules, '이벤트 이름', trigger)
  await select(rules, '대상 컴포넌트', attribute)
  await select(rules, '조건', 'above')
  await fill(rules, '비교값', 0)
  await select(rules, '효과', 'subtract')
  await fill(rules, '효과 값', 20)
  await shot(page, dir, 'visual-rule')
  if (checkErrors) {
    await click(rules, '규칙 원문 편집')
    const area = field(rules, '규칙 원문')
    const text = await area.inputValue()
    const bad = text.replaceAll('"' + attribute + '"', '"absent"')
    assert.notEqual(text, bad)
    await area.fill(bad)
    await rules.getByRole('alert').waitFor()
    assert.ok(await button(rules, '규칙 적용').isDisabled())
    assert.equal((await stats(page)).revision, revision)
    assert.equal(await area.inputValue(), bad)
    await shot(page, dir, 'bad-rule')
    await area.fill(text)
    await click(rules, '시각 편집')
  }
  await click(rules, '규칙 적용')
  await loaded(page, ++revision)
  if (checkErrors) {
    await locate('props')
    await click(props, attribute + ' 삭제')
    await props.getByText(/사용 중입니다/).waitFor()
    assert.ok(await button(props, '삭제 확정').isDisabled())
    await shot(page, dir, 'references')
    await click(props, '편집 취소')
  }
  assert.equal((await stats(page)).pending, 0)
  if (!views) assert.deepEqual((await stats(page)).workspace, before.workspace)
  await settle(page)
  return { revision, ids }
}
export async function duplicateEntity(page, tree, other, revision) {
  await click(tree, '엔티티 복제')
  await fill(tree, '엔티티 ID', other)
  await click(tree, '사본 만들기')
  await loaded(page, revision + 1)
  await button(tree, other + ' 선택').waitFor()
}
