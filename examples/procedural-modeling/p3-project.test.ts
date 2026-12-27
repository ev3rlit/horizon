import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { initial, openAssetPreview, read } from './p3-assets.js'
import { openComparedPreview, openPanelProject, panelProject, projectArgument } from './p3-project.js'

for (const asset of ['B04', 'B05'] as const)
  test('P3-E: ' + asset + ' stores compact inputs and leaves the third revision editable', () => {
    const snapshot = parse(
      readFileSync(new URL('./p3-projects/' + asset + '-3.yaml', import.meta.url), 'utf8'),
    )
    assert.deepEqual(panelProject(asset, 3), snapshot)
    assert.equal(JSON.stringify(snapshot).includes('draw0'), false)
    assert.ok(JSON.stringify(snapshot).length < 1500)
    const site = asset === 'B04' ? 'p15_15' : 'ship/armor/port'
    const placement = site.split('/')
    const session = openPanelProject(JSON.parse(JSON.stringify(snapshot)))
    const color = projectArgument(session.read().source, placement, 'color')
    assert.deepEqual(color, {
      path: ['overrides', site, 'color'],
      before: '#C47534',
      scope: 'placement',
    })
    const request = {
      document: asset,
      revision: 3,
      placement,
      field: 'color',
      before: color.before,
      value: '#315C84',
    }
    assert.throws(() => session.edit({ ...request, before: '#000000' }), /model.stale/)
    assert.throws(() => session.edit({ ...request, placement: ['stale'] }), /model.selectionOwner/)
    const { source, result } = session.edit(request)
    assert.equal(source.revision, 4)
    assert.equal(result.target.color, '#315C84')
    assert.deepEqual(Reflect.get(source.overrides, site), { offsetX: 0.25, lift: 0.3 })
    assert.equal(snapshot.overrides[site].color, '#C47534')
    assert.throws(() => session.edit(request), /model.stale/)
    const reopened = openPanelProject(parse(stringify(source))).read()
    assert.deepEqual(reopened.result.target, result.target)
    assert.deepEqual(reopened.source, source)
  })

test('P3-E: project references are pinned and shared edits resolve beyond the selected override', () => {
  const source = panelProject('B04', 3)
  const changed = structuredClone(source)
  Object.assign(changed.header.definitions, { contentId: 'everlight.modeling/3' })
  assert.throws(() => openPanelProject(changed), /Unknown definition/)
  assert.throws(() => openPanelProject({ ...source, version: '2' }))
  assert.throws(() => openPanelProject({ ...source, overrides: { p32_12: { lift: 0.2 } } }))
  assert.throws(() => projectArgument(source, ['p16_15'], 'lift'), /selectionOwner/)
  const width = projectArgument(source, ['p16_15'], 'width')
  assert.deepEqual(width, { path: ['shared', 'width'], before: 10, scope: 'shared' })
  const session = openPanelProject(source)
  const updated = session.edit({
    document: 'B04',
    revision: 3,
    placement: ['p16_15'],
    field: 'width',
    before: 10,
    value: 8,
  })
  assert.equal(updated.result.artifact.instances.length, 1024)
  for (const mesh of updated.result.artifact.meshes) {
    const x = mesh.positions.filter((_, i) => i % 3 === 0)
    assert.equal(Math.max(...x) - Math.min(...x), 8)
  }
  assert.deepEqual(updated.source.overrides, source.overrides)
})

test('P3-E: a failed cockpit constraint never replaces a previously opened project', () => {
  const source = panelProject('B05', 0)
  const session = openPanelProject(source, 'partial')
  const update = {
    document: 'B05',
    revision: 0,
    placement: ['ship', 'cockpit'],
    field: 'cockpitX',
    before: 10.25,
    value: 9.75,
  }
  assert.throws(() => session.edit(update), /model.interference/)
  assert.deepEqual(session.read().source, source)
  const moved = session.edit({ ...update, value: 11 })
  assert.equal(
    moved.result.artifact.instances.find((item) => item.part === 'ship/cockpit')!.matrix[9],
    11,
  )
  assert.equal(moved.source.revision, 1)
})

test('P3-B: a stale or failed preview cannot replace the full result or seed the next candidate', () => {
  let forks = 0
  const preview = openComparedPreview('B05', () => {
    const compute = openAssetPreview('B05', 'partial')
    const id = ++forks
    return (edit, revision, options) =>
      compute(
        id === 1 ? { ...edit, width: 8 } : edit,
        revision,
        id === 2 ? { missingCockpit: true } : options,
      )
  })
  const stale = read(preview(initial, 0))
  assert.deepEqual(stale.comparison, { status: 'deferred', reason: 'input' })
  assert.deepEqual(stale.report, read(openAssetPreview('B05', 'full')(initial, 0)).report)
  const failed = read(preview(initial, 1))
  assert.equal(failed.comparison.status, 'failed')
  assert.equal(failed.artifact.revision, 1)
  assert.equal(read(preview(initial, 2)).comparison.status, 'match')
  assert.equal(forks, 3)
})
