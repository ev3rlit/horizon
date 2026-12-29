/** One external author action. Never wait for a viewer before accepting the next edit. */
import { readFile } from 'node:fs/promises'
import type { ModelAssembly, ModelGroupPart } from 'everlight-engine/modeling'
import type { Section } from 'everlight-engine/progressive'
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
  edits?: Record<string, (source: ProjectSource) => unknown>
  composition?: {
    assembly: ModelAssembly
    sections: readonly Section<ModelGroupPart>[]
    partition: 'sections' | 'each'
  }
  open(stage: K): unknown
  extend(source: ProjectSource, stage: K): unknown
}

export async function author<K extends string>(design: Design<K>) {
  const {
    positionals: [file, action, number, ...extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: { more: { type: 'boolean' }, transport: { type: 'string' } },
  })
  const changeField = Object.hasOwn(design.adjustments, action)
  const composition = design.composition
  const groups =
    composition?.sections.flatMap((row) =>
      'items' in row ? row.items.map((item) => ({ section: row.id, item })) : [],
    ) ?? []
  const controls = ['end', 'pause', 'resume', 'next', 'cut', 'stop']
  const names = [
    ...(composition ? [...controls, 'send', 'pending', ...groups.map(({ item }) => '+' + item.id)] : []),
    ...design.stages,
    ...Object.keys(design.adjustments),
    ...Object.keys(design.edits ?? {}),
    'undo',
    'redo',
    'status',
    'export',
  ]
  if (
    !file ||
    !names.includes(action) ||
    extra.length ||
    (number !== undefined && !changeField && action !== 'send')
  )
    throw Error('author.mts SESSION ' + names.join('|') + ' [mm] [--transport ws]')
  if (values.more && !action.startsWith('+')) throw Error('Use --more with +group')
  const connection = await connectLive(file, values.transport)
  try {
    const { targets } = (await connection.call('live.list')) as LiveParams
    const target = targets.find(
      (item: LiveParams) => item.target.kind === 'model' && item.target.id === design.id,
    )?.target
    if (!target) throw Error('live.target')
    const observe = async () => (await connection.call('live.observe', { target })) as LiveParams
    let state = await observe()
    async function progress(command: LiveParams) {
      const changeId = { writer: state.writer, sequence: state.nextSequence }
      const start = command.kind === 'start'
      if (!start && !state.progress) throw Error('progressive.closed')
      const request = {
        ...command,
        run: start ? changeId.sequence : state.progress.run,
        expectedVersion: start ? 0 : state.progress.version,
      }
      process.stderr.write(JSON.stringify({ target, receipt: changeId }) + '\n')
      const result = (await connection.call('live.apply', {
        target,
        baseRevision: state.revision,
        changeId,
        progress: request,
      })) as LiveParams
      if (result.status !== 'applied') throw Error(JSON.stringify(result))
      state = await observe()
      return result.progress
    }
    const input = action.startsWith('+') || design.stages.includes(action as K) || action === 'send'
    if (composition && (input || action === 'pending' || controls.includes(action))) {
      const { assembly, partition } = composition
      const active = state.progress && !['done', 'stopped'].includes(state.progress.state)
      if (action === 'pending') {
        if (!active) throw Error('progressive.closed')
        console.log(
          JSON.stringify(
            await connection.call('live.query', {
              target,
              query: { progress: { run: state.progress.run } },
            }),
          ),
        )
        return
      }
      let command: LiveParams
      if (action === 'send') {
        if (!number) throw Error('send COMMAND.json')
        command = JSON.parse(await readFile(number, 'utf8'))
      } else if (action.startsWith('+')) {
        const next = groups[(state.groups?.length ?? 0) + (state.progress?.pendingCount ?? 0)]
        if (!next || '+' + next.item.id !== action) throw Error('live.order')
        if (values.more && partition !== 'sections')
          throw Error('Use the stage author for an open section')
        command = {
          kind: 'append',
          section: next.section,
          items: [next.item],
          ...(values.more ? { more: true } : {}),
        }
      } else if (controls.includes(action)) {
        command = { kind: action }
      } else {
        const index = composition.sections.findIndex((row) => row.id === action)
        const previous = new Set(state.groups?.map(({ id }: { id: string }) => id))
        const items = composition.sections
          .slice(0, index + 1)
          .flatMap((row) => ('items' in row ? row.items.filter((item) => !previous.has(item.id)) : []))
        if (!items.length) throw Error('live.noChange')
        command = { kind: 'append', section: action, items }
      }
      if (!active && command.kind === 'append') {
        await progress({
          kind: 'start',
          binding: 'modelParts',
          partition,
          input: 'open',
          sections: [],
          ...(state.revision === null
            ? { assembly }
            : { alias: assembly.alias, firstSectionSize: assembly.firstSectionSize }),
        })
      }
      const report = await progress(command)
      console.log(
        JSON.stringify({
          revision: state.revision,
          groups: state.groups?.length,
          placements: state.placements,
          values: state.values,
          views: state.views,
          progress: report ?? state.progress,
        }),
      )
      return
    }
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
      } else if (baseRevision === null) {
        if (!design.stages.includes(action as K)) throw Error('live.closed')
        edit = { open: design.open(action as K) }
      } else {
        const { entry, files, revision } = (await connection.call('live.query', {
          target,
          source: true,
        })) as LiveParams
        if (revision !== baseRevision) throw Error('live.stale')
        const source = readModelProjectSync({ entry, files })
        if (!source.ok) throw new EngineFault(source.error)
        const change = design.edits?.[action]
        edit = { source: change ? change(source.value) : design.extend(source.value, action as K) }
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
        progress: result.progress,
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
