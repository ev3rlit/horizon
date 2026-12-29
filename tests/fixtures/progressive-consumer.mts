import { z } from 'zod'
import { partial, collection as c } from 'everlight-engine/operation'
import {
  advance,
  assembly,
  bindFold,
  compileProgressive,
  ids,
  progressive,
} from 'everlight-engine/progressive'
import { ok, type Result } from 'everlight-engine/result'
import { bindModelParts, modelParts } from 'everlight-engine/modeling'
import { bindUIProposals, uiProposals } from 'everlight-engine/ui/authoring'

function read<T>(result: Result<T>) {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}
const schema = z.strictObject({ id: z.string(), amount: z.number() })
type Order = z.infer<typeof schema>
const orders = Array.from({ length: 7 }, (_, i) => ({ id: 'order-' + (i + 1), amount: i + 1 }))
const build = partial(progressive<Order>, assembly({ delivery: orders }))
const saved = JSON.stringify(build(c.chunk(ids, 3)))
const plan = read(compileProgressive(JSON.parse(saved), { id: 'total', schema }))
const balance = bindFold<Order, number>(10, (value, items) =>
  ok(items.reduce((n, item) => n + item.amount, value)),
)
const run = read(plan.open(balance))
const receipts: number[] = []
for await (const result of advance(run)) {
  read(result)
  receipts.push(balance.read().value)
}
if (receipts.join() !== '16,31,38' || run.read().state !== 'done') throw Error('fold')
if (
  !modelParts.schema ||
  typeof bindModelParts !== 'function' ||
  typeof bindUIProposals !== 'function' ||
  uiProposals.maxBatch !== 1
)
  throw Error('exports')
console.log(JSON.stringify({ receipts, groups: plan.explain().groups.length }))
run.dispose()
