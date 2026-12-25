import { type Patch, deck } from './snow'
import { pick } from './layout'
import {
  survey,
  type Payload,
  type Lamp,
  type Group,
  type Atlas,
  paint,
  lights,
  packSnow,
  ridge,
  lens,
  near,
  far,
} from './scene'
import { geometryCache } from './cache'
import type { Camera } from '../../../packages/reference/src/scene'
import vertex from './geometry.vert.glsl'
import surface from './surface.frag.glsl'
import develop from './develop.frag.glsl'

type GL = WebGL2RenderingContext
const filmVertex = `precision highp float;
out vec2 uv;
void main(){
 uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 gl_Position=vec4(2.*uv-1.,0.,1.);
}`
function program(gl: GL, vs: string, fs: string) {
  const pipeline = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, '#version 300 es\n' + source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? 'GLSL')
    gl.attachShader(pipeline, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(pipeline)
  if (!gl.getProgramParameter(pipeline, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(pipeline) ?? 'Link')
  const locations = new Map<string, WebGLUniformLocation | null>()
  function at(name: string) {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(pipeline, name))
    return locations.get(name)!
  }
  const use = () => gl.useProgram(pipeline)
  return { at, use }
}

async function inflate(encoded: string) {
  const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  const stream = new Blob([raw.buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// Lamp selection is static. Rank by maximum projected area in a 2 m cell
// and keep a small list instead of visiting all emitters at every fragment.
export function lightGrid(lamps: Lamp[]) {
  const w = Math.ceil(survey.width / 2),
    h = Math.ceil(survey.length / 2)
  const ids = new Uint8Array(w * h * 8).fill(255)
  const light = new Float32Array(lamps.length * 12)
  for (const [i, { p, n, rgb, area }] of lamps.entries()) {
    light.set([...p, area, ...n, 0, ...rgb, 0], 12 * i)
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const near = lamps
        .map(({ p, area, rgb }, i) => {
          const dx = Math.max(0, Math.abs(p[0] - survey.x - 2 * x - 1) - 1)
          const dz = Math.max(0, Math.abs(-p[2] - survey.d - 2 * y - 1) - 1)
          const d = dx * dx + dz * dz
          return { i, value: d > 96 ? 0 : (rgb[0] * area) / (d + 0.8) }
        })
        .filter((l) => l.value > 0)
        .sort((a, b) => b.value - a.value)
        .slice(0, 8)
      ids.set(
        near.map((l) => l.i),
        8 * (y * w + x),
      )
    }
  return { ids, w: w * 2, h, light }
}

export async function renderer(canvas: HTMLCanvasElement, pack: Payload, snow: Uint8Array<ArrayBuffer>) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })
  if (!gl) throw Error('이 장면에는 WebGL 2를 지원하는 브라우저가 필요합니다.')
  const [base, hardware, exposure, fields, finishes] = await Promise.all(
    (['base', 'hardware', 'exposure', 'fields', 'finishes'] as const).map(async (key) => {
      const bytes = await inflate(pack.bytes[key])
      pack.bytes[key] = ''
      return bytes
    }),
  )
  const multi = gl.getExtension('WEBGL_multi_draw')
  const vert = (multi ? '#extension GL_ANGLE_multi_draw : require\n#define MULTI\n' : '') + vertex
  const pipeline = program(
    gl,
    vert,
    `#define PAINT ${paint}\n#define LIGHTS ${lights}\n#define DECK ${packSnow}\n#define CAP ${ridge}\n` +
      surface,
  )
  const display = program(gl, filmVertex, develop)
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const cache = geometryCache(gl, pack, base, hardware)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.disable(gl.DITHER)
  const array = gl.TEXTURE_2D_ARRAY,
    image = gl.TEXTURE_2D
  pipeline.use()
  let unit = 0
  function sampler(name: string, kind: number, program = pipeline) {
    const texture = gl!.createTexture()
    const slot = unit++
    const bind = () => {
      gl!.activeTexture(gl!.TEXTURE0 + slot)
      gl!.bindTexture(kind, texture)
    }
    bind()
    gl!.uniform1i(program.at(name), slot)
    return { texture, bind }
  }
  function texture2d(name: string, linear = false, program = pipeline) {
    const data = sampler(name, image, program)
    for (const p of [gl!.TEXTURE_WRAP_S, gl!.TEXTURE_WRAP_T])
      gl!.texParameteri(image, p, gl!.CLAMP_TO_EDGE)
    for (const p of [gl!.TEXTURE_MAG_FILTER, gl!.TEXTURE_MIN_FILTER])
      gl!.texParameteri(image, p, linear ? gl!.LINEAR : gl!.NEAREST)
    return data
  }
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  let mappedBytes = 0
  function atlas(prefix: string, info: Atlas, bytes: Uint8Array<ArrayBuffer>) {
    const { size, count } = info
    const n = size * size
    if (bytes.length !== count * n * 7) throw Error('Unexpected material bank size')
    const levels = Math.log2(size) + 1
    for (const [name, internal, format, type, start] of [
      ['Color', gl!.RGB565, gl!.RGB, gl!.UNSIGNED_SHORT_5_6_5, 0],
      ['Normal', gl!.RGBA8, gl!.RGBA, gl!.UNSIGNED_BYTE, 2],
      [prefix === 'field' ? 'Height' : 'Lamp', gl!.R8, gl!.RED, gl!.UNSIGNED_BYTE, 6],
    ] as const) {
      sampler(prefix + name, array)
      gl!.texStorage3D(array, levels, internal, size, size, count)
      for (let z = 0; z < count; z++) {
        const offset = (z * 7 + start) * n
        const data =
          start === 0
            ? new Uint16Array(bytes.buffer, offset, n)
            : bytes.subarray(offset, offset + n * (start === 2 ? 4 : 1))
        gl!.texSubImage3D(array, 0, 0, 0, z, size, size, 1, format, type, data)
      }
      gl!.texParameteri(array, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR_MIPMAP_LINEAR)
      gl!.texParameteri(array, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR)
      if (aniso)
        gl!.texParameterf(
          array,
          aniso.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(4, gl!.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
        )
      gl!.generateMipmap(array)
    }
    mappedBytes += (7 * count * (4 * n - 1)) / 3
  }
  atlas('field', pack.library.fields, fields)
  atlas('kit', pack.library.finishes, finishes)
  const upload = texture2d('depthMap', true).bind
  gl.texImage2D(image, 0, gl.RG8, deck.columns, deck.rows, 0, gl.RG, gl.UNSIGNED_BYTE, snow)
  texture2d('skyline')
  gl.texImage2D(
    image,
    0,
    gl.R16UI,
    survey.size,
    survey.size,
    0,
    gl.RED_INTEGER,
    gl.UNSIGNED_SHORT,
    new Uint16Array(exposure.buffer),
  )
  const grid = lightGrid(pack.lamps)
  texture2d('lamps')
  gl.texImage2D(image, 0, gl.RGBA32F, 3, pack.lamps.length, 0, gl.RGBA, gl.FLOAT, grid.light)
  texture2d('nearby')
  gl.texImage2D(image, 0, gl.RGBA8UI, grid.w, grid.h, 0, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, grid.ids)
  const transforms = texture2d('basis')
  const rows = Math.ceil(pack.instances.length / 64)
  const basis = new Float32Array(rows * 256 * 4)
  gl.texStorage2D(image, 1, gl.RGBA32F, 256, rows)
  gl.uniform3fv(pipeline.at('tint[0]'), new Float32Array(pack.palette.flat()))
  gl.uniform4fv(
    pipeline.at('layers[0]'),
    new Float32Array(
      pack.library.finishes.layers.flatMap((m) => [
        m.layer,
        Number(!!m.glass),
        m.glass && m.asset === 'industrial_wall_lamp' ? 2 : m.emission ? 1 : 0,
        m.name.endsWith('_brick_doors') ? -1 : Number(m.asset === 'exterior_aircon_unit'),
      ]),
    ),
  )
  gl.uniform4f(pipeline.at('deck'), deck.x, deck.d, deck.width, deck.length)
  gl.uniform4f(pipeline.at('survey'), survey.x, survey.d, survey.width, survey.length)
  display.use()
  const color = texture2d('scene', true, display)
  gl.texParameteri(image, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(image, gl.TEXTURE_MAX_LEVEL, 4)
  const depth = texture2d('zbuffer', false, display)
  const buffer = gl.createFramebuffer()
  let width = 0,
    height = 0,
    stepBytes = 0
  function slab(zone?: Patch) {
    upload()
    const {
      left,
      top,
      width: w,
      height: h,
    } = zone ?? { left: 0, top: 0, width: deck.columns, height: deck.rows }
    gl!.pixelStorei(gl!.UNPACK_ROW_LENGTH, deck.columns)
    gl!.texSubImage2D(
      image,
      0,
      left,
      top,
      w,
      h,
      gl!.RG,
      gl!.UNSIGNED_BYTE,
      snow,
      2 * (top * deck.columns + left),
    )
    gl!.pixelStorei(gl!.UNPACK_ROW_LENGTH, 0)
    stepBytes += 2 * w * h
  }
  function hitsDeck(s: number, t: number) {
    if (s < 0 || s >= 1 || t < 0 || t >= 1) return false
    const point = new Uint8Array(4)
    gl!.bindFramebuffer(gl!.READ_FRAMEBUFFER, buffer)
    gl!.readPixels(
      Math.floor(s * width),
      height - 1 - Math.floor(t * height),
      1,
      1,
      gl!.RGBA,
      gl!.UNSIGNED_BYTE,
      point,
    )
    gl!.bindFramebuffer(gl!.READ_FRAMEBUFFER, null)
    return point[3] === 255
  }
  function check(context: string) {
    const status = gl!.getError()
    if (status !== gl!.NO_ERROR) throw Error(context + ' · WebGL ' + status)
  }
  check('장면 준비')
  const history = new Map<number, number>()
  const current = new Int32Array(pack.instances.length).fill(-1)
  const counts = new Int32Array(128),
    offsets = new Int32Array(128),
    starts = new Int32Array(128),
    instances = new Int32Array(128)
  function draw(camera: Camera, amount: number, tolerance: number, reset = false) {
    const g = gl!
    if (reset) history.clear()
    g.bindFramebuffer(g.FRAMEBUFFER, buffer)
    if (width !== canvas.width || height !== canvas.height) {
      width = canvas.width
      height = canvas.height
      color.bind()
      g.texImage2D(image, 0, g.RGBA8, width, height, 0, g.RGBA, g.UNSIGNED_BYTE, null)
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, image, color.texture, 0)
      depth.bind()
      g.texImage2D(
        image,
        0,
        g.DEPTH_COMPONENT24,
        width,
        height,
        0,
        g.DEPTH_COMPONENT,
        g.UNSIGNED_INT,
        null,
      )
      g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, image, depth.texture, 0)
      if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE)
        throw Error('Incomplete frame')
    }
    const cam = lens(camera, width, height)
    const groups = new Map<Group, number[]>()
    const histogram = [0, 0, 0, 0, 0]
    let triangles = 0,
      original = 0,
      modules = 0,
      fullModules = 0
    const begin = cache.stats.written
    g.bindVertexArray(vao)
    for (let i = 0; i < pack.instances.length; i++) {
      const item = pack.instances[i]
      if (!cam.visible(item) || (!amount && item.name === 'Cornice')) continue
      const part = pack.archive.parts[item.name]
      let level = 0
      if (part) {
        level = pick(pack.archive, item, cam.p, cam.z, cam.focal, tolerance, history.get(i))
        history.set(i, level)
        histogram[level]++
        fullModules += part.cuts[0].triangles
        modules += part.cuts[level].triangles
      }
      const group = cache.get(item.name, level)
      const count = group.count / 3
      triangles += count
      original += part ? part.cuts[0].triangles : count
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group)!.push(i)
    }
    let batch = 0,
      order = 0,
      dirty = false
    if (groups.size > counts.length) throw Error('Too many refinements')
    for (const [{ count, offset }, ids] of groups) {
      counts[batch] = count
      offsets[batch] = offset
      starts[batch] = order
      instances[batch] = ids.length
      for (const i of ids) {
        if (current[order] !== i) {
          current[order] = i
          const { u, v, w, p, override, wear } = pack.instances[i]
          basis.set([...u, override ?? -1, ...v, wear / 255, ...w, 0, ...p, 0], 16 * order)
          dirty = true
        }
        order++
      }
      batch++
    }
    transforms.bind()
    const rows = dirty ? Math.ceil(order / 64) : 0
    if (rows) g.texSubImage2D(image, 0, 0, 0, 256, rows, g.RGBA, g.FLOAT, basis)
    g.viewport(0, 0, width, height)
    const uniforms = (pass: typeof pipeline) => {
      pass.use()
      g.uniform3fv(pass.at('eye'), new Float32Array(cam.p))
      g.uniformMatrix3fv(pass.at('camera'), false, new Float32Array([...cam.x, ...cam.y, ...cam.z]))
      g.uniform4f(
        pass.at('projection'),
        cam.fx,
        cam.fy,
        (far + near) / (far - near),
        (-2 * far * near) / (far - near),
      )
      g.uniform1f(pass.at('amount'), amount)
    }
    uniforms(pipeline)
    g.enable(g.DEPTH_TEST)
    g.clearColor(0.174, 0.325, 0.429, 0)
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT)
    if (multi && batch) {
      g.uniform1iv(pipeline.at('first[0]'), starts)
      multi.multiDrawElementsInstancedWEBGL(
        g.TRIANGLES,
        counts,
        0,
        g.UNSIGNED_INT,
        offsets,
        0,
        instances,
        0,
        batch,
      )
    } else
      for (let i = 0; i < batch; i++) {
        g.uniform1i(pipeline.at('start'), starts[i])
        g.drawElementsInstanced(g.TRIANGLES, counts[i], g.UNSIGNED_INT, offsets[i], instances[i])
      }
    g.bindVertexArray(null)
    g.bindFramebuffer(g.FRAMEBUFFER, null)
    g.disable(g.DEPTH_TEST)
    color.bind()
    g.generateMipmap(image)
    uniforms(display)
    g.drawArrays(g.TRIANGLES, 0, 3)
    check('화면 출력')
    return {
      triangles,
      original,
      modules,
      fullModules,
      histogram,
      visible: order,
      groups: batch,
      multi: !!multi,
      calls: (multi && batch ? 1 : batch) + 1,
      cache: { ...cache.stats },
      mappedBytes,
      stepBytes,
      transformBytes: rows * 4096,
      geometryBytes: cache.stats.written - begin,
      width,
      height,
    }
  }
  return { draw, slab, hitsDeck }
}
