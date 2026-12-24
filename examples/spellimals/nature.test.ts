import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Cue } from './battle'
import { battle } from './battle'
import { cards } from './cards'
import { habitatFor, habitats, height, layout, places, stay } from './habitats'
import { start } from './journey'
import { illustration, plateIds } from './plates'
import { gaitPeriod, joints, pose, type Moment } from './pose'
import { leave, plot, react, reactions, sample, settle, trace, tread } from './reactions'
import { species, speciesOf, coatOf, herd, type SpeciesId } from './species'
import { elements, forms } from './spell'
import { recipes, sampleRate } from './voices'

const kinds = Object.keys(species) as SpeciesId[]
/** Just enough glTF to check the contract between Blender and the game. */
function glb(file: string) {
  const data = readFileSync(new URL('./art/' + file, import.meta.url))
  assert.equal(data.readUInt32LE(0), 0x46546c67)
  const json = data.readUInt32LE(12)
  const doc = JSON.parse(data.subarray(20, 20 + json).toString())
  const blob = data.subarray(28 + json)
  const read = (index: number) => {
    const a = doc.accessors[index], view = doc.bufferViews[a.bufferView]
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type as 'VEC4']
    const width = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[a.componentType as 5126]
    const stride = view.byteStride ?? size * width
    const at = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const value = (o: number) =>
      a.componentType === 5126 ? blob.readFloatLE(o) : (width === 1 ? blob.readUInt8(o) : width === 2 ? blob.readUInt16LE(o) : blob.readUInt32LE(o)) / (a.normalized ? 256 ** width - 1 : 1)
    return Array.from({ length: a.count }, (_, i) => Array.from({ length: size }, (_, k) => value(at + i * stride + k * width)))
  }
  return { doc, read }
}

test('every sculpted animal has the joints, sockets and coat the renderer reads', () => {
  const { doc, read } = glb('animals.glb')
  const names = new Set(doc.nodes.map((n: { name: string }) => n.name))
  for (const id of kinds) {
    const node = doc.nodes.find((n: { name: string }) => n.name === id)
    assert.ok(node?.skin !== undefined, id)
    const bones: string[] = doc.skins[node.skin].joints.map((i: number) => doc.nodes[i].name)
    assert.equal(bones.length, joints.length)
    for (const joint of joints) assert.equal(bones.filter((b) => b === joint || b.startsWith(joint + '_')).length, 1, id + ' ' + joint)
    for (const socket of ['muzzle', 'crown', 'chest']) assert.ok(names.has(`socket_${socket}_${id}`))
    const [part, ...extra] = doc.meshes[node.mesh].primitives
    assert.equal(extra.length, 0)
    const triangles = doc.accessors[part.indices].count / 3
    assert.ok(triangles > 3000 && triangles < 10000, id + ' ' + triangles)
    const hair = read(part.attributes.COLOR_0).map((c) => c[3])
    // Only the hippopotamus is bare. Everyone keeps bare eyes and noses.
    const furry = hair.filter((a) => a > 0.05).length / hair.length
    assert.ok(species[id].strands ? furry > 0.4 : furry < 0.01, id + ' ' + furry)
    assert.ok(Math.min(...hair) < 0.02)
    for (const w of read(part.attributes.WEIGHTS_0)) assert.ok(Math.abs(w.reduce((a, b) => a + b) - 1) < 0.01)
    assert.ok(read(part.attributes.POSITION).every((p) => p.every(Number.isFinite)))
  }
})
test('a species follows from the innate form and never changes in a battle', () => {
  assert.deepEqual(Object.keys(herd).sort(), [...forms].sort())
  assert.deepEqual([...new Set(Object.values(herd).flat())].sort(), [...kinds].sort())
  const { party } = start(1005)
  for (const side of ['dawn', 'dusk'] as const)
    for (const animal of party[side].units) {
      assert.ok(herd[animal.spell[0].form].includes(speciesOf(animal, side)))
      assert.ok(species[speciesOf(animal, side)].coats[coatOf(animal, side)])
      assert.equal(speciesOf(structuredClone(animal), side), speciesOf(animal, side))
    }
})
test('poses are pure, finite and gentle in every phase of a battle', () => {
  const still: Moment = { time: 0, steps: 0, moving: 0, wave: 0.4, charge: 0, release: 0, hurt: 0, peace: 0, down: 0 }
  for (const id of kinds)
    for (const change of [{}, { peace: 1 }, { moving: 1 }, { charge: 1 }, { release: 1 }, { hurt: 1 }, { down: 1 }] as Partial<Moment>[])
      for (let i = 0; i < 40; i++) {
        const moment = { ...still, ...change, time: i * 0.31, steps: i * 1.7 }
        const p = pose(species[id], moment)
        assert.deepEqual(p, pose(species[id], moment))
        for (const joint of joints) for (const a of p[joint]) assert.ok(Number.isFinite(a) && Math.abs(a) < 2.6, id + ' ' + joint + ' ' + a)
        assert.ok(p.lift >= -0.4 && p.lift < 0.8)
      }
  const walking = { ...still, moving: 1, steps: 3 }
  const a = pose(species.llama, walking), b = pose(species.llama, { ...walking, steps: 3 + gaitPeriod(species.llama) })
  for (const joint of joints) a[joint].forEach((x, k) => assert.ok(Math.abs(x - b[joint][k]) < 1e-6))
})
test('habitats change every few rounds, and scenery stays out of the fight', () => {
  assert.equal(places.length, 6)
  for (let round = 1; round <= 40; round++) {
    assert.equal(habitatFor(round), places[Math.floor((round - 1) / stay) % places.length])
    assert.equal(habitatFor(round, 'desert'), 'desert')
  }
  for (const id of places) {
    const spots = layout(id)
    assert.deepEqual(spots, layout(id))
    assert.ok(layout(id, 0.5).length < spots.length)
    for (const s of spots) {
      assert.ok([s.x, s.y, s.z, s.turn, s.scale].every(Number.isFinite))
      const large = ['tree_autumn', 'tree_amber', 'tree_green', 'conifer', 'barn', 'bale', 'fence', 'log'].includes(s.prop)
      if (large) assert.ok(Math.abs(s.x) > 9.4 || Math.abs(s.z) > 5, id + ' ' + s.prop)
    }
    // Where the rules move animals, the ground is nearly level.
    for (let x = -8; x <= 8; x += 2) for (let z = -3; z <= 4; z++) assert.ok(Math.abs(height(habitats[id], x, z)) < 0.12, id)
  }
})
test('the ground keeps burns longer than wind, and stays within its range', () => {
  const surface = habitats.grassland.surface
  const spot = { x: 0, z: 0, radius: 1.5 }
  const t = trace()
  leave(t, reactions.fire, spot, 1, surface)
  const burnt = sample(t, 0, 0)!
  assert.ok(burnt.burn > 0.4 && burnt.ember > 0.4 && burnt.frost === 0)
  settle(t, 4)
  const later = sample(t, 0, 0)!
  assert.ok(later.burn > burnt.burn * 0.9 && later.ember < burnt.ember * 0.1)
  const g = trace()
  leave(g, reactions.gravity, spot, 1, surface)
  assert.ok(sample(g, 0.7, 0)!.push[0] < 0 && sample(g, -0.7, 0)!.push[0] > 0)
  const w = trace()
  leave(w, reactions.wind, spot, 1, surface)
  assert.ok(sample(w, 0.7, 0)!.push[0] > 0 && sample(w, -0.7, 0)!.push[0] < 0)
  const s = trace()
  tread(s, 1, 1, 1, surface)
  assert.ok(sample(s, 1, 1)!.press > 0)
  for (const element of elements)
    for (let i = 0; i < 40; i++) leave(t, reactions[element], { ...spot, x: i % 5 }, 1.5, surface)
  for (const v of t.marks) assert.ok(v >= 0 && v <= 1)
  for (const v of t.bend) assert.ok(v >= -1 && v <= 1)
  // Marks outside the plot are ignored rather than wrapped to the far side.
  const far = trace()
  leave(far, reactions.fire, { x: plot.width, z: 0, radius: 2 }, 1, surface)
  assert.ok(far.marks.every((v) => v === 0))
})
test('watching the land never changes a battle', () => {
  const run = (watch: boolean) => {
    const { party, round } = start(1005)
    const fight = battle(1005, round, party)
    const t = trace()
    while (fight.tick()) if (watch) for (const cue of fight.events as Cue[]) react(t, cue, habitats.snowfield.surface)
    return { result: fight.result(), t }
  }
  const a = run(true)
  assert.deepEqual(a.result, run(false).result)
  assert.deepEqual(a.t.marks, run(true).t.marks)
  assert.ok(a.t.marks.some((v) => v > 0))
})
test('each card has one field guide plate, drawn without runes or circles of power', () => {
  assert.deepEqual([...plateIds].sort(), [...cards.keys()].sort())
  const pictures = plateIds.map((id) => illustration(id))
  assert.equal(new Set(pictures).size, pictures.length)
  for (const p of pictures) assert.ok(!/NaN|undefined/.test(p))
  assert.throws(() => illustration('rune'))
})
test('voices are finite, bounded, repeatable and end in silence', () => {
  for (const name of [...Object.values(species).map((s) => 'call-' + s.call), ...places.map((p) => 'step-' + habitats[p].sound.step), ...elements.map((e) => 'hit-' + e)])
    assert.ok(recipes[name], name)
  for (const [name, make] of Object.entries(recipes)) {
    const w = make()
    const seconds = w.length / sampleRate
    assert.ok(seconds > 0.03 && seconds < 5, name + ' ' + seconds)
    let peak = 0, power = 0
    for (const x of w) {
      assert.ok(Number.isFinite(x), name)
      peak = Math.max(peak, Math.abs(x))
      power += x * x
    }
    assert.ok(peak <= 1 && peak > 0.2, name + ' ' + peak)
    assert.ok(Math.sqrt(power / w.length) > 0.01, name)
    assert.ok(Math.abs(w[0]) < 0.02 && Math.abs(w.at(-1)!) < 0.02, name)
  }
  assert.deepEqual(recipes['call-hum'](), recipes['call-hum']())
  /** Share of the energy below a frequency, from one-pole filters. */
  const below = (name: string, f: number) => {
    const w = recipes[name](), k = 1 - Math.exp((-2 * Math.PI * f) / sampleRate)
    let a = 0, b = 0, deep = 0, all = 0
    for (const x of w) {
      a += (x - a) * k
      b += (a - b) * k
      deep += b * b
      all += x * x
    }
    return deep / all
  }
  assert.ok(below('gravity', 160) > 0.5, 'gravity is a deep sound')
  assert.ok(below('bird-0', 160) < 0.01, 'a bird is not')
  assert.ok(below('explosion', 200) > below('hit-ice', 200))
})
