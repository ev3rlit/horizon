import { createWebGL2Device, type WebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice, type WebGPUDevice } from '../../src/device/webgpu'
import { frame, present, simpleToneMap, surfaces, standardMaterial } from '../../src/features'
import { render } from '../../src/render'
import { sceneData } from '../../src/host'
import { receiverPass } from '../../src/radiance/device-receiver'
import { bandPass } from '../../src/radiance/device'
import { openFieldView } from '../../src/radiance/recovery'
import type { FieldFrame } from '../../src/radiance/field-program'
import { observe, wall, world } from './radiance-receiver.entry'

type Backend = 'webgpu' | 'webgl2'
const mirror = { ...wall, kind: 'mirror', eye: [0.5, 0.5, 2] } as const
function code(error: unknown) {
  return (error as { data?: { code?: string } })?.data?.code ?? String(error)
}
function rejected(guard: () => void) {
  try {
    guard()
    return 'accepted'
  } catch (error) {
    return code(error)
  }
}
const input = (field: FieldFrame) => ({ time: field.version.at / 60, delta: 1 / 60 })
async function open(
  backend: Backend,
  pass: ReturnType<typeof receiverPass> | ReturnType<typeof bandPass>,
) {
  const canvas = document.createElement('canvas')
  canvas.width = 1920
  canvas.height = 1080
  document.body.append(canvas)
  const devices: (WebGPUDevice | WebGL2Device)[] = []
  const reasons: string[] = []
  const preview = render.feature(
    'lab.preview',
    { category: 'debug', description: 'Inspect the linear observation.' },
    render.pass.image('lab.signal', {
      reads: [render.read(pass.output, { as: 'observed' })],
      writes: [render.write('scene.resolved', { as: 'color', stage: 'resolve' })],
      program: render.wgsl`
        fn kernel(id:vec3u) -> Out {
          let value=textureLoad(observed,vec2i(0),0).x;
          return Out(vec4f(vec3f(value),1.0));
        }
      `,
    }),
  )
  const session = await openFieldView(
    async (reason) => {
      if (reason !== undefined) reasons.push(reason)
      const device =
        backend === 'webgpu'
          ? await createWebGPUDevice({ canvas, debug: true })
          : await createWebGL2Device({ canvas, debug: true })
      devices.push(device)
      return device
    },
    {
      id: 'field',
      world,
      retain: true,
      size: [1920, 1080],
      document: render.define(
        'recovery',
        sceneData({ textureSize: 64 }),
        frame(),
        surfaces(),
        standardMaterial('stone'),
        pass.document,
        preview,
        simpleToneMap(),
        present(),
      ),
      camera: { position: mirror.eye, rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
    },
    pass,
  )
  function read(field: FieldFrame, replay = false) {
    return session.capture(field, input(field), { replay }).then(({ generation, pixels, guard }) => {
      guard()
      const report = session.view.inspect()
      return {
        guard,
        record: {
          generation,
          at: field.version.at,
          revision: field.version.revision,
          submission: report.submission,
          gpu: Array.from(pixels.data.slice(0, 4)),
          upload: report.metrics['render.field.uploaded'] ?? 0,
          reused: report.metrics['render.field.reused'] ?? 0,
        },
      }
    })
  }
  async function lose() {
    const device = devices.at(-1)!
    const generation = session.view.deviceGeneration
    const start = performance.now()
    let native: string
    if (backend === 'webgl2') {
      const gl = (device as WebGL2Device).gpu
      const extension = gl.getExtension('WEBGL_lose_context')
      if (!extension) throw Error('WEBGL_lose_context unavailable')
      const lost = new Promise<void>((resolve) =>
        canvas.addEventListener('webglcontextlost', () => resolve(), { once: true }),
      )
      const restored = new Promise<void>((resolve) =>
        canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true }),
      )
      extension.loseContext()
      await lost
      if (!gl.isContextLost()) throw Error('Context remained active')
      await new Promise((resolve) => setTimeout(resolve, 20))
      extension.restoreContext()
      await restored
      if (gl.isContextLost()) throw Error('Context did not restore')
      native = 'webglcontextlost/webglcontextrestored'
    } else {
      const gpu = (device as WebGPUDevice).gpu
      gpu.destroy()
      native = (await gpu.lost).reason
    }
    const reason = await device.lost
    await session.ready()
    const current = devices.at(-1)!
    return {
      native,
      reason,
      replaced: session.device === current && current !== device,
      renewed: backend === 'webgl2' || device.gpu !== current.gpu,
      elapsedMs: performance.now() - start,
      callbacks: reasons.length,
      previous: generation,
      next: session.view.deviceGeneration,
    }
  }
  return {
    session,
    lose,
    read,
    dispose() {
      session.dispose()
      canvas.remove()
    },
  }
}
async function run(backend: Backend) {
  const lit = observe(3),
    dark = observe(6),
    restored = observe(7)
  const indirect = receiverPass(lit.frame, wall, lit.target)
  const reflected = bandPass(lit.frame, [mirror])
  const gi = await open(backend, indirect)
  const specular = await open(backend, reflected)
  try {
    const first = await gi.read(lit.frame)
    const eye = await specular.read(lit.frame)
    const pending = gi.read(lit.frame).then(
      (value) => ({ value }),
      (error) => ({ error: code(error) }),
    )
    const loss = await gi.lose()
    const old = await pending
    const rejectedRead = 'error' in old ? old.error : rejected(old.value.guard)
    const prior = rejected(first.guard)
    eye.guard()
    const recovery = await gi.read(lit.frame)
    const separate = await specular.read(lit.frame)
    // Destroy the mirror device while its read is pending. Only the new
    // generation may supply a retried result, with exactly the original pin.
    const retry = specular.read(lit.frame, true)
    const mirrorLoss = await specular.lose()
    const replayed = await retry
    replayed.guard()
    const staleMirror = rejected(eye.guard)
    const recoveredMirror = await specular.read(lit.frame)
    recovery.guard()
    // Power is edited after the next loss, before replacement has rendered.
    const lost = gi.session.device.lost
    const losing = gi.lose()
    await lost
    indirect.update(dark.frame, dark.target)
    reflected.update(dark.frame)
    const whileLost = gi.read(dark.frame)
    const secondLoss = await losing
    const outage = await whileLost
    const darkMirror = await specular.read(dark.frame)
    const staleEdit = rejected(recoveredMirror.guard)
    indirect.update(restored.frame, restored.target)
    reflected.update(restored.frame)
    const on = await gi.read(restored.frame)
    const brightMirror = await specular.read(restored.frame)
    const cpu = [lit, dark, restored].map((s) => ({ gi: s.cpu, mirror: s.frame.evaluate(mirror).value }))
    return {
      backend,
      cpu,
      prior,
      rejectedRead,
      staleMirror,
      staleEdit,
      loss,
      mirrorLoss,
      secondLoss,
      gi: [first, recovery, outage, on].map((x) => x.record),
      mirror: [eye, separate, recoveredMirror, darkMirror, brightMirror].map((x) => x.record),
      retry: replayed.record,
    }
  } finally {
    gi.dispose()
    specular.dispose()
    for (const sample of [lit, dark, restored]) sample.frame.release()
  }
}
export type Scope = { recoverField: typeof run }
;(globalThis as unknown as Scope).recoverField = run
