import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cache } from '../../src/lighting/cache'
import { unchangedLighting, type CaptureSource } from '../../src/lighting/cache-edits'
import type { Light, Vec3 } from '../../src/scene/types'
import { sun } from '../gpu/lighting.world'

const lamp = (x: number, candela = 5, id = 'lamp'): Light => ({
  id,
  kind: 'point',
  position: [x, 0, 0],
  range: 4,
  color: [1, 1, 1],
  candela,
})
const capture = (...lights: Light[]): CaptureSource => ({ basis: 'world.cut.sky.material', lights })
const entry = (x: number, step = 2) => ({ position: [x, 0, 0] as Vec3, step })

test('P4 only local, bounded changes outside the full swept capture can keep a row', () => {
  const base = capture(sun, lamp(133))
  const dimmed = capture(sun, lamp(133, 0))
  assert(unchangedLighting(base, dimmed, entry(0)))
  assert(!unchangedLighting(base, dimmed, entry(1))) // 64 * 2 + 4 m, touching
  assert(!unchangedLighting(base, dimmed, entry(0, 4)))
  assert(!unchangedLighting(base, capture(sun, lamp(-133)), entry(0)))
  assert(!unchangedLighting(capture(sun, lamp(0)), base, entry(0)))
  assert(!unchangedLighting(base, capture(sun, lamp(0)), entry(0)))
  assert(unchangedLighting(capture(sun), base, entry(0)))
  assert(unchangedLighting(base, capture(sun), entry(0)))
  assert(!unchangedLighting(base, capture(sun), entry(100)))
  assert(!unchangedLighting(base, capture(sun, { ...lamp(133), range: 6 } as Light), entry(0)))
  assert(!unchangedLighting(base, capture({ ...sun, illuminance: 0 }, lamp(133)), entry(0)))
  assert(!unchangedLighting(base, { ...base, basis: 'new-geometry' }, entry(0)))
})

test('P4 unknown radii, malformed sources and ambiguous identities always invalidate', () => {
  const base = capture(lamp(200))
  const unknown = [
    capture(lamp(Number.NaN)),
    capture(lamp(200), lamp(202)),
    capture({ ...lamp(200), range: Infinity } as Light),
    capture({ ...lamp(200), kind: 'unknown' } as unknown as Light),
    { ...base, basis: '' },
  ]
  for (const invalid of unknown) {
    assert(!unchangedLighting(base, invalid, entry(0)))
    assert(!unchangedLighting(invalid, base, entry(0)))
  }
  assert(!unchangedLighting(base, base, entry(Number.NaN)))
  assert(!unchangedLighting(base, base, entry(0, 0)))
  assert(!unchangedLighting(base, base, entry(0, Infinity)))
})

test('P4 one local edit restamps only proven active banks, aborts partial work and permits exact undo', () => {
  const pool = cache<ReturnType<typeof entry>>({ capacity: 4, revision: 'v0' })
  pool.demand('eye', ['near', 'far', 'busy', 'stale'], 0)
  const publish = (key: string, x: number) => {
    const ticket = pool.request(key)!
    for (let i = 0; i < 6; i++) assert(pool.face(ticket, i))
    assert(pool.complete(ticket, entry(x)))
    assert.deepEqual(pool.commit(1), [ticket])
    return ticket
  }
  const near = publish('near', 1)
  const far = publish('far', 500)
  publish('stale', 501)
  pool.invalidate(['stale'], 1, 'stale')
  const busy = pool.request('busy')!
  for (let i = 0; i < 6; i++) assert(pool.face(busy, i))
  // Completed in the device queue but not yet visible at a frame boundary.
  assert(pool.complete(busy, entry(600)))
  const on = capture(sun, lamp(0))
  const off = capture(sun, lamp(0, 0))
  const seen: number[] = []
  const pinned = pool.pin(far)!
  pool.invalidate(undefined, 2, 'v1', (e) => {
    seen.push(e.position[0])
    return unchangedLighting(on, off, e)
  })
  assert.deepEqual(
    seen.sort((a, b) => a - b),
    [1, 500],
  )
  assert.equal(pool.inspect('near'), undefined)
  assert.equal(pool.inspect('far')?.ticket, far)
  assert.equal(pool.inspect('far')?.revision, 'v1')
  assert.equal(pool.inspect('busy'), undefined)
  assert.equal(pool.inspect('stale'), undefined)
  assert.deepEqual(pool.commit(3), [])
  assert(!pool.complete(busy, entry(600)))
  assert.equal(pool.stats().pins, 1)
  const partial = pool.request('near')!
  assert(pool.face(partial, 0))
  pool.invalidate(undefined, 4, 'v0', (e) => unchangedLighting(off, on, e))
  assert.equal(pool.inspect('near')?.ticket, near)
  assert.equal(pool.inspect('far')?.ticket, far)
  assert.equal(pool.inspect('far')?.revision, 'v0')
  assert(!pool.complete(partial, entry(1)))
  assert.deepEqual(pool.commit(5), [])
  assert.equal(pool.stats().inFlight, 0)
  pinned()
  assert.equal(pool.stats().pins, 0)
})

test('P4 wrong prior revision, unknown revision and device loss cannot be certified as equivalent', () => {
  const pool = cache<number>({ capacity: 1 })
  pool.demand('camera', ['cell'], 0)
  const publish = () => {
    const ticket = pool.request('cell')!
    for (let i = 0; i < 6; i++) pool.face(ticket, i)
    assert(pool.complete(ticket, 7))
    pool.commit(1)
  }
  publish()
  pool.invalidate(undefined, 2, 'before', () => true)
  assert.equal(pool.lookup('cell'), undefined)
  publish()
  pool.invalidate(['cell'], 3, 'other')
  publish()
  pool.invalidate(undefined, 4, 'after', () => true)
  assert.equal(pool.lookup('cell'), undefined)
  publish()
  pool.lose(6)
  pool.invalidate(undefined, 7, 'after', () => true)
  assert.equal(pool.lookup('cell'), undefined)
})
