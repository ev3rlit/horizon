import test from 'node:test'
import assert from 'node:assert/strict'
import { mountScene } from '../../packages/scene/src/scene'
import { battle } from './battle'
import { planDesk, present, textures, view } from './stage'
import { roster } from './arsenal'
import { distance, point } from './board'

test('official adapter bakes every model and syncs both armies, macro pose and battle effects', (t) => {
  const plan = planDesk()
  const stage = mountScene(plan, { textures: textures() })
  const g = battle()
  t.after(() => {
    g.dispose()
    stage.dispose()
  })
  const camera = view(),
    sync = present(stage.state, camera)
  camera.size(1440, 900)
  sync(g, g.units)
  stage.sync()
  assert.equal(stage.state.batch('rings').count, 14)
  for (const kind of [...roster, 'HQ']) {
    const b = stage.state.batch(kind + 'team')
    assert.equal(b.count, 2)
    assert.notEqual(b.colors![0], b.colors![1])
  }
  const high = stage.state.pose('eye').y
  camera.c.macro = true
  camera.c.yaw = 0.7
  g.command(g.units, g.hq[1], g.hq[1])
  for (let i = 0; i < 350 && !g.impacts.length; i++) g.step()
  sync(g, [])
  stage.sync()
  assert.ok(stage.state.pose('eye').y < high)
  assert.equal(stage.state.pose('orbit').ry, 0.7)
  assert.ok(stage.state.batch('sparks').count > 0)
})
test('screen center picks orbit focus, rotated ground offsets respect zoom', () => {
  const cam = view()
  cam.size(1440, 900)
  for (const macro of [false, true])
    for (const yaw of [0, Math.PI / 2, -1.3]) {
      Object.assign(cam.c, { macro, yaw, zoom: 1, x: -2, z: 3 })
      const p = point(-2, 3)
      assert.ok(distance(cam.ground(720, 450), p) < 1e-9)
      const side = cam.ground(920, 450)
      const offset = distance(p, side)
      assert.ok(Math.abs(side.z - p.z + Math.sin(yaw) * offset) < 1e-9)
      cam.c.zoom = 2
      assert.ok(Math.abs(distance(cam.ground(920, 450), p) * 2 - offset) < 1e-9)
    }
})
