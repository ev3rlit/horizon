import { Mesh, type Scene, type Camera, type WebGPURenderer } from 'three/webgpu'
import { shaderDevice, programSources } from './diagnostics'

// The spare shaders never become a live program. Three r187 compileAsync
// may resolve even if the backend reports a link or pipeline error.
function link(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram(),
    vs = gl.createShader(gl.VERTEX_SHADER),
    fs = gl.createShader(gl.FRAGMENT_SHADER)
  try {
    if (!program || !vs || !fs) throw new Error('WebGL 2 검사 자원을 만들 수 없습니다.')
    gl.shaderSource(vs, vertex)
    gl.shaderSource(fs, fragment)
    gl.compileShader(vs)
    gl.compileShader(fs)
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(
        gl.getShaderInfoLog(fs)?.trim() ||
          gl.getShaderInfoLog(vs)?.trim() ||
          gl.getProgramInfoLog(program)?.trim() ||
          'WebGL 2 링크 실패',
      )
  } finally {
    gl.deleteProgram(program)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
  }
}
async function checkModule(device: GPUDevice, code: string) {
  device.pushErrorScope('validation')
  let module: GPUShaderModule
  let status: Promise<GPUError | null>
  try {
    module = device.createShaderModule({ code })
  } finally {
    // Pop before the first await. An unrelated frame must not enter this scope.
    status = device.popErrorScope()
  }
  const [info, error] = await Promise.all([module.getCompilationInfo(), status])
  const first = info.messages.find((m) => m.type === 'error')
  if (first) throw new Error('WGSL ' + first.lineNum + '행 ' + first.linePos + '열 · ' + first.message)
  if (error) throw new Error(error.message)
}

// This is a development-only check. Never performed in the frame loop.
export async function checkPrograms(gpu: WebGPURenderer, scene: Scene, camera: Camera) {
  const device = shaderDevice(gpu)
  const seen = new Set<string>()
  const checks: Promise<void>[] = []
  try {
    const programs: { vertex: string; fragment: string }[] = []
    scene.traverse((object) => {
      if (object instanceof Mesh) programs.push(programSources(gpu, scene, camera, object))
    })
    for (const { vertex, fragment } of programs) {
      if (!device) {
        if (!seen.has(vertex + '\0' + fragment)) {
          seen.add(vertex + '\0' + fragment)
          link(gpu.getContext() as WebGL2RenderingContext, vertex, fragment)
        }
        continue
      }
      for (const code of [vertex, fragment]) {
        if (seen.has(code)) continue
        seen.add(code)
        checks.push(checkModule(device, code))
      }
    }
    const results = await Promise.allSettled(checks)
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  } catch (error) {
    throw new Error(
      '셰이더 컴파일 오류 · ' + (error instanceof Error ? error.message : String(error)).slice(0, 440),
      { cause: error },
    )
  }
}
