import * as T from 'three'
import { Facets, type Point } from '../geometry'
import { gate } from './travel'

// The frame and the cutout share a profile. Both faces are decorated so walking
// around an arch never exposes a flat backdrop.
export function arch(night: boolean, target: T.WebGLRenderTarget) {
  const group = new T.Group()
  const stone = new Facets(),
    trim = new Facets(),
    lit = new Facets()
  const { radius: r, spring: h, stone: w, depth } = gate
  const gold = night ? '#efa865' : '#d89843'
  const ink = night ? '#312e53' : '#34455a'
  const light = night ? '#ffdb81' : '#7cffff'
  const granite = night ? ['#564972', '#454362', '#716190'] : ['#75747a', '#847e7a', '#9c8e7e']
  const at = (theta: number, rad: number, z: number): Point => [
    rad * Math.cos(theta),
    h + rad * Math.sin(theta),
    z,
  ]
  const count = 19
  for (let i = 0; i < count; i++) {
    const start = (i * Math.PI) / count + 0.004,
      end = ((i + 1) * Math.PI) / count - 0.004
    const edge = r + w + (i === 9 ? 0.18 : i % 3 === 0 ? 0.055 : 0)
    const points = [at(start, r, 0), at(start, edge, 0), at(end, edge, 0), at(end, r, 0)]
    stone.plate(
      i === 9 ? ink : granite[i % 3],
      points.map(([x, y]) => [x, y]),
      2 * depth,
      [0, 0, -depth],
    )
  }
  for (const sign of [-1, 1]) {
    const x = sign * (r + w / 2)
    for (let i = 0; i < 5; i++)
      stone.box(
        granite[i % 3],
        [x, (h * (i + 0.5)) / 5, 0],
        [w, h / 5 - 0.012, 2 * depth],
        undefined,
        0.035,
      )
    for (const y of [0.2, h - 0.17]) {
      stone.box(ink, [x, y, 0], [w + 0.27, 0.35, 0.99], undefined, 0.032)
      trim.box(gold, [x, y + 0.12, 0], [w + 0.3, 0.05, 1.02])
    }
    stone.box(ink, [x, 1.52, 0], [0.38, 2.33, 0.8], undefined, 0.022)
    for (const side of [-1, 1]) {
      const z = side * (depth + 0.04)
      for (const dx of [-1, 1]) trim.box(gold, [x + dx * 0.175, 1.55, z], [0.024, 2.32, 0.034])
      for (let k = 0; k < 3; k++) {
        const y = 1 + k * 0.55
        trim.box(gold, [x, y, z], [0.186, 0.186, 0.033], [0, 0, Math.PI / 4])
        lit.box(light, [x, y, z + side * 0.02], [0.119, 0.119, 0.036], [0, 0, Math.PI / 4])
      }
      lit.box(light, [sign * r, h / 2, z], [0.06, h, 0.06])
      trim.box(gold, [sign * (r + 0.085), h / 2, z], [0.034, h, 0.034])
    }
  }
  for (const side of [-1, 1]) {
    const z = side * (depth + 0.025)
    for (const [rad, width, mat, color] of [
      [r, 0.042, lit, light],
      [r + 0.086, 0.019, trim, gold],
      [r + w - 0.055, 0.026, trim, gold],
    ] as const) {
      for (let i = 0; i < 64; i++)
        mat.rod(color, at((i * Math.PI) / 64, rad, z), at(((i + 1) * Math.PI) / 64, rad, z), width)
    }
    for (let i = 0; i < count; i++) {
      const t = ((i + 0.5) * Math.PI) / count
      const size = i === 9 ? 0.32 : 0.102
      trim.box(gold, at(t, r + 0.31, z), [size * 1.6, size * 1.6, 0.06], [0, 0, t + Math.PI / 4])
      lit.box(light, at(t, r + 0.31, z + side * 0.042), [size, size, 0.05], [0, 0, t + Math.PI / 4])
    }
  }
  for (const [f, metalness] of [
    [stone, 0.05],
    [trim, 0.26],
  ] as const) {
    const m = new T.Mesh(
      f.build(),
      new T.MeshStandardMaterial({ vertexColors: true, metalness, roughness: 0.68 }),
    )
    m.castShadow = m.receiveShadow = true
    group.add(m)
  }
  group.add(new T.Mesh(lit.build(), new T.MeshBasicMaterial({ vertexColors: true })))
  const shape = new T.Shape()
  shape.moveTo(-r, -0.05)
  shape.lineTo(r, -0.05)
  shape.lineTo(r, h)
  shape.absarc(0, h, r, 0, Math.PI, false)
  shape.closePath()
  const window = new T.Mesh(
    new T.ShapeGeometry(shape, 48),
    new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms: { remote: { value: target.texture }, size: { value: new T.Vector2() } },
      vertexShader: `void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
      uniform sampler2D remote;
      uniform vec2 size;
      void main(){
        gl_FragColor=texture2D(remote,gl_FragCoord.xy/size);
        #include <colorspace_fragment>
      }`,
    }),
  )
  window.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(window.material.uniforms.size.value)
  }
  group.add(window)
  return group
}
