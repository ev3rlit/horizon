import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  collection as c,
  compile,
  execute,
  inputs,
  lambda,
  list,
  lookup,
  math,
  partial,
  pipe,
} from 'everlight-engine/operation'
import {
  advance,
  assembly,
  bindFold,
  compileProgressive,
  ids,
  partitionFor,
  progressive,
  sections,
  type Part,
  type Domain,
  type Command,
} from 'everlight-engine/progressive'
import { err, issue, ok, type Result } from 'everlight-engine/result'
import { modelParts, type ModelGroupPart } from 'everlight-engine/modeling'
import { onAssemblyEvent } from '../examples/procedural-modeling/motorcycle/events.ts'
import { ember } from '../examples/procedural-modeling/motorcycle/design.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const json = (x: unknown) => JSON.parse(JSON.stringify(x))
const A = { id: 'a' },
  B = { id: 'b' },
  C = { id: 'c' }
const domain: Domain<Part> = { id: 'letters', schema: z.strictObject({ id: z.string() }) }
const pairs = c.chunk(ids, 2)
const abc = assembly({ first: [A, B], second: [C] })
const finite = (expression = sections) => read(compileProgressive(progressive(abc, expression), domain))
function letters() {
  return bindFold<Part, string>('', (s, items) => ok(s + items.map((i) => i.id).join('')))
}
test('PC01/02 | one assembly, five Operation expressions, stable origins and a mandatory cut', () => {
  const build = partial(progressive<ModelGroupPart>, ember)
  const byTwo = (xs: typeof ids) => c.chunk(xs, 2)
  const canonical = read(compileProgressive(build(sections), modelParts))
    .explain()
    .origins.map((o) => o.key)
  assert.equal(canonical.length, 18)
  assert.equal(canonical.filter((key) => key.includes('"wheel"')).length, 1)
  for (const [i, recipe] of [
    build(list(ids)),
    build(sections),
    build(c.chunk(ids, 1)),
    pipe(ids, byTwo, build),
    build(c.flatMap(sections, byTwo)),
  ].entries()) {
    const plan = read(compileProgressive(json(recipe), modelParts))
    const { groups, policy } = plan.explain()
    assert.equal(groups.length, [1, 5, 18, 9, 11][i])
    assert.deepEqual(groups.flat(), canonical)
    assert.deepEqual(json(plan.document), json(recipe))
    assert.equal(policy, ['sealed', 'sections', 'chunk', 'chunk', 'within'][i])
    if (i >= 3)
      assert.deepEqual(
        groups.flatMap((g) => canonical.indexOf(g.at(-1)!) + 1).filter((n) => n >= 14),
        i === 3 ? [14, 16, 18] : [14, 15, 17, 18],
      )
  }
  const cut = ember.map((s) => (s.id === 'body' ? { ...s, cutAfter: true as const } : s))
  const forced = read(compileProgressive(progressive(cut, pairs), modelParts)).explain()
  assert.deepEqual(forced.boundaries, [canonical[14]])
  assert.deepEqual(
    forced.groups.slice(-4).map((g) => canonical.indexOf(g.at(-1)!) + 1),
    [14, 15, 17, 18],
  )
  assert.throws(() => partitionFor('chunk', 0))
  for (const read of ['tick', 'seed'] as const)
    assert.throws(() => progressive(abc, list(c.limit(ids, math.add(5, { read })))))
  for (const expr of [
    list(c.limit(ids, 1)),
    list(ids, ids),
    list(
      c.sortBy(
        ids,
        c.desc((x) => x),
      ),
    ),
  ]) {
    const bad = compileProgressive(progressive(abc, expr), domain)
    assert.ok(!bad.ok)
    assert.equal(bad.error.code, 'progressive.partition')
    assert.ok(bad.error.path.length)
  }
})
test('PC03 | nested groups keep their atomic scope, including repeated children and empty input', () => {
  const child = progressive(assembly({ set: [A, B] }))
  const recipe = progressive(assembly<Part>({ left: child, right: child }), c.chunk(ids, 1))
  const { groups } = read(compileProgressive(recipe, domain)).explain()
  assert.deepEqual(
    groups.map((g) => g.length),
    [2, 2],
  )
  assert.equal(new Set(groups.flat()).size, 4)
  assert.equal(compileProgressive(recipe, { ...domain, maxBatch: 1 }).ok, false)
  assert.equal(compileProgressive(progressive(assembly({ one: [A, A] })), domain).ok, false)
  assert.equal(
    read(read(compileProgressive(progressive([], list(ids)), domain)).open(letters())).read().state,
    'done',
  )
  assert.equal(compileProgressive({ ...json(child), extra: 42 }, domain).ok, false)
  assert.equal(compileProgressive({ ...json(child), version: 2 }, domain).ok, false)
  const atomic = {
    ...domain,
    validate: (items: readonly Part[]) =>
      items.length === 2 ? ok(undefined) : err(issue('fixture.dependency')),
  }
  assert.equal(compileProgressive(child, atomic).ok, true)
  assert.equal(compileProgressive(progressive(child.sections, c.chunk(ids, 1)), atomic).ok, false)
  const raw = json(child),
    plan = read(compileProgressive(raw, domain))
  raw.sections[0].items[0].id = 'tampered'
  assert.deepEqual(plan.document.sections, child.sections)
})
test('PC04 | carry a compiled reduce across batches without replaying a prefix', async () => {
  const op = z.object({ id: z.string(), factor: z.number(), delta: z.number() })
  const spec = { initial: z.number(), changes: z.array(op) }
  const { initial, changes } = inputs(spec)
  const apply = lambda(['x', 'op'], ({ x, op }) =>
    math.add(math.multiply(x, lookup(op, 'factor')), lookup(op, 'delta')),
  )
  const fold = read(compile(c.reduce(changes, initial, apply), { inputs: spec }))
  const times = { id: 'triple', factor: 3, delta: 0 },
    add = { id: 'add', factor: 1, delta: 4 },
    double = { id: 'double', factor: 2, delta: 0 }
  for (const [n, want] of [
    [3, [20]],
    [1, [6, 10, 20]],
    [2, [10, 20]],
    [0, [36]],
  ] as const) {
    const seq = n ? [times, add, double] : [add, times, double]
    const recipe = progressive(assembly({ ops: seq }), c.chunk(ids, n || 3))
    const plan = read(compileProgressive(recipe, { id: 'calc', schema: op }))
    let submitted = 0
    const owner = bindFold<z.infer<typeof op>, number>(2, (initial, items) => {
      submitted += items.length
      const result = execute(fold, { inputs: { initial, changes: [...items] } })
      if (!result.ok) return result
      return ok(z.number().parse(result.value))
    })
    const run = read(plan.open(owner)),
      observed: number[] = []
    for await (const r of advance(run)) {
      read(r)
      observed.push(owner.read().value)
    }
    assert.deepEqual(observed, want)
    assert.equal(submitted, 3)
    assert.equal(run.read().state, 'done')
  }
})
const append = (...items: Part[]) => ({ kind: 'append' as const, section: 'row', items })
test('PC05 | fragmented append, cut, end and arbitrary sealed expressions', async () => {
  for (const split of [[[A], [B, C]], [[A, B], [C]], [[A, B, C]]]) {
    const owner = letters()
    const run = read(
      read(compileProgressive(progressive([], pairs), domain)).open(owner, { input: 'open' }),
    )
    const commits: string[] = []
    for (const chunk of split) {
      const report = read(await run.send(append(...chunk)))
      if (report.outcome === 'committed') commits.push(owner.read().value)
    }
    assert.equal(run.read().reason, 'chunk')
    assert.equal(read(await run.send({ kind: 'end' })).state, 'done')
    commits.push(owner.read().value)
    assert.deepEqual(commits, ['ab', 'abc'])
    assert.ok(!(await run.send(append(A))).ok)
  }
  const owner = letters()
  const run = read(
    read(compileProgressive(progressive([], list(ids)), domain)).open(owner, { input: 'open' }),
  )
  assert.equal(read(await run.send(append(A))).reason, 'cut')
  assert.equal(read(await run.send({ kind: 'cut' })).count, 1)
  assert.equal(read(await run.send(append(B, C))).count, 1)
  assert.equal(read(await run.send({ kind: 'end' })).count, 3)
})
test('PC05 | refused input and stale edits leave prior preview and queue intact', async () => {
  const owner = letters()
  const plan = read(compileProgressive(progressive([]), { ...domain, revise: true }))
  const run = read(
    plan.open(
      {
        ...owner,
        preview: async (_, items) =>
          items.some((i) => i.id === 'bad') ? err(issue('fixture.invalid')) : ok(items.length),
      },
      { input: 'open' },
    ),
  )
  const first = read(await run.send({ ...append(A), more: true }))
  assert.equal(read(run.preview(first.previewId!)), 1)
  for (const bad of [
    { kind: 'end' },
    { kind: 'cut' },
    append(A),
    { ...append({ id: 'bad' }), more: true },
    append(...Array.from({ length: 1025 }, (_, id) => ({ id: String(id) }))),
    { kind: 'revise', edits: [{ key: first.pending[0].key, beforeDigest: 'old', item: A }] },
  ] as const) {
    assert.equal((await run.send(bad)).ok, false)
    assert.deepEqual(run.read(), first)
  }
  assert.equal(read(await run.send(append(B))).count, 2)
  assert.equal(run.preview(first.previewId!).ok, false)
  assert.equal(read(await run.send(append({ id: 'rack' }))).count, 3)
  assert.equal(read(await run.send({ kind: 'end' })).state, 'done')
})
test('PC06 | independent runs, explicit resume and replan affect only unsubmitted keys', async () => {
  const plan = finite(c.chunk(ids, 1))
  const left = letters(),
    right = letters()
  const a = read(plan.open(left)),
    b = read(plan.open(right))
  read(await a.send({ kind: 'next' }))
  read(await a.send({ kind: 'pause' }))
  assert.ok(!(await a.send({ kind: 'next' })).ok)
  assert.equal(read(await a.send({ kind: 'replan', partition: list(ids) })).next.length, 2)
  read(await a.send({ kind: 'resume' }))
  read(await a.send({ kind: 'next' }))
  assert.equal(left.read().value, 'abc')
  assert.equal(right.read().value, '')
  assert.equal(b.read().count, 0)
  assert.equal(read(await b.send({ kind: 'stop' })).state, 'stopped')
})
test('PC06/07 | late preparation discarded on revocation, conflicting writers and dispose', async () => {
  for (const end of ['dispose', 'invalidate', 'guard']) {
    const ready = Promise.withResolvers<void>(),
      owner = letters()
    let discarded = 0
    const run = read(
      finite().open({
        ...owner,
        async prepare(base, batch) {
          await ready.promise
          return owner.prepare(base, batch)
        },
        discard() {
          discarded++
        },
      }),
    )
    const pending = run.send({ kind: 'next' }, () => {
      if (end === 'guard') throw Error('revoked')
    })
    assert.equal(run.read().state, 'pending')
    assert.ok(!(await run.send({ kind: 'next' })).ok)
    if (end === 'dispose') run.dispose()
    if (end === 'invalidate') run.invalidate('history')
    ready.resolve()
    assert.ok(!(await pending).ok)
    assert.equal(discarded, 1)
    assert.equal(owner.read().value, '')
    assert.equal(
      run.read().state,
      end === 'dispose' ? 'stopped' : end === 'guard' ? 'blocked' : 'paused',
    )
  }
})
test('PC07 | rejected and uncertain work is never silently consumed or retried', async () => {
  const plan = finite(),
    owner = letters()
  let calls = 0
  const run = read(
    plan.open({
      ...owner,
      commit() {
        calls++
        throw Error('response lost')
      },
    }),
  )
  const cmd: Command<Part> = { kind: 'next' }
  assert.ok(!(await run.send(cmd)).ok)
  assert.equal(run.read().state, 'uncertain')
  assert.ok(!(await run.send(cmd)).ok)
  assert.equal(calls, 1)
  assert.equal(run.read().count, 0)
  let rejected = true
  const safe = read(
    plan.open({
      ...owner,
      commit(job) {
        return rejected ? err(issue('fixture.reject')) : owner.commit(job)
      },
    }),
  )
  assert.ok(!(await safe.send(cmd)).ok)
  assert.equal(safe.read().state, 'blocked')
  rejected = false
  read(await safe.send({ kind: 'resume' }))
  assert.equal(read(await safe.send(cmd)).count, 2)
})

test('PC04/06 | a single logical turn can fund two steps on Execution', async (t) => {
  const owner = letters()
  const run = read(finite(c.chunk(ids, 1)).open(owner))
  const clock = read(onAssemblyEvent(run, { id: 'orders', generation: 1 }))
  t.after(clock.dispose)
  const reports = read(
    await clock.send(1, 1, [
      { at: 1, revision: 1 },
      { at: 1, revision: 2 },
    ]),
  )
  assert.deepEqual(
    reports.map((r) => r.count),
    [1, 2],
  )
  assert.equal(owner.read().value, 'ab')
  assert.equal(read(await clock.send(2, 2, [{ at: 2, revision: 3 }]))[0].state, 'done')
  assert.equal(owner.read().value, 'abc')
})
test('PC07 | a stale base can resume, an unknown append retains its pending identity', async () => {
  const owner = letters(),
    plan = finite()
  const a = read(plan.open(owner)),
    b = read(plan.open(owner))
  read(await a.send({ kind: 'next' }))
  assert.ok(!(await b.send({ kind: 'next' })).ok)
  assert.equal(b.read().state, 'blocked')
  assert.equal(read(await b.send({ kind: 'resume' })).revision, 1)
  const fresh = read(compileProgressive(progressive([]), domain))
  const ambiguous = read(
    fresh.open(
      {
        ...owner,
        commit() {
          return err(issue('progressive.uncertain'))
        },
      },
      { input: 'open' },
    ),
  )
  assert.ok(!(await ambiguous.send(append(C))).ok)
  assert.equal(ambiguous.read().state, 'uncertain')
  assert.equal(ambiguous.read().pending[0].id, C.id)
  const uncertain = ambiguous.read()
  assert.ok(!(await ambiguous.refresh()).ok)
  assert.deepEqual(ambiguous.read(), uncertain)
  assert.ok(!(await ambiguous.send(append(C))).ok)
  const token = read(await owner.prepare(owner.read(), { initial: [], revisions: [] }))
  assert.ok(!letters().commit(token).ok)
  owner.discard(token)
  assert.ok(!owner.commit(token).ok)
})
test('PC05/07 | a revised open group cannot be split, including while paused', async () => {
  const schema = z.strictObject({ id: z.string(), n: z.number() })
  const plan = read(compileProgressive(progressive([]), { id: 'revisable', schema, revise: true }))
  const run = read(
    plan.open(
      {
        ...letters(),
        preview: async (_, items) =>
          items.some((i) => i.n < 0) ? err(issue('invalid.preview')) : ok(1),
      },
      { input: 'open' },
    ),
  )
  const a = read(
    await run.send({
      kind: 'append',
      section: 'stage',
      items: [
        { id: 'a', n: 1 },
        { id: 'b', n: 2 },
      ],
      more: true,
    }),
  )
  const edit = (n: number) => ({
    kind: 'revise' as const,
    edits: [{ key: a.pending[0].key, beforeDigest: a.pending[0].digest, item: { id: 'a', n } }],
  })
  const paused = read(await run.send({ kind: 'pause' }))
  assert.ok(!(await run.send(edit(-1))).ok)
  assert.deepEqual(run.read(), paused)
  assert.equal(read(await run.send(edit(3))).previewId, undefined)
  assert.ok(!(await run.send({ kind: 'replan', partition: c.chunk(ids, 1) })).ok)
  assert.ok(read(await run.send({ kind: 'resume' })).previewId)
})

test('PC03/05 | limit includes replacement declarations and nested plans respect depth', async () => {
  const schema = z.strictObject({ id: z.string(), value: z.string() })
  const api = { id: 'decals', schema, revise: true }
  const unit = read(compileProgressive(progressive([]), api))
  const run = read(unit.open(letters(), { input: 'open' }))
  const items = Array.from({ length: 1024 }, (_, i) => ({ id: 'label' + i, value: '' }))
  const before = read(await run.send({ kind: 'append', section: 'signs', items, more: true }))
  const { key, digest } = before.pending[0]
  const edited = await run.send({
    kind: 'revise',
    edits: [{ key, beforeDigest: digest, item: { ...items[0], value: 'changed' } }],
  })
  assert.ok(!edited.ok)
  assert.equal(edited.error.code, 'progressive.limit')
  assert.deepEqual(run.read(), before)
  assert.equal(read(await run.send({ kind: 'append', section: 'signs', items: [] })).count, 1024)
  let plan = progressive(assembly({ part: [A] }))
  for (let i = 1; i <= 16; i++) plan = progressive(assembly<Part>({ child: plan }))
  assert.ok(!compileProgressive(plan, domain).ok)
  const tooLarge = await run.send({
    kind: 'append',
    section: 'big',
    items: [{ id: 'image', value: '힣'.repeat(1400000) }],
  })
  assert.ok(!tooLarge.ok)
  assert.equal(tooLarge.error.code, 'progressive.limit')
})
test('PC03 | finite owner detects group-name conflicts across stages before the first write', () => {
  const recipe = progressive([ember[0], { ...ember[0], id: 'other' }])
  assert.equal(compileProgressive(recipe, modelParts).ok, false)
})
