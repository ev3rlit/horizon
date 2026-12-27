import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkProject, openWorld } from '../../../packages/editor/src/model/project'
import { devices } from '../src/devices'
import {
  Hall,
  controls,
  createMachine,
  duplicate,
  edited,
  placementState,
  recipe,
  type Layout,
} from '../src/hall'

const open = (relative: string) => readFileSync(new URL('../' + relative, import.meta.url), 'utf8')
const manifest = open('everlight.project.json')
async function project() {
  const checked = await checkProject(manifest, async (path) => open(path))
  assert.ok(checked.ok, JSON.stringify(checked))
  const { world: path, game } = checked.value.entrypoints
  assert.ok(game)
  const doc = openWorld({ path, text: open(path) })
  const layout = recipe.parse(JSON.parse(open(game)))
  return { doc: doc.world, layout, path }
}
const run = (h: Hall, n: number) => {
  for (let i = 0; i < n; i++) h.frame()
}

test('P0 | the actual editor project opens one declared world, with an exact 3D pose per placement', async () => {
  const { doc, layout, path } = await project()
  assert.equal(path, 'worlds/hall.world.yaml')
  assert.equal(doc.name, '모션·리깅·형상 변형')
  const poses = placementState(layout)
  const inputs = controls(doc, layout, devices)
  assert.equal(inputs.size, 8)
  assert.deepEqual(
    [...inputs.keys()],
    ['step', 'reach', 'twist', 'press', 'drop', 'wind', 'body', 'bench'],
  )
  for (const row of layout.placements) {
    const p = poses.pose(row.id)
    assert.deepEqual([p.x, p.y, p.z, p.ry], [...row.position, row.yaw])
    assert.equal(inputs.get(row.id)!.device.id, row.scene)
  }
  assert.equal(inputs.get('drop')!.initial.gravity, 9.81)
  assert.equal(inputs.get('body')!.initial.legs, 4)
  assert.equal(inputs.get('bench')!.initial.legs, 6)
})

test('P0 | malformed, missing and inconsistent references cannot silently select another world', async () => {
  const { doc, layout } = await project()
  for (const missing of ['worlds/hall.world.yaml', 'game/hall.runtime.json']) {
    const read = await checkProject(manifest, async (path) => {
      if (path === missing) throw new Error('absent')
      return open(path)
    })
    assert.equal(read.ok, false)
  }
  assert.throws(() => recipe.parse({ ...layout, spawn: [0, -5, 0] }))
  assert.throws(() => recipe.parse({ ...layout, unrecognized: 'x' }))
  const first = layout.placements[0]
  assert.throws(() => controls(doc, { ...layout, placements: [first, first] }, devices), /중복/)
  assert.throws(
    () => controls(doc, { ...layout, placements: [{ ...first, scene: 'gone' }] }, devices),
    /배치/,
  )
  assert.throws(() => controls(edited(doc, 'drop', { gravity: -1 }), layout, devices), /gravity/)
  assert.throws(() => edited(doc, 'ghost', { gravity: 0 }), /ghost/)
})

test('P4 | two placements reuse one game scene and receive separate events in either order', async () => {
  const { doc, layout } = await project()
  const original = layout.placements.find((p) => p.scene === 'twist')!
  const pair: Layout = {
    ...layout,
    placements: [original, { ...original, id: 'duplicate', position: [0, 0, 0] }],
  }
  const m = createMachine(pair, devices, doc.seed)
  try {
    const left = { id: original.id, key: 'angle', value: 135 },
      right = { id: 'duplicate', key: 'angle', value: 0 }
    assert.deepEqual(m.apply([left, right]), [135, 0])
    assert.deepEqual(
      m.apply([
        { ...right, value: 45 },
        { ...left, value: 90 },
      ]),
      [45, 90],
    )
  } finally {
    m.close()
  }
})

test('P4 | an optional scene placement can be applied, removed and used alone in a second world', async () => {
  const { doc, layout } = await project()
  const saved = duplicate(doc, layout, 'bench', 'copy', { legs: 8, socket: 2, wind: 5 })
  assert.throws(() => duplicate(doc, layout, 'reach', 'copy', {}), /서로 맞지/)
  assert.throws(() => duplicate(saved, layout, 'bench', 'copy', {}), /사용할 수 없는/)
  const h = new Hall(layout, devices, doc)
  try {
    assert.equal(h.items.size, 8)
    h.restart(saved)
    assert.equal(h.items.size, 9)
    assert.equal(h.items.get('copy')!.values.legs, 8)
    assert.equal(h.items.get('bench')!.values.legs, 6)
    h.request('copy', 'brake', 1)
    run(h, 12)
    assert.notEqual(
      h.items.get('copy')!.view.read()['받침 위치'],
      h.items.get('bench')!.view.read()['받침 위치'],
    )
    const isolated = structuredClone(saved)
    isolated.name = '독립 운반대'
    isolated.simulation!.game.entities = isolated.simulation!.game.entities.filter(
      (e) => e.id === 'copy',
    )
    const second = new Hall(
      { ...layout, world: 'cargo', instance: 'other', placements: layout.sockets!, sockets: undefined },
      devices,
      isolated,
    )
    try {
      second.request('copy', 'brake', 1)
      run(second, 12)
      assert.equal(second.items.size, 1)
      assert.deepEqual(second.items.get('copy')!.view.read(), h.items.get('copy')!.view.read())
    } finally {
      second.close()
    }
    h.focus = 'copy'
    h.restart(doc)
    assert.equal(h.focus, 'step')
    assert.equal(h.items.has('copy'), false)
    assert.throws(() => h.request('copy', 'brake', 1), /배치/)
  } finally {
    h.close()
  }
})

test('P4 | flight transfers between 05A and 07 once, keeping velocity and ownership through local resets', async () => {
  const { doc, layout } = await project()
  const h = new Hall(layout, devices, doc)
  try {
    const drop = () => h.items.get('drop')!.view.read()
    const bench = () => h.items.get('bench')!.view.read()
    h.request('bench', 'kit', 1)
    h.request('drop', 'release', 1)
    run(h, 5)
    assert.equal(drop()['시험구'], '낙하')
    h.request('drop', '$send', 1)
    h.frame()
    assert.equal(drop()['시험구'], '조립대로 이동')
    assert.equal(bench()['공'], '05A에서 가져옴')
    assert.ok(parseFloat(String(bench()['공 속도'])) < -0.7)
    h.request('drop', '$send', 1)
    h.request('drop', '$reset', 1)
    h.request('bench', '$reset', 1)
    h.frame()
    assert.equal(drop()['시험구'], '조립대로 이동')
    assert.equal(bench()['공'], '05A에서 가져옴')
    h.request('bench', '$return', 1)
    h.frame()
    assert.equal(drop()['시험구'], '낙하')
    assert.equal(bench()['공'], '기본 부품')
    h.request('drop', '$send', 1)
    h.frame()
    h.restart(doc)
    assert.equal(drop()['시험구'], '대기')
  } finally {
    h.close()
  }
})

test('P5 | replay after changing one declaration, restore baseline, reject stale and missing commands', async () => {
  const { doc, layout } = await project()
  const h = new Hall(layout, devices, doc)
  try {
    h.focus = 'step'
    const facts = () => h.items.get('step')!.view.read()
    const before = structuredClone(doc)
    h.request('step', 'slide', 0.201)
    h.frame()
    assert.equal(h.items.get('step')!.values.slide, 0.2)
    assert.equal(facts()['판 위 미끄러짐'], '0.0 mm')
    h.request('step', 'slide', 0.7)
    run(h, 40)
    assert.equal(facts()['왼쪽 앞발'], '보조판 지지')
    const inputs = structuredClone(h.log),
      snapshots = structuredClone(h.snapshots)
    assert.equal(snapshots.length, 41)
    const changed = edited(doc, 'step', { support: 0 })
    assert.deepEqual(doc, before)
    h.restart(changed, inputs)
    run(h, 41)
    assert.equal(facts()['왼쪽 앞발'], '후퇴')
    h.restart(doc, inputs)
    h.show.contacts = true
    h.show.bones = true
    h.refresh()
    assert.equal(h.tick, 0)
    run(h, 41)
    assert.deepEqual(h.snapshots, snapshots)
    assert.deepEqual(h.log, inputs)
    h.request('body', 'legs', 8)
    h.request('step', '$reset', 1)
    h.frame()
    assert.equal(h.items.get('step')!.values.slide, 0.7)
    h.request('step', '$default', 1)
    h.frame()
    assert.equal(h.items.get('step')!.values.slide, 0)
    assert.equal(h.items.get('body')!.values.legs, 8)
    assert.throws(() => h.request('missing', 'slide', 1), /배치/)
    assert.throws(() => h.request('step', 'missing', 1), /조작점/)
    assert.throws(() => h.request('step', 'slide', NaN), /유한/)
    h.restart(doc, [{ ...inputs[0], generation: 999 }])
    assert.throws(() => h.frame(), /배치/)
    assert.equal(h.tick, 0)
    assert.deepEqual(doc, before)
  } finally {
    h.close()
  }
})

test('P4 | a missing socket fails before publication, including a transfer queued earlier in the same tick', async () => {
  const { doc, layout } = await project()
  const h = new Hall(layout, devices, doc)
  try {
    assert.throws(
      () => controls(edited(doc, 'bench', { tail: 0, socket: 2 }), layout, devices),
      /부착점/,
    )
    h.request('drop', '$send', 1)
    h.request('bench', 'tail', 0)
    h.request('bench', 'socket', 2)
    assert.throws(() => h.frame(), /부착점/)
    assert.equal(h.tick, 0)
    assert.equal(h.items.get('drop')!.view.read()['시험구'], '대기')
    assert.equal(h.items.get('bench')!.values.socket, 1)
    h.request('bench', '$reset', 1)
    h.request('bench', 'legs', 8)
    h.frame()
    assert.equal(h.items.get('bench')!.values.legs, 8)
  } finally {
    h.close()
  }
})

test('P2 | inputs between fixed steps accumulate without leaking the next replay command', async () => {
  const { doc, layout } = await project()
  const hall = new Hall(layout, devices, doc)
  try {
    hall.request('reach', 'wall', -0.1)
    for (let i = 0; i < 8; i++) hall.request('reach', 'wall', hall.sliders('reach').wall + 0.05)
    assert.equal(hall.sliders('reach').wall, 0.3)
    assert.equal(hall.items.get('reach')!.values.wall, 0)
    hall.frame()
    assert.equal(hall.items.get('reach')!.values.wall, 0.3)
    hall.restart(doc, hall.log)
    assert.equal(hall.sliders('reach').wall, 0)
    hall.frame()
    assert.equal(hall.sliders('reach').wall, 0.3)
  } finally {
    hall.close()
  }
})
