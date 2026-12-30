import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { bakeAbilities } from './abilities.ts'
import { game, spin } from './motion.js'
import { height, grassland, groundCover, grove, grassGrid, tile, patch, tau } from './savanna.js'
import { trees } from './grove.js'
import { leafSpray } from './foliage.js'
import { giraffe } from './giraffe.js'

const specimen = {
  abilities: bakeAbilities(),
  rig: [{ size: 1 }, { size: 1.89 }],
  heights: [1.96, 4.81],
  stride: 0.56,
  scale: 1.89,
}
const neutral = { horizontal: 0, vertical: 0, sprint: false, yaw: 0, pitch: 0.105, zoom: 1, aspect: 1.6 }
const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b)
function step(play, frames, input = {}) {
  let state
  for (let i = 0; i < frames; i++) state = play.update(1 / 60, { ...neutral, ...input })
  return state
}
test('WASD follows camera axes and Shift accelerates without diagonal advantage', () => {
  const walk = step(game(specimen), 90, { vertical: -1 })
  const run = step(game(specimen), 90, { vertical: -1, sprint: true })
  const diag = step(game(specimen), 90, { vertical: -1, horizontal: 1, sprint: true })
  assert.ok(run.position[2] < walk.position[2] && walk.position[2] < 0)
  assert.ok(run.speed > 2 * walk.speed)
  close(run.speed, diag.speed)
  assert.ok(step(game(specimen), 90, { horizontal: -1 }).position[0] < 0)
  assert.ok(step(game(specimen), 90, { horizontal: 1 }).position[0] > 0)
  assert.ok(step(game(specimen), 90, { vertical: 1 }).position[2] > 0)
  assert.ok(step(game(specimen), 90, { vertical: -1, yaw: Math.PI / 2 }).position[0] < 0)
})
test('Changing only the rotation count preserves the body and restores the original sample', () => {
  function at(settings) {
    const play = game(specimen, settings)
    play.evolve()
    return step(play, 33)
  }
  const before = at(spin),
    after = at({ ...spin, turns: 2 })
  close(before.angle - after.angle, (4 * tau * 7) / 27)
  close(before.age, after.age)
  assert.deepEqual(at(spin), before)
})
test('Reversing mid-air keeps the current age, position, and heading', () => {
  const play = game(specimen)
  play.evolve()
  const before = step(play, 46, { horizontal: 1 })
  play.evolve()
  const after = play.update(0, neutral)
  close(after.age, before.age)
  close(Math.sin(after.angle), Math.sin(before.angle))
  close(Math.cos(after.angle), Math.cos(before.angle))
  before.position.forEach((x, i) => close(x, after.position[i]))
  close(step(play, 102).age, 0)
  play.evolve()
  const grown = step(play, 110, { horizontal: 1, sprint: true })
  close(grown.age, 1)
  assert.ok(grown.speed > 5)
  play.evolve()
  const calf = step(play, 110, { horizontal: 1 })
  close(calf.age, 0)
  assert.ok(calf.position[0] > grown.position[0])
})
test('Every patch is finite, repeatable and joins the same height field', () => {
  for (let x = -tile / 2; x < tile / 2; x += patch)
    for (let z = -tile / 2; z < tile / 2; z += patch) {
      const { geometry, shoots } = grassland(x, z)
      assert.equal(geometry.length % 36, 0)
      assert.equal(shoots.length % 9, 0)
      assert.ok(geometry.every(Number.isFinite))
      assert.ok(shoots.every(Number.isFinite))
      close(height(x - 0.3, z + 0.4), height(x - 0.3 + tile, z + 0.4 - tile))
    }
  assert.deepEqual(grassland(0, 0), grassland(0, 0))
})
test('Root density can change independently of the path and tree seeds', () => {
  let count = 0
  for (let x = -tile / 2; x < tile / 2; x += patch)
    for (let z = -tile / 2; z < tile / 2; z += patch) {
      const roots = groundCover(x, z)
      assert.equal(roots.length % 9, 0)
      count += roots.length / 9
      assert.ok(roots.every(Number.isFinite))
      for (let i = 0; i < roots.length; i += 9) {
        assert.ok(roots[i] > x && roots[i] < x + patch && roots[i + 2] > z && roots[i + 2] < z + patch)
        close(roots[i + 1], height(roots[i], roots[i + 2]) - 0.026, 0.00001)
      }
    }
  assert.ok(count > tile * tile * 40)
  const original = groundCover(0, 0)
  assert.ok(groundCover(0, 0, Math.floor(grassGrid / 2)).length < original.length / 3)
  assert.deepEqual(groundCover(0, 0), original)
})
test('All tree families grow in the repeating area, with paired leaves on a folded stem', () => {
  assert.deepEqual(new Set(grove.map((p) => p[3])), new Set(Object.keys(trees)))
  for (const [x, z, size] of grove) assert.ok(Math.max(Math.abs(x), Math.abs(z)) < tile / 2 && size > 0)
  const spray = leafSpray()
  assert.equal(spray.length % 15, 0)
  assert.ok(spray.every(Number.isFinite))
  assert.ok(spray.some((v, i) => i % 5 === 4 && v < 0))
  assert.ok(spray.some((v, i) => i % 5 === 4 && v > 0))
  const { shoots } = grassland(-10, -10)
  assert.ok(shoots.length > 300 * 9)
  assert.deepEqual(grassland(-10, -10).shoots, shoots)
})
test('Offline file uses the baked indexed mesh at both ages and between', async () => {
  const html = await readFile(new URL('index.html', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /(?:src|href)=["']https?:|\/\*GAME\*\//)
  const { bake } = await import('./bake.ts')
  const asset = await bake()
  assert.ok(html.includes(asset.data), 'Rebuild index.html after editing the model')
  const hero = await giraffe(asset)
  assert.ok(hero.ix.every((i) => i < hero.vertices.length / 12))
  const play = game(asset)
  for (const [i, age] of [0, 0.5, 1, 0.5, 0].entries()) {
    if (age === 0.5) play.evolve()
    const state = play.update(i === 0 ? 0 : spin.seconds * 0.5, neutral)
    close(state.age, age)
    hero.animate(state)
    assert.ok(hero.vertices.every(Number.isFinite))
    if (age === 0.5) continue
    const y = hero.vertices.filter((v, i) => i % 12 === 1)
    close(Math.max(...y), asset.heights[age], 0.02)
  }
})
