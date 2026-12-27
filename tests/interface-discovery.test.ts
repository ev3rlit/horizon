import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { openExample } from '../examples/interface-intent/live.js'
import { attachTools } from '../examples/interface-intent/transport.js'

for (const [stage, file, length] of [
  ['03', 'p2-discovery.jsonl', 12],
  ['05', 'p2-05-discovery.jsonl', 15],
] as const) {
  test(
    'P2-D · replay the ' + stage + ' source-blind transcript against fresh read-only children',
    async (t) => {
      const lines = readFileSync('docs/features/interface-intent/' + file, 'utf8')
        .trim()
        .split('\n')
      const game = openExample({ potions: 0, loseReply: true })
      const original = game.delegate()
      const ledger = game.shop.propose().approval.read
      const before = structuredClone(ledger())
      assert.deepEqual(
        [before.status, before.requests, before.reserved.coin, before.spent.coin],
        ['unknown', 1, 8, 0],
      )
      const players = {
        Ada: attachTools(game.connect('Ada', false)),
        Bo: attachTools(game.connect('Bo', false)),
      }
      t.after(async () => {
        await Promise.all(Object.values(players).map((p) => p.close()))
        game.close()
      })
      const refs = new Map<string, string>()
      const bind = (recorded: string, live: string) => {
        assert.ok(recorded && live)
        if (refs.has(recorded)) assert.equal(refs.get(recorded), live)
        else refs.set(recorded, live)
      }
      let pending = 0
      let hidden = 0
      const listed: string[] = []
      const inspected = new Set<string>()
      function assertUnchanged() {
        assert.deepEqual(ledger(), before)
        assert.equal(game.stats().submissions, 0)
        assert.equal(game.stats().confirmations, 0)
        assert.deepEqual(game.shop.counter.outputs, [2])
        assert.deepEqual(game.shop.counter.state(), { stock: 6, cash: 12, items: 2 })
        assert.deepEqual(game.scout.receipts, [])
      }
      assertUnchanged()
      const current = (s: string) =>
        [...refs].reduce((text, [old, fresh]) => text.replaceAll(old, fresh), s)
      for (const line of lines) {
        const {
          input: [subject, name, args],
          result,
        } = JSON.parse(line)
        assert.ok(subject === 'Ada' || subject === 'Bo')
        const tools = players[subject as keyof typeof players]
        if (name === 'tools/list') {
          assert.deepEqual(args, {})
          // Both archived lists predate the motion and model source registries. Pin both
          // insertions and still compare every tool, permission and schema in order.
          assert.equal(result[0].name, 'everlight.get_schema')
          const ids: string[] = result[0].inputSchema.properties.id.enum
          const rig = ids.indexOf('rig')
          assert.ok(rig >= 0)
          assert.equal(ids[rig + 1], 'ui')
          ids.splice(rig + 1, 0, 'animationSource')
          const model = ids.indexOf('model')
          assert.ok(model >= 0)
          assert.equal(ids[model + 1], 'scene')
          ids.splice(model + 1, 0, 'modelSource')
          assert.deepEqual(await tools.describe(), result)
          listed.push(subject)
          assertUnchanged()
          continue
        }
        assert.ok(listed.includes(subject))
        assert.match(name, /^everlight\.get_interface(_request|_event)?$/)
        // Translate only identities already discovered through a public read.
        const input = JSON.parse(current(JSON.stringify(args)))
        const output = await tools.call(name, input)
        if (name === 'everlight.get_interface' && args.id && result.result.structuredContent.ok) {
          const record = result.result.structuredContent.value
          const target = output.result?.structuredContent
          assert.ok(target?.ok)
          assert.equal(record.canSubmit, false)
          inspected.add(subject + '/' + args.id)
          if (subject === 'Bo') {
            assert.deepEqual(Object.keys(record.view.fields), ['stock'])
            assert.deepEqual(record.view.actions, {})
            assert.deepEqual(record.requests, [])
            assert.equal(record.view.condition, null)
          } else if (args.id === 'scout') {
            assert.equal(record.view.fields.potions.value, 0)
            assert.equal(record.view.actions.potion.availability, 'insufficient')
          } else {
            assert.equal(record.view.actions.buy.availability, 'unknown')
            assert.equal(record.view.condition, true)
          }
          const next = target.value as { eventCursor?: string; requests: string[] }
          if (record.eventCursor) bind(record.eventCursor, next.eventCursor!)
          if (record.requests.length) bind(record.requests[0], next.requests[0])
        }
        if (name === 'everlight.get_interface_request') {
          assert.deepEqual(input, { ref: original })
          const reply = output.result?.structuredContent
          if (subject === 'Ada') {
            assert.ok(reply?.ok)
            assert.deepEqual(reply.value, {
              ref: original,
              id: 'counter',
              action: 'buy',
              value: 2,
              unit: 'item',
              resultRevision: 0,
              accepted: true,
              status: 'unknown',
              delivery: 'unconfirmed',
            })
            pending++
          } else {
            assert.deepEqual(reply, { ok: false, error: { code: 'interface.unavailable' } })
            hidden++
          }
        }
        assert.deepEqual(output, JSON.parse(current(line)).result)
        assertUnchanged()
      }
      assert.equal(lines.length, length)
      assert.deepEqual(listed.sort(), ['Ada', 'Bo'])
      assert.deepEqual(inspected, new Set(['Ada/scout', 'Ada/counter', 'Bo/counter']))
      assert.equal(pending, 2)
      assert.equal(hidden, stage === '05' ? 1 : 0)
      assert.equal(refs.size, 2)
    },
  )
}
