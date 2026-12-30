/** A display consumer of the same packed scene, sample addresses and kernels as production. */
import { fail } from '../ir/fault'
import { bufferUsage as b, shaderStage, mapRead } from '../device/webgpu/flags'
import { kernel } from './kernel'
import { createPrimary } from './primary'
import { encodeDenoise } from './denoise/resident'
import { encodeDenoiseGL } from './denoise/resident-gl'
import { frameState, parameters, type ReconstructionInput } from './denoise/resident-state'
import type { Policy } from './policy'
import type { PackedScene } from './packing'
import type { Driver } from './device'
import { webScreen, glScreen } from './screen'
import type { ScreenLook } from './present-shader'
import { verifyGrid } from './native'

type Step = ReconstructionInput & {
  packed: PackedScene
  policy: Policy
  look: ScreenLook
  check: () => void
  refilter: boolean
  counters?: boolean
}
type Receipt = { bytes: number; counters?: number[]; commit(): void; discard(): void }
export interface Resident {
  frame(input: Step): Promise<Receipt>
  redisplay(look: ScreenLook): void
  dispose(): void
}

function unsupported(reason: string): never {
  return fail('trace.capability', ['resident'], reason)
}
export function residentSize(width: number, height: number, policy: Policy, limits: GPUSupportedLimits) {
  const light = width * height * 64
  if (
    light > Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize) ||
    Math.max(width, height) > limits.maxTextureDimension2D ||
    Math.ceil(Math.max(width, height) / 8) > limits.maxComputeWorkgroupsPerDimension ||
    ((policy.reuseDirect || policy.reuseIndirect) && limits.maxStorageBuffersPerShaderStage < 6)
  )
    unsupported(
      'Insufficient full-grid WebGPU storage for ' +
        width +
        '×' +
        height +
        ' (' +
        light +
        ' bytes per layer set)',
    )
  return light
}

async function extension(device: GPUDevice, packed: PackedScene, policy: Policy, measureRays: boolean) {
  const entries: GPUBindGroupLayoutEntry[] = []
  const add = (binding: number, type: GPUBufferBindingType) =>
    entries.push({ binding, visibility: shaderStage.compute, buffer: { type } })
  add(0, 'read-only-storage')
  add(1, 'read-only-storage')
  add(2, 'uniform')
  add(3, 'storage')
  if (policy.hybrid)
    entries.push({
      binding: 4,
      visibility: shaderStage.compute,
      texture: { sampleType: 'unfilterable-float' },
    })
  if (policy.reuseDirect || policy.reuseIndirect) {
    add(5, 'read-only-storage')
    add(6, 'storage')
    add(8, 'uniform')
  }
  if (measureRays) add(7, 'storage')
  const module = device.createShaderModule({
    code: kernel('webgpu', packed, false, { ...policy, measureRays }),
  })
  const layout = device.createBindGroupLayout({ entries })
  return device.createComputePipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module, entryPoint: 'main' },
  })
}

/** No staging buffers or CPU film in the ordinary live loop. Queue order protects all reuse. */
export function residentWeb(
  device: GPUDevice,
  driver: Driver,
  canvas: OffscreenCanvas,
  policy: Policy,
): Resident {
  const { width, height } = canvas
  const length = residentSize(width, height, policy, device.limits)
  const owned: GPUBuffer[] = []
  const allocate = (size: number, usage: number = b.storage | b.copyTarget | b.copySource) => {
    const buffer = device.createBuffer({ size, usage })
    owned.push(buffer)
    return buffer
  }
  const params = allocate(32, b.uniform | b.copyTarget)
  // A submission may be vetoed after encoding. Preserve the previous raw and guide layers too.
  const pair = () => ({ guides: allocate(length), light: allocate(length) })
  let currentFrame = pair(),
    scratch: ReturnType<typeof pair> | undefined
  const channels = Number(policy.reuseDirect) + Number(policy.reuseIndirect)
  const reservoirs = channels
    ? [allocate((channels * length) / 2), allocate((channels * length) / 2)]
    : []
  const previousCamera = channels ? allocate(64, b.uniform | b.copyTarget) : undefined
  // Measurement is an independent, lazily compiled variant. A timed run
  // following a diagnostic dispatch does not execute any counter operations.
  let counterBuffer: GPUBuffer | undefined
  let measured: GPUComputePipeline | undefined, unmeasured: GPUComputePipeline | undefined
  let primary: Awaited<ReturnType<typeof createPrimary>> | undefined
  let geometry: GPUBuffer | undefined, scene: GPUBuffer | undefined
  const screen = webScreen(device, canvas)
  let prior: ReturnType<typeof encodeDenoise> | undefined
  let lost = false
  device.lost.then(() => {
    lost = true
  })
  return {
    async frame(input) {
      const { packed, check, look } = input
      if (lost) unsupported('WebGPU session lost')
      if (policy.hybrid && packed.sceneHead[31] !== 0)
        unsupported('Hybrid visibility requires deterministic pinhole or orthographic rays')
      const next = input.refilter || !prior ? currentFrame : (scratch ??= pair())
      const { light, guides } = next
      const commands = device.createCommandEncoder({ label: 'trace.native' })
      let counter: GPUBuffer | undefined
      if (!input.refilter) {
        if (previousCamera) {
          const temporal = parameters(input, frameState(input), prior?.history)
          const view = temporal.subarray(12)
          // A veto invalidates candidate reuse across the view, including
          // secondary paths that could sample a changed emitter offscreen.
          if (!temporal[3] || input.reactive?.some(Boolean)) view[7] = -1
          device.queue.writeBuffer(previousCamera, 0, view)
        }
        const current = driver.computeInputs!()
        const { seed, maxBounces } = input.policy
        device.queue.writeBuffer(
          params,
          0,
          new Uint32Array([0, 0, width, height, 0, 1, maxBounces, seed]),
        )
        counter = input.counters ? (counterBuffer ??= allocate(64)) : undefined
        const pipeline = counter
          ? (measured ??= await extension(device, packed, policy, true))
          : channels || policy.hybrid
            ? (unmeasured ??= await extension(device, packed, policy, false))
            : undefined
        if (policy.hybrid && (!primary || current.geometry !== geometry || current.scene !== scene)) {
          const next = await createPrimary(device, packed, current.geometry, current.scene, params)
          primary?.destroy()
          primary = next
          geometry = current.geometry
          scene = current.scene
        }
        check()
        if (counter) commands.clearBuffer(counter)
        primary?.encode(commands)
        for (const guide of [true, false]) {
          const program = guide ? current.pipelines[1] : (pipeline ?? current.pipelines[0])
          const entries: GPUBindGroupEntry[] = [
            current.geometry,
            current.scene,
            params,
            guide ? guides : light,
          ].map((buffer, binding) => ({ binding, resource: { buffer } }))
          if (!guide && pipeline) {
            if (primary) entries.push({ binding: 4, resource: primary.texture.createView() })
            reservoirs.forEach((buffer, i) => entries.push({ binding: 5 + i, resource: { buffer } }))
            if (counter) entries.push({ binding: 7, resource: { buffer: counter } })
            if (previousCamera) entries.push({ binding: 8, resource: { buffer: previousCamera } })
          }
          const pass = commands.beginComputePass({ label: guide ? 'trace.guides' : 'trace.transport' })
          pass.setPipeline(program)
          pass.setBindGroup(
            0,
            device.createBindGroup({ layout: program.getBindGroupLayout(0), entries }),
          )
          pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8))
          pass.end()
        }
      }
      const result = encodeDenoise(device, commands, {
        ...input,
        light,
        guides,
        history: prior?.history,
      })
      let read: GPUBuffer | undefined
      try {
        screen.encode(commands, result.display, light, look)
        if (input.counters && counter) {
          read = device.createBuffer({ size: 64, usage: b.mapRead | b.copyTarget })
          commands.copyBufferToBuffer(counter, 0, read, 0, 64)
        }
        check()
        device.queue.submit([commands.finish()])
        const bytes =
          owned.reduce((n, x) => n + x.size, 0) + result.bytes + screen.bytes + (primary?.bytes ?? 0)
        let counters: number[] | undefined
        if (read) {
          await read.mapAsync(mapRead)
          counters = Array.from(new Uint32Array(read.getMappedRange()))
          read.unmap()
          if (counters[12])
            fail(
              'trace.overflow',
              ['resident', 'reservoir'],
              'Invalid sampling weights: ' + counters.join(','),
            )
        }
        check()
        return {
          bytes,
          counters,
          discard: result.dispose,
          commit() {
            prior?.dispose()
            prior = result
            if (!input.refilter) reservoirs.reverse()
            if (next !== currentFrame) {
              scratch = currentFrame
              currentFrame = next
            }
          },
        }
      } catch (e) {
        result.dispose()
        throw e
      } finally {
        read?.destroy()
      }
    },
    redisplay(look) {
      if (!prior || lost) return unsupported('No committed GPU frame')
      const commands = device.createCommandEncoder()
      screen.encode(commands, prior.display, currentFrame.light, look)
      device.queue.submit([commands.finish()])
    },
    dispose() {
      prior?.dispose()
      primary?.destroy()
      screen.dispose()
      owned.forEach((x) => x.destroy())
    },
  }
}

/** The fragment backend keeps the same four vec4 layers, with row zero at logical y=0. */
export function residentGL(
  gl: WebGL2RenderingContext,
  driver: Driver,
  canvas: OffscreenCanvas,
): Resident {
  const { width, height } = canvas
  verifyGrid([width, height], gl.drawingBufferWidth, gl.drawingBufferHeight, 'webgl2')
  if (Math.max(width, height) > gl.getParameter(gl.MAX_TEXTURE_SIZE))
    unsupported('Full-grid MRTs exceed texture limit')
  const make = () =>
    Array.from({ length: 4 }, () => {
      const t = gl.createTexture() ?? unsupported('Unable to allocate a resident layer')
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      return t
    })
  const pair = () => ({ light: make(), guides: make() })
  let currentFrame = pair(),
    scratch = pair()
  const fb = gl.createFramebuffer() ?? unsupported('Unable to allocate a resident framebuffer')
  const screen = glScreen(gl, canvas)
  let prior: Awaited<ReturnType<typeof encodeDenoiseGL>> | undefined
  return {
    async frame(input) {
      const next = input.refilter || !prior ? currentFrame : (scratch ??= pair())
      const { light, guides } = next
      if (!input.refilter) {
        const { seed, maxBounces } = input.policy
        const { programs } = driver.fragmentInputs!()
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
        gl.viewport(0, 0, width, height)
        for (const [i, targets] of [light, guides].entries()) {
          targets.forEach((tex, k) =>
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, tex, 0),
          )
          gl.drawBuffers(targets.map((_, k) => gl.COLOR_ATTACHMENT0 + k))
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            unsupported('Incomplete full-resolution tracing attachments')
          const prog = programs[i]
          gl.useProgram(prog)
          gl.uniform1i(gl.getUniformLocation(prog, 'dataTex'), 0)
          gl.uniform1i(gl.getUniformLocation(prog, 'paramTex'), 1)
          gl.uniform4ui(gl.getUniformLocation(prog, 'tile'), 0, 0, width, height)
          gl.uniform4ui(gl.getUniformLocation(prog, 'batch'), 0, 1, maxBounces, seed)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
        }
      }
      const result = await encodeDenoiseGL(gl, { ...input, light, guides, history: prior?.history })
      try {
        input.check()
        screen.draw(result.display, light, input.look)
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) unsupported('WebGL frame rejected')
        return {
          bytes: 256 * width * height + screen.bytes + result.bytes,
          discard: result.dispose,
          commit() {
            prior?.dispose()
            prior = result
            if (next !== currentFrame) {
              scratch = currentFrame
              currentFrame = next
            }
          },
        }
      } catch (e) {
        result.dispose()
        throw e
      }
    },
    redisplay(look) {
      if (!prior) return unsupported('No committed WebGL frame')
      screen.draw(prior.display, currentFrame.light, look)
    },
    dispose() {
      prior?.dispose()
      screen.dispose()
      gl.deleteFramebuffer(fb)
      for (const pair of [currentFrame, scratch])
        if (pair) [...pair.light, ...pair.guides].forEach((t) => gl.deleteTexture(t))
    },
  }
}
