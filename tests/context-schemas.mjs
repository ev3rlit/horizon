import { inventoryDocument as doc } from '../examples/reactive-context/workbench.ts'
import { binding } from '../examples/reactive-context/declaration.ts'
import { openContextTools } from '../packages/engine/src/context-tools/index.ts'
import { set } from '../packages/engine/src/context/index.ts'

export function contextExamples(accept, reject) {
  const workbench = openContextTools(doc)
  const request = {
    action: 'override',
    scope: 'previewJa',
    key: 'locale.language',
    base: 1,
    value: 'en-US',
  }
  const report = workbench.run(request)
  const profile = {
    kind: 'everlight.contextProfile',
    version: 1,
    values: { 'locale.language': 'ja-JP', 'ui.textScale': 1.25 },
  }
  const sheet = workbench.run({ action: 'export', locale: 'en-US' }).sheet
  const replication = {
    entity: 'Rules',
    event: 'configure',
    fields: [{ key: 'game.difficulty', component: 'difficulty' }],
  }
  const schedule = [{ tick: 1_000_000, changes: [set('game.difficulty', 2)] }]
  for (const [name, input, label, mutate] of [
    [
      'context',
      doc,
      'wrong document version',
      (d) => {
        d.version = 8
      },
    ],
    [
      'contextProgram',
      doc.program,
      'non-portable node in a nested expression',
      (d) => {
        d.derived.at(-1).value.cases.keyboard = { run: 'code' }
      },
    ],
    [
      'contextProfile',
      profile,
      'embedded host credentials',
      (d) => {
        d.authority = 'server'
      },
    ],
    [
      'contextRequest',
      request,
      'missing optimistic revision',
      (d) => {
        delete d.base
      },
    ],
    [
      'contextReport',
      report,
      'non-identifier provider',
      (d) => {
        d.node.provider = 5
      },
    ],
    [
      'translationCatalog',
      doc.catalog,
      'unknown translation status',
      (d) => {
        d.entries[0].translations['en-US'].status = 'maybe'
      },
    ],
    [
      'translations',
      sheet,
      'missing original revision',
      (d) => {
        delete d.rows[0].sourceRevision
      },
    ],
    [
      'screenBindings',
      binding,
      'missing direction',
      (d) => {
        delete d.direction
      },
    ],
    [
      'contextReplication',
      replication,
      'unqualified component name required',
      (d) => {
        d.fields[0].component = 'invalid.name'
      },
    ],
    [
      'contextSchedule',
      schedule,
      'fractional tick',
      (d) => {
        d[0].tick = 0.5
      },
    ],
  ]) {
    accept(name, input, 'reactive contexts')
    reject(name, input, label, mutate)
  }
  workbench.dispose()
}
