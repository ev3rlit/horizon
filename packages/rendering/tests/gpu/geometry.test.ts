import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { difference, savePicture, unpack } from '../../tools/images'
import type { Backend, Runs, Shot } from './geometry.entry'
import { withGpuPage } from './harness'

const backends = ['webgpu', 'webgl2'] as const
const artifact = (name: string) =>
  fileURLToPath(
    new URL(
      `../../../../artifacts/rendering/p1/geometry-${name.replace(/[ .]/g, '-')}.png`,
      import.meta.url,
    ),
  )
const results = {} as {
  culling: Record<Backend, Awaited<ReturnType<Runs['culling']>>>
  lists: Awaited<ReturnType<Runs['lists']>>
  pictures: Record<Backend, Record<string, Shot>>
}

before(async () => {
  await withGpuPage(fileURLToPath(new URL('./geometry.entry.ts', import.meta.url)), async (page) => {
    const call = <K extends keyof Runs>(name: K, ...args: Parameters<Runs[K]>) =>
      page.evaluate(
        ([key, given]) =>
          (globalThis as unknown as { geometry: Record<string, (...a: unknown[]) => unknown> }).geometry[
            key as string
          ](...(given as unknown[])),
        [name, args] as const,
      ) as Promise<Awaited<ReturnType<Runs[K]>>>
    results.culling = {
      webgpu: await call('culling', 'webgpu', 12000),
      webgl2: await call('culling', 'webgl2', 12000),
    }
    results.lists = await call('lists', 120000)
    results.pictures = {
      webgpu: await call('pictures', 'webgpu'),
      webgl2: await call('pictures', 'webgl2'),
    }
  })
  for (const backend of backends) {
    for (const [name, shot] of Object.entries(results.culling[backend].images))
      savePicture(artifact(`culling ${name} ${backend}`), unpack(shot))
    for (const [name, shot] of Object.entries(results.pictures[backend]))
      savePicture(artifact(`${name} ${backend}`), unpack(shot), (texel) =>
        name.endsWith('depth')
          ? [Math.sqrt(texel[0]) * 6]
          : name.endsWith('normal')
            ? [texel[0] * 0.5 + 0.5, texel[1] * 0.5 + 0.5, texel[2]]
            : texel,
      )
  }
})

for (const backend of backends)
  describe(`Culling on ${backend}`, () => {
    test('It never changes the picture, also after a cut, a jump and with fast movement', (t) => {
      const { frames, counters } = results.culling[backend]
      const wrong = frames.flatMap((frame, step) =>
        Object.entries(frame).flatMap(([name, parts]) =>
          Object.entries(parts)
            // Two levels of an instance share vertices. Where both have the same depth, the order of
            // the passes decides which normal wins, and nobody can tell them apart.
            .filter(([part, { texels, largest }]) =>
              part === 'color' ? texels > 2 || largest > 1.5 / 255 : texels > 0,
            )
            .map(([part, found]) => `frame ${step} ${name} ${part} ${JSON.stringify(found)}`),
        ),
      )
      t.diagnostic(JSON.stringify(counters.map((item) => Object.values(item).map((v) => v.slice(2, 7)))))
      assert.deepEqual(wrong, [])
    })
    test('It leaves out most of what nobody sees', () => {
      const last = results.culling[backend].counters.at(-1)!
      assert.ok(last.frustum[3] < last.everything[3] * 0.5, JSON.stringify(last))
      if (backend === 'webgpu')
        assert.ok(last.occlusion[3] < last.frustum[3] * 0.8, JSON.stringify(last))
    })
  })

test('Compute passes and the host make equal lists of 120,000 instances', (t) => {
  let faded = 0
  for (const [step, { length, impostors, alive, fading, ...unequal }] of results.lists.entries()) {
    assert.ok(alive > 120000 && length > 100 && impostors > 100, `${step}: ${length} ${impostors}`)
    faded += fading
    for (const [id, count] of Object.entries(unequal)) assert.equal(count, 0, `${id} in frame ${step}`)
  }
  assert.ok(faded > 1000)
  t.diagnostic(JSON.stringify(results.lists))
})

for (const backend of backends)
  test(`Impostors look like their meshes on ${backend}`, (t) => {
    const shot = (name: string) => unpack(results.pictures[backend][name])
    const color = difference(shot('meshes display.color'), shot('impostors display.color'))
    const only = difference(shot('meshes display.color'), shot('onlyImpostors display.color'))
    t.diagnostic(JSON.stringify({ color, only }))
    assert.ok(color.mean > 0 && color.mean < 3 && only.mean < 3)
    // The surface that a pixel shows lies where the mesh has it. The camera has near = 0.1 m.
    const [mesh, picture] = ['meshes', 'onlyImpostors'].map((name) => shot(`${name} scene.depth`).data)
    let rocks = 0
    let wrong = 0
    const gaps: number[] = []
    mesh.forEach((value, i) => {
      if (value === 0 || value === picture[i]) return
      rocks++
      const gap = Math.abs(0.1 / value - 0.1 / picture[i])
      if (gap > 0.15) wrong++
      else gaps.push(gap)
    })
    gaps.sort((x, y) => x - y)
    const median = gaps[gaps.length >> 1]
    t.diagnostic(JSON.stringify({ rocks, wrong, median }))
    // Pixels at an outline may show what is behind it.
    assert.ok(rocks > 50000 && wrong < rocks * 0.1 && median < 0.008)
  })
test('Both backends draw the same impostors', (t) => {
  for (const name of ['impostors display.color', 'atlas', 'view lod']) {
    const found = difference(
      unpack(results.pictures.webgpu[name]),
      unpack(results.pictures.webgl2[name]),
    )
    t.diagnostic(`${name} ${JSON.stringify(found)}`)
    assert.ok(found.mean < 0.3, name)
  }
})
