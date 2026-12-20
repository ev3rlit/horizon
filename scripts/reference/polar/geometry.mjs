// Inlined with a compact scene by batches.ts. No module, network or GPU
// dependency in the photograph comparison page.
const byId = (id) => document.getElementById(id)
const canvas = byId('view')
canvas.width = model.width
canvas.height = model.height
const params = new URLSearchParams(location.search)
const probe = params.has('ids')
const unculled = params.has('all')
const gl = canvas.getContext('webgl2', { antialias: !probe, alpha: false, preserveDrawingBuffer: probe })
if (!gl) {
  canvas.hidden = true
  byId('error').hidden = false
  throw new Error('WebGL 2 unavailable')
}

const program = gl.createProgram()
const farPlane = 400
function shader(type, source) {
  const stage = gl.createShader(type)
  gl.shaderSource(stage, source)
  gl.compileShader(stage)
  if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(stage))
  gl.attachShader(program, stage)
  gl.deleteShader(stage)
}
shader(
  gl.VERTEX_SHADER,
  `#version 300 es
layout(location=0) in uvec3 vertex;
layout(location=3) in uint tag;
layout(location=1) in vec3 origin;
layout(location=2) in uvec4 refs;
uniform highp sampler2D vectors;
uniform int part;
uniform vec4 projection[${model.coating.views.length * 2}];
out vec2 uv;
flat out float wear;
const int condenser = ${model.layout.batches.findIndex((b) => b.name === 'Exchanger')};
uniform mat3 axes;
uniform vec3 eye;
uniform vec2 focal;
uniform float nearPlane;
out vec3 p;
out vec3 local;
flat out vec3 sizeM;
flat out int groupId;
flat out int paint;
vec3 unpackVector(uint code) {
  int index = int(code & 4095u);
  int width = textureSize(vectors, 0).x;
  vec3 v = texelFetch(vectors, ivec2(index % width,index / width), 0).rgb;
  if ((code & 4096u) != 0u) v = v.zyx;
  return mix(v, -v, notEqual(uvec3(code) & uvec3(8192u,16384u,32768u), uvec3(0)));
}
void main() {
  mat3 basisM = mat3(unpackVector(refs.x),unpackVector(refs.y),unpackVector(refs.z));
  bool direct = part == condenser;
  vec3 point = direct ? (vec3(vertex)-32768.) / ${model.coating.scale}. : unpackVector(vertex.x);
  int a = int(tag), b = int(refs.w);
  uv = vec2(0.);
  wear = float(b & 255) / 255.;
  if(direct && (a >> 4) > 0) {
    int i = ((a >> 4)-1)*2;
    uv = vec2(dot(projection[i],vec4(point,1.)),dot(projection[i+1],vec4(point,1.)));
  }
  p = basisM * point + origin;
  local = point - .5;
  sizeM = vec3(length(basisM[0]),length(basisM[1]),length(basisM[2]));
  vec3 camera = (p-eye) * axes;
  float n = nearPlane, f = ${farPlane}.;
  gl_Position=vec4(camera.xy * focal, ((f+n)*camera.z-2.*f*n)/(f-n), camera.z);
  groupId = (direct ? b : (b|a)) >> 8;
  paint = direct ? (a & 15) : (((b & 255) == 0 ? a : b) & 255);
}`,
)
shader(
  gl.FRAGMENT_SHADER,
  `#version 300 es
precision highp float;
precision highp int;
in vec3 p;
in vec3 local;
flat in vec3 sizeM;
flat in int groupId;
flat in int paint;
uniform int mode;
uniform highp sampler2D casing;
in vec2 uv;
flat in float wear;
uniform int diffuseCount;
uniform int part;
uniform vec3 mounts[${model.mounts.length * 2}];
uniform vec3 eye;
uniform vec3 palette[${model.palette.length}];
uniform vec4 lamps[${model.lamps.length}];
out vec4 frag;
${Object.entries(model.finishes)
  .map(([name, id]) => 'const int mat_' + name + ' = ' + id + ';')
  .join('\n')}
${model.layout.batches.map(({ name }, id) => 'const int part_' + name + ' = ' + id + ';').join('\n')}
${model.weather}
void main() {
  if (mode == 3) {
    frag = vec4(float(groupId & 255),float(groupId >> 8),float(paint),255.) / 255.;
    return;
  }
  vec3 n = normalize(cross(dFdx(p),dFdy(p)));
  vec3 base = palette[paint-1];
  if (part == part_Exchanger && paint == mat_casing) {
    vec2 du=dFdx(uv), dv=dFdy(uv);
    vec3 a = textureGrad(casing,uv,du,dv).rgb;
    vec3 b = textureGrad(casing,uv+vec2(0.,.5),du,dv).rgb;
    base = mix(pow(a,vec3(2.2)),pow(b,vec3(2.2)),wear);
  }
  if (mode == 4) {
    frag=vec4(weather(n,base),1.);
    return;
  }
  float diffuse = .35 + .34 * n.y + .38 * max(0.,dot(n,normalize(vec3(.82,.62,.33))));
  diffuse = clamp(diffuse,.13,1.);
  if(mode==1) base=vec3(.62,.74,.83);
  if(mode==2) base = .47+.39*cos(float(groupId)*2.4+vec3(.05,2.15,4.25));
  vec3 rgb = base * diffuse;
  if(mode==0 && paint>diffuseCount) rgb = 1.4*base/max(base.x,.001);
  frag=vec4(pow(max(rgb,vec3(.0)),vec3(1./2.2)),1.);
}`,
)
gl.linkProgram(program)
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
gl.useProgram(program)
gl.enable(gl.DEPTH_TEST)
gl.disable(gl.DITHER)
const uniform = (name) => gl.getUniformLocation(program, name)
gl.uniform3fv(uniform('palette[0]'), model.palette.flat())
gl.uniform4fv(uniform('lamps[0]'), model.lamps.flat())
gl.uniform3fv(uniform('mounts[0]'), model.mounts.flat(2))
gl.uniform1i(uniform('diffuseCount'), model.diffuseCount)
const decode = (encoded) => Uint8Array.from(atob(encoded), (v) => v.charCodeAt(0))
const vectors = model.layout.vectors
const dictionary = new Float32Array(decode(model.vectors).buffer)
gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
gl.texImage2D(
  gl.TEXTURE_2D,
  0,
  gl.RGB32F,
  vectors.width,
  vectors.height,
  0,
  gl.RGB,
  gl.FLOAT,
  dictionary,
)
gl.uniform1i(uniform('vectors'), 0)
gl.uniform4fv(uniform('projection[0]'), model.coating.views.flat(2))
const atlas = model.layout.coating
gl.activeTexture(gl.TEXTURE1)
gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, atlas.maxLevel)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
gl.texImage2D(
  gl.TEXTURE_2D,
  0,
  gl.RGB565,
  atlas.width,
  atlas.height,
  0,
  gl.RGB,
  gl.UNSIGNED_SHORT_5_6_5,
  new Uint16Array(decode(model.coating.data).buffer),
)
gl.generateMipmap(gl.TEXTURE_2D)
gl.uniform1i(uniform('casing'), 1)
byId('coating').textContent =
  atlas.width +
  ' × ' +
  atlas.height +
  ' ' +
  atlas.format +
  ' · 전송 ' +
  atlas.uploadBytes / 1024 +
  ' KiB · 밉맵 포함 ' +
  atlas.bytes / 1024 +
  ' KiB'
byId('vectors').textContent =
  vectors.count.toLocaleString('ko-KR') + '개 벡터 · ' + (vectors.bytes / 1024).toFixed(1) + ' KiB'
const draws = model.meshes.map((mesh, i) => {
  const [vertices, indices, origins, attributes] = mesh.map(decode)
  const batch = model.layout.batches[i]
  const bounds = instanceBounds(
    dictionary,
    new Uint16Array(vertices.buffer, 0, batch.vertices * batch.stride),
    new Float32Array(origins.buffer),
    new Uint16Array(attributes.buffer),
    batch.stride,
    model.coating.scale,
  )
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  function upload(target, bytes) {
    const buffer = gl.createBuffer()
    gl.bindBuffer(target, buffer)
    gl.bufferData(target, bytes, gl.STATIC_DRAW)
    return buffer
  }
  upload(gl.ARRAY_BUFFER, vertices)
  gl.vertexAttribIPointer(0, batch.stride, gl.UNSIGNED_SHORT, 2 * batch.stride, 0)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribIPointer(
    3,
    1,
    batch.tagBytes === 2 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE,
    0,
    2 * batch.stride * batch.vertices,
  )
  gl.enableVertexAttribArray(3)
  upload(gl.ELEMENT_ARRAY_BUFFER, indices)
  const positions = upload(gl.ARRAY_BUFFER, origins)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribDivisor(1, 1)
  const refs = upload(gl.ARRAY_BUFFER, attributes)
  gl.enableVertexAttribArray(2)
  gl.vertexAttribDivisor(2, 1)
  const row = byId('rows').insertRow()
  for (const v of [
    batch.name,
    batch.vertices,
    batch.triangles,
    batch.instances,
    (batch.bytes / 1024).toFixed(2),
  ])
    row.insertCell().textContent = v
  // WebGL 2 has no base-instance argument. Move the two attribute offsets
  // together. The vertex and index buffers remain shared across all spans.
  let start = -1
  function bind(first) {
    gl.bindVertexArray(vao)
    if (first === start) return
    gl.bindBuffer(gl.ARRAY_BUFFER, positions)
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, first * 12)
    gl.bindBuffer(gl.ARRAY_BUFFER, refs)
    gl.vertexAttribIPointer(2, 4, gl.UNSIGNED_SHORT, 8, first * 8)
    start = first
  }
  return { bind, bounds, part: i, ...batch }
})
const cameras = {
  main: model.camera,
  stairs: { eye: [-8.53, 3.65, -9.21], target: [-11.72, 3.08, -15.52], fovY: 42 },
  plant: { eye: [-12.48, 7.49, -10.47], target: [-14.12, 7.8, -15.14], fovY: 37 },
  relay: { eye: [6.6, 6.51, -26.9], target: [37, 4.12, -55], fovY: 36 },
}
let x = 0,
  y = 0,
  zoom = 1,
  view = 'main',
  mode = probe ? 3 : 4
const kit = uniform('part')
function draw() {
  // Truck the camera rather than rotating a flat image. The inspection
  // offset is in metres and zero restores the exact reference pose.
  const { eye, target, fovY } = cameras[view]
  const [dx, dy, dz] = target.map((v, i) => v - eye[i])
  const yaw = Math.atan2(dx, -dz),
    pitch = Math.atan2(dy, Math.hypot(dx, dz))
  const a = yaw - x * 0.033,
    b = pitch - y * 0.015
  const c = Math.cos(a),
    s = Math.sin(a),
    t = Math.sin(b),
    r = Math.cos(b)
  const axes = [c, 0, s, -s * t, r, c * t, s * r, t, -c * r]
  const camera = [
    eye[0] + (view === 'main' ? x : x * c),
    eye[1] + y,
    eye[2] + (view === 'main' ? 0 : x * s),
  ]
  gl.uniformMatrix3fv(uniform('axes'), false, axes)
  gl.uniform3fv(uniform('eye'), camera)
  // The nearest rail is 1.53 m along the optical axis at the reference
  // pose. Preserve depth resolution there, then open up for close views.
  const near = view === 'main' ? Math.max(0.08, 1.2 * Math.min(1, zoom) - Math.hypot(x, y)) : 0.22
  gl.uniform1f(uniform('nearPlane'), near)
  const fy = zoom / Math.tan((fovY * Math.PI) / 360)
  const fx = (fy * canvas.height) / canvas.width
  gl.uniform2f(uniform('focal'), fx, fy)
  gl.uniform1i(uniform('mode'), mode)
  if (mode === 3) gl.clearColor(0, 0, 0, 1)
  else if (mode === 4) gl.clearColor(0.418, 0.728, 0.914, 1)
  else gl.clearColor(0.3, 0.51, 0.68, 1)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  const spans = unculled
    ? draws.map((batch) => ({ batch, first: 0, end: batch.instances }))
    : visibleSpans(draws, frustum(axes, camera, fx, fy, near, farPlane))
  let submitted = 0
  for (const { batch, first, end } of spans) {
    batch.bind(first)
    gl.uniform1i(kit, batch.part)
    gl.drawElementsInstanced(gl.TRIANGLES, batch.triangles * 3, gl.UNSIGNED_SHORT, 0, end - first)
    submitted += batch.triangles * (end - first)
  }
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Invalid WebGL draw')
  byId('info').textContent =
    spans.length +
    '회 그리기 · ' +
    submitted.toLocaleString('ko-KR') +
    ' / ' +
    model.layout.triangles.toLocaleString('ko-KR') +
    '개 삼각형 · 형상 ' +
    (model.layout.bytes / 1024).toFixed(1) +
    ' KiB · 도장 ' +
    atlas.uploadBytes / 1024 +
    ' KiB'
}
let pending = false
function move(dx, dy, scale = 1) {
  x = Math.max(-5.1, Math.min(1.1, x + dx))
  y = Math.max(-1.3, Math.min(12, y + dy))
  zoom = Math.max(0.62, Math.min(5, zoom * scale))
  if (!pending)
    requestAnimationFrame(() => {
      pending = false
      draw()
    })
  pending = true
}
const poses = document.querySelectorAll('[data-view]')
const switchView = (name) => {
  view = name
  for (const p of poses) p.setAttribute('aria-pressed', String(p.dataset.view === view))
  x = y = 0
  zoom = 1
  draw()
}
for (const button of poses) button.onclick = () => switchView(button.dataset.view)
const buttons = document.querySelectorAll('[data-mode]')
for (const button of buttons)
  button.onclick = () => {
    mode = Number(button.dataset.mode)
    for (const b of buttons) b.setAttribute('aria-pressed', String(b === button))
    draw()
  }
const keys = {
  ArrowUp: [0, 0.5],
  ArrowDown: [0, -0.5],
  ArrowLeft: [-0.3, 0],
  ArrowRight: [0.3, 0],
  '+': [0, 0, 1.15],
  '-': [0, 0, 1 / 1.15],
}
canvas.onkeydown = (e) => {
  if (e.key === 'Home') switchView('main')
  else if (Object.hasOwn(keys, e.key)) move(...keys[e.key])
  else return
  e.preventDefault()
}
canvas.onwheel = (e) => {
  e.preventDefault()
  move(0, 0, Math.exp(-0.001 * e.deltaY))
}
let last
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  last = e
}
canvas.onpointermove = (e) => {
  if (!canvas.hasPointerCapture(e.pointerId)) return
  move(
    (9 * (last.clientX - e.clientX)) / canvas.clientWidth,
    (11 * (e.clientY - last.clientY)) / canvas.clientHeight,
  )
  last = e
}
const initialView = location.hash.slice(1)
switchView(Object.hasOwn(cameras, initialView) ? initialView : 'main')
