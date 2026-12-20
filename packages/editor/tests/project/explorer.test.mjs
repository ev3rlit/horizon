import test from 'node:test'
import assert from 'node:assert/strict'
import { treeRows, navigation, parents } from '../../src/model/explorer.ts'
const entries = [
  'other/forest.world.yaml',
  'worlds',
  'worlds/control.world.json',
  'other',
  'worlds/forest.world.yaml',
  'empty',
  'everlight.project.json',
].map((path) => ({ kind: path.includes('.') ? 'file' : 'folder', path }))
const root = 'Forest Lab'
test('a folder without permission has a retry action, never an empty subtree', () => {
  const locked = { kind: 'folder', path: 'other', denied: true }
  for (const query of ['', 'oth']) {
    const rows = treeRows(root, [locked], ['', 'other'], query)
    const index = rows.findIndex((r) => r.path === 'other')
    assert.equal(rows[index].empty, undefined)
    assert.equal(rows[index].expanded, undefined)
    for (const key of ['Enter', ' ', 'ArrowRight'])
      assert.deepEqual(navigation(rows, index, key), { retry: 'other' })
  }
})
test('directory expansion, empty folders and a deterministic order are independent of input scanning', () => {
  const rows = treeRows(root, entries, ['', 'empty', 'worlds'], '')
  assert.deepEqual(
    rows.map((r) => r.path),
    [
      '',
      'empty',
      'other',
      'worlds',
      'worlds/control.world.json',
      'worlds/forest.world.yaml',
      'everlight.project.json',
    ],
  )
  assert.equal(rows[1].empty, true)
  assert.deepEqual(rows, treeRows(root, entries.toReversed(), ['', 'empty', 'worlds'], ''))
  assert.deepEqual(parents('levels/snow/worlds/forest.world.yaml'), [
    '',
    'levels',
    'levels/snow',
    'levels/snow/worlds',
  ])
  assert.equal(treeRows(root, entries, [], '').length, 1)
})
test('filename search preserves full paths and does not change expanded folders', () => {
  const expanded = ['', 'other']
  const rows = treeRows(root, entries, expanded, '  FOREST ')
  assert.deepEqual(
    rows.map((e) => e.path),
    ['other/forest.world.yaml', 'worlds/forest.world.yaml'],
  )
  assert.deepEqual(expanded, ['', 'other'])
  assert.equal(treeRows(root, entries, expanded, 'unknown').length, 0)
  assert.deepEqual(navigation(rows, 1, 'ArrowDown'), { focus: 1 })
  assert.deepEqual(navigation(rows, 1, 'Home'), { focus: 0 })
  assert.deepEqual(navigation(rows, 0, 'Enter'), { open: rows[0].path })
})
test('tree keyboard follows the parent, first child, adjacent row and open intent', () => {
  const rows = treeRows(root, entries, ['', 'worlds'], '')
  assert.deepEqual(navigation(rows, 2, 'ArrowRight'), { toggle: 'other' })
  assert.deepEqual(navigation(rows, 3, 'ArrowRight'), { focus: 4 })
  assert.deepEqual(navigation(rows, 4, 'ArrowLeft'), { focus: 3 })
  assert.deepEqual(navigation(rows, 3, 'ArrowLeft'), { toggle: 'worlds' })
  assert.deepEqual(navigation(rows, 1, 'ArrowUp'), { focus: 0 })
  assert.deepEqual(navigation(rows, 2, 'End'), { focus: 6 })
  assert.deepEqual(navigation(rows, 1, 'Enter'), { toggle: 'empty' })
  assert.deepEqual(navigation(rows, 5, 'Enter'), { open: 'worlds/forest.world.yaml' })
})
