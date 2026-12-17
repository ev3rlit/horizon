import * as T from 'three/webgpu'
import { gpuPages, type Placement } from '../src/three/virtual/gpu'
import { absent, readDirectory } from '../src/three/virtual/packed'
import { selectCut } from '../src/three/virtual/selection'
import { decodePage, type Archive } from '../src/three/virtual/archive'
import manifest from '../assets/alpine/crags.vg.json'

// The reference traverses actual CPU cluster IDs, removing each parent.
// The GPU uses a different page graph, rank dispatches and child masks.
export async function verifyKernel(canvas: HTMLCanvasElement) {
  const packed = new Uint8Array(await (await fetch('/assets/virtual/crags.avg')).arrayBuffer())
  const bytes = new Uint8Array(await (await fetch('/assets/alpine/crags.vg.bin')).arrayBuffer())
  const layout = readDirectory(packed)
  const archive = manifest as Archive
  const source = archive.variants.flatMap((v) => [v.root, ...v.groups.map((g) => g.page)])
  const groups = new Map(source.map((id, i) => [id, i]))
  const reference = source.map((id) => {
    const p = archive.pages[id]
    return decodePage(p, bytes.subarray(p.offset, p.offset + p.size), 65536)
  })
  const gpu = new T.WebGPURenderer({ canvas })
  await gpu.init()
  if (gpu.coordinateSystem !== T.WebGPUCoordinateSystem) throw Error('A WebGPU device is required')
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(53, 1, 0.01, 500)
  gpu.setSize(256, 256, false)
  const original = GPURenderPassEncoder.prototype.drawIndirect
  let draws = 0
  GPURenderPassEncoder.prototype.drawIndirect = function (...args) {
    draws++
    original.call(this, ...args)
  }
  const rows: Placement[] = Array.from({ length: 60 }, (_, i) => {
    const matrix = new T.Matrix4().makeRotationY(0.67 * i)
    const diameter = 0.75 + 0.5 * (i % 5)
    matrix.scale(new T.Vector3(diameter, diameter * 0.72, diameter * 0.91))
    matrix.setPosition((i % 6) * 1.17, 0, -i * 0.33)
    return { matrix, diameter, variant: i % layout.variants.length }
  })
  const eye = new T.Vector3(1, 1, 5),
    origin = new T.Vector3()
  const reports = []
  try {
    for (const budget of [0, 17, 254]) {
      const batch = gpuPages(
        gpu,
        layout,
        async (o, n) => packed.slice(o, o + n),
        rows.length,
        budget,
        4,
        new T.MeshNormalNodeMaterial(),
        false,
        () => {},
      )
      await batch.stream.ready
      scene.add(batch.mesh)
      const results = []
      for (const [count, focal] of [
        [0, 1],
        [60, 100000],
        [60, 100000],
        [1, 8],
        [15, 170],
        [60, 90],
        [60, 630],
        [60, 630],
        [60, 2300],
        [60, 2300],
        [60, 100000],
        [60, 100000],
        [0, 100],
      ]) {
        if (focal === 90) {
          origin.set(3072, 0, 2048)
          eye.add(origin)
          for (const row of rows)
            row.matrix.setPosition(new T.Vector3().setFromMatrixPosition(row.matrix).add(origin))
        }
        camera.position.copy(eye).sub(origin)
        batch.submit(rows.slice(0, count), eye, origin, focal)
        gpu.render(scene, camera)
        const scores = await batch.readDemand()
        const { indirect, visible } = await batch.inspect()
        const actual = Array.from({ length: count }, (): number[] => [])
        for (let i = 0; i < visible.length; i += 4) actual[visible[i + 2]].push(visible[i + 3])
        if (indirect[1] !== scores[layout.pages.length] || indirect[2] || indirect[3])
          throw Error('Indirect argument corruption ' + indirect.join(','))
        let triangles = 0,
          corners = 0
        for (let i = 0; i < count; i++) {
          const row = rows[i]
          const cpu = selectCut(
            {
              archive,
              page(id) {
                const j = groups.get(id)!
                return batch.stream.addresses[j] === absent ? undefined : reference[j]
              },
            },
            archive.variants[row.variant],
            row.matrix,
            eye,
            row.diameter,
            focal,
          )
          const sorted = (a: number, b: number) => a - b
          const expected = Array.from(cpu.active.keys()).sort(sorted)
          for (const c of cpu.active.values()) {
            triangles += c.indices.length / 3
            corners = Math.max(corners, c.indices.length)
          }
          if (expected.join() !== actual[i].sort(sorted).join())
            throw Error(
              'Cut mismatch ' + JSON.stringify({ budget, focal, i, expected, actual: actual[i] }),
            )
        }
        if (indirect[0] !== corners)
          throw Error('Incorrect indirect vertex count ' + indirect[0] + ' vs ' + corners)
        if (batch.stats.triangles !== triangles)
          throw Error('Triangle mismatch ' + batch.stats.triangles + ' vs ' + triangles)
        if (
          count === 60 &&
          budget === 254 &&
          focal === 100000 &&
          results.length > 1 &&
          triangles !== 257964
        )
          throw Error('Not fully refined ' + triangles)
        results.push({ count, focal, triangles, corners, clusters: indirect[1] })
        batch.stream.request(scores)
        await batch.stream.idle()
        if (batch.stream.stats.resident > budget || batch.stream.stats.failed)
          throw Error('Failed residency')
      }
      reports.push({
        budget,
        results,
        stats: { ...batch.stream.stats },
        allocated: batch.stats.allocated,
      })
      batch.dispose()
    }
    if (draws < 33) throw Error('Expected indirect submissions ' + draws)
    return { reports, draws }
  } finally {
    GPURenderPassEncoder.prototype.drawIndirect = original
    await gpu.dispose()
  }
}
