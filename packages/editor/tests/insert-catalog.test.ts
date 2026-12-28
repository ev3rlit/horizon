import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insertCatalog, insertRows } from '../src/model/insert-catalog'
import { PanelRegistry, builtins } from '../src/model/registry'
import { CanvasLibrary, derive, factory, nameOf, worldCanvas } from '../src/panels/recipes'
import { propertyPanel } from '../src/panels/controls'

const base = insertCatalog(new PanelRegistry(), new CanvasLibrary())
test('opening shows collapsed groups, not leaves, with training work separated from sample views', () => {
  const roots = insertRows(base, '', [], [], [])
  assert(roots.every((r) => r.expanded === false && !r.parent))
  const entries = insertRows(base, '', ['folder/training', 'folder/monitor'], [], [])
  assert.deepEqual(
    entries.filter((r) => r.depth === 2).map((r) => r.entry.title),
    ['학습 세션', '병렬 환경', '환경 관전', '보상 그래프', '학습 지표', '체크포인트'],
  )
  assert.deepEqual(
    entries.filter((r) => r.depth === 1).map((r) => r.entry.title),
    ['학습 모니터링', '환경 디버깅', '실행 관리'],
  )
  assert.equal(entries.find((r) => r.entry.title === '강화학습')!.entry.count, 14)
  assert(!entries.some((r) => r.entry.title === '전투 재생'))
  assert(
    insertRows(base, '', ['folder/examples', 'folder/spellimals'], [], []).some(
      (r) => r.entry.title === '전투 재생',
    ),
  )
})
test('search crosses closed groups and returns canonical tools only once even for stale preferences', () => {
  const key = 'tool/rl-returns@1'
  const rows = (q: string, path: string[] = []) =>
    insertRows(base, q, path, [key, 'missing', key], [key, 'stale'])
  assert.equal(rows('보상 그래프')[0].entry.key, key)
  assert.equal(rows('강화학습 기본')[0].entry.key, 'recipe/training-monitor@1')
  assert.equal(rows('rl_returns').length, 1)
  assert(!rows('강화학습').some(({ entry }) => entry.title === '전투 재생'))
  assert(!rows('템플릿').some(({ entry }) => entry.title === 'Spellimals 학습 분석'))
  assert.equal(rows('Spellimals 학습 분석')[0].heading, '예제 · Spellimals')
  assert.equal(rows('전투 재생')[0].entry.key, 'tool/rl-replay@1')
  assert.equal(rows('보상 그래프').filter((r) => r.entry.key === key).length, 1)
  assert.equal(rows('', ['folder/favorites']).filter((r) => r.entry.key === key).length, 1)
  assert.equal(rows('', ['folder/recent']).filter((r) => r.entry.key === key).length, 1)
  assert.equal(
    rows('', ['folder/training', 'folder/monitor']).filter((r) => r.entry.key === key).length,
    1,
  )
  assert.equal(rows('이름이 없는 기능').length, 0)
})
test('all 256 custom panels and 128 saved layouts stay reachable in bounded groups, including versions with identical titles', () => {
  const registry = new PanelRegistry(
    Array.from({ length: 256 }, (_, i) => ({
      ...propertyPanel,
      id: 'sample-' + Math.floor(i / 2),
      version: 1 + (i % 2),
      title: '측정 도구 ' + Math.floor(i / 2),
    })),
  )
  const saved = Array.from({ length: 128 }, (_, i) => derive(worldCanvas, 'scene-' + i, '장면 ' + i))
  const library = new CanvasLibrary(saved, registry)
  const catalog = insertCatalog(registry, library)
  const ids: string[] = []
  function visit(path: string[], count: number) {
    const rows = insertRows(catalog, '', path, [], []).filter((r) => r.depth === path.length)
    assert(rows.length > 0 && rows.length <= 16)
    let leaves = 0
    for (const { entry } of rows) {
      if ('children' in entry) {
        visit([...path, entry.key], entry.count)
        leaves += entry.count
      } else {
        ids.push(entry.key)
        leaves++
        if (entry.title.startsWith('측정 도구')) assert.equal(entry.detail, nameOf(entry.item))
      }
    }
    assert.equal(leaves, count)
  }
  const total = builtins.length + factory.length + 256 + 128
  visit([], total)
  assert.equal(new Set(ids).size, total)
  assert.deepEqual(new Set(ids), new Set(catalog.items.keys()))
  assert.equal(insertRows(catalog, '장면 127', [], [], [])[0].entry.key, 'recipe/scene-127@1')
})
