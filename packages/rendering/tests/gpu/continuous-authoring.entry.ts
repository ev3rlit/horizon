import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { boxMesh, createRenderer, vertexUsage, type RenderView } from '../../src/host'
import { basic, camera, world } from '../host-kit'

type Backend = 'webgpu' | 'webgl2'
const scene = (id: string, width = 2.4, revision = 1) =>
  world(id, { revision, meshes: [boxMesh('box', [width, 1, 1])] })
const waitForReleases = async (device: Parameters<typeof vertexUsage>[0]) => {
  // Last return queues a fence after the encoder has submitted. Wait behind that fence.
  await Promise.resolve()
  await device.idle()
  if (vertexUsage(device).pendingBytes) throw new Error('vertex release pending after completion')
}
async function run(backend: Backend, cycles: number) {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const options = { canvas, debug: true }
  const device =
    backend === 'webgpu' ? await createWebGPUDevice(options) : await createWebGL2Device(options)
  const renderer = createRenderer({ device, sharedVertices: { scope: 'facility', quality: 'full' } })
  const open = (id: string, room = id, width = 2.4) =>
    renderer.view({
      id,
      world: scene(room, width),
      document: basic,
      camera,
      size: [96, 48],
    })
  let frame = 0
  const draw = (view: RenderView) => view.render({ time: ++frame / 60, delta: 1 / 60, cut: true })
  const shot = async (view: RenderView) => {
    draw(view)
    return (await view.capture('display.color')).data
  }
  const native = () => {
    const { textures, buffers } = device.statistics
    return { textures, buffers }
  }
  const check = (condition: boolean, message: string) => {
    if (!condition)
      throw new Error(
        backend +
          ' ' +
          message +
          ' ' +
          JSON.stringify({ native: native(), vertices: vertexUsage(device) }),
      )
  }
  try {
    const a = await open('front', 'A'),
      side = await open('side', 'A'),
      b = await open('edit', 'B')
    const first = await shot(a)
    const unchanged = async (view: RenderView) => (await shot(view)).every((v, i) => first[i] === v)
    check((await unchanged(side)) && (await unchanged(b)), 'initial captures differ')
    const uploads = vertexUsage(device).uploads
    await b.update({ world: scene('B', 4.8, 2) })
    const edited = await shot(b)
    const pixels = new Set<number>()
    edited.forEach((v, i) => {
      if (v !== first[i]) pixels.add(Math.floor(i / 4))
    })
    const changed = pixels.size
    const editedUploads = vertexUsage(device).uploads
    check((await unchanged(a)) && (await unchanged(side)), 'original changed after B edit')
    for (const view of [b, side, a]) view.dispose()
    await waitForReleases(device)

    const permutations = []
    for (const order of ['012', '021', '102', '120', '201', '210']) {
      const before = vertexUsage(device)
      const views = [await open('A'), await open('B'), await open('preview')]
      for (const view of views) check(await unchanged(view), 'initial view changed')
      const live = new Set(views)
      for (const i of order) {
        const view = views[Number(i)]
        view.dispose()
        view.dispose()
        live.delete(view)
        for (const survivor of live) check(await unchanged(survivor), 'surviving view changed')
      }
      const returned = vertexUsage(device)
      check(
        returned.returned - before.returned === 3 &&
          returned.pendingBytes > 0 &&
          returned.freed === before.freed,
        'early release',
      )
      await waitForReleases(device)
      const after = vertexUsage(device)
      check(
        after.freed - before.freed === 1 && after.uploads - before.uploads === 1,
        'incorrect physical release',
      )
      permutations.push(order)
    }

    const front = await open('A')
    draw(front)
    const residual = []
    for (const pinned of [false, true]) {
      const pin = pinned ? await open('history', 'history', 4.8) : undefined
      if (pin) draw(pin)
      const baseline = native()
      const start = vertexUsage(device)
      for (let i = 0; i < cycles; i++) {
        const branch = await open('B')
        draw(branch)
        await branch.update({ world: scene('B', 4.8, 2) })
        draw(branch)
        if (i % 2 === 0) draw(front)
        branch.dispose()
        if (i % 2 === 1) draw(front)
        await waitForReleases(device)
        const usage = vertexUsage(device),
          now = native()
        check(
          usage.bindings === start.bindings &&
            usage.bytes === start.bytes &&
            baseline.textures === now.textures &&
            baseline.buffers === now.buffers,
          'residual at ' + i,
        )
      }
      check(await unchanged(front), 'original changed after stress')
      const end = vertexUsage(device)
      residual.push({
        pinned,
        baseline,
        versions: end.versions,
        uploads: end.uploads - start.uploads,
        freed: end.freed - start.freed,
        returns: end.returned - start.returned,
      })
      pin?.dispose()
      await waitForReleases(device)
    }
    renderer.dispose()
    await waitForReleases(device)
    return {
      uploads,
      editedUploads,
      changed,
      permutations,
      residual,
      vertices: vertexUsage(device),
      end: native(),
    }
  } finally {
    renderer.dispose()
    device.dispose()
  }
}

export type Exercise = typeof run
Object.assign(globalThis, { exercise: run })
