import { farPageDigest } from '../src/host'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/backend'
import { createRenderer, bindFarScene, withFarScene, boxMesh, type FarSceneInputs } from '../src/host'
import { far } from '../src/features'
import { choose, type SpaceNode, type SpaceOptions } from '../src/far/space/hierarchy'
import { frontier, readFrontier } from '../src/far/session/selection'
import lit from './gpu/geometry-lit.scene'
import { camera } from './host-kit'
const group = {
  id: 'ridge',
  source: 'rocks',
  appearance: 'basalt',
  coverage: 'solid',
  errorPx: 0.75,
  maxCoverDelta: 0.02,
  maxLightDelta: 0.03,
  proxy: true,
  protect: 'none',
} as const
const rock = boxMesh('proxy')
const bounds = { center: [0, 0, 0], radius: 2, count: 1 } as const
const item = { form: 'original', pages: [], errorM: 0, areaDelta: 0, lightDelta: 0 } as const
const inputs: FarSceneInputs = {
  features: [
    far.frame({
      cellM: 128,
      maxLeaf: 512,
      history: 'off',
      transition: 'step',
      frames: 0,
      samples: 'field',
    }),
    far.sampling({ id: 'field', seed: 32, spatial: 'blue', temporal: 'fixed', sequence: 'rank.v1' }),
    far.coverage({ id: 'solid', mode: 'opaque' }),
    far.appearance({
      id: 'basalt',
      material: 'standard',
      normals: 'length',
      micro: 'normal',
      samples: 'field',
      lighting: 'all',
      glints: false,
    }),
    far.group(group),
  ],
  directories: [
    {
      gpuFrontier: true,
      owner: group.id,
      source: { key: 'rocks', revision: 1, manifest: 'a' },
      policy: group,
      pages: new Map(),
      roots: [
        {
          ...bounds,
          id: 'coarse',
          candidates: [{ ...item, form: 'proxy', errorM: 0.1 }],
          children: [{ ...bounds, id: 'fine', candidates: [item] }],
        },
      ],
    },
  ],
  payload: () => [{ asset: rock, position: [0, 0, 0], color: [0.8, 0.7, 0.6] }],
}
const world = { ...lit.world, instances: lit.world.instances.slice(0, 4) }
for (const compute of [true, false])
  test(
    'far HLOD reaches the actual indirect list with a bounded resident alternative ' + compute,
    async () => {
      const document = withFarScene(lit.document, inputs)
      const device = createRecordingDevice({ compute })
      const binding = bindFarScene(device, document, inputs)
      const renderer = createRenderer({ device, modules: [...lit.modules, binding.module] })
      try {
        const size = [1920, 1080] as const
        const view = await renderer.view({ id: 'east', world, camera, size, document })
        binding.render([view], world, 0, 0, true, [camera], size)
        const result = view.inspect()
        assert.equal(result.far?.selection.draws[0].node, 'fine')
        assert.equal(result.metrics['render.far.instances'], compute ? 2 : 1)
        assert.equal(result.metrics['render.far.branches'], compute ? 1 : undefined)
        const select = view.plan.passes.findIndex((p) => p.pass.id === 'far.select')
        const compact = view.plan.passes.findIndex((p) => p.pass.id === 'far.compact')
        assert.equal(select >= 0, compute)
        if (compute) {
          assert(select < compact)
          assert(view.plan.passes[compact].reads.some((p) => p.read.resource === 'far.decisions'))
          assert(device.commands.some((c) => c.kind === 'compute' && c.label === 'far.select'))
        }
        const back = { ...camera, position: [0, 0, 1000] as const }
        await view.update({ camera: back })
        binding.render([view], world, 1, 0.016, false, [back], size)
        assert.equal(view.inspect().far?.selection.draws[0].node, 'fine')
        binding.render([view], world, 2, 0.016, false, [back], size)
        assert.equal(view.inspect().far?.selection.draws[0].node, 'coarse')
      } finally {
        binding.dispose()
        renderer.dispose()
        device.dispose()
      }
    },
  )
test('stale or malformed GPU refinement replies cannot request new pages', () => {
  const values = new Uint32Array([12, 1, 2])
  const inventories = [[], []] as const
  assert.deepEqual(readFrontier(values, 12, inventories), { expanded: 1, pages: [] })
  assert.equal(readFrontier(values, 13, inventories), undefined)
  assert.equal(readFrontier(new Uint32Array([12, 1, 4]), 12, inventories), undefined)
})

test('incomplete GPU siblings retain their proxy, a confirmed page swaps the whole range', async () => {
  const [directory] = inputs.directories
  const [root] = directory.roots
  const blob = new Uint8Array([42, 0, 0, 0])
  const source = directory.source
  const leaf = {
    source,
    address: 'leaf',
    part: 'mesh' as const,
    bake: 'v1',
    bytes: 4,
    decodedBytes: 4,
    digest: await farPageDigest(blob),
  }
  const children = [{ ...root.children![0], candidates: [{ ...item, pages: ['leaf'] }] }]
  let started = 0
  const paged: FarSceneInputs = {
    ...inputs,
    directories: [{ ...directory, roots: [{ ...root, children }], pages: new Map([['leaf', leaf]]) }],
    providers: [
      {
        source,
        roots: [],
        read: async () => {
          started++
          return blob
        },
      },
    ],
    payload: (draw, ctx, lookup) => {
      if (draw.node === 'fine') assert.deepEqual(lookup(leaf), blob)
      return inputs.payload(draw, ctx, lookup)
    },
  }
  const document = withFarScene(lit.document, paged)
  const device = createRecordingDevice()
  const binding = bindFarScene(device, document, paged)
  const renderer = createRenderer({ device, modules: [...lit.modules, binding.module] })
  try {
    const size = [3840, 2160] as const
    const view = await renderer.view({ id: 'east', world, camera, size, document })
    binding.render([view], world, 0, 0, true, [camera], size)
    const first = view.inspect()
    assert.equal(first.far?.selection.frontier?.[0].children.length, 0)
    assert.deepEqual(first.far?.violations, ['coarse'])
    assert.equal(first.metrics['render.far.instances'], 1)
    assert.deepEqual(
      readFrontier(new Uint32Array([1, 2]), 1, [first.far!.selection.frontier![0].missing])?.pages,
      [leaf],
    )
    await binding.session.flush()
    assert.equal(started, 1)
    assert.equal(binding.session.stats().resident, 0)
    binding.render([view], world, 1, 0.016, false, [camera], size)
    const next = view.inspect()
    assert.equal(next.far?.selection.frontier?.[0].children.length, 1)
    assert.equal(next.far?.selection.draws[0].node, 'fine')
    assert.equal(next.metrics['render.far.instances'], 2)
    assert.deepEqual(next.far?.violations, [])
    assert.equal(binding.session.stats().pinned, 1)
    const done = await binding.session.complete()
    assert(done.ok)
    assert.equal(binding.session.stats().pinned, 0)
  } finally {
    binding.dispose()
    renderer.dispose()
    device.dispose()
  }
})

test('deep GPU cuts follow accepted history and respect each eligible leaf form', () => {
  const leaf = (id: string, form: 'trianglePage' | 'original'): SpaceNode => ({
    id,
    ...bounds,
    candidates: [
      { ...item, form },
      { ...item, form: 'voxel' },
      { ...item, form: 'impostor' },
    ],
  })
  const hidden: SpaceNode = {
    ...bounds,
    id: 'hidden',
    candidates: [],
    get children(): SpaceNode[] {
      throw new Error('occluded descendants must stay untouched')
    },
  }
  const proxy = { ...item, form: 'proxy' as const, errorM: 1 }
  let top: SpaceNode = {
    ...bounds,
    id: 'stand',
    count: 3,
    children: [leaf('a', 'original'), hidden, leaf('b', 'trianglePage')],
    candidates: [proxy],
  }
  for (let i = 0; i < 12; i++)
    top = { ...bounds, id: 'region.' + i, count: 3, children: [top], candidates: i % 2 ? [proxy] : [] }
  const directory = { ...inputs.directories[0], roots: [top] }
  const eye = {
    camera,
    size: [3840, 2160],
    id: 'east',
    kind: 'main',
    cut: true,
    previous: null,
  } as const
  const run = (allowed?: SpaceOptions['allowed']) => {
    const options: SpaceOptions = {
      allowed,
      occluded: (node) => node.id === 'hidden',
      resident: () => true,
    }
    const cut = choose(directory.roots, eye, directory.policy, options)
    return frontier(directory, eye, options, cut, () => assert.fail('no pages'), 0)
  }
  const result = run((_, c) => c.form !== 'voxel' && c.form !== 'impostor')
  assert.equal(result.length, 1)
  assert.equal(result[0].parent.node, 'stand')
  assert.deepEqual(
    result[0].children.map((d) => [d.node, d.form]),
    [
      ['a', 'original'],
      ['b', 'trianglePage'],
    ],
  )
  assert.deepEqual(run(), [])
  assert.deepEqual(
    run((_, c) => c.form === 'proxy' || c.form === 'voxel'),
    [],
  )
})
