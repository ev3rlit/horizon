import assert from 'node:assert/strict'
import test from 'node:test'
import { createMaterialGraph } from '@everlight/rendering/material'
import { defineWorld } from '../../engine/src/world'
import { Editor } from '../src/model/editor'
import { emptyNotes, openPackage, savePackage } from '../src/model/package'
import { defineWorkspace } from '../src/model/workspace'
import { config, deskFor, defaultLibrary, type MaterialDesk } from '../src/material-desk'
import { createMaterialLibrary, registerMaterialLibrary } from '../src/material-library'
import { createMaterialSession } from '../src/material-session'
import { materialTool, createMaterialPreviewTool } from '../../../examples/rendering/materials/tool'
import {
  catalogEntries,
  catalogVariants,
  openCatalogEntry,
} from '../../../examples/rendering/materials/catalog'
import {
  prepareSurface,
  replaySurfaces,
  saveSurface,
  openSurface,
  type SurfaceAssignments,
} from '../src/walk/assignment'
import type { Target } from '../../../examples/rendering/materials/courtyard/yard'
import type { Pixels } from '../../../examples/rendering/materials/courtyard/render'
import { coatSize } from '../../../examples/rendering/materials/courtyard/surfaces'
import world from '../../../examples/studio/worlds/01-boreal.json'
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json'

const editor = (
  desk: ReturnType<typeof openPackage> = { workspace: defineWorkspace(initial), notes: emptyNotes() },
) => new Editor(desk.workspace, defineWorld(world), async () => {}, undefined, desk.notes)
const oak = 'catalog.ph.black_oak_veneer@1'
const wall = 'catalog.ph.concrete_wall_005@1'
const glass = 'catalog.x.pane@1'
const brass = 'catalog.x.brass@1'
const measured = 'catalog.ph.byzantine_stone_wall@1'
function missingScale(){
  const source=openCatalogEntry(measured)
  return {...source,catalog:{...source.catalog!,extentM:null}}
}

test('Project provider indexes all 903 summaries without opening definitions or losing Korean aliases', () => {
  const calls: string[] = []
  const library = createMaterialLibrary({
    entries: catalogEntries,
    variants: catalogVariants,
    open: (use, variant) => {
      calls.push(use)
      return openCatalogEntry(use, variant)
    },
  })
  const project = editor()
  registerMaterialLibrary(project, library)
  const desk = deskFor(project)
  try {
    assert.equal(desk.library, library)
    assert.equal(library.search('').length, 903)
    assert.equal(library.search('Poly Haven').length, 878)
    assert.equal(library.search('추가 재료').length, 25)
    for (const [q, expected] of [
      ['검은 오크 surface', oak],
      ['황동', brass],
      ['pane', glass],
      ['CONCRETE_WALL_005', wall],
      ['byzantine_stone_wall', measured],
    ])
      assert.equal(library.search(q)[0]?.use, expected)
    assert.deepEqual(calls, [])
    assert.ok(desk.openCatalog(oak), desk.message)
    assert.deepEqual(calls, [oak])
    assert.equal(desk.state.calls.length, 1)
    assert.ok(desk.state.definitions.length > 1)
    assert.deepEqual(desk.extentM, [1, 1])
  } finally {
    project.instances.dispose()
  }
})

function sample(desk: MaterialDesk) {
  const { out } = desk.state
  assert.ok(out && desk.extentM)
  const result = desk.graph.inspect(out.ref, out.port, { width: 16, height: 16, extentM: desk.extentM })
  assert.ok(result.ok, JSON.stringify(result.ok ? null : result.error))
  return result.value.planes
}
test('One editable placement expands at real dimensions, never mutates the provider and reopens offline', () => {
  const project = editor()
  const desk = deskFor(project)
  try {
    const original = openCatalogEntry(oak)
    assert.ok(desk.load(createMaterialGraph(config).save()))
    assert.ok(desk.addCatalog(oak, [-91, 120]), desk.message)
    const snapshot = desk.state
    assert.equal(snapshot.out?.ref, 'material')
    assert.deepEqual(desk.layout.xy.material, [-91, 120])
    const before = sample(desk)
    assert.ok(desk.apply({ op: 'inline', as: 'material' }))
    assert.ok(desk.state.calls.length > 1)
    assert.deepEqual(sample(desk), before)
    assert.deepEqual(desk.state.catalog, original.catalog)
    assert.ok(desk.undo())
    assert.equal(desk.state.digest, snapshot.digest)
    assert.ok(desk.set('material', 'seed', 73), desk.message)
    assert.notDeepEqual(sample(desk), before)
    desk.saveAsset('나무/오크 변형')
    assert.deepEqual(openCatalogEntry(oak), original)
    const reopened = editor(openPackage(JSON.parse(JSON.stringify(savePackage(project)))))
    registerMaterialLibrary(
      reopened,
      createMaterialLibrary({
        entries: [],
        variants: () => [],
        open: () => {
          throw Error('offline')
        },
      }),
    )
    try {
      const saved = deskFor(reopened)
      assert.equal(saved.library.entries.length, 0)
      assert.equal(saved.state.digest, desk.state.digest)
      assert.deepEqual(saved.layout.xy, desk.layout.xy)
      assert.deepEqual(sample(saved), sample(desk))
    } finally {
      reopened.instances.dispose()
    }
  } finally {
    project.instances.dispose()
  }
})

test('Catalog functions compose in one transaction, reuse definitions and guard a stale port proposal', () => {
  const project = editor()
  const desk = deskFor(project)
  try {
    assert.ok(desk.openCatalog(wall))
    const before = desk.state
    assert.ok(desk.addCatalog(oak, [-123, 51]), desk.message)
    assert.deepEqual(desk.state.out, before.out)
    const count = desk.state.definitions.length
    assert.ok(desk.addCatalog(oak), desk.message)
    assert.equal(desk.state.definitions.length, count)
    assert.ok(desk.undo())
    assert.ok(desk.undo())
    assert.equal(desk.state.digest, before.digest)
    assert.deepEqual(desk.selected, ['material'])
    assert.ok(desk.add('wet@1'), desk.message)
    const prior = desk.state
    const { commands, as } = desk.catalogCommands(brass, 'handle', { as: 'wet', input: 'from' })
    const proposal = desk.graph.propose(commands, prior.digest)
    assert.ok(proposal.ok)
    assert.equal(proposal.value.valid, true, JSON.stringify(proposal.value.issues))
    assert.equal(desk.state, prior)
    assert.ok(desk.apply(commands, prior.digest), desk.message)
    assert.equal(desk.apply(commands, prior.digest), false)
    assert.equal(desk.state.digest, proposal.value.digest)
    assert.deepEqual(desk.state.calls.find((c) => c.options.as === 'wet')?.options.from, {
      ref: as,
      port: 'value',
    })
    assert.ok(desk.undo())
    assert.equal(desk.state.digest, prior.digest)
  } finally {
    project.instances.dispose()
  }
})

test('Missing references, substituted providers and unknown extents do not publish a false preview', () => {
  const project = editor()
  registerMaterialLibrary(
    project,
    createMaterialLibrary({
      entries: catalogEntries.map(entry=>entry.use===measured?{...entry,extentM:null}:entry),
      variants: catalogVariants,
      open(use) {
        if(use===measured) return missingScale()
        const file = openCatalogEntry(use)
        if (use === oak) return { ...file, definitions: [] }
        if (use === glass) return openCatalogEntry(brass)
        return file
      },
    }),
  )
  const desk = deskFor(project)
  try {
    const initial = desk.state
    for (const use of [oak, glass, 'missing@3']) {
      assert.equal(desk.openCatalog(use), false)
      assert.equal(desk.state, initial)
      assert.ok(desk.message.includes(use))
    }
    assert.equal(desk.addCatalog(measured), false)
    assert.equal(desk.state, initial)
    assert.ok(desk.openCatalog(measured), desk.message)
    assert.equal(desk.extentM, null)
    assert.equal(desk.busy, false)
    assert.match(desk.previewError, /치수/)
    assert.ok(desk.undo())
    assert.equal(desk.state.digest, initial.digest)
  } finally {
    project.instances.dispose()
  }
})

test('Graph worker and editing session agree with the exact file, variant and physical CPU grid', async () => {
  const session = createMaterialSession(materialTool, 16)
  try {
    for (const use of [wall, oak, brass, glass]) {
      const file = defaultLibrary.resolve(use, defaultLibrary.variants(use).at(-1))
      const graph = createMaterialGraph({ ...config, source: file })
      const { finish, digest, out, catalog } = graph.read()
      assert.ok(catalog?.extentM && out)
      const req = {
        action: 'bake',
        source: file,
        finish,
        call: [],
        resolution: 16,
        expectedDigest: digest,
        extentM: catalog.extentM,
      } as const
      const result = await createMaterialPreviewTool()(req)
      assert.ok(result.ok, JSON.stringify(result.ok ? null : result.error))
      const expected = graph.inspect(out.ref, out.port, {
        width: 16,
        height: 16,
        extentM: catalog.extentM,
      })
      assert.ok(expected.ok)
      assert.equal(result.value.digest, digest)
      assert.deepEqual(
        result.value.planes?.map((p) => Float32Array.from(p)),
        expected.value.planes,
      )
      await session.importFile({ name: 'sample.material.json', text: async () => JSON.stringify(file) })
      assert.equal(session.read().current?.digest, digest, JSON.stringify(session.read().error))
      assert.equal(
        (session.read().current?.source as typeof file).catalog?.variant,
        file.catalog?.variant,
      )
      await session.edit('seed', '43')
      assert.ok(session.read().current && !session.read().error, JSON.stringify(session.read().error))
      assert.notEqual(session.read().current?.digest, digest)
      await session.undo()
      assert.equal(session.read().current?.digest, digest)
    }
  } finally {
    session.dispose()
  }
})

test('Portable publication reopens without a catalog while stale dependencies and unmeasured drafts are rejected', () => {
  const project = editor()
  const desk = deskFor(project)
  try {
    assert.ok(desk.openCatalog(brass, 'handle'), desk.message)
    assert.ok(desk.set('material', 'seed', 132))
    const before = sample(desk)
    const packageFile = desk.portable()
    assert.ok(desk.openCatalog(oak), desk.message)
    const initial = desk.state
    const changed = structuredClone(packageFile)
    Object.assign(changed.host[0], { revision: 'new' })
    assert.equal(desk.load(changed), false)
    assert.equal(desk.state, initial)
    assert.ok(desk.load(JSON.parse(JSON.stringify(packageFile))), desk.message)
    assert.equal(desk.state.catalog?.variant, 'handle')
    assert.deepEqual(sample(desk), before)
    assert.ok(desk.openCatalog(measured))
    assert.deepEqual(desk.extentM,[2,2])
    assert.ok(desk.portable())
  } finally {
    project.instances.dispose()
  }
})

test('The selected stamped base receives the worker tile once, retaining its graph and native scale on return', async (t) => {
  const targets: Target[] = [
    { index: 0, part: 'handle', layers: [] },
    { index: 1, part: 'handle', layers: [] },
    { index: 2, part: 'lampGuard', layers: [] },
  ]
  const actual = new Map<number, Pixels>()
  const yard = {
    targets,
    assemblyRevision: 'scene100',
    place(target: Target, pixels?: Pixels) {
      assert.equal(targets[target.index], target)
      if (pixels) actual.set(target.index, pixels)
    },
  }
  const saved: SurfaceAssignments = new Map()
  const request = (target: Target, use: string, variant?: string) =>
    prepareSurface(yard, saved, target, openCatalogEntry(use, variant), {}, [])
  assert.throws(() => request({ ...targets[1] }, brass), /Stale/)
  assert.throws(() => request(targets[1], glass), /boundary/)
  assert.throws(() => prepareSurface(yard,saved,targets[1],missingScale(),{},[]), /치수/)
  const handle = request(targets[1], brass, 'handle')
  const lamp = request(targets[2], 'rusty_metal_03')
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'self')
  type Result = Pixels & { digest: string; error?: string }
  const responses: Result[] = []
  const host = {
    onmessage: undefined as unknown as (event: { data: typeof handle.request }) => void,
    postMessage: (data: Result) => responses.push(data),
  }
  Object.defineProperty(globalThis, 'self', { configurable: true, value: host })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'self', previous)
    else Reflect.deleteProperty(globalThis, 'self')
  })
  await import('../src/walk/bake.worker')
  host.onmessage({ data: { ...handle.request, digest: 'unrelated' } })
  assert.match(responses.pop()!.error!, /치수/)
  for (const candidate of [handle, lamp]) {
    host.onmessage({ data: candidate.request })
    assert.equal(responses.length, 1)
    const pixels = responses.pop()!
    assert.ifError(pixels.error)
    assert.equal(pixels.width, coatSize)
    assert.equal(pixels.color.length, 4 * coatSize * coatSize)
    assert.notDeepEqual(pixels.color, pixels.wet)
    assert.throws(() => candidate.commit(pixels, 'stale'), /변경/)
    candidate.commit(pixels, pixels.digest)
    assert.throws(() => candidate.commit(pixels, pixels.digest), /변경/)
  }
  assert.deepEqual([...actual.keys()], [1, 2])
  assert.equal(saved.get(1)?.source.catalog?.variant, 'handle')
  assert.deepEqual(saved.get(1)?.extentM, [0.12, 0.12])
  const stack = [{ top: 'burnish', amount: 0.3, follow: 0.2, mask: 0 }] as const
  const file = JSON.parse(JSON.stringify(saveSurface(saved.get(1)!, stack)))
  assert.equal(file.pixels, undefined)
  assert.throws(() => openSurface(yard, new Map(), targets[0], file), /같은 위치/)
  assert.throws(
    () =>
      openSurface(yard, new Map(), targets[1], { ...file, layers: [{ ...stack[0], top: 'missing' }] }),
    /Invalid local coating/,
  )
  const altered = structuredClone(file)
  altered.bundle.host[0].revision = 'new'
  assert.throws(() => openSurface(yard, new Map(), targets[1], altered))
  const restored = new Map()
  const resumed = openSurface(yard, restored, targets[1], file)
  assert.deepEqual(resumed.layers, stack)
  assert.equal(resumed.request.digest, handle.request.digest)
  resumed.commit(actual.get(1)!, resumed.request.digest)
  assert.deepEqual(restored.get(1), saved.get(1))
  const before = new Map(actual)
  actual.clear()
  replaySurfaces(yard, saved)
  assert.deepEqual(actual, before)
  actual.clear()
  yard.assemblyRevision = 'another'
  assert.throws(() => replaySurfaces(yard, saved), /기하/)
  assert.equal(actual.size, 0)
})
