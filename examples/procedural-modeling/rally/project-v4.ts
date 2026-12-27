import assert from 'node:assert/strict'
import { modelSourceSchema } from '../../../packages/engine/src/modeling'
import { buildV4 } from './car'
import { bindingTable, verifyBindings, publication, fingerprint } from './binding'
import { readBundle, publishBundle } from './editing'
import { displaced, patchMap, tooling, type Pressings } from './pressings'
import { base, checked, type State } from './parts'
import { textures } from './paint'
import lighting from './lighting/sources.json'

async function assemble(kit: Pressings, input: State) {
  const state = { ...checked(input) }
  assert.deepEqual(Object.keys(state).sort(), Object.keys(base).sort())
  const { front, rear } = kit
  assert.deepEqual(front, displaced(front, state.flare), 'Source and pose disagree')
  const car = buildV4(state, kit)
  const charts = patchMap(kit)
  const assets = { rear, charts, id: 'rear@1', digest: await fingerprint(rear) }
  const table = await bindingTable(car, front, assets, {
    wideRim: state.wideRim,
    mirror: state.mirror,
    flare: state.flare,
  })
  const albedo = await fingerprint(textures()[0].pixels)
  const photo = {
    lighting: await fingerprint(lighting),
    finish: await fingerprint({ albedo, red: state.red, lit: state.lit, version: 'coat@1', seed: 42 }),
  }
  return { car, assets, table, photo, state }
}

// Keep the approved authored networks, including non-default control points, in both directions.
export async function saveV4(
  root: string,
  input: State,
  expected?: string,
  beforeReplace?: () => void,
  kit?: Pressings,
) {
  const previous = kit ?? (expected ? (await readV4(root)).kit : tooling)
  const front = displaced(previous.front, input.flare)
  const { assets, table, photo, state } = await assemble({ front, rear: previous.rear }, input)
  const editor = publication(front, expected)
  try {
    return await publishBundle(
      editor.doc,
      root,
      2,
      assets,
      { state, table, photo },
      expected,
      beforeReplace,
    )
  } finally {
    editor.dispose()
  }
}

export async function readV4(root: string) {
  const { source, assets, bindings, revision, folder } = readBundle(root, 2)
  const kit = { front: source, rear: modelSourceSchema.parse(assets.rear) }
  const { car, state, table, photo, assets: expected } = await assemble(kit, bindings.state)
  assert.deepEqual(assets, expected)
  verifyBindings(car, table, bindings.table)
  assert.deepEqual(bindings, { state, table, photo })
  const editor = publication(source, revision)
  try {
    assert.equal(editor.doc.read().file?.revision, revision)
    assert.deepEqual(editor.doc.read().model.plan.source, source)
    return { state, car, table, photo, kit, revision, folder }
  } finally {
    editor.dispose()
  }
}
