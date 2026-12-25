import assert from 'node:assert/strict'
import { set } from '../packages/engine/src/context/index.ts'
import { openInventory } from '../examples/reactive-context/inventory.ts'
import { book, binding } from '../examples/reactive-context/declaration.ts'

// A single change through the real game and Screen operation. Per-ID details
// stay in the trace. Counter names and workload labels do not depend on content.
export async function traceInventory() {
  let release, started
  const delayed = new Promise((done) => (release = done))
  const loadStarted = new Promise((done) => (started = done))
  let freed = 0
  const game = await openInventory({
    host: {
      now: () => performance.now(),
      async load(key, locale) {
        if (key === 'font' && locale === 'de-DE') {
          started()
          await delayed
        }
        return { value: locale, release: () => freed++ }
      },
    },
  })
  const views = game.views()
  function counters() {
    const graph = game.live.stats()
    const resources = game.assets.stats()
    const layouts = views.reduce((n, v) => n + v.ui.layouts, 0)
    return {
      ...graph,
      layouts,
      queryUpdates: game.queryUpdates,
      queries: game.querySubscriptions,
      resourceRequests: resources.attempts,
      cacheHits: resources.hits,
      cacheMisses: resources.misses,
      waitMs: resources.waitMs,
      cancelled: resources.cancelled,
      pending: resources.pending,
      resources: resources.resources,
      references: resources.references,
      released: freed,
    }
  }
  const metrics = []
  function record(workload, before) {
    const after = counters()
    const changes = Object.fromEntries(Object.keys(after).map((key) => [key, after[key] - before[key]]))
    metrics.push({ workload, changes, after })
    return changes
  }
  try {
    const first = counters()
    const view = game.view('previewEn')
    const key = binding.text.remaining
    const before = view.ui.item('remaining').text
    const notifications = []
    const stop = view.scope.observe((delta) => notifications.push(delta))
    assert.equal(game.command('use'), true)
    stop()
    const delta = record('quantity', first)
    assert.deepEqual([delta.commits, delta.queryUpdates, delta.layouts, delta.evaluated], [1, 1, 3, 5])
    const row = book.catalog.entries.find((entry) => entry.id === book.id('remaining', 'value'))
    const selection = book.resolve(row.id, view.ui.presentation.locale)
    const sources = view.scope
      .trace(key)
      .map(({ scope, key, value, version, provider, reads, definition }) => ({
        scope,
        key,
        value,
        version,
        provider,
        reads,
        source: definition.source,
      }))
    const item = view.ui.item('remaining')
    const trace = {
      command: game.commands.at(-1),
      message: { file: row.file, path: row.path, revision: row.source.revision, ...selection },
      sources,
      notifications,
      output: {
        widget: item.node.id,
        version: view.ui.presentation.version,
        before,
        text: item.text,
        rect: item.rect,
      },
    }
    assert.deepEqual(
      [trace.command, selection.locale, before, item.text],
      ['use', 'en-US', '2 items left', '1 item left'],
    )
    assert.equal(sources[0].value, item.text)
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].version, trace.output.version)
    assert.equal(sources.find((s) => s.key === 'inventory.count').provider, 'game')
    const unchanged = counters()
    assert((await game.apply('previewEn', [set('locale.language', 'en-US')])).ok)
    assert.equal(record('same', unchanged).commits, 0)
    const batch = counters()
    assert(
      (
        await game.apply('previewJa', [
          set('locale.language', 'en-US'),
          set('ui.theme', 'light'),
          set('ui.textScale', 1.5),
        ])
      ).ok,
    )
    const shared = record('one-preview', batch)
    assert.deepEqual([shared.commits, shared.layouts, shared.cacheHits], [1, 1, 3])
    const start = counters()
    const pending = game.apply('play', [set('locale.language', 'de-DE')])
    await loadStarted
    const latest = game.apply('play', [set('locale.language', 'en-US')])
    const old = await pending
    assert(!old.ok && old.error.kind === 'cancelled')
    assert((await latest).ok)
    release()
    await new Promise((r) => setImmediate(r))
    const change = record('replace', start)
    assert.deepEqual([change.commits, change.cancelled, change.layouts], [1, 1, 1])
    const mounted = counters()
    game.dispose()
    record('close', mounted)
    const final = counters()
    for (const key of ['subscriptions', 'queries', 'pending', 'references', 'resources', 'scopes'])
      assert.equal(final[key], 0, key)
    assert.equal(freed, final.resourceRequests)
    return { initial: first, metrics, trace }
  } finally {
    release()
    game.dispose()
  }
}
