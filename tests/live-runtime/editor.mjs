import assert from 'node:assert/strict'
import { connectLive } from '../../scripts/live/client.mjs'
import { talusBars } from '../../examples/procedural-modeling/pickup/authoring.ts'
import { withWorkspace } from './model-browser.mjs'

await withWorkspace(
  'editor-game',
  process.argv[2] ?? 'webgl2',
  async ({ host, client, targets, page, read, source, apply, shown }) => {
    const field = (name) => page.locator('[data-field="' + name + '"]')
    await shown(0)
    const { file, revoke } = await host.issue({ permissions: ['read'] })
    const reader = await connectLive(file, 'http')
    const target = targets.find((t) => t.kind === 'model')
    try {
      const state = await reader.call('live.observe', { target })
      assert.equal(state.writer, undefined)
      await assert.rejects(
        reader.call('live.apply', {
          target,
          baseRevision: 0,
          values: { bedDepth: 515 },
          changeId: { writer: 'rule', sequence: 1 },
        }),
      )
      await assert.rejects(reader.call('live.observe', { target: { ...target, generation: 2 } }))
      await assert.rejects(
        reader.call('live.export', {
          target,
          slot: 'talus',
          format: 'model.package',
          expected: null,
          baseRevision: 0,
          changeId: { writer: 'rule', sequence: 1 },
        }),
      )
    } finally {
      reader.close()
      revoke()
    }
    await apply({ source: talusBars(await source()) })
    await apply({ baseRevision: 0, values: { bedLength: 1780 } }, 'rejected')
    await apply({ values: { bedLength: 1780 } })
    await shown(2)
    assert.equal(await field('bedLength').inputValue(), '1780')
    await field('bedDepth').fill('515')
    await field('bedDepth').press('Enter')
    const displayed = await shown(3, 'editor')
    assert.deepEqual([displayed.bed, displayed.depth], ['1780', '515'])
    assert.deepEqual(
      [(await source()).root.values.bedLength, (await read()).values.bedDepth],
      [1780, 515],
    )
    const bars = (await read()).observed.bars
    await page.locator('[aria-label="모델 구성"]').selectOption(bars[0].id)
    assert.match(await page.locator('[data-live-owner="talus"]').innerText(), /bars\.json/)
    const comparison = page.locator('[data-live-owner="paired"]')
    const ui = targets.find((t) => t.kind === 'ui')
    const state = async (target) => client.call('live.observe', { target })
    const values = async (n) => {
      await comparison
        .locator('output')
        .last()
        .filter({ hasText: String(n) })
        .waitFor()
      assert.deepEqual(await comparison.locator('output').allTextContents(), ['75', '75', String(n)])
    }
    await values(10)
    await comparison.getByText('선택값 연결').click()
    await values(40)
    assert.equal((await state(ui)).revision, 1)
    await comparison.locator('input').fill('60')
    await comparison.locator('input').blur()
    await values(60)
    assert.equal((await state(ui)).revision, 1)
    await comparison.getByText('연결 취소').click()
    await values(10)
    await comparison.getByText('연결 재적용').click()
    await values(60)
    const game = targets.find((t) => t.id === 'arena')
    const { writer, nextSequence } = await client.call('live.observe', { target: game })
    const result = await client.call('live.execute', {
      target: game,
      operation: { kind: 'event', id: 'hit', value: 10 },
      changeId: { writer, sequence: nextSequence },
    })
    assert.equal(result.status, 'applied')
    await page.locator('[data-live-owner="arena"] pre').filter({ hasText: '160' }).waitFor()
    await page.reload()
    await shown(3)
    assert.equal(await field('bedDepth').inputValue(), '515')
    await values(60)
    await field('bedLength').fill('1580')
    await field('bedLength').press('Enter')
    await shown(4)
    const { observed } = await read()
    assert.deepEqual([observed.rear, ...observed.bars.map((i) => i.z)], [1750, 1500, 2380])
    assert.equal(host.session.inspect().subscriptions, 4)
    const arena = await state(game)
    assert.equal(arena.hits, 1)
    host.session.unregister(ui)
    assert.equal(host.session.inspect().subscriptions, 3)
    await apply({ values: { bedLength: 1590 } })
    assert.equal((await shown(5)).bed, '1590')
    assert.deepEqual(await state(game), arena)
    assert.equal((await state(target)).views.length, 1)
    await assert.rejects(state(ui))
    console.log('Editor and CLI shared TALUS 1780/515, comparison 10 → 40 → 60 → 10 → 60, arena 80/160')
  },
)
