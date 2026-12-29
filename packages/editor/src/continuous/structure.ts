/** One compiled recipe, with independent pending work and immutable geometry per view. */
import { compileProgressive, progressive, type Binding } from 'everlight-engine/progressive'
import { err, issue, ok, type Result } from 'everlight-engine/result'
import { z } from 'zod'
import { centers, type Block, type Wing } from './geometry'

const wings = ['east', 'west'] as const
const schema = z.strictObject({
  id: z.enum(wings),
  argument: z.enum(['common', ...wings]),
  width: z.int().positive().lt(8000),
  definition: z.string().min(1),
})
type Call = z.infer<typeof schema>
type Input = Readonly<Record<Wing, number> & { common?: number; definition?: string }>
type Output = Readonly<{ dependency: Call; blocks: readonly Block[] }>
type Snapshot = Readonly<{ revision: number; calls: readonly Output[]; blocks: readonly Block[] }>
type ResultBlocks = readonly Block[] | undefined

function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}

const plan = unwrap(
  compileProgressive(progressive<Call>([]), {
    id: 'facility.frame',
    schema,
    reads: ['definition', 'argument', 'width'],
    writes: ['blocks'],
    maxBatch: 2,
  }),
)

const definition = 'facility/frame@1'
const frame = Object.freeze({ span: 8, rise: 3, lintel: 1, depth: 0.8 })
export function resolveFrame(reference: string) {
  return reference === definition ? frame : undefined
}

// Derive the side rails from their inside and outside planes. The independent
// contact host uses doorBlocks and is compared against these bounds in T07.
function evaluate(dependency: Call, shape: typeof frame): Output {
  const { id: wing, width } = dependency
  const gap = width / 2000,
    edge = shape.span / 2
  function box(part: Block['part'], left: number, right: number, bottom: number, top: number): Block {
    const center: Block['center'] = [centers[wing] + (left + right) / 2, (bottom + top) / 2, 0]
    const size: Block['size'] = [right - left, top - bottom, shape.depth]
    return Object.freeze({
      id: wing + '.' + part,
      wing,
      part,
      center: Object.freeze(center),
      size: Object.freeze(size),
    })
  }
  const blocks = Object.freeze([
    box('left', -edge, -gap, 0, shape.rise),
    box('right', gap, edge, 0, shape.rise),
    box('top', -edge, edge, shape.rise, shape.rise + shape.lintel),
  ])
  return Object.freeze({ dependency, blocks })
}

function same(a: Call, b: Call) {
  return (
    a.id === b.id && a.width === b.width && a.definition === b.definition && a.argument === b.argument
  )
}

/** A reference identifies an immutable version. Missing references never replace a good frame. */
export function openStructure(
  load: (
    reference: string,
  ) => ReturnType<typeof resolveFrame> | Promise<ReturnType<typeof resolveFrame>> = resolveFrame,
) {
  let current: Snapshot = Object.freeze({
    revision: 0,
    calls: Object.freeze([]),
    blocks: Object.freeze([]),
  })
  let pending: { calls: Call[]; cancel(): void; result: Promise<ResultBlocks> } | undefined
  let closed = false
  function resolve(input: Input): ResultBlocks | Promise<ResultBlocks> {
    if (closed) throw Error('closed')
    const calls: Call[] = wings.map((id) => ({
      id,
      argument: input.common === input[id] ? 'common' : id,
      width: input[id],
      definition: input.definition ?? definition,
    }))
    if (pending && pending.calls.every((c, i) => same(c, calls[i]))) return pending.result
    pending?.cancel()
    pending = undefined
    const dirty = calls.filter((c, i) => !current.calls[i] || !same(current.calls[i].dependency, c))
    if (!dirty.length) return current.blocks
    const binding: Binding<Call, Snapshot, Snapshot> = {
      domain: 'facility.frame',
      read: () => current,
      async prepare(base, batch) {
        const reference = batch.initial[0].item.definition
        // Register the run before the host resolver can replace or close it.
        const shape = await Promise.resolve().then(() =>
          pending?.cancel === cancel ? load(reference) : undefined,
        )
        if (!shape) return err(issue('structure.unresolvedReference', { context: { reference } }))
        const outputs = [...base.calls]
        for (const { item } of batch.initial) outputs[wings.indexOf(item.id)] = evaluate(item, shape)
        return ok(
          Object.freeze({
            revision: base.revision + 1,
            calls: Object.freeze(outputs),
            blocks: Object.freeze(outputs.flatMap((call) => call.blocks)),
          }),
        )
      },
      commit(candidate) {
        current = candidate
        return ok({
          kind: 'committed',
          revision: current.revision,
          historyAdded: 0,
          changed: dirty.map((c) => c.id),
        })
      },
      discard() {
        // Unpublished immutable arrays have no external handles.
      },
    }
    const run = unwrap(plan.open(binding, { input: 'open' }))
    const cancel = () => run.dispose()
    const result = run
      .send({ kind: 'append', section: 'openings', items: dirty })
      .then((report) => {
        if (pending?.cancel !== cancel) return undefined
        pending = undefined
        unwrap(report)
        return current.blocks
      })
      .finally(cancel)
    pending = { calls, result, cancel }
    return result
  }
  return {
    resolve,
    read: () => current,
    close() {
      closed = true
      pending?.cancel()
      pending = undefined
    },
  }
}
