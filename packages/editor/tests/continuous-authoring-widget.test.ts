import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { openAuthoring, type Review } from 'everlight-engine/live'
import { ui, type Definition } from 'everlight-engine/ui'
import { bindGapWidget, openGapWidget } from '../src/continuous/widget'
import { ReviewChanges } from '../src/continuous/ReviewChanges'

const gap = (source: Definition) => (source.body!.layout as { gap: number }).gap

test('X10 the same review panel drives a widget declaration without world, GPU, or host frame', () => {
  const { owner, read } = openGapWidget()
  const draw = (review: Review) =>
    renderToStaticMarkup(createElement(ReviewChanges, { review, original: owner.read().values }))
  const state = () => {
    const { revision, values } = owner.read()
    assert.equal(values.gap, gap(read()))
    return [revision, gap(read())]
  }
  const original = read()
  const left = owner.branch('left'),
    right = owner.branch('right')
  assert.throws(() => left.edit({ gap: -1 }), /ui.gap/)
  assert.throws(() => left.edit({ width: 3 }), /denied/)
  left.edit({ gap: 16 })
  right.edit({ gap: 12 })
  assert.deepEqual(state(), [0, 8])
  const review = owner.review(left, ['gap'])
  assert.match(draw(review), /gap.*8 → 16/)
  assert.equal(owner.apply(owner.approve(review)).status, 'applied')
  assert.deepEqual(state(), [1, 16])
  assert.equal(gap(original), 8)
  const conflict = owner.review(right, ['gap'])
  assert.deepEqual(owner.diff(right).rows, [{ key: 'gap', original: 8, source: 12, target: 16 }])
  assert.match(draw(conflict), /충돌 · gap/)
  assert.throws(() => owner.approve(conflict), /conflict/)
  assert.deepEqual(state(), [1, 16])
  assert.equal(owner.undo().status, 'applied')
  assert.deepEqual(state(), [2, 8])
  assert.equal(owner.redo().status, 'applied')
  assert.deepEqual(state(), [3, 16])
  owner.close()
})

test('X06 private compiled widget candidates are discarded together after a project permission failure', () => {
  const make = (id: string, allowed: () => boolean) =>
    bindGapWidget(
      ui.define({
        kind: 'widget',
        id,
        version: 1,
        body: ui.group('body', [ui.text('title', id)], { layout: ui.distribute('inline', 10) }),
      }),
      { lock: { catalog: {}, releases: {} }, allowed },
      id,
    )
  let permitted = false
  const a = make('a', () => true)
  const b = make('b', () => {
    assert.equal(gap(a.read()), 10)
    return permitted
  })
  const owner = openAuthoring({
    values: { a: a.initial, b: b.initial },
    participants: [a.participant, b.participant],
  })
  const edit = owner.branch('layout')
  edit.edit({ a: 40, b: 40 })
  function submit() {
    return owner.apply(owner.approve(owner.review(edit, ['a', 'b'])))
  }
  assert.deepEqual(submit(), { status: 'rejected', revision: 0, reason: 'ui.denied' })
  assert.deepEqual([gap(a.read()), gap(b.read())], [10, 10])
  assert.equal(owner.undo().reason, 'history')
  permitted = true
  assert.deepEqual(submit(), { status: 'applied', revision: 1 })
  assert.deepEqual([gap(a.read()), gap(b.read())], [40, 40])
  owner.close()
})
