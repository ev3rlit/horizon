import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { surface } from '../../src/features/material/surface'
import { sheetMesh, type RenderScene } from '../../src/host'
import { freezeFrame, physicalMaterial } from '../../src/offline'
import { render } from '../../src/render'
import * as tracing from '../../src/tracing'

const width = 1920,
  height = 1080
const panel = (id: string, x: number, z: number, sx: number, sy: number, material = 'paint') => ({
  id,
  mesh: 'grid',
  surface: material,
  position: [x, 0, z] as const,
  scale: [sx, sy, 1] as const,
})
// Pixel centres are half-integers. The plane edges lie on integer coordinates.
// No geometric tolerances or excluded border pixels are needed by the oracle.
function plates(): RenderScene {
  const coat = (name: string, alpha: number) =>
    physicalMaterial(name, surface.of({ color: [0, 0, 0], alpha }), { doubleSided: true })
  return {
    document: render.define('test.plates', coat('solid', 1), coat('cut', 0)),
    camera: {
      projection: 'orthographic',
      height,
      near: 1,
      far: 10,
      position: [0, 0, 10],
      rotation: [0, 0, 0, 1],
    },
    size: [width, height],
    world: {
      id: 'plates',
      revision: 0,
      textures: [],
      environment: {},
      lights: [],
      surfaces: [
        { id: 'paint', program: 'solid' },
        { id: 'holes', program: 'cut', alphaCutoff: 0.5 },
      ],
      meshes: [
        sheetMesh('grid', { columns: 8, rows: 8, at: (u, v) => [u - 0.5, v - 0.5, 0] }),
        sheetMesh('xz', { columns: 8, rows: 8, at: (u, v) => [v - 0.5, 0, u - 0.5] }),
        sheetMesh('yz', { columns: 8, rows: 8, at: (u, v) => [0, u - 0.5, v - 0.5] }),
      ],
      instances: [
        panel('mirrored', 192, 6, -1024, 512),
        panel('sameDepth', -192, 6, 1024, 512),
        // Exact cyclic rotations exercise all three dominant local axes
        // without changing the analytical world-space footprints below.
        {
          ...panel('behind', 0, 1, 1024, 1024),
          mesh: 'xz',
          scale: [1024, 1, 1024],
          rotation: [0.5, 0.5, 0.5, 0.5],
        },
        {
          ...panel('front', 0, 8, 128, 512),
          mesh: 'yz',
          scale: [1, 128, 512],
          rotation: [-0.5, -0.5, -0.5, 0.5],
        },
        panel('cutout', 0, 9, 2048, 2048, 'holes'),
        panel('beforeNear', 0, 9.5, 2048, 2048),
        panel('onFar', 0, 0, 2048, 2048),
        panel('onNear', -768, 9, 128, 128),
        panel('outside', -4096, 4, 128, 128),
      ],
    },
  }
}

async function check(api: 'webgpu' | 'webgl2') {
  const hardware = api === 'webgpu' ? await createWebGPUDevice() : await createWebGL2Device()
  try {
    const frame = freezeFrame(plates(), { time: 0 })
    const policy = tracing.interactive(tracing.path(1))
    const results = []
    for (const partition of [undefined, { split: 'midpoint', leaf: 8 } as const]) {
      const device = tracing.session(hardware.gpu, { partition })
      const view = tracing.view('oracle')
      try {
        const plan = tracing.prepare(frame, policy, { device })
        const { film } = await tracing.run(plan, { view, cut: true })
        tracing.verifyGrid([width, height], film.width, film.height, 'linear')
        const counts = Array<number>(10).fill(0)
        for (let i = 0; i < width * height; i++) {
          const x = (i % width) - width / 2 + 0.5
          const y = Math.abs(Math.floor(i / width) - height / 2 + 0.5)
          const expected =
            Math.abs(x + 768) < 64 && y < 64
              ? 7
              : Math.abs(x) < 64 && y < 256
                ? 3
                : Math.abs(x - 192) < 512 && y < 256
                  ? 0
                  : Math.abs(x + 192) < 512 && y < 256
                    ? 1
                    : Math.abs(x) < 512 && y < 512
                      ? 2
                      : -1
          const depth =
            expected === -1 ? 0 : expected === 7 ? 1 : expected === 3 ? 2 : expected === 2 ? 9 : 4
          if (film.counts[i] !== 1 || film.instance[i] !== expected || film.depth[i] !== depth)
            throw Error(
              `pixel ${i} expected ${expected}@${depth}, got ${film.instance[i]}@${film.depth[i]} x${film.counts[i]}`,
            )
          counts[expected + 1]++
        }
        results.push({ api: device.api, paths: film.paths, counts })
      } finally {
        tracing.reset(view)
        await device.dispose()
      }
    }
    return results
  } finally {
    hardware.dispose()
  }
}
export type Check = typeof check
Object.assign(globalThis, { check })
