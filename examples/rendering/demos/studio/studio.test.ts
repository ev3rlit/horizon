import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateWorld } from '@everlight/rendering/host'
import { publication } from '../scene'
import { studio } from './index'
import { crags } from './coast'
import { armor } from './armor'
import { mural, raster, atlas } from './mural'
import { crossing } from './village'
import { deployment } from './patch'
import { wetEdit } from './wet'
import { partitions, residentPages } from './pages'

const at = (action?: string, time = 0) => ({ time, dt: 1 / 60, keys: new Set<string>(), action })
for (const demo of studio)
  test('D' + demo.id + ' controls publish valid worlds in sequence', () => {
    const show = demo.create(),
      publish = publication()
    for (const [i, action] of [undefined, ...demo.actions].entries()) {
      const frame = show(at(action, i * 0.32))
      const { world } = publish(frame)
      validateWorld(world)
      assert.ok(world.instances.length > 0 && world.instances.length < 600)
    }
  })
test('D01 page eviction never accepts an earlier completion for the same generation slot', () => {
  const p = residentPages(1, 64, (id) => id)
  p.tick(0, [0], 1)
  p.tick(0.01, [1], 1)
  p.tick(0.02, [0], 1)
  assert.equal(p.tick(0.041, [0], 1).stale, 1)
  assert.equal(p.get(0), undefined)
  assert.equal(p.tick(0.11, [0], 1).read, 64)
  assert.equal(p.get(0), 0)
})
test('D01 each region has one owner at zero budget, after recovery and on page faults', () => {
  const show = crags.create()
  for (const [i, action] of [
    undefined,
    '슬롯 비우기·복원',
    '슬롯 비우기·복원',
    '누락·복구',
    '누락·복구',
  ].entries()) {
    show(at(action, i))
    const frame = show(at(undefined, i + 0.3))
    const cells = frame.instances.filter((o) => o.id.startsWith('cliff'))
    assert.equal(new Set(cells.map((c) => c.id)).size, cells.length)
    assert.ok(cells.length > 70)
    if (i === 1) assert.ok(cells.every((c) => c.mesh === 'low'))
    if (i === 3) assert.ok(cells.filter((c) => c.mesh === 'ridgePage0').length <= 35)
    const full = frame.meshes!.find((m) => m.id === 'ridge')!
    assert.deepEqual(
      frame.meshes!.filter((m) => m.id.startsWith('ridgePage')).flatMap((m) => [...m.indices]),
      [...full.indices],
    )
    const sites = new Set(cells.map((c) => c.id.split('p')[0]))
    for (const site of sites) {
      const part = cells.filter((c) => c.id.split('p')[0] === site)
      assert.deepEqual(
        part.map((c) => c.mesh),
        part.length === 1 ? ['low'] : ['ridgePage0', 'ridgePage1'],
      )
    }
  }
})
test('D02 the final texels match the original, including seams, while clearing pages preserves wet cells', () => {
  const show = mural.create()
  show(at('발자국 쓰기'))
  const full = atlas(raster).pixels
  assert.deepEqual(show(at(undefined, 1)).textures?.[0].pixels, full)
  const empty = show(at('타일 비우기·복원', 2))
  assert.notDeepEqual(empty.textures?.[0].pixels, full)
  assert.equal(empty.instances.filter((o) => o.surface === 'wet').length, 2)
  show(at('타일 비우기·복원', 3))
  assert.deepEqual(show(at(undefined, 4)).textures?.[0].pixels, full)
})
test('D03 changing the view cannot affect the active chunk, unloaded bridge contact, clock or cargo', () => {
  const run = crossing()
  assert.equal(run('카메라 이동').graphic, 'cove')
  assert.equal(run().active, 'west')
  assert.equal(run().clock, 0)
  run('연결 지연·해제')
  assert.equal(run('건너기').active, 'west')
  assert.equal(run().contacts, 0)
  run('연결 지연·해제')
  assert.equal(run('다리로').token, 'S07')
  const original = run('건너기', 0, 12)
  assert.equal(run('저장·떠나기').active, 'inland')
  assert.deepEqual(run('불러오기'), original)
  run('다리로')
  assert.equal(run('건너기').contacts, 1)
})
test('D16 reversible local lift and shared width survive split, with no duplicated oriented triangles', () => {
  const show = armor.create()
  const raised = show(at('윗면 돌출'))
  assert.equal(raised.metrics.돌출, '0.5 m')
  const wide = show(at('공통 폭'))
  assert.equal(wide.metrics.공통폭, '10 m')
  assert.equal(show(at('취소')).metrics.공통폭, '8 m')
  assert.equal(show(at('다시 적용')).metrics.공통폭, '10 m')
  for (const mesh of wide.meshes!.slice(0, 3)) {
    const rebuilt = partitions(mesh).flatMap((p) => [...p.indices])
    assert.deepEqual(rebuilt, [...mesh.indices])
  }
  const grouped = show(at('군집 보기'))
  assert.equal(grouped.instances.filter((o) => o.mesh.startsWith('cap')).length, 2)
  show(at('모호한 선택'))
  assert.equal(show(at('윗면 돌출')).metrics.편집, 2)
})
test('D16 lifting only the port roof reuses starboard triangles and both pages, paint reuses all', () => {
  const show = armor.create()
  const original = show(at())
  const raised = show(at('윗면 돌출'))
  const mesh = (frame: typeof raised, id: string) => frame.meshes!.find((m) => m.id === id)!
  const extent = (frame: typeof raised, id: string, axis: number) => {
    const p = mesh(frame, id).positions.filter((_, i) => i % 3 === axis)
    return Math.max(...p) - Math.min(...p)
  }
  for (const id of ['starboard', 'starboardPage0', 'starboardPage1']) {
    assert.equal(mesh(raised, id), mesh(original, id))
  }
  assert.deepEqual(
    original.instances.find((o) => o.id === 'starboard'),
    raised.instances.find((o) => o.id === 'starboard'),
  )
  assert.equal(extent(original, 'port', 1), 4)
  assert.equal(extent(raised, 'port', 1), 4.5)
  assert.equal(extent(raised, 'starboard', 1), 4)
  assert.equal(mesh(raised, 'port').positions, mesh(raised, 'cap').positions)
  assert.equal(mesh(raised, 'port').indices.length + mesh(raised, 'cap').indices.length, 60 * 3)
  assert.match(String(raised.metrics.표시), /메시 1 . 페이지 4/)
  const wide = show(at('공통 폭'))
  for (const id of ['port', 'starboard']) {
    assert.equal(extent(raised, id, 0), 8)
    assert.equal(extent(wide, id, 0), 10)
  }
  assert.match(String(wide.metrics.표시), /메시 2 . 페이지 6/)
  const painted = show(at('표면 도장'))
  assert.equal(painted.meshes, wide.meshes)
  assert.equal(painted.instances.find((o) => o.id === 'port')!.surface, 'paint')
  assert.match(String(painted.metrics.표시), /메시 0 . 페이지 0/)
})
test('D16 both views resolve the source roof and reject ambiguous edits without replacing meshes', () => {
  const show = armor.create()
  const click = (x: number) => show({ ...at(), pointer: { x, y: 0.45 } })
  assert.equal(click(0.65).metrics.선택, '우현')
  assert.equal(show(at('윗면 돌출')).metrics.편집, 0)
  assert.equal(click(0.35).metrics.선택, '좌현')
  const raised = show(at('윗면 돌출'))
  show(at('군집 보기'))
  assert.match(click(0.35).note!, /border → lift/)
  assert.equal(click(0.01).metrics.선택, '없음')
  click(0.35)
  assert.match(show(at('모호한 선택')).note!, /model.ambiguous/)
  assert.equal(show(at('윗면 돌출')).meshes, raised.meshes)
  show(at('모호한 선택'))
  assert.equal(show(at('윗면 돌출')).metrics.돌출, '0 m')
})

test('D17 an interrupted, missing or conflicted source cannot swap even one page', () => {
  const step = deployment()
  const before = step().model
  assert.deepEqual(step('패치 중단').model, before)
  step('파일 누락')
  assert.deepEqual(step('이어받기').model, before)
  step('파일 누락')
  step('충돌 주입')
  assert.deepEqual(step('병합·설치').model, before)
  step('충돌 주입')
  step('위치 이동')
  const recovered = step('이어받기')
  assert.deepEqual(recovered.model, { shape: 1.82, color: 'copper' })
  assert.equal(recovered.draft, false)
  assert.equal(recovered.stamp, 2)
  assert.equal(
    recovered.bytes,
    JSON.stringify([1.82, 1 / 1.82]).length + JSON.stringify(['copper', 0.38]).length,
  )
})
test('D18 inspector rejects whole-scene and friction changes, both accepted edits agree', () => {
  const run = wetEdit.create()
  assert.equal(run(at('전체 변경')).metrics.오류, 52)
  assert.equal(run(at('마찰 오류')).metrics.오류, 28)
  run(at('강우 조건'))
  run(at('지붕 제외'))
  const manual = run(at('편집 적용', 7))
  assert.equal(manual.metrics.오류, 0)
  const ai = run(at('AI 편집 재생', 7))
  assert.deepEqual(manual.instances, ai.instances)
  assert.equal(run(at('전체 변경', 8)).metrics['최초 통과'], '7.0 s')
})
