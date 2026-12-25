import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  add,
  algebra,
  compileGameResult,
  component,
  deadline,
  defineFeature,
  derive,
  detail,
  dynamic,
  emit,
  entity,
  errorSchema,
  event,
  game,
  increment,
  issue,
  library,
  matching,
  onError,
  primitive,
  reason,
  recover,
  ref,
  referenceReport,
  reject,
  related,
  relation,
  reported,
  set,
  system,
  when,
  type EngineIssue,
  type Game,
  type Result,
} from '../packages/engine/src/composition'
import { declarationSource, diagnosticPage } from '../packages/engine/src/authoring'
import { reviewer } from '../packages/engine/src/review'

function error(r: Result<unknown>) {
  if (r.ok) assert.fail('expected reference failure')
  assert.equal(r.error.code, 'composition.invalid')
  assert.equal(r.error.phase, 'compile')
  assert.equal(r.error.kind, 'failure')
  assert.equal(r.error.cause, undefined)
  return r.error
}
function report(problem: EngineIssue) {
  const transported = JSON.parse(JSON.stringify(problem))
  assert.deepEqual(errorSchema.parse(transported), problem)
  const data = referenceReport(transported)
  assert.ok(data)
  assert.deepEqual(data, referenceReport(problem))
  assert.ok(Object.isFrozen(data.sites[0].examples))
  return data
}

const broken = game(
  entity(
    'Shop',
    component('grain', 4),
    derive('left', add(ref('demand'), related('warehouse', 'size'))),
    when(
      event('buy', '🧺 주문'),
      recover(
        reject(reason('mill.short', detail('left', ref('remain')))),
        onError('mill.short', set('left', reported('extra', ref('Quarry', 'amount')))),
      ),
    ),
    when(deadline(ref('shipAt')), increment('paid', 1)),
  ),
)
for (const format of ['json', 'yaml'] as const)
  test(
    format + ' · independent reference paths keep their exact source and do not form a cause chain',
    () => {
      const text = (format === 'json' ? JSON.stringify(broken, null, 2) : stringify(broken)).replaceAll(
        '\n',
        '\r\n',
      )
      const result = reviewer().validate({ name: 'shop.' + format, format, text })
      if (result.ok) assert.fail()
      const { locations, error: problem } = result
      assert.equal(problem.message, '알 수 없는 컴포넌트 Shop.demand')
      assert.deepEqual(problem.path, ['entities', 0, 'components', 1, 'value', 'left', 'component'])
      assert.equal(problem.context.subject, 'Shop.demand')
      const { sites, total, omitted, complete } = report(problem)
      assert.deepEqual([total, omitted, complete], [7, 0, true])
      assert.deepEqual(
        sites.map((entry) => entry.access),
        ['read', 'read', 'read', 'write', 'read', 'read', 'write'],
      )
      assert.deepEqual(
        sites.map((x) => x.path),
        locations.map((x) => x.path),
      )
      assert.deepEqual(
        locations.map(({ start, end }) => text.slice(start.offset, end.offset).replaceAll('"', '')),
        ['demand', 'warehouse', 'remain', 'left', 'Quarry', 'shipAt', 'paid'],
      )
      assert.ok(
        locations.every(
          (x) => x.code === 'composition.invalid' && x.match === 'exact' && x.parent === undefined,
        ),
      )
      assert.equal(diagnosticPage(locations).causes, 0)
      assert.deepEqual(
        locations.map((x) => x.reference?.affected),
        Array(7).fill(1),
      )
      assert.equal(sites[3].examples[0].reason, 'readOnly')
    },
  )

test('A shared system reference groups distinct reasons and counts only the rows that fail', () => {
  const member = (id: string, to?: string) =>
    entity(id, component('active', 1), ...(to ? [relation('wallet', to)] : []))
  const source = game(
    member('A', 'Purse'),
    member('B', 'Empty'),
    member('C', 'View'),
    member('D', 'Empty'),
    member('E'),
    entity('Purse', component('gold', 2)),
    entity('Empty'),
    entity('View', derive('gold', 2)),
    entity('Absent'),
    system('Pay', matching('active'), when(event('pay'), increment(related('wallet', 'gold'), 1))),
    dynamic(system('Later', matching('newRows'), when(event('noop'), set('ghost', 1)))),
  )
  const problem = error(compileGameResult(source))
  assert.equal(problem.context.entity, 'B')
  assert.equal(problem.context.access, 'write')
  const data = report(problem)
  assert.equal(data.total, 2)
  assert.deepEqual(
    data.sites.map((s) => [s.path.at(-1), s.affected, s.access]),
    [
      ['component', 3, 'write'],
      ['relation', 1, 'write'],
    ],
  )
  assert.deepEqual(data.sites[0].examples, [
    { entity: 'B', subject: 'Empty.gold', reason: 'missing', count: 2 },
    { entity: 'C', subject: 'View.gold', reason: 'readOnly', count: 1 },
  ])
  const text = JSON.stringify(source)
  const found = declarationSource(text, 'json').diagnose(problem)
  assert.equal(found.length, 2)
  assert.equal(found[0].reference?.affected, 3)
  assert.match(found[0].message ?? '', /Empty.gold/)
  assert.match(found[0].message ?? '', /View.gold/)
  assert.ok(found.every((entry) => entry.source[0] === 'systems'))
})

test('The first failure keeps linker priority and access without invoking any more operations', () => {
  let binds = 0,
    called = 0
  const probe = primitive({
    id: 'account.price',
    version: 1,
    options: z.unknown(),
    parameters: ['n'],
    bind: () => {
      binds++
      return (n) => {
        called++
        return n
      }
    },
  })
  const options = { kind: 'ref', component: 'opaque' }
  const doc = game(
    entity(
      'Store',
      derive('tax', probe(options, 1)),
      when(deadline(ref('when')), increment('cash', ref('amount'))),
      when(event('late'), emit('audit', probe(options, ref('fee')))),
    ),
  )
  const p = error(compileGameResult(doc, { algebra: algebra(probe) }))
  assert.deepEqual(p.path.slice(-2), ['value', 'component'])
  assert.equal(p.context.subject, 'Store.amount')
  assert.deepEqual(
    report(p).sites.map((s) => s.examples[0].subject),
    ['Store.amount', 'Store.when', 'Store.cash', 'Store.fee'],
  )
  assert.equal(binds, 1)
  assert.equal(called, 0)
})

test('Dangling relationships point at declarations once and do not cascade into their reads and writes', () => {
  const doc = game(
    entity(
      'Hand',
      relation('bag', 'Lost'),
      relation('coat', 'Gone'),
      when(
        event('use'),
        increment(related('bag', 'slots'), related('coat', 'size')),
        emit('x', ref('extra')),
      ),
    ),
  )
  const problem = error(compileGameResult(doc))
  assert.deepEqual(problem.path, ['entities', 0, 'relations', 0, 'to'])
  assert.deepEqual(
    report(problem).sites.map((x) => [x.access, x.examples[0].subject]),
    [
      ['relation', 'Lost'],
      ['relation', 'Gone'],
      ['read', 'Hand.extra'],
    ],
  )
})

test('A single unresolved location keeps the original contract and gets a typed projection', () => {
  const problem = error(compileGameResult(game(entity('Shop', derive('left', ref('demand'))))))
  assert.deepEqual(problem.context, {
    entity: 'Shop',
    subject: 'Shop.demand',
    reason: 'missing',
    access: 'read',
  })
  assert.deepEqual(report(problem).sites, [
    {
      path: problem.path,
      access: 'read',
      affected: 1,
      examples: [{ entity: 'Shop', subject: 'Shop.demand', reason: 'missing', count: 1 }],
    },
  ])
  assert.equal(referenceReport(issue('composition.invalid')), undefined)
  assert.equal(
    referenceReport(issue('other', { phase: 'compile', context: problem.context })),
    undefined,
  )
})

function many(n: number): Game {
  return game(
    ...Array.from({ length: Math.ceil(n / 120) }, (_, i) =>
      entity(
        'E' + i,
        ...Array.from({ length: Math.min(120, n - i * 120) }, (_, j) => derive('p' + j, ref('missing'))),
      ),
    ),
  )
}
test('A large diagnostic report remains data and exposes the same truncation counts to all consumers', () => {
  const model = many(3100)
  const problem = error(compileGameResult(model))
  const data = report(problem)
  assert.equal(data.total, 3100)
  assert.equal(data.omitted, 2900)
  assert.equal(data.sites.length, 200)
  const diagnostics = declarationSource(JSON.stringify(model), 'json').diagnose(problem)
  assert.equal(diagnostics.length, 200)
  assert.equal(diagnostics[0].omitted, 2900)
  assert.equal(diagnostics[199].omitted, undefined)
  assert.deepEqual(diagnostics[199].path, ['entities', 1, 'components', 79, 'value', 'component'])
  assert.deepEqual(diagnosticPage(diagnostics), {
    entries: diagnostics,
    omitted: 2900,
    total: 3100,
    causes: 0,
  })
})

test('A huge fan-out stops surveying at a row boundary and marks the report as incomplete', () => {
  const size = 4096
  const broken = game(
    ...Array.from({ length: size }, (_, i) => entity('Shop' + i, component('counter', 1))),
    system(
      'Audit',
      matching('counter'),
      when(event('run'), ...Array.from({ length: 64 }, (_, i) => emit('check', ref('unknown' + i)))),
    ),
  )
  const problem = error(compileGameResult(broken))
  const audit = report(problem)
  assert.equal(audit.complete, false)
  assert.ok(audit.total > 0 && audit.total < 64)
  assert.equal(audit.omitted, 0)
  assert.ok(audit.sites.every((site) => site.affected === size))
  const entries = declarationSource(JSON.stringify(broken), 'json').diagnose(problem)
  assert.equal(entries[0].referenceIncomplete, true)
  assert.match(entries[0].message ?? '', /검사 한도/)
  assert.ok(entries.slice(1).every((x) => x.referenceIncomplete === undefined))
})

test('A malformed group cannot replace the primary error or masquerade as a second root', () => {
  const problem = error(compileGameResult(broken))
  function rejectGroup(edit: (g: NonNullable<ReturnType<typeof referenceReport>>) => void) {
    const group = structuredClone(report(problem))
    edit(group)
    const altered = issue(problem.code, {
      phase: problem.phase,
      path: problem.path,
      message: problem.message,
      context: {
        ...problem.context,
        references: group,
      },
    })
    assert.equal(referenceReport(altered), undefined)
    const fallback = declarationSource(JSON.stringify(broken), 'json').diagnose(altered)
    assert.equal(fallback.length, 1)
    assert.deepEqual(fallback[0].path, problem.path)
  }
  rejectGroup((g) => g.total++)
  rejectGroup((g) => g.sites[0].affected++)
  rejectGroup((g) => g.sites.reverse())
  rejectGroup((g) => (g.sites[0].examples[0].entity = 'untrusted data'))
  rejectGroup((g) => (g.sites[2].path = [...g.sites[1].path]))
  rejectGroup((g) => (g.sites[0].examples[0].subject = 'Altered.price'))
})

test('Separate feature origins remain navigable after expansion and an unrelated projector fails locally', () => {
  let expands = 0
  const build = defineFeature(
    z.strictObject({ name: z.string(), port: z.string() }),
    ({ name, port }) => {
      expands++
      return entity(name, derive('copies', ref(port)))
    },
    {
      sourcePath(_path, _part, value) {
        if ((value as { name: string }).name === 'B') throw new Error('stale projector')
        return ['port']
      },
    },
  )
  const features = library({ station: build })
  const input = {
    version: 1,
    compose: ['A', 'B', 'C'].map((name) => features.use('station', { name, port: 'missing' + name })),
  }
  const text = stringify(input)
  const result = reviewer({ features }).validate({ name: 'supply.yaml', format: 'yaml', text })
  if (result.ok) assert.fail()
  assert.equal(expands, 3)
  const { locations } = result
  assert.equal(locations.length, 3)
  assert.deepEqual(
    locations.map((l) => l.source),
    [
      ['compose', 0, 'options', 'port'],
      ['compose', 1, 'options'],
      ['compose', 2, 'options', 'port'],
    ],
  )
  assert.deepEqual(
    locations.map((l) => l.projectionError?.code),
    [undefined, 'source.invalidProjection', undefined],
  )
  assert.deepEqual(
    locations.map((l) => l.reference?.examples[0].entity),
    ['A', 'B', 'C'],
  )
  assert.deepEqual(
    locations.filter((_, i) => i !== 1).map((l) => text.slice(l.start.offset, l.end.offset)),
    ['missingA', 'missingC'],
  )
})
