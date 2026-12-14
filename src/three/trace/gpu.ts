import { Color, Vector3, type PerspectiveCamera } from 'three/webgpu'
import { defaultLighting, smooth, type Frame } from '../../engine/time'
import { skyRadiance, type SkyChart } from '../sky-light'
import type { Tree } from './tree'
import source from './transport.wgsl?raw'

// lib.dom supplies the device interfaces but omits these WebIDL flag namespaces.
declare const GPUBufferUsage: Readonly<
  Record<'STORAGE' | 'MAP_READ' | 'UNIFORM' | 'COPY_SRC' | 'COPY_DST', number>
>
declare const GPUMapMode: { readonly READ: number }
declare const GPUShaderStage: { readonly COMPUTE: number }

export interface TraceOptions {
  width: number
  height: number
  samples: number
  bounces: number
  signal: AbortSignal
  progress?: (step: string, completed: number) => void
}
export function checkOptions({ width, height, samples, bounces }: TraceOptions) {
  if (
    ![width, height, samples, bounces].every(Number.isInteger) ||
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 2160 ||
    width * height > 4_000_000 ||
    samples < 1 ||
    samples > 512 ||
    bounces < 0 ||
    bounces > 2
  )
    throw RangeError('경로 추적은 최대 400만 화소, 1~512 표본, 0~2회 확산 반사를 지원합니다.')
}

// Equal solid-angle bins. Keep the irradiance units, sun-free sky, and
// the author's linear lighting gains in sync with the real-time material.
function skyTable(frame: Frame, chart?: SkyChart) {
  const sample = skyRadiance(frame, chart)
  const v = new Vector3(),
    rgb = new Vector3()
  const table = new Float32Array(128 * 64 * 4)
  const power = frame.environment.lighting ?? defaultLighting
  for (let j = 0; j < 64; j++) {
    const y = (j + 0.5) / 64
    const r = Math.sqrt(1 - y * y)
    for (let i = 0; i < 128; i++) {
      const angle = ((i + 0.5) / 128 - 0.5) * Math.PI * 2
      sample(v.set(Math.sin(angle) * r, y, Math.cos(angle) * r), rgb)
      rgb.multiplyScalar(power.sky).toArray(table, (128 * j + i) * 4)
    }
  }
  return table
}

function parameters(camera: PerspectiveCamera, frame: Frame, options: TraceOptions) {
  const array = new Float32Array(28)
  const tan = Math.tan((camera.fov * Math.PI) / 360)
  const right = new Vector3(),
    up = new Vector3(),
    forward = new Vector3()
  camera.matrixWorld.extractBasis(right, up, forward)
  right.multiplyScalar(tan * camera.aspect).toArray(array, 0)
  array[3] = frame.render.passes?.shadows === false ? 0 : 1
  up.multiplyScalar(tan).toArray(array, 4)
  array[7] = (2 * tan) / options.height
  forward.negate().toArray(array, 8)
  array[11] = camera.near
  array.set(frame.sun, 12)
  array[15] = Math.tan((0.2665 * Math.PI) / 180)
  const power = frame.environment.lighting ?? defaultLighting
  const energy = (smooth(0.02, 0.45, frame.sun[1]) * 1.58 + 2.38) * power.direct
  new Color(frame.environment.sun).multiplyScalar(energy).toArray(array, 16)
  array[19] = power.bounce
  new Uint32Array(array.buffer, 80).set([
    options.width,
    options.height,
    options.samples,
    options.bounces,
  ])
  return array
}

export async function integrate(
  device: GPUDevice,
  tree: Tree,
  camera: PerspectiveCamera,
  frame: Frame,
  chart: SkyChart | undefined,
  options: TraceOptions,
) {
  checkOptions(options)
  const buffers: GPUBuffer[] = []
  const { width, height, samples, signal, progress } = options
  signal.throwIfAborted()
  if (tree.depth >= 32) throw RangeError('경로 추적 트리의 최대 깊이를 초과했습니다.')
  const queue = device.queue
  function alloc(label: string, size: number, usage: number = GPUBufferUsage.STORAGE) {
    if (
      size > device.limits.maxBufferSize ||
      (usage & GPUBufferUsage.STORAGE && size > device.limits.maxStorageBufferBindingSize)
    )
      throw RangeError('GPU 버퍼 한도 초과 · ' + label)
    const buffer = device.createBuffer({ label, size, usage })
    buffers.push(buffer)
    return buffer
  }
  function upload(label: string, data: Uint32Array | Float32Array) {
    const buffer = alloc(label, data.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)
    queue.writeBuffer(buffer, 0, data as Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>)
    return buffer
  }
  device.pushErrorScope('out-of-memory')
  device.pushErrorScope('validation')
  try {
    const module = device.createShaderModule({ code: source, label: 'Astra · diffuse transport' })
    const messages = await module.getCompilationInfo()
    const errors = messages.messages.filter((m) => m.type === 'error')
    if (errors.length) throw Error(errors.map((m) => m.lineNum + ' ' + m.message).join('\n'))
    const layout = device.createBindGroupLayout({
      entries: Array.from({ length: 8 }, (_, binding) => ({
        binding,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: binding === 7 ? 'uniform' : binding < 4 ? 'read-only-storage' : 'storage' },
      })),
    })
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] })
    const [path, resolve] = await Promise.all(
      ['transport', 'resolve'].map((entryPoint) =>
        device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
      ),
    )
    const params = parameters(camera, frame, options)
    const tile = new Uint32Array(params.buffer, 96)
    const bytes = width * height * 16
    const uniforms = alloc('camera', params.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)
    const result = alloc('path estimate', bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC)
    const staging = alloc('CPU transfer', bytes, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST)
    const bindings = [
      upload('nodes', tree.nodes),
      upload('faces', tree.faces),
      upload('points', tree.vertices),
      upload('radiance', skyTable(frame, chart)),
      alloc('receivers', bytes * 2),
      alloc('running sum', bytes),
      result,
      uniforms,
    ]
    const group = device.createBindGroup({
      layout,
      entries: bindings.map((buffer, binding) => ({ binding, resource: { buffer } })),
    })
    const dispatch = (stage: GPUComputePipeline, rows: number) => {
      signal.throwIfAborted()
      queue.writeBuffer(uniforms, 0, params)
      const commands = device.createCommandEncoder()
      const pass = commands.beginComputePass()
      pass.setPipeline(stage)
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(rows / 8))
      pass.end()
      if (stage === resolve) commands.copyBufferToBuffer(result, 0, staging, 0, bytes)
      queue.submit([commands.finish()])
    }
    // Keep even a large still cancellable. No frame is presented, and
    // dispatches are bounded independently of the requested sample count.
    const batch = Math.min(samples, 4)
    const rows = Math.max(8, Math.floor(920000 / (8 * batch * width)) * 8)
    let last = 0
    for (let y = 0; y < height; y += rows) {
      const n = Math.min(rows, height - y)
      for (let start = 0; start < samples; start += batch) {
        const count = Math.min(batch, samples - start)
        tile.set([start, count, y, n])
        dispatch(path, n)
        await queue.onSubmittedWorkDone()
        const now = performance.now()
        if (now - last > 240) {
          progress?.('빛 경로 계산', (y + (n * (start + count)) / samples) / height)
          last = now
        }
      }
    }
    dispatch(resolve, height)
    await staging.mapAsync(GPUMapMode.READ)
    try {
      signal.throwIfAborted()
      return new Float32Array(staging.getMappedRange().slice(0))
    } finally {
      staging.unmap()
    }
  } finally {
    for (const buffer of buffers) buffer.destroy()
    const [error, memory] = await Promise.all([device.popErrorScope(), device.popErrorScope()])
    if (error || memory) throw Error((error ?? memory)!.message)
  }
}
