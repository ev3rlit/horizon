import * as T from 'three'
import { combatRules } from './battle'
import { lathe, tau } from './sculpt'

// All instances in a pool have the same render state. No one-shot meshes
// or textures are created when a spell hits or a new round starts.
export function pool(
  parent: T.Scene,
  name: string,
  capacity: number,
  geo: T.BufferGeometry,
  mat: T.Material,
) {
  const batch = new T.InstancedMesh(geo, mat, capacity)
  batch.name = name
  batch.count = 0
  batch.frustumCulled = false
  batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
  parent.add(batch)
  const m = new T.Matrix4(),
    size = new T.Vector3(),
    tint = new T.Color()
  function put(
    at: T.Vector3,
    q: T.Quaternion,
    x: number,
    y: number,
    z: number,
    c: T.ColorRepresentation,
    lum = 1,
  ) {
    if (batch.count === capacity) return
    batch.setMatrixAt(batch.count, m.compose(at, q, size.set(x, y, z)))
    batch.setColorAt(batch.count++, tint.set(c).multiplyScalar(lum))
  }
  function end() {
    batch.visible = batch.count > 0
    if (!batch.visible) return
    batch.instanceMatrix.needsUpdate = true
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true
  }
  return {
    batch,
    put,
    end,
    clear: () => {
      batch.count = 0
    },
  }
}

function stamp(kind: 'sigil' | 'ring' | 'glow' | 'shadow' | 'star' | 'spot') {
  const c = document.createElement('canvas')
  const size = kind === 'sigil' ? 512 : kind === 'ring' ? 256 : 128
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  ctx.translate(size / 2, size / 2)
  ctx.scale(size / 2, size / 2)
  ctx.fillStyle = ctx.strokeStyle = 'white'
  function circle(r: number, weight: number, start = 0, end = tau) {
    ctx.beginPath()
    ctx.lineWidth = weight
    ctx.arc(0, 0, r, start, end)
    ctx.stroke()
  }
  function diamond(y: number, w: number, h: number) {
    ctx.beginPath()
    ctx.moveTo(0, y - h)
    ctx.lineTo(w, y)
    ctx.lineTo(0, y + h)
    ctx.lineTo(-w, y)
    ctx.closePath()
    ctx.fill()
  }
  if (kind === 'sigil') {
    for (const r of [0.97, 0.908, 0.73, 0.703, 0.473]) circle(r, 0.011)
    for (let j = 0; j < 12; j++) {
      ctx.rotate(tau / 12)
      diamond(0.816, 0.026, 0.062)
      diamond(0.682, 0.037, 0.091)
      circle(0.818, 0.011, 0.07, 0.446)
      for (let i = 0; i < 5; i++) circle(0.944, 0.013, i * 0.104, 0.066 + i * 0.104)
      ctx.beginPath()
      ctx.moveTo(0, 0.7)
      ctx.lineTo(-0.162, 0.217)
      ctx.lineTo(0.162, 0.217)
      ctx.closePath()
      ctx.stroke()
    }
    circle(0.231, 0.018)
    diamond(0, 0.057, 0.22)
    ctx.rotate(Math.PI / 2)
    diamond(0, 0.036, 0.202)
  } else if (kind === 'ring') {
    for (let j = 0; j < 4; j++) {
      ctx.rotate(Math.PI / 2)
      circle(0.787, 0.038, 0.106, 1.464)
      circle(0.86, 0.014, 0.25, 1.32)
      diamond(0.79, 0.054, 0.143)
    }
  } else if (kind === 'star') {
    ctx.beginPath()
    ctx.moveTo(0, -1)
    for (let i = 0; i < 4; i++) {
      ctx.quadraticCurveTo(0, 0, 1, 0)
      ctx.rotate(Math.PI / 2)
    }
    ctx.fill()
  } else {
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    const shadow = kind === 'shadow'
    for (const v of [0, 0.08, 0.2, 0.36, 0.52, 0.74, 1]) {
      const alpha = shadow
        ? 0.76 * (1 - v ** 1.6) ** 2
        : kind === 'glow'
          ? (1 - v) ** 3.6
          : (1 - v * v) ** 3.7
      grad.addColorStop(v, 'rgba(255,255,255,' + alpha + ')')
    }
    ctx.fillStyle = grad
    ctx.fillRect(-1, -1, 2, 2)
  }
  const t = new T.CanvasTexture(c)
  t.anisotropy = 4
  return t
}

export function luminous(map: T.Texture | null = null) {
  return new T.MeshBasicMaterial({
    map,
    depthWrite: false,
    blending: T.AdditiveBlending,
    transparent: true,
    toneMapped: false,
    fog: false,
    side: T.DoubleSide,
    forceSinglePass: true,
  })
}
export function brushes(scene: T.Scene) {
  const plane = new T.PlaneGeometry(1, 1)
  const shadow = pool(
    scene,
    'Contact',
    190,
    plane,
    new T.MeshBasicMaterial({
      map: stamp('shadow'),
      transparent: true,
      depthWrite: false,
      color: '#090618',
      fog: false,
    }),
  )
  const make = (name: Parameters<typeof stamp>[0], limit: number) =>
    pool(scene, name, limit, plane, luminous(stamp(name)))
  const halo = make('glow', 1700),
    spots = make('spot', 680),
    stars = make('star', 900),
    sigils = make('sigil', 180),
    rings = make('ring', 160)
  const circle = pool(scene, 'Ripple', 560, new T.RingGeometry(0.952, 1, 36), luminous())
  const shard = pool(scene, 'Shard', 2400, new T.OctahedronGeometry(), luminous())
  const ray = pool(scene, 'Ribbon', 4200, new T.CylinderGeometry(1, 1, 1, 5, 1, true), luminous())
  const flameGeo = lathe(5, 9, (i, a) => {
    const h = i / 4,
      r = [0.21, 0.32, 0.196, 0.106, 0.003][i]
    return [Math.sin(a) * r + 0.12 * Math.sin(6 * h), h - 0.25, r * Math.cos(a)]
  })
  const fire = pool(scene, 'Braziers', 80, flameGeo, new T.MeshBasicMaterial({ fog: false }))
  const orbs = pool(
    scene,
    'Embers',
    750,
    new T.IcosahedronGeometry(1, 1),
    new T.MeshBasicMaterial({ fog: false }),
  )
  const motes = pool(scene, 'Motes', 750, new T.IcosahedronGeometry(1), orbs.batch.material as T.Material)
  // Dedicated batches keep every live projectile and field independent of
  // transient particles. The leading point faces local +Y (world velocity).
  const facets = new T.ShaderMaterial({
    vertexShader: `
      varying vec3 hue;
      varying vec3 n;
      varying float tip;
      void main() {
        hue = instanceColor;
        n = normalMatrix * mat3(instanceMatrix) * normal;
        tip = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 hue;
      varying vec3 n;
      varying float tip;
      void main(){
        vec3 normal = normalize(n);
        float facing = max(0.,normal.z);
        float glint = pow(max(0.,dot(normal,normalize(vec3(-.24,.36,1.)))),9.);
        float forward = smoothstep(-.9,1.3,tip);
        float power = max(hue.r,max(hue.g,hue.b));
        vec3 body = hue*(.21+.55*facing+.49*forward);
        gl_FragColor=vec4(body+power*(.48*glint+.34*forward*forward),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  function dart(dawn: boolean) {
    const shape = dawn
      ? [
          [0, -1],
          [0.7, -0.56],
          [0.78, -0.22],
          [0, 1.62],
        ]
      : [
          [0, -1],
          [0.91, -0.58],
          [0, 1.58],
        ]
    const geo = new T.LatheGeometry(
      shape.map(([x, y]) => new T.Vector2(x, y)),
      dawn ? 10 : 4,
    )
    const core = pool(scene, 'Core', combatRules.inFlight, geo, facets)
    const edge = pool(
      scene,
      'Faction',
      combatRules.inFlight,
      geo,
      new T.MeshBasicMaterial({ side: T.BackSide, fog: false, toneMapped: false }),
    )
    const put = (at: T.Vector3, q: T.Quaternion, r: number, hue: string, light: number) => {
      core.put(at, q, r, r, r, hue, light)
      edge.put(at, q, r * 1.23, r * 1.1, r * 1.23, dawn ? '#199bff' : '#f01b52', light * 0.54)
    }
    return { core, edge, put }
  }
  const dawn = dart(true),
    dusk = dart(false)
  const boundary = pool(
    scene,
    'Area limits',
    combatRules.inFlight + 220,
    new T.RingGeometry(0.977, 1, 80),
    new T.MeshBasicMaterial({
      fog: false,
      toneMapped: false,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    }),
  )
  const items = [
    dawn.core,
    dawn.edge,
    dusk.core,
    dusk.edge,
    boundary,
    shadow,
    halo,
    spots,
    stars,
    sigils,
    rings,
    circle,
    shard,
    ray,
    fire,
    orbs,
    motes,
  ]
  const up = new T.Vector3(0, 1, 0),
    dir = new T.Vector3(),
    middle = new T.Vector3()
  const rot = new T.Quaternion(),
    euler = new T.Euler(),
    face = new T.Quaternion()
  const align = (angle: number) => rot.setFromEuler(euler.set(-Math.PI / 2, 0, angle))
  const dot = (p: T.Vector3, r: number, c: T.ColorRepresentation, i = 1) => halo.put(p, face, r, r, 1, c, i)
  const sparkle = (p: T.Vector3, r: number, c: string, i = 1) => stars.put(p, face, r * 0.71, r, 1, c, i)
  const shade = (p: T.Vector3, r: number) => shadow.put(p, align(0), r, r * 0.82, 1, 'white')
  const poolLight = (p: T.Vector3, r: number, c: string, i = 1) => spots.put(p, align(0), r, r, 1, c, i)
  const ripple = (p: T.Vector3, r: number, c: string, i: number, vertical = false) =>
    circle.put(p, vertical ? face : align(0), r, r, 1, c, i)
  const seal = (p: T.Vector3, r: number, c: string, i: number, angle: number) =>
    sigils.put(p, align(angle), r, r, 1, c, i)
  const marker = (p: T.Vector3, r: number, c: string, i: number, angle: number) =>
    rings.put(p, align(angle), r, r, 1, c, i)
  function stroke(p: T.Vector3, q: T.Vector3, w: number, c: string, i = 1) {
    dir.copy(q).sub(p)
    const len = dir.length()
    if (len < 0.0001) return
    ray.put(middle.lerpVectors(p, q, 0.5), rot.setFromUnitVectors(up, dir.normalize()), w, len, w, c, i)
  }
  return {
    dawn,
    dusk,
    limits: (p: T.Vector3, r: number, c: string, light = 1) => boundary.put(p, align(0), r, r, 1, c, light),
    counts: () => ({
      cores: dawn.core.batch.count + dusk.core.batch.count,
      boundaries: boundary.batch.count,
      ribbons: ray.batch.count,
      glows: halo.batch.count,
    }),
    dot,
    sparkle,
    shade,
    poolLight,
    ripple,
    seal,
    marker,
    stroke,
    shard,
    fire,
    orbs,
    motes,
    begin: (camera: T.Camera) => {
      face.copy(camera.quaternion)
      for (const item of items) item.clear()
    },
    end: () => {
      for (const item of items) item.end()
    },
  }
}
export type Brushes = ReturnType<typeof brushes>

export function finish(renderer: T.WebGLRenderer) {
  // One HDR render target and one resolve. Mip levels collect just the
  // bright core of lights and spells, without blurring geometry edges.
  const supported = renderer.extensions.has('EXT_color_buffer_float')
  const field = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: 2,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const overlay = new T.Scene(),
    lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const shader = new T.ShaderMaterial({
    uniforms: { art: { value: field.texture }, bloom: { value: 0.4 } },
    vertexShader: `varying vec2 coord;
    void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `varying vec2 coord;
    uniform sampler2D art;
    uniform float bloom;
    vec3 glow(float lod, float threshold) {
      vec3 c=textureLod(art,coord,lod).rgb;
      float peak=max(c.r,max(c.g,c.b));
      return c*smoothstep(threshold,threshold+0.58,peak)*min(1.,2.4/max(.001,peak));
    }
    void main(){
      vec3 light=textureLod(art,coord,0.).rgb;
      light+=bloom*(glow(2.6,0.79)*0.22+glow(4.1,0.58)*0.26+glow(5.3,0.43)*0.23);
      vec2 p=2.*coord-1.;
      float edge=smoothstep(0.24,1.92,dot(p,p));
      light*=mix(vec3(1.0),vec3(.44,.49,.63),edge);
      light=mix(vec3(dot(light,vec3(.2126,.7152,.0722))),light,1.072);
      gl_FragColor=vec4(max(light,vec3(0.)),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
    depthTest: false,
    depthWrite: false,
  })
  overlay.add(new T.Mesh(new T.PlaneGeometry(2, 2), shader))
  renderer.info.autoReset = false
  return {
    draw(scene: T.Scene, camera: T.Camera, post: boolean, bloom: number) {
      shader.uniforms.bloom.value = bloom
      renderer.info.reset()
      if (!post || !supported) {
        renderer.render(scene, camera)
        return
      }
      field.setSize(renderer.domElement.width, renderer.domElement.height)
      renderer.setRenderTarget(field)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      renderer.render(overlay, lens)
    },
    supported,
  }
}
