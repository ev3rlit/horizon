import assert from 'node:assert/strict'
import { test } from 'node:test'
import { observeGrove } from '../skills/everlight/scripts/grove.mjs'
import { lookup, readNotes } from '../skills/everlight/scripts/references.mjs'

test('the Everlight skill finds the executable grove sample by subject and demo', () => {
  const notes = readNotes()
  for (const term of ['Virtualized Representation', '표현 가상화', 'Copperbend', '원경 잔디']) {
    const [match] = lookup(notes, 'find', term)
    assert.equal(match.id, 'guides/virtualized-representation', term)
    assert.match(notes.get(match.id).text, /node --import tsx skills\/everlight\/scripts\/grove\.mjs/)
  }
})

test('a ray through two unit cells transmits one quarter and hits the triangle and sample', async () => {
  const hit = await observeGrove(0)
  assert.equal(hit.distanceM, 4)
  assert.equal(hit.sampleId, 'leaf')
  assert.ok(Math.abs(hit.transmission - 0.25) < 1e-7)
  assert.equal(hit.coverage, 0.75)
})

test('moving the ray outside the grove preserves the independently measured canopy coverage', async () => {
  assert.deepEqual(await observeGrove(3), {
    distanceM: null,
    sampleId: null,
    transmission: 1,
    coverage: 0.75,
  })
})
