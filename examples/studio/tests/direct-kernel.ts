import * as T from 'three/webgpu'
import { gpuPages, type Placement } from '../../../src/three/virtual/gpu'
import { absent, readDirectory } from '../../../src/three/virtual/packed'
import { selectCut } from '../../../src/three/virtual/selection'
import { decodePage, type Archive } from '../../../src/three/virtual/archive'
import manifest from '../assets/alpine/crags.vg.json'

// The reference traverses actual CPU cluster IDs, removing each parent.
// The GPU uses a different page graph, rank dispatches and child masks.
export async function verifyKernel(canvas: HTMLCanvasElement) {
  const packed = new Uint8Array(
    await (await fetch('/examples/studio/assets/virtual/crags.avg')).arrayBuffer(),
  )
  const bytes = new Uint8Array(
    await (await fetch('/examples/studio/assets/alpine/crags.vg.bin')).arrayBuffer(),
  )
  const layout = readDirectory(packed)
  const archive = manifest as Archive
  // Directory order is not numeric cluster ID order on the legacy crags.
  // Validate order without sorting or otherwise normalizing the GPU list.
  const order = layout.variants.map(({ first, length }) =>
    layout.pages.slice(first, first + length).flatMap((p) => p.children.map((_, j) => p.start + j)),
  )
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
  const rows: Placement[] = Array.from({ length: 1024 }, (_, i) => {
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
        // 26 page slots per instance. Cover a whole 128-lane group
        // boundary from either side, then fill the runtime capacity.
        [63, 1e8],
        [64, 1e8],
        [65, 1e8],
        [1024, 1e8],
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
        for (let i = 0; i < visible.length; i += 4) {
          if (i && visible[i + 2] < visible[i - 2]) throw Error('Unordered DAG instances')
          actual[visible[i + 2]].push(visible[i + 3])
        }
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
          const expected = order[row.variant].filter((id) => cpu.active.has(id))
          for (const c of cpu.active.values()) {
            triangles += c.indices.length / 3
            corners = Math.max(corners, c.indices.length)
          }
          if (expected.length !== cpu.active.size || expected.join() !== actual[i].join())
            throw Error(
              'Cut mismatch ' + JSON.stringify({ budget, focal, i, expected, actual: actual[i] }),
            )
        }
        if (indirect[0] !== corners)
          throw Error('Incorrect indirect vertex count ' + indirect[0] + ' vs ' + corners)
        if (batch.stats.triangles !== triangles)
          throw Error('Triangle mismatch ' + batch.stats.triangles + ' vs ' + triangles)
        if ((count === 60 && focal === 100000) || count === rows.length) {
          batch.submit(rows.slice(0, count), eye, origin, focal)
          const repeated = await batch.inspect()
          if (
            repeated.visible.length !== visible.length ||
            repeated.visible.some((word, j) => word !== visible[j]) ||
            repeated.indirect.some((word, j) => word !== indirect[j])
          )
            throw Error('Identical GPU submissions changed the draw order')
        }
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
    if (draws < 45) throw Error('Expected indirect submissions ' + draws)
    return { reports, draws }
  } finally {
    GPURenderPassEncoder.prototype.drawIndirect = original
    await gpu.dispose()
  }
}

// Audit source face coverage on a real device. This intentionally admits
// every page, separately from the budgeted camera-driven scene test.
export async function verifyScans(canvas: HTMLCanvasElement) {
  const { openDirectory } = await import('../../../src/three/virtual/stream')
  const { rangeSource } = await import('../../../src/three/virtual/residency')
  const gpu = new T.WebGPURenderer({ canvas })
  await gpu.init()
  if (gpu.coordinateSystem !== T.WebGPUCoordinateSystem) throw Error('A WebGPU device is required')
  const report = []
  try {
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(46, 2, 0.01, 50)
    gpu.setSize(768, 384, false)
    camera.position.set(0.1, 0.35, 0.65)
    camera.lookAt(0, 0, 0)
    for (const id of ['coastal_cliff_04', 'coast_land_rocks_02']) {
      const read = rangeSource('/examples/studio/assets/virtual/' + id + '.avg')
      const layout = await openDirectory(read, new AbortController().signal)
      const batch = gpuPages(
        gpu,
        layout,
        read,
        1,
        layout.pages.length,
        12,
        new T.MeshNormalNodeMaterial({ side: T.DoubleSide }),
        false,
        () => {},
      )
      try {
        await batch.stream.ready
        scene.add(batch.mesh)
        const sample = async () => {
          batch.submit(
            [{ matrix: new T.Matrix4(), diameter: 1, variant: 0 }],
            camera.position,
            new T.Vector3(),
            1e7,
          )
          gpu.render(scene, camera)
          return batch.readDemand()
        }
        const demand = await sample()
        const coarse = batch.stats.triangles
        batch.stream.request(demand)
        await batch.stream.idle()
        await sample()
        const { indirect, visible } = await batch.inspect()
        const ids = new Set<number>()
        for (const p of layout.pages)
          for (const [slot, child] of p.children.entries()) {
            if (child === absent) ids.add(p.start + slot)
          }
        const leaves = ids.size
        if (indirect[1] !== leaves || visible.length !== 4 * leaves) throw Error('Missing scan meshlets')
        let cursor = 0
        for (const leaf of ids) {
          if (visible[4 * cursor + 2] !== 0 || visible[4 * cursor + 3] !== leaf)
            throw Error('Missing or out-of-order scan meshlet ' + leaf)
          cursor++
        }
        if (
          batch.stats.triangles !== layout.variants[0].faces ||
          batch.stream.stats.failed ||
          cursor !== leaves ||
          batch.stream.stats.resident !== layout.pages.length - layout.roots.length
        )
          throw Error('Incomplete scan draw ' + id)
        report.push({ id, leaves, coarse, ...batch.stats, ...batch.stream.stats })
      } finally {
        batch.dispose()
      }
    }
    return report
  } finally {
    await gpu.dispose()
  }
}
