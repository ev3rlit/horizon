/**
 * Read the deformed ground in WebGPU shaders.
 * @module
 */
import { checkPosition } from './contact.js'
import { side, tileBytes, type DeformationField } from './field.js'
import { compute } from './shader.js'

export { deformationWGSL } from './shader.js'

export interface DeformationMap {
  /** Stable, filterable RGBA16F map. Use deformationWGSL to address the rolling window. */
  readonly texture: GPUTexture
  readonly textureBytes: number
  readonly bufferBytes: number
  readonly radius: number
  /** Texture, repeating sampler and world-to-UV uniform, in that order. */
  entries(firstBinding?: number): GPUBindGroupEntry[]
  /** Record once before drawing. Submit the encoder before calling encode again. */
  encode(
    encoder: GPUCommandEncoder,
    focusX: number,
    focusZ: number,
  ): {
    uploadedTiles: number
    computedTiles: number
  }
  /** Does not destroy the host device or the CPU field. */
  destroy(): void
}

/**
 * Create a bounded, camera-relative GPU cache of the field. Resolution is the
 * number of samples per edge and must be a multiple of 64 (128 to 2048).
 */
export async function createDeformationMap(
  device: GPUDevice,
  field: DeformationField,
  resolution = 768,
): Promise<DeformationMap> {
  if (
    !Number.isInteger(resolution) ||
    resolution < 128 ||
    resolution > 2048 ||
    resolution % (2 * side) !== 0 ||
    resolution > device.limits.maxTextureDimension2D ||
    resolution ** 2 * 16 > device.limits.maxStorageBufferBindingSize
  )
    throw new RangeError('Invalid deformation map resolution')
  const module = device.createShaderModule({ label: 'Terrain deformation', code: compute })
  const pipeline = (entryPoint: string) =>
    device.createComputePipelineAsync({
      label: 'Terrain ' + entryPoint,
      layout: 'auto',
      compute: { module, entryPoint },
    })
  const [settle, reconstruct] = await Promise.all([pipeline('settle'), pipeline('reconstruct')])
  const { material: m, cellSize: cell } = field
  const across = resolution / side
  const radius = (resolution / 2 - side / 2 - 2) * cell
  const buffer = (label: string, size: number, usage: number) =>
    device.createBuffer({
      label,
      size,
      usage: usage | GPUBufferUsage.COPY_DST,
    })
  const response = buffer('Terrain response', 32, GPUBufferUsage.UNIFORM)
  const window = buffer('Terrain window', 32, GPUBufferUsage.UNIFORM)
  const impulses = buffer('Terrain loads', tileBytes * across ** 2, GPUBufferUsage.STORAGE)
  const active = buffer('Terrain active tiles', 8 * across ** 2, GPUBufferUsage.STORAGE)
  const create = (label: string, format: GPUTextureFormat) =>
    device.createTexture({
      label,
      size: [resolution, resolution],
      format,
      usage:
        GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    })
  const relief = create('Terrain height + compaction', 'rg32float')
  const texture = create('Terrain displacement + slope + compaction', 'rgba16float')
  const sampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  })
  const reliefView = relief.createView(),
    view = texture.createView()
  const common = [
    { binding: 0, resource: { buffer: response } },
    { binding: 1, resource: { buffer: active } },
  ]
  const loadGroup = device.createBindGroup({
    layout: settle.getBindGroupLayout(0),
    entries: [
      ...common,
      { binding: 2, resource: { buffer: impulses } },
      { binding: 3, resource: reliefView },
    ],
  })
  const normalGroup = device.createBindGroup({
    layout: reconstruct.getBindGroupLayout(0),
    entries: [...common, { binding: 4, resource: reliefView }, { binding: 5, resource: view }],
  })
  const params = new Float32Array([m.recovery, m.rebound, m.maxDepth, m.plasticity, cell, 0, 0, 0])
  new Uint32Array(params.buffer, 20).set([across, resolution])
  device.queue.writeBuffer(response, 0, params)
  const transform = new Float32Array([0, 0, 0, 0, 1 / (resolution * cell), radius, 0, 0])
  const blank = new Float32Array(tileBytes / 4)
  const versions = new Float64Array(across ** 2)
  const owners = new Array<ReturnType<DeformationField['tile']>>(across ** 2)
  const wrap = (v: number) => ((v % across) + across) % across
  const slot = (tx: number, tz: number) => wrap(tz) * across + wrap(tx)
  const tileList = new Uint32Array(2 * across ** 2)
  const tileTimes = new Float32Array(tileList.buffer)
  let live = new Set<number>()
  let lastX = NaN,
    lastZ = NaN,
    revision = -1,
    time = -1
  let destroyed = false

  return {
    texture,
    radius,
    textureBytes: resolution ** 2 * 16,
    bufferBytes: response.size + window.size + impulses.size + active.size,
    entries(firstBinding = 0) {
      return [
        { binding: firstBinding, resource: view },
        { binding: firstBinding + 1, resource: sampler },
        { binding: firstBinding + 2, resource: { buffer: window } },
      ]
    },
    encode(encoder, x, z) {
      if (destroyed) throw new Error('Deformation map has been destroyed')
      checkPosition(x, z, cell)
      const u = x / cell,
        v = z / cell
      transform[0] = x
      transform[1] = z
      transform[2] = ((u % resolution) + 0.5) / resolution
      transform[3] = ((v % resolution) + 0.5) / resolution
      // The world-space path subtracts an f32 center. Align its UV with that
      // exact point; keep the unrounded focus for camera-relative vertices.
      transform[6] = (((transform[0] / cell) % resolution) + 0.5) / resolution
      transform[7] = (((transform[1] / cell) % resolution) + 0.5) / resolution
      device.queue.writeBuffer(window, 0, transform)

      const tx = Math.round(u / side) - across / 2,
        tz = Math.round(v / side) - across / 2
      let uploadedTiles = 0
      let dispatch = live
      if (revision !== field.version || tx !== lastX || tz !== lastZ) {
        const next = new Set<number>()
        for (let j = tz; j < tz + across; j++) {
          for (let i = tx; i < tx + across; i++) {
            const tile = field.tile(i, j)
            const s = slot(i, j)
            const version = tile?.version ?? 0
            if (tile !== owners[s] || version !== versions[s]) {
              device.queue.writeBuffer(impulses, s * tileBytes, tile?.data ?? blank)
              owners[s] = tile
              versions[s] = version
              uploadedTiles++
            }
            if (!tile) continue
            // Include both sides of the central-difference stencil. A tile may
            // have a nonzero boundary normal even when it has no stored load.
            next.add(s)
            next.add(slot(i - 1, j))
            next.add(slot(i + 1, j))
            next.add(slot(i, j - 1))
            next.add(slot(i, j + 1))
          }
        }
        // Resolve departed slots and their old halo once to erase stale normals.
        dispatch = next
        for (const s of live) {
          if (next.has(s)) continue
          if (dispatch === next) dispatch = new Set(next)
          dispatch.add(s)
        }
        live = next
        lastX = tx
        lastZ = tz
        revision = field.version
      }
      const computedTiles = time !== field.time || uploadedTiles ? dispatch.size : 0
      time = field.time
      if (computedTiles) {
        let i = 0
        for (const s of dispatch) {
          tileList[i++] = s
          tileTimes[i++] = time - (owners[s]?.epoch ?? time)
        }
        device.queue.writeBuffer(active, 0, tileList, 0, i)
        const pass = encoder.beginComputePass({ label: 'Terrain pressure, recovery and normals' })
        pass.setPipeline(settle)
        pass.setBindGroup(0, loadGroup)
        pass.dispatchWorkgroups(side / 8, side / 8, computedTiles)
        pass.setPipeline(reconstruct)
        pass.setBindGroup(0, normalGroup)
        pass.dispatchWorkgroups(side / 8, side / 8, computedTiles)
        pass.end()
      }
      return { uploadedTiles, computedTiles }
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      for (const resource of [texture, relief, active, impulses, response, window]) resource.destroy()
    },
  }
}

// Some versions of lib.dom declare the object types but omit the flag namespaces.
declare const GPUBufferUsage: Record<'COPY_DST' | 'UNIFORM' | 'STORAGE', number>
declare const GPUTextureUsage: Record<'TEXTURE_BINDING' | 'STORAGE_BINDING' | 'COPY_SRC', number>
