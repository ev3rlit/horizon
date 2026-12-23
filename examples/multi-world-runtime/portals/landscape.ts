import * as T from 'three'
import { Facets, random, tau, type Point } from '../geometry'
import { arch } from './gate'
import { sky } from './sky'
import type { Realm } from './travel'

const palettes = {
  orchard: {
    seed: 231,
    water: '#53b6bb',
    turf: '#88ad52',
    soil: '#946c54',
    rock: ['#7f8084', '#605963', '#b1a197'],
    paving: ['#d7b689', '#d1af85', '#e7ca9b'],
    leaves: ['#e64719', '#ff7922', '#ffa629', '#f64e0e'],
    grass: ['#769f35', '#ffce4f', '#b4c846'],
    flower: ['#ffe796', '#fffbe8', '#ff553b'],
    far: ['#548caa', '#647898', '#a48386'],
  },
  lagoon: {
    seed: 396,
    water: '#237aaf',
    turf: '#2d727e',
    soil: '#443870',
    rock: ['#514179', '#343669', '#214563'],
    paving: ['#5e6998', '#797bac', '#605c99'],
    leaves: ['#e368d5', '#ad46b6', '#ff9aca', '#703698'],
    grass: ['#28cbb1', '#7e86ff', '#4fe3eb'],
    flower: ['#96f9ff', '#fabbff', '#94ffff'],
    far: ['#382e74', '#292757', '#274381'],
  },
}

function cluster(f: Facets, lit: Facets, at: Point, scale: number, rand: () => number) {
  const [x, y, z] = at
  for (let i = 0; i < 7; i++) {
    const a = (i * tau) / 7
    const height = scale * (i ? 0.3 + rand() * 0.5 : 1.1)
    const radius = i ? 0.32 * scale : 0
    const base: Point = [x + radius * Math.cos(a), y, z + radius * Math.sin(a)]
    const top: Point = [
      base[0] + (i ? 0.23 * scale * Math.cos(a) : 0),
      y + height,
      base[2] + 0.22 * scale * Math.sin(a),
    ]
    f.rod(i % 2 ? '#1dd8e3' : '#7c67fa', base, top, height * 0.174, height * 0.125, 5)
    lit.rod(
      i % 2 ? '#a2ffff' : '#dcbaff',
      top,
      [top[0] + (top[0] - base[0]) * 0.23, top[1] + height * 0.22, top[2] + (top[2] - base[2]) * 0.23],
      height * 0.125,
      0.001,
      5,
    )
  }
}

function tree(f: Facets, at: Point, size: number, colors: string[], rand: () => number) {
  const [x, y, z] = at,
    twig = '#502e38'
  const trunk: Point = [x + 0.39 * size, y + 1.78 * size, z]
  const centre: Point = [x - 0.24 * size, y + 2.98 * size, z]
  f.rod('#49313a', [x, y - 0.3, z], trunk, 0.44 * size, 0.27 * size)
  f.rod(twig, trunk, centre, 0.285 * size, 0.19 * size)
  for (let i = 0; i < 9; i++) {
    const a = (tau * i) / 9,
      d = i < 7 ? 1.67 : 0.7
    const branch: Point = [
      centre[0] + d * Math.cos(a) * size,
      centre[1] + (i < 7 ? rand() * 0.75 : 1.6) * size,
      centre[2] + d * Math.sin(a) * size,
    ]
    f.rod(twig, i < 7 ? trunk : centre, branch, 0.135 * size, 0.067 * size)
    for (let k = 0; k < 4; k++) {
      const s = size * (0.75 + 0.45 * rand())
      f.gem(
        colors[(i + k) % colors.length],
        [
          branch[0] + (rand() - 0.5) * size * 1.7,
          branch[1] + rand() * size,
          branch[2] + (rand() - 0.5) * size * 1.6,
        ],
        [s * 1.19, s * 0.75, s],
        k === 0 ? 1 : 0,
        [rand() * 0.45, rand(), rand() * 0.4],
      )
    }
  }
}

function windmill(x: number, z: number, ground: Facets) {
  ground.tube('#ffe4be', [x, 3.3, z], 1.1, 1.7, 6.6, 12)
  ground.tube('#c64c34', [x, 7.5, z], 0.08, 1.62, 2, 12)
  for (const y of [1, 4, 6.5])
    ground.tube('#70404a', [x, y, z], 1.78 - y * 0.09, 1.78 - y * 0.09, 0.15, 12)
  const sails = new Facets()
  for (let i = 0; i < 4; i++) {
    const a = (tau * i) / 4
    sails.rod('#5d3533', [0, 0, 0], [3.38 * Math.cos(a), 3.38 * Math.sin(a), 0], 0.126, 0.059)
    sails.plate(
      '#fff6da',
      [
        [0.48, 0],
        [3.32, 0],
        [3.32, 0.76],
        [0.67, 0.26],
      ],
      0.08,
      [0, 0, 0],
      [0, 0, a],
    )
    sails.box(
      '#d04b2a',
      [2.98 * Math.cos(a) - 0.34 * Math.sin(a), 2.98 * Math.sin(a) + 0.34 * Math.cos(a), 0],
      [0.29, 0.7, 0.2],
      [0, 0, a],
    )
  }
  sails.gem('#ec9a36', [0, 0, 0], [0.4, 0.4, 0.4], 1)
  const blades = new T.Mesh(
    sails.build(),
    new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }),
  )
  blades.position.set(x, 5.38, z - Math.sign(z) * 1.65)
  return blades
}

function meadow(night: boolean, rand: () => number, colors: string[]) {
  const vertices: number[] = [],
    rgb: number[] = []
  for (let i = 0; i < 6800; i++) {
    const x = (rand() - 0.5) * 21,
      z = (rand() - 0.5) * 29
    if (Math.abs(x) < 1.75 || (Math.abs(z) < 1.15 && Math.abs(x) < 3.6)) continue
    const y = -0.02,
      h = rand() * 0.28 + 0.07
    const color = new T.Color(colors[i % 3]).multiplyScalar((night ? 0.72 : 0.96) * (0.7 + rand() * 0.5))
    for (let k = 0; k < 2; k++) {
      const a = rand() * tau,
        dx = 0.042 * Math.cos(a),
        dz = 0.042 * Math.sin(a)
      vertices.push(x - dx, y, z - dz, x + dx, y, z + dz, x + h * 0.38, y + h, z + 0.08)
      for (const m of [0.4, 0.4, 1.45]) rgb.push(color.r * m, color.g * m, color.b * m)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geo.computeVertexNormals()
  return new T.Mesh(geo, new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true }))
}

function motes(night: boolean, rand: () => number) {
  const count = night ? 590 : 215
  const points = new T.BufferGeometry()
  const coords = new Float32Array(count * 3)
  for (let i = 0; i < count; i++)
    coords.set([(rand() - 0.5) * 22, rand() * 9, (rand() - 0.5) * 30], i * 3)
  points.setAttribute('position', new T.BufferAttribute(coords, 3))
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    clipping: true,
    uniforms: { clock: { value: 0 }, tint: { value: new T.Color(night ? '#95fcff' : '#ffffa9') } },
    vertexShader: `
    #include <clipping_planes_pars_vertex>
    uniform float clock;
    varying float shine;
    void main(){
      vec3 p=position;
      p.x+=.48*sin(clock*.78+p.y*8.);
      p.y=mod(p.y+clock*.31,9.);
      p.z+=.32*cos(clock+p.x);
      shine=.5+.5*sin(clock*2.9+p.z*51.);
      vec4 mvPosition=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mvPosition;
      gl_PointSize=clamp((60.+shine*50.)/-mvPosition.z,1.,30.);
      #include <clipping_planes_vertex>
    }`,
    fragmentShader: `
    #include <clipping_planes_pars_fragment>
    uniform vec3 tint;
    varying float shine;
    void main(){
      #include <clipping_planes_fragment>
      float r=length(gl_PointCoord-0.5);
      gl_FragColor=vec4(tint,shine*(.38*exp(-6.*r)+1.-smoothstep(.04,.16,r)));
      #include <colorspace_fragment>
    }`,
  })
  return new T.Points(points, material)
}

export function landscape(id: Realm, target: T.WebGLRenderTarget) {
  const night = id === 'lagoon',
    colors = palettes[id],
    rand = random(colors.seed)
  const scene = new T.Scene()
  scene.fog = new T.FogExp2(night ? '#7560bf' : '#ffe1c5', night ? 0.023 : 0.019)
  const dome = sky(night),
    frame = arch(night, target),
    particles = motes(night, rand)
  const ground = new Facets(),
    lights = new Facets(),
    far = new Facets()
  const wheels: T.Mesh[] = []
  const key = new T.DirectionalLight(night ? '#b0ccff' : '#ffebbc', night ? 1.42 : 2.23)
  key.position.set(-10, 14, 7)
  key.castShadow = true
  key.shadow.mapSize.set(1536, 1536)
  Object.assign(key.shadow.camera, { left: -19, right: 19, bottom: -19, top: 19, near: 0.1, far: 52 })
  key.shadow.normalBias = 0.023
  key.shadow.bias = -0.00025
  key.shadow.autoUpdate = false
  key.shadow.needsUpdate = true
  scene.add(
    new T.HemisphereLight(
      night ? '#dfdcff' : '#fff6f2',
      night ? '#9281be' : '#ffbea6',
      night ? 1.41 : 1.61,
    ),
    key,
    dome,
    frame,
    particles,
  )
  ground.box(colors.turf, [0, -0.26, 0], [21, 0.5, 29])
  ground.box(colors.soil, [0, -2, 0], [20, 3.35, 28])
  far.box(colors.water, [0, -2.48, 0], [230, 0.21, 230])
  // Layered silhouettes around the whole walkable island.
  for (let i = 0; i < 89; i++) {
    const a = (tau * i) / 89,
      dist = 33 + rand() * 43
    const x = dist * Math.cos(a),
      z = dist * Math.sin(a)
    const h = (0.13 + rand() * 0.33) * dist * (Math.abs(x) / dist < 0.32 ? 0.37 : 1)
    const width = 4 + rand() * 10
    far.tube(colors.far[i % 3], [x, h * 0.5 - 3, z], rand() * 2, width, h, 6, [
      rand() * 0.28,
      rand(),
      rand() * 0.28,
    ])
    if (!night && h > 15) far.tube('#fff1db', [x, h * 0.87 - 3, z], 0.1, width * 0.31, h * 0.31, 6)
  }
  for (let i = 0; i < 104; i++) {
    const a = rand() * tau,
      d = 15 + rand() * 32
    far.box(
      night ? '#57bddd' : '#b9fff6',
      [Math.cos(a) * d, -2.34, Math.sin(a) * d],
      [rand() * 3 + 0.3, 0.01, 0.13],
    )
  }
  for (const side of [-1, 1]) {
    for (let j = 0; j < 16; j++) {
      const d = (rand() - 0.5) * 29
      ground.gem(
        colors.rock[j % 3],
        [side * 10, -0.97, d],
        [1.1 + rand(), 1 + rand(), 1.6 + rand()],
        0,
        [rand(), rand(), rand()],
      )
    }
    for (const z of [-8, 5, 12])
      tree(
        ground,
        [side * (9.16 + rand() * 0.23), 0, z + rand() * 1.6],
        0.84 + rand() * 0.72,
        colors.leaves,
        rand,
      )
    for (let j = 0; j < 8; j++) {
      const x = side * (4 + rand() * 22),
        z = (rand() > 0.5 ? 1 : -1) * (18 + rand() * 9)
      const y = night ? rand() * 7 + 1 : -1
      far.tube(colors.rock[j % 3], [x, y - 2, z], 3, 0.35, 4, 7)
      far.tube(colors.turf, [x, y, z], 3.18, 3, 0.25, 7)
      if (night) cluster(far, lights, [x, y, z], rand() * 2 + 1, rand)
      else tree(far, [x, y, z], rand() * 0.62 + 0.4, colors.leaves, rand)
    }
    // Main landmark remains in motion even on the other side of the gate.
    if (!night) {
      const x = side * 5.2,
        z = side * 18
      far.tube(colors.turf, [x, -1.7, z], 5.1, 6, 3.4, 10)
      wheels.push(windmill(x, z, far))
    } else {
      for (const s of [-1, 1]) {
        const x = s * 4.85,
          z = side * 14.4
        cluster(ground, lights, [x, -0.12, z], 2.5, rand)
        tree(ground, [s * 7, 0, side * 13.4], 1.22, colors.leaves, rand)
      }
      const rings = new Facets()
      for (const rad of [1.76, 1.95])
        rings.add(new T.TorusGeometry(rad, 0.028, 5, 72), '#ffd887', [0, 0, 0])
      rings.add(new T.TorusGeometry(1.57, 0.019, 5, 56), '#bffbff', [0, 0, 0], [1.19, 0, 0.62])
      rings.add(new T.TorusGeometry(1.57, 0.019, 5, 56), '#99dcff', [0, 0, 0], [-1.19, 0, -0.62])
      rings.add(new T.OctahedronGeometry(0.57), '#cfffff', [0, 0, 0], [0.4, 0, 0.7], [1, 1.5, 1])
      rings.gem('#fff8c8', [0, 1.3, 0], [0.116, 0.116, 0.116], 1)
      for (let i = 0; i < 8; i++) {
        const a = (tau * i) / 8
        rings.box(
          '#fff5c2',
          [1.86 * Math.cos(a), 1.86 * Math.sin(a), 0],
          [0.19, 0.19, 0.19],
          [0, 0, a + 0.785],
        )
      }
      const orbit = new T.Mesh(rings.build(), new T.MeshBasicMaterial({ vertexColors: true }))
      orbit.position.set(side * 1.67, 2.1, side * 16.3)
      wheels.push(orbit)
    }
    for (const z of [-2.65, 2.65, 8.8, -8.8]) {
      const x = side * (Math.abs(z) > 6 ? 3.8 : 3.12)
      if (night) cluster(ground, lights, [x, 0, z], 0.7 + rand() * 0.6, rand)
      else {
        ground.tube('#5b4451', [x, 0.38, z], 0.16, 0.23, 0.8, 6)
        ground.tube('#c67932', [x, 0.85, z], 0.27, 0.36, 0.16, 6)
        lights.tube('#fff3a3', [x, 1.09, z], 0.205, 0.205, 0.41, 6)
        ground.tube('#62434e', [x, 1.43, z], 0.02, 0.37, 0.32, 6)
      }
    }
  }
  for (let i = 0; i < 400; i++) {
    const x = (rand() - 0.5) * 20,
      z = (rand() - 0.5) * 28
    if (Math.abs(x) < 1.9 || (Math.abs(z) < 0.9 && Math.abs(x) < 3.1)) continue
    if (i % 5 === 0)
      ground.gem(
        colors.rock[i % 3],
        [x, 0.02, z],
        [0.38 * rand() + 0.04, 0.24 * rand() + 0.06, 0.33],
        0,
        [0, rand(), 0.3],
      )
    else {
      const y = 0.18 + rand() * 0.25
      ground.rod(colors.grass[i % 3], [x, 0, z], [x + 0.06, y, z], 0.012)
      lights.gem(colors.flower[i % 3], [x + 0.06, y, z], [0.085, 0.07, 0.09])
    }
  }
  for (let i = -14; i <= 14; i++) {
    const split = (rand() - 0.5) * 0.69
    for (const sign of [-1, 1]) {
      const w = 1.51 - sign * split + rand() * 0.28
      ground.box(
        colors.paving[(i + 15 + sign) % 3],
        [split + sign * (w * 0.5 + 0.028), -0.053, i],
        [w, 0.17, 0.95],
        [0, rand() * 0.034, 0],
        0.032,
      )
    }
    for (let j = 0; j < 5; j++)
      ground.gem(
        colors.paving[j % 3],
        [(j % 2 ? -1 : 1) * (1.9 + rand() * 0.33), 0.005, i + rand() - 0.5],
        [0.13, 0.053, 0.094],
      )
  }
  const land = new T.Mesh(ground.build(), new T.MeshLambertMaterial({ vertexColors: true }))
  land.castShadow = land.receiveShadow = true
  scene.add(
    land,
    meadow(night, rand, colors.grass),
    new T.Mesh(far.build(), new T.MeshLambertMaterial({ vertexColors: true })),
    new T.Mesh(lights.build(), new T.MeshBasicMaterial({ vertexColors: true })),
    ...wheels,
  )
  return {
    scene,
    frame,
    dome,
    animate(time: number, beat: number) {
      dome.material.uniforms.clock.value = time
      particles.material.uniforms.clock.value = time
      for (const wheel of wheels) {
        wheel.rotation.z = time * (night ? 0.71 : -0.67)
        if (night) {
          wheel.rotation.y = 0.34 * Math.sin(time)
          wheel.position.y = 2.1 + 0.26 * Math.cos(time * 1.5)
          wheel.scale.setScalar(1 + 0.1 * Math.exp(-4 * (time - 2 * beat)))
        }
      }
    },
    dispose() {
      key.shadow.dispose()
      scene.traverse((object) => {
        if (object instanceof T.Mesh || object instanceof T.Points) {
          object.geometry.dispose()
          object.material.dispose()
        }
      })
    },
  }
}
