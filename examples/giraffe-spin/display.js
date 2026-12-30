import { makeSkybox, skyFragment } from './skybox.js'
import { foliage, leafSpray, grassBite } from './foliage.js'
import { shadowFragment, skyVertex, vertex, fragment } from './shaders.js'
import { groundCover, grassland, horizon, tile, patch } from './savanna.js'
const { cos, sin, hypot, round } = Math
export function display(canvas, animal, food) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true })
  if (!gl) throw Error('이 브라우저에서 WebGL 2를 사용할 수 없습니다.')
  function program(v, f) {
    const p = gl.createProgram()
    for (const [stage, text] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ]) {
      const s = gl.createShader(stage)
      gl.shaderSource(s, text)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
      gl.attachShader(p, s)
      gl.deleteShader(s)
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p))
    const loc = {}
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const key = gl.getActiveUniform(p, i).name
      loc[key] = gl.getUniformLocation(p, key)
    }
    return { p, loc }
  }
  makeSkybox(gl, program)
  const sky = program(skyVertex, skyFragment),
    scene = program(vertex, fragment)
  const depth = program(vertex, shadowFragment)
  function mesh(data, hero = false) {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, hero ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW)
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, i === 3 ? 1 : 3, gl.FLOAT, false, 48, 12 * i)
    }
    gl.enableVertexAttribArray(5)
    gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 48, 40)
    if (hero) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, animal.rest, gl.STATIC_DRAW)
      gl.enableVertexAttribArray(4)
      gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 12, 0)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, animal.ix, gl.STATIC_DRAW)
    }
    return { buffer, vao, count: data.length / 12 }
  }
  // Share one small mesh between every root. The extra 4 curved grass
  // blades use the same instance buffer and are drawn only for near patches.
  const corners = [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]
  for (let i = 0; i < 4; i++)
    corners.push(-1, 0, 1, 0, -1, 0.57, -1, 0.57, 1, 0, 1, 0.57, -1, 0.57, 1, 0.57, 0, 1)
  const card = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, card)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW)
  const sprig = leafSpray(),
    blades = grassBite()
  const twig = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, twig)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...sprig, ...blades]), gl.STATIC_DRAW)
  function instances(data, leaves = false, edible = data.length) {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, leaves ? twig : card)
    if (leaves) {
      gl.enableVertexAttribArray(4)
      gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 20, 0)
    }
    gl.enableVertexAttribArray(5)
    gl.vertexAttribPointer(5, 2, gl.FLOAT, false, leaves ? 20 : 0, leaves ? 12 : 0)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    const dimensions = new Float32Array(2)
    if (edible)
      food.add(data.subarray(0, edible), leaves, (i, k) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        const slot = i + (leaves ? 5 : 3)
        dimensions[0] = data[slot] * k
        dimensions[1] = data[slot + 1] * k
        gl.bufferSubData(gl.ARRAY_BUFFER, slot * 4, dimensions, 0, leaves ? 1 : 2)
      })
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12)
      gl.vertexAttribDivisor(i, 1)
    }
    return { vao, buffer, count: data.length / 9 }
  }
  const morsel = new Float32Array(9),
    carried = instances(morsel, true, 0)
  const player = mesh(animal.vertices, true),
    ridge = mesh(horizon()),
    land = []
  for (let x = -tile / 2; x < tile / 2; x += patch)
    for (let z = -tile / 2; z < tile / 2; z += patch) {
      const { geometry, shoots, crownFloats } = grassland(x, z)
      land.push({
        ...mesh(geometry),
        leaves: shoots.length ? instances(shoots, true, crownFloats) : null,
        grass: instances(groundCover(x, z)),
        x: x + patch * 0.5,
        z: z + patch * 0.5,
      })
    }
  const resolution = 1536
  const map = gl.createTexture(),
    frame = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
  gl.bindTexture(gl.TEXTURE_2D, map)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, resolution, resolution)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0)
  gl.drawBuffers([gl.NONE])
  gl.readBuffer(gl.NONE)
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
    throw Error('Shadow framebuffer')
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, foliage())
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  return ({ time, position, center, distance, yaw, pitch, angle, focal, feeding }) => {
    if (feeding?.sprig) {
      const { size } = feeding.rig
      morsel.set(animal.mouth)
      morsel[3] = -angle - 1.57 + 0.84
      morsel[4] = (feeding.leaves ? -0.48 : -0.19) + 0.29 * feeding.chew
      morsel[5] = size * 0.44 * feeding.sprig
      morsel.set([0.47, 0.69, 0.098], 6)
      gl.bindBuffer(gl.ARRAY_BUFFER, carried.buffer)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, morsel)
    }
    const right = [cos(yaw), 0, -sin(yaw)],
      forward = [-sin(yaw) * cos(pitch), -sin(pitch), -cos(yaw) * cos(pitch)]
    const up = [-sin(pitch) * sin(yaw), cos(pitch), -sin(pitch) * cos(yaw)]
    const eye = center.map((x, i) => x - distance * forward[i])
    const aspect = canvas.width / canvas.height
    gl.bindBuffer(gl.ARRAY_BUFFER, player.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, animal.vertices)
    function use({ p, loc }) {
      gl.useProgram(p)
      gl.uniform3fv(loc.right, right)
      gl.uniform3fv(loc.forward, forward)
      gl.uniform3fv(loc.up, up)
      gl.uniform3fv(loc.eye, eye)
      gl.uniform3fv(loc.focus, center)
      gl.uniform2f(loc.lens, focal / aspect, focal)
      gl.uniform1f(loc.clock, time)
      return loc
    }
    for (const shadow of [true, false]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow ? frame : null)
      gl.viewport(0, 0, shadow ? resolution : canvas.width, shadow ? resolution : canvas.height)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      if (!shadow) {
        gl.uniform1i(use(sky).skybox, 2)
        gl.bindVertexArray(null)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      const u = use(shadow ? depth : scene)
      gl.uniform1i(u.plants, 1)
      gl.uniform1i(u.pass, shadow ? 1 : 0)
      if (!shadow) {
        gl.uniform1i(u.kind, 2)
        gl.uniform3f(u.move, center[0], -1.55, center[2])
        gl.bindVertexArray(ridge.vao)
        gl.drawArrays(gl.TRIANGLES, 0, ridge.count)
      }
      gl.uniform1i(u.kind, 0)
      const camera = shadow ? center : eye
      for (const batch of land) {
        const x = tile * round((camera[0] - batch.x) / tile),
          z = tile * round((camera[2] - batch.z) / tile)
        const dx = batch.x + x - camera[0],
          dz = batch.z + z - camera[2]
        const depth = dx * forward[0] + dz * forward[2]
        if (
          shadow
            ? hypot(dx, dz) > 30
            : depth < -10 ||
              hypot(dx, dz) > 45 ||
              Math.abs(dx * right[0] + dz * right[2]) > 12 + ((depth + 7) * aspect) / focal
        )
          continue
        gl.uniform3f(u.move, x, 0, z)
        gl.bindVertexArray(batch.vao)
        gl.drawArrays(gl.TRIANGLES, 0, batch.count)
        const radius = hypot(dx, dz)
        if (batch.leaves && radius < 34) {
          gl.uniform1i(u.kind, 4)
          gl.bindVertexArray(batch.leaves.vao)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, sprig.length / 5, batch.leaves.count)
          gl.uniform1i(u.kind, 0)
        }
        if (radius < (shadow ? 20 : 37)) {
          gl.uniform1i(u.kind, 3)
          gl.bindVertexArray(batch.grass.vao)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, batch.grass.count)
          if (!shadow && radius < 15) gl.drawArraysInstanced(gl.TRIANGLES, 6, 36, batch.grass.count)
          gl.uniform1i(u.kind, 0)
        }
      }
      if (feeding?.sprig) {
        gl.uniform3f(u.move, 0, 0, 0)
        gl.uniform1i(u.kind, 4)
        gl.bindVertexArray(carried.vao)
        gl.drawArraysInstanced(
          gl.TRIANGLES,
          feeding.leaves ? 0 : sprig.length / 5,
          (feeding.leaves ? sprig : blades).length / 5,
          1,
        )
      }
      gl.uniform1i(u.kind, 1)
      gl.uniform3fv(u.move, position)
      gl.uniform2f(u.turn, cos(angle), sin(angle))
      gl.bindVertexArray(player.vao)
      gl.drawElements(gl.TRIANGLES, animal.ix.length, gl.UNSIGNED_SHORT, 0)
    }
  }
}
