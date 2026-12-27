import { test } from 'node:test'
import assert from 'node:assert/strict'
import { navigation, presentation, type Route } from 'everlight-engine/ui'
import { connectPages, type UIFrame, type PageHost } from '@everlight/game-ui/dom'

const nav = navigation<Route>([
  { id: 'world', order: 1, input: 'normal' },
  { id: 'pause', order: 2, input: 'exclusive', hold: true },
  { id: 'dialog', order: 3, input: 'exclusive' },
])
const page = (id: string, layer = 'world') => ({ id, layer })
const frame = (amount: number): UIFrame => ({
  width: 64,
  height: 32,
  items: [
    {
      key: 'potions',
      x: 0,
      y: 0,
      width: 64,
      height: 32,
      color: '#223344',
      kind: 'text',
      text: String(amount),
    },
  ],
})
test('A→B→C→back resumes A exactly once, retaining focus and dropping retired callbacks', () => {
  const sources = Object.fromEntries(['A', 'B', 'C', 'bad'].map((id) => [id, presentation(frame(3))]))
  const reads: string[] = [],
    late: (() => void)[] = []
  const seen: string[] = []
  const host: PageHost<Route> = {
    source({ route: { id } }) {
      return {
        read() {
          if (id === 'bad') throw Error('scene not ready')
          reads.push(id)
          return sources[id]!.read()
        },
        subscribe(fn) {
          late.push(fn)
          return sources[id]!.subscribe(fn)
        },
      }
    },
    paint(pages) {
      seen.push(pages[0]!.frame.items[0]!.text!)
    },
  }
  const pages = connectPages(nav, page('A'), host)
  pages.checkpoint('potions', 77)
  pages.push(page('B'))
  sources.A!.publish(frame(2))
  assert.equal(sources.A!.subscribers, 0)
  pages.push(page('C'), 'replace')
  assert.equal(sources.B!.subscribers, 0)
  assert.throws(() => pages.push(page('bad'), 'reset'), /scene not ready/)
  assert.equal(sources.C!.subscribers, 1)
  assert.ok(pages.back())
  assert.equal(sources.C!.subscribers, 0)
  assert.equal(pages.inspect().input?.focus, 'potions')
  assert.equal(pages.inspect().input?.scroll, 77)
  for (const stale of late.slice(0, 3)) stale()
  assert.deepEqual(reads, ['A', 'B', 'C', 'A'])
  assert.deepEqual(seen, ['3', '3', '3', '2'])
  pages.dispose()
  assert.equal(sources.A!.subscribers, 0)
})
test('co-op views own their subscriptions, input and pause independently, including rejected changes', () => {
  const source = presentation(frame(2))
  const pauses: boolean[] = []
  let allow = false
  const left = connectPages(nav, page('A'), {
    source: () => source,
    paint() {},
    hold(next) {
      pauses.push(next)
      return allow
    },
  })
  const right = connectPages(nav, page('A'), { source: () => source, paint() {} })
  assert.equal(left.push(page('menu', 'pause'), 'open'), false)
  assert.equal(source.subscribers, 2)
  allow = true
  left.push(page('menu', 'pause'), 'open')
  left.push(page('accept', 'dialog'), 'open')
  assert.equal(left.inspect().input?.route.id, 'accept')
  assert.equal(left.inspect().held, true)
  assert.equal(right.inspect().input?.route.id, 'A')
  assert.equal(right.inspect().held, false)
  left.back()
  assert.equal(left.inspect().held, true)
  allow = false
  assert.equal(left.back(), false)
  assert.equal(source.subscribers, 3)
  allow = true
  assert.ok(left.dispose())
  assert.equal(source.subscribers, 1)
  right.dispose()
  assert.equal(source.subscribers, 0)
  assert.deepEqual(pauses, [true, true, false, false])
})
