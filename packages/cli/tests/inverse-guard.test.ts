import assert from 'node:assert/strict'
import test from 'node:test'
import {
  atRevision,
  changes,
  connect,
  disconnect,
  entity,
  game,
  relation,
  relationType,
  requireLink,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'

const guard = (owner: string) => [
  'create',
  'change',
  '--require-link',
  'owner',
  '--from',
  'Sword',
  '--to',
  owner,
]
const owns = relationType('Owns', [], [], { inverse: 'owner', owned: true })
const scene = game(owns, entity('A', relation(owns, 'Sword')), entity('B'), entity('Sword'))
const move = (from: string, to: string) =>
  changes(disconnect(from, 'Owns', 'Sword'), connect(to, relation(owns, 'Sword')))

test('inverse guards use the owner at the start of the transaction and keep failed sessions byte-identical', async (t) => {
  const { run, session, content } = await opening(t)
  let status = (await run(['create', 'session', 'summit', '--stdin'], 0, scene)).value
  for (const [from, to] of [
    ['A', 'B'],
    ['B', 'A'],
  ]) {
    const before = await content()
    const request = ['apply', 'changes', ...session, '--expected-revision', status.revision, '--stdin']
    for (const owner of [to, 'Sword', from]) {
      const revision = status.structureRevision
      const prefix = (await run([...guard(owner), '--at-revision', String(revision)])).value
      assert.deepEqual(prefix, changes(atRevision(revision), requireLink('Sword', 'owner', owner)))
      const batch = prefix.concat(move(from, to))
      if (owner !== from) {
        const failure = await run(request, 1, batch)
        assert.equal(failure.error.code, 'relation.required')
        assert.deepEqual(failure.error.path, ['changes', 1])
        assert.deepEqual(failure.locations[0].source, [1])
        assert.equal(failure.observed.applied, false)
        assert.equal(await content(), before)
        continue
      }
      const preview = (await run(['plan', 'changes', ...session, '--stdin', '--read-only'], 0, batch))
        .value
      assert.equal(preview.applied, false)
      assert.equal(await content(), before)
      status = (await run(request, 0, batch)).value
      assert.deepEqual(status, { ...preview, applied: true })
      const actual = (
        await run(['get', 'entities', ...session, '--related-to', 'Sword', '--relation', 'owner'])
      ).value
      assert.deepEqual(
        actual.items.map((item: { id: string }) => item.id),
        [to],
      )
    }
  }
})
test('a link condition needs both endpoints and cannot read a second declaration', async (t) => {
  const { run } = await opening(t)
  for (const [args, code] of [
    [guard('B').slice(0, -2), 'input.required'],
    [[...guard('B'), '--stdin'], 'input.conflict'],
    [[...guard('B'), '--store', 'Sword.Stock.label', '--value', 'null'], 'input.conflict'],
    [['create', 'change', '--stdin', '--from', 'A'], 'input.conflict'],
    [guard('A.B'), 'schema.invalid'],
  ] as const) {
    const r = await run([...args], 1, 'not a declaration')
    assert.equal(r.error.code, code)
  }
})
