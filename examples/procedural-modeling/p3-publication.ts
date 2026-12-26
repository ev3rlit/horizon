// CPU inputs for the asynchronous host. Window presentation and device preparation are explicit fixtures.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localEnvironment } from '../../packages/cli/src/node.js'
import { compileExecution } from '../../packages/engine/src/execution/index.js'
import {
  compileContexts,
  set,
  transitions,
  type ResourceLease,
} from '../../packages/engine/src/context/index.js'
import {
  openModelSource,
  editModelSource,
  materializeModel,
  type ModelArtifact,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault, issue, ok } from '../../packages/engine/src/result.js'
import { modelWorld } from '../../packages/rendering/src/scene/model'
import { createScenePack, type SceneSink } from '../../packages/rendering/src/scene/pack'
import { armorSource } from './armor.js'
import { read } from './p3-assets.js'

async function fileConflict(original: string, replacement: string) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-panel-'))
  try {
    const host = localEnvironment(dir),
      writer = host.documents!,
      file = 'armor.json'
    await writer.commit(file, null, original)
    const expected = writer.revision(await host.read(file))
    await writer.check(file, expected, replacement)
    const external = JSON.stringify(armorSource('edited', 7))
    await writer.commit(file, expected, external)
    try {
      await writer.commit(file, expected, replacement)
      throw new Error('The external edit was lost')
    } catch (error) {
      if (!(error instanceof EngineFault) || error.data.code !== 'revision.conflict') throw error
      const current = await host.read(file)
      if (current !== external || writer.revision(current) !== error.data.context.current)
        throw Error('Unexpected file after conflict')
      return error.data
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const timeline = read(
  compileExecution(
    {
      version: 1,
      sources: { edit: { clock: 'author', contract: 'model.edit' } },
      maps: {},
      root: {
        kind: 'group',
        id: 'model',
        pause: 'inherit',
        inputs: { edit: { port: 'edit' } },
        outputs: {},
        children: [
          {
            kind: 'unit',
            id: 'evaluate',
            work: 'apply',
            clock: 'author',
            when: { kind: 'change', from: { port: 'edit' } },
            reads: {},
          },
        ],
      },
    },
    {
      contracts: { 'model.edit': 'value' },
      work: { apply: { executor: 'cpu', inputs: {}, outputs: {}, writes: ['source'], effects: [] } },
    },
  ),
)
export const publicationInputs = ['reverse', 'invalid', 'device', 'file', 'reopen'] as const
type Case = (typeof publicationInputs)[number]

/** Prepare two independent jobs from the same base; replay rows 5–9 without a browser. */
export async function publicationTrace(name: Case) {
  const source = armorSource()
  const base = read(openModelSource(source))
  const scope = { id: 'A/' + source.id, generation: 1 }
  const dropped: number[] = [],
    released: string[] = [],
    published: number[] = []
  const versions = {
    draft: 7,
    evaluation: 7,
    view: 7,
    file: 'f7',
    revision: 0,
    generation: scope.generation,
  }
  const live = compileContexts({
    version: 1,
    inputs: [{ id: 'panel', type: 'string', default: 'r7' }],
  }).create()
  const editor = live.open({ id: 'editor' }),
    preview = live.open({ id: 'preview', parent: editor.id })
  const resources = new Map([['r7', read(materializeModel(base.parts, 0))]])
  const views = transitions(live, [{ key: 'panel' }], {
    async load(_, id): Promise<ResourceLease<ModelArtifact>> {
      if (name === 'device' && id === 'r9') throw new EngineFault(issue('fixture.gpuPrepare'))
      const value = resources.get(id)!
      return {
        value,
        release() {
          released.push(id)
          resources.delete(id)
        },
      }
    },
  })
  read(await views.mount(editor.id))
  read(await views.mount(preview.id))
  const frame = views.retain(preview.id, 'panel')
  const pack = createScenePack()
  const writes: { request: number; revision: number; target: string; offset: number; bytes: number }[] =
    []
  function scene(request: number) {
    const artifact = views.resource(editor.id, 'panel')
    const world = modelWorld(artifact)
    const sink: SceneSink = {
      generation: () => 1,
      writeBuffer(target, offset, data, later) {
        writes.push({ request, revision: world.revision, target, offset, bytes: data.byteLength })
        later?.()
      },
      writeTexture(target, _, data, later) {
        writes.push({ request, revision: world.revision, target, offset: 0, bytes: data.byteLength })
        later?.()
      },
    }
    pack.sync(world, preview, request)
    pack.flush(sink)
  }
  scene(7)
  let diagnostic: string | undefined
  let conflict: Awaited<ReturnType<typeof fileConflict>> | undefined
  let evaluated = base
  let latest = 7
  function submit(width: number) {
    const request = ++latest
    versions.draft = request
    const result = editModelSource(base, {
      document: source.id,
      call: 'plate',
      field: 'width',
      value: width,
      revision: base.plan.revision,
    })
    const pending = timeline.open({
      scope,
      sources: { edit: { scope, source: ['edit'] } },
      initial: {},
      authorize: () => ok({ source: scope.id }),
      prepare: () => ({ status: 'pending' }),
      commit() {
        if (
          request !== latest ||
          versions.generation !== scope.generation ||
          base.plan.revision !== versions.revision
        )
          return { status: 'failed', retry: false, error: issue('model.stale') }
        if (!result.ok) {
          diagnostic = result.error.code
          return { status: 'failed', retry: false, error: result.error }
        }
        evaluated = result.value
        versions.revision = result.value.plan.revision
        versions.evaluation = request
        published.push(request)
        return { status: 'committed', warnings: [] }
      },
      discard() {
        dropped.push(request)
      },
    })
    const job = read(pending)
    const stamp = { scope, source: ['edit'], clock: 'author', revision: request, at: request }
    const ticket = read(
      job.advance({ scope, seq: 1, clock: 'author', through: request, cuts: {}, inputs: [stamp] }),
    ).pending[0]
    const done = { ticket, result: { status: 'ready' as const, outputs: [] } }
    return {
      stamp,
      ticket,
      dispose: () => job.dispose(),
      finish: async () => {
        const notice = job.complete(done)
        if (!notice.ok) return notice.error.code
        const receipt = notice.value.notices[0].receipt
        if (receipt.status === 'failed') return receipt.error.code
        if (!result.ok) throw Error('invalid candidate committed')
        const id = 'r' + request
        resources.set(id, read(materializeModel(result.value.parts, versions.revision)))
        const swapped = await views.apply(editor.id, [set('panel', id)])
        if (!swapped.ok) {
          resources.delete(id)
          diagnostic = swapped.error.cause?.code ?? swapped.error.code
          return diagnostic
        }
        scene(request)
        versions.view = request
        return 'ready'
      },
    }
  }
  const old = submit(9)
  const next = name === 'reopen' ? undefined : submit(name === 'invalid' ? -1 : 8)
  let beforeReopen
  try {
    if (next) {
      await next.finish()
      if (name === 'file') {
        conflict = await fileConflict(JSON.stringify(source), JSON.stringify(evaluated.plan.source))
        versions.file = 'fx'
        diagnostic = conflict.code
      }
    } else {
      old.dispose()
      versions.draft = 7
      beforeReopen = { ...versions }
      live.dispose()
      const reopened = read(openModelSource(source))
      Object.assign(versions, {
        generation: 2,
        draft: 0,
        evaluation: 0,
        view: 0,
        revision: reopened.plan.revision,
      })
    }
    const late = await old.finish()
    const duplicate = await old.finish()
    const held = frame.value.revision
    return {
      name,
      versions,
      submitted: [old, ...(next ? [next] : [])].map(({ stamp, ticket }) => ({ stamp, ticket })),
      diagnostic,
      conflict,
      late,
      duplicate,
      published,
      dropped,
      released,
      held,
      beforeReopen,
      releasedBeforeFinalReader: [...released],
      writes,
    }
  } finally {
    old.dispose()
    next?.dispose()
    frame.release()
    frame.release()
    live.dispose()
  }
}
if (import.meta.main)
  for (const name of publicationInputs) console.log(JSON.stringify(await publicationTrace(name)))
