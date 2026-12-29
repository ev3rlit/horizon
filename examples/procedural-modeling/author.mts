/** One external author action. Never wait for a viewer before accepting the next edit. */
import { parseArgs } from 'node:util'
import { connectLive } from '../../scripts/live/client.mjs'
import { readModelProjectSync, type ProjectSource } from 'everlight-engine/authoring'
import type { LiveParams } from 'everlight-engine/live'
import { EngineFault } from 'everlight-engine/result'

type Design<K extends string> = {
  id: string
  stages: readonly K[]
  adjustments: Record<
    string,
    (amount: number | undefined, current: Record<string, number>) => Record<string, number>
  >
  open(stage: K): unknown
  extend(source: ProjectSource, stage: K): unknown
}

export async function author<K extends string>(design: Design<K>) {
  const {
    positionals: [file, action, number, ...extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: { transport: { type: 'string' } },
  })
  const changeField = Object.hasOwn(design.adjustments, action)
  const names = [
    ...design.stages,
    ...Object.keys(design.adjustments),
    'undo',
    'redo',
    'status',
    'export',
  ]
  if (!file || !names.includes(action) || extra.length || (number !== undefined && !changeField))
    throw Error('author.mts SESSION ' + names.join('|') + ' [mm] [--transport ws]')
  const connection = await connectLive(file, values.transport)
  try {
    const { targets } = (await connection.call('live.list')) as LiveParams
    const target = targets.find(
      (item: LiveParams) => item.target.kind === 'model' && item.target.id === design.id,
    )?.target
    if (!target) throw Error('live.target')
    const observe = async () => (await connection.call('live.observe', { target })) as LiveParams
    const state = await observe()
    const { revision: baseRevision, writer, nextSequence: sequence } = state
    let output: string | undefined
    if (action !== 'status') {
      const changeId = { writer, sequence }
      let edit: LiveParams
      if (action === 'export') edit = { slot: design.id, format: 'model.package', expected: null }
      else if (action === 'undo' || action === 'redo') edit = { history: action }
      else if (changeField) {
        const amount = number === undefined ? undefined : Number(number)
        if (!state.values || (amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0)))
          throw Error('live.length')
        edit = { values: design.adjustments[action](amount, state.values) }
      } else if (baseRevision === null) edit = { open: design.open(action as K) }
      else {
        const { entry, files, revision } = (await connection.call('live.query', {
          target,
          source: true,
        })) as LiveParams
        if (revision !== baseRevision) throw Error('live.stale')
        const source = readModelProjectSync({ entry, files })
        if (!source.ok) throw new EngineFault(source.error)
        edit = { source: design.extend(source.value, action as K) }
      }
      // Report the stable identity first. Never reapply an uncertain relative edit.
      process.stderr.write(JSON.stringify({ target, receipt: changeId }) + '\n')
      const receipt = (await connection.call(action === 'export' ? 'live.export' : 'live.apply', {
        target,
        changeId,
        baseRevision,
        ...edit,
      })) as LiveParams
      if (receipt.status !== 'applied') {
        console.log(JSON.stringify(receipt))
        process.exitCode = 1
        return
      }
      output = receipt.file
    }
    const result = await observe()
    console.log(
      JSON.stringify({
        revision: result.revision,
        groups: result.groups?.length,
        placements: result.placements,
        output,
        length: result.values?.bedLength,
        values: result.values,
        observed: result.observed,
        views: result.views,
      }),
    )
  } finally {
    connection.close()
  }
}

export function millimetres(n?: number) {
  if (n === undefined) throw Error('live.length')
  return n
}
