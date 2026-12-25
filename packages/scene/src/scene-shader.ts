import * as T from 'three'
import type { SceneState } from '../../../src/engine/scene'
import { EngineFault, issue, type SourcePath } from '../../../src/engine/result'

type Format = 'float' | 'vec2' | 'vec3' | 'vec4' | 'sampler2D'
type Signature = { inputs: Readonly<Record<string, Format>> }
/** Full GLSL programs or insertions into a host-provided surface. The host owns
 * this executable code. The scene only names the implementation and its inputs. */
export type GLSLProgram = Signature &
  (
    | { kind: 'program'; vertex: string; fragment: string }
    | { kind: 'surface'; vertex?: string; color?: string; normal?: string; fragment?: string }
  )
function invalid(code: string, path: SourcePath, id: string): never {
  throw new EngineFault(issue('scene.' + code, { phase: 'effect', path, context: { id } }))
}
export function linkPrograms(
  state: SceneState,
  library: ReadonlyMap<string, GLSLProgram> | undefined,
  textures: ReadonlyMap<string, T.Texture>,
) {
  const bound = new Map<
    string,
    { code: GLSLProgram; uniforms: Record<string, T.IUniform>; header: string; key: string }
  >()
  for (const { item, source } of state.plan.resources) {
    if (item.kind !== 'shader') continue
    const code = library?.get(item.program)
    if (!code) invalid('program', [...source, 'program'], item.program)
    if (
      code.kind === 'program'
        ? !code.vertex.trim() || !code.fragment.trim()
        : ![code.vertex, code.color, code.normal, code.fragment].some((s) => s?.trim())
    )
      invalid('source', [...source, 'program'], item.program)
    bound.set(item.id, {
      code: { ...code },
      uniforms: Object.create(null),
      header: '',
      key: JSON.stringify(code),
    })
  }
  state.plan.uniforms.forEach(({ item, shader, width, source }, index) => {
    const entry = bound.get(shader)!
    const { name } = item
    const format = item.kind === 'texture' ? 'sampler2D' : width === 1 ? 'float' : 'vec' + width
    if (!Object.hasOwn(entry.code.inputs, name) || entry.code.inputs[name] !== format)
      invalid('uniformType', [...source, 'name'], name)
    if (
      name.startsWith('gl_') ||
      name.includes('__') ||
      name in Object.prototype ||
      [
        'modelMatrix',
        'viewMatrix',
        'projectionMatrix',
        'modelViewMatrix',
        'normalMatrix',
        'cameraPosition',
        'isOrthographic',
        'position',
        'normal',
        'uv',
        'color',
        'instanceMatrix',
        'instanceColor',
      ].includes(name)
    )
      invalid('uniformName', [...source, 'name'], name)
    entry.header += 'uniform ' + format + ' ' + name + ';\n'
    const data = state.uniforms[index]
    entry.uniforms[name] =
      item.kind === 'texture'
        ? { value: textures.get(item.texture)! }
        : width === 1
          ? {
              get value() {
                return data[0]
              },
            }
          : { value: data }
  })
  for (const { item, source } of state.plan.resources) {
    if (item.kind !== 'shader') continue
    const entry = bound.get(item.id)!
    for (const name of Object.keys(entry.code.inputs))
      if (!Object.hasOwn(entry.uniforms, name)) invalid('uniformMissing', [...source, 'uniforms'], name)
  }
  function program(id: string, path: SourcePath) {
    const { code, header, uniforms } = bound.get(id)!
    if (code.kind !== 'program') invalid('shaderKind', path, id)
    return { vertexShader: header + code.vertex, fragmentShader: header + code.fragment, uniforms }
  }
  function surface(id: string, path: SourcePath, mat: T.Material) {
    const { code, header, uniforms, key } = bound.get(id)!
    if (code.kind !== 'surface' || (code.normal && mat instanceof T.MeshBasicMaterial))
      invalid('shaderKind', path, id)
    function after(source: string, anchor: string, extra?: string) {
      if (!extra) return source
      const token = '#include <' + anchor + '>'
      if (!source.includes(token)) invalid('shaderStage', path, anchor)
      return source.replace(token, () => token + '\n' + extra + '\n')
    }
    mat.customProgramCacheKey = () => key + header
    mat.onBeforeCompile = (shader) => {
      for (const name of Object.keys(uniforms)) {
        if (name in shader.uniforms) invalid('uniformName', path, name)
        shader.uniforms[name] = uniforms[name]
      }
      shader.vertexShader = header + after(shader.vertexShader, 'begin_vertex', code.vertex)
      let fragment = after(shader.fragmentShader, 'color_fragment', code.color)
      fragment = after(fragment, 'normal_fragment_begin', code.normal)
      shader.fragmentShader = header + after(fragment, 'opaque_fragment', code.fragment)
    }
  }
  return { program, surface }
}
