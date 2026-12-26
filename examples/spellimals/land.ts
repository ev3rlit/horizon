import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import sand from '../studio/assets/desert/sand.jpg?url'
import shingle from '../studio/assets/alpine/compact/shingle.jpg?url'
import nature from './art/nature.glb?url'
import { habitats, height, layout, noise, outside, shore, waterLevel, type Habitat, type HabitatId, type PropId } from './habitats'
import { plot, type Trace } from './reactions'
import { stream } from './spell'
import { terrain } from './field/terrain'
import { centers, regions } from './field/world'

export type Scenery = { props: Record<string, T.BufferGeometry>; sand: T.Texture; shingle: T.Texture }
export async function loadScenery(): Promise<Scenery> {
  const images = new T.TextureLoader()
  const [{ scene }, ...scans] = await Promise.all([
    new GLTFLoader().loadAsync(nature),
    images.loadAsync(sand),
    images.loadAsync(shingle),
  ])
  for (const t of scans) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 4
  }
  const props: Record<string, T.BufferGeometry> = {}
  scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const g = o.geometry as T.BufferGeometry
    const copy = new T.BufferGeometry()
    copy.setAttribute('position', g.attributes.position)
    copy.setAttribute('normal', g.attributes.normal)
    copy.setAttribute('tint', g.attributes.color)
    copy.setAttribute('surface', g.attributes.uv)
    copy.setIndex(g.index)
    props[o.name] = copy
  })
  return { props, sand: scans[0], shingle: scans[1] }
}

const noiseGL = `
  float grit(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float soft(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(grit(i), grit(i + vec2(1., 0.)), f.x), mix(grit(i + vec2(0., 1.)), grit(i + vec2(1., 1.)), f.x), f.y);
  }
  float drifted(vec2 p) { return soft(p) * .55 + soft(p * 2.13 + 7.) * .28 + soft(p * 4.7 + 3.) * .17; }
  vec2 plotUV(vec2 p) { return p / vec2(${plot.width.toFixed(2)}, ${plot.depth.toFixed(2)}) + .5; }
  float inside(vec2 uv) { vec2 e = smoothstep(vec2(0.), vec2(.03), uv) * smoothstep(vec2(1.), vec2(.97), uv); return e.x * e.y; }`

export function land(parent: T.Scene, scenery: Scenery, trace: Trace) {
  const local = new T.Group()
  parent.add(local)
  const texture = (data: Float32Array) => {
    const t = new T.DataTexture(data, plot.columns, plot.rows, T.RGBAFormat, T.FloatType)
    t.minFilter = t.magFilter = T.LinearFilter
    t.needsUpdate = true
    return t
  }
  const marks = texture(trace.marks)
  const bend = texture(trace.bend)
  const c = (hex: string) => new T.Color(hex)
  const u = {
    time: { value: 0 },
    wind: { value: 1 },
    marks: { value: marks },
    hasRoad: { value: false },
    roadMap: { value: marks as T.Texture },
    roadSize: { value: new T.Vector2(26, 14) },
    roadColor: { value: c('#000') },
    bend: { value: bend },
    sandMap: { value: scenery.sand },
    stoneMap: { value: scenery.shingle },
    low: { value: c('#000') },
    high: { value: c('#000') },
    meadow: { value: c('#000') },
    mud: { value: c('#000') },
    kind: { value: new T.Vector4() },
    grain: { value: 0 },
    river: { value: new T.Vector2(99, 98) },
    root: { value: c('#000') },
    tip: { value: c('#000') },
    dry: { value: c('#000') },
    blade: { value: new T.Vector2() },
    glow: { value: 1 },
  }

  // --- ground ---
  const size = { x: 128, z: 96, nx: 224, nz: 168 }
  const sheet = new T.PlaneGeometry(size.x, size.z, size.nx, size.nz).rotateX(-Math.PI / 2).translate(-2, 0, -8)
  const layers = `
    #ifdef OPEN_FIELD
      varying vec4 layer0, layer1, layer2, layer3, layer4;
    #endif`
  const soil = new T.MeshStandardMaterial({ roughness: 1 })
  soil.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u)
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 ground;
        ${layers}
        #ifdef OPEN_FIELD
          attribute vec4 soil0, soil1, soil2, soil3, soil4;
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = position; ground = position;
        #ifdef OPEN_FIELD
          layer0 = soil0; layer1 = soil1; layer2 = soil2; layer3 = soil3; layer4 = soil4;
        #endif`,
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 ground;
        uniform sampler2D marks, bend, sandMap, stoneMap, roadMap;
        uniform bool hasRoad;
        uniform vec2 roadSize;
        uniform float time;
        ${layers}
        #ifndef OPEN_FIELD
          uniform vec3 roadColor, low, high, meadow, mud;
          uniform vec4 kind; // rough, stones, ripples, sparkle
          uniform float grain;
          uniform vec2 river;
        #endif
        ${noiseGL}
        vec3 slope; float wetness; vec3 embers; float frosty;`,
      )
      .replace(
        '#include <color_fragment>',
        `vec2 p = ground.xz;
        #ifdef OPEN_FIELD
          vec3 low = layer0.rgb, high = layer1.rgb, meadow = layer2.rgb, mud = layer3.rgb, roadColor = layer4.rgb;
          vec4 kind = vec4(layer0.a, layer1.a, layer2.a, layer3.a);
          float grain = layer4.a;
        #endif
        vec2 uv = plotUV(p);
        float known = inside(uv);
        vec4 mark = texture2D(marks, uv) * known;
        vec4 lean = texture2D(bend, uv) * known;
        float wide = drifted(p * .19 + 3.), middle = drifted(p * .8 + 11.);
        vec3 scan = texture2D(sandMap, p * .23).rgb;
        vec3 near = texture2D(sandMap, p * .71 + .3).rgb;
        vec3 stone = texture2D(stoneMap, p * .34).rgb;
        float tone = (scan.b - .5) * .7 + (near.b - .5) * .5;
        vec3 earth = mix(low, high, clamp(wide * .55 + middle * .6 + tone * .5 - .1, 0., 1.));
        earth = mix(earth, meadow, smoothstep(.54, .72, drifted(p * .42 + 31.)) * .75);
        // Worn ground shows where herds usually stand.
        float worn = smoothstep(.6, .78, drifted(p * .55 + 57.)) * .55;
        earth = mix(earth, mud, worn);
        slope = vec3(scan.rg - .5, 0.) * grain * 1.1 + vec3(near.rg - .5, 0.) * grain * .8;
        // River bed: gravel, darker where it stays wet.
        #ifdef OPEN_FIELD
          float bed = smoothstep(.0, .105, -ground.y);
        #else
          float bed = river.x > 90. ? 0. : smoothstep(river.x + 2.6, river.x + .2, p.y + .55 * -sin(p.x * .31) - .3 * sin(p.x * .83 + 1.));
          bed *= smoothstep(river.y - 3.4, river.y - .6, p.y);
        #endif
        float gravel = max(bed, kind.y * smoothstep(.62, .74, drifted(p * .9 + 91.)) * .8);
        vec3 pebbles = mix(vec3(.34, .31, .27), vec3(.72, .68, .6), stone.b) * (.7 + .5 * soft(p * 3.1));
        earth = mix(earth, pebbles, gravel);
        slope.xy = mix(slope.xy, (stone.rg - .5) * 1.7, gravel);
        // Wind combs dry sand and snow into ripples.
        float bent = p.y * 5.2 + p.x * 1.6 + 2.6 * drifted(p * .35) * 3.;
        float crest = kind.z * smoothstep(.2, .6, wide + .15) * (1. - min(1., lean.b * 1.4));
        slope.xy += vec2(.3, 1.) * cos(bent) * .2 * crest;
        earth *= 1. + .1 * sin(bent) * crest;
        // Hooves press a shallow print.
        vec2 texel = vec2(1. / ${plot.columns}., 1. / ${plot.rows}.);
        float px = texture2D(bend, uv + vec2(texel.x, 0.)).b - texture2D(bend, uv - vec2(texel.x, 0.)).b;
        float pz = texture2D(bend, uv + vec2(0., texel.y)).b - texture2D(bend, uv - vec2(0., texel.y)).b;
        slope.xy += vec2(px, pz) * known * mix(.3, .9, kind.w);
        earth *= 1. - lean.b * .16;
        // What magic left.
        float ragged = drifted(p * 5.3) * .7 + soft(p * 17.) * .3;
        if (hasRoad) {
          float trail = texture2D(roadMap, p / roadSize + .5).r;
          float rim = smoothstep(.08, .88, trail + (ragged - .5) * .55 + tone * .32);
          earth = mix(earth, roadColor * (.75 + .4 * middle + tone), rim * .85);
        }
        float char_ = smoothstep(.12, .75, mark.r + (ragged - .5) * .5) * step(.02, mark.r);
        earth = mix(earth, mix(vec3(.018, .015, .013), vec3(.12, .1, .085), ragged * ragged), char_ * .93);
        float seam = pow(1. - abs(2. * soft(p * 7.) - 1.), 5.);
        // Embers keep to scattered pockets; most of a burn is simply black.
        float pocket = smoothstep(.5, .78, drifted(p * 1.7 + 40.) * .75 + soft(p * 5.) * .25);
        embers = vec3(2.6, .46, .03) * mark.a * mark.a * (seam * 1.5 * pocket + .03) * step(.05, mark.r);
        frosty = smoothstep(.12, .7, mark.g + (ragged - .5) * .7) * step(.02, mark.g);
        float fern = pow(1. - abs(2. * soft(p * 9. + 3. * soft(p * 3.)) - 1.), 3.);
        earth = mix(earth, mix(vec3(.6, .76, .88), vec3(.95, .98, 1.), fern), frosty * .85);
        wetness = clamp(max(smoothstep(.1, .55, mark.b), bed * .7), 0., 1.);
        earth *= mix(1., .5, wetness * (1. - frosty));
        diffuseColor.rgb = earth;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = mix(kind.x, .2, smoothstep(.35, 1., wetness) * .85);
        roughnessFactor = mix(roughnessFactor, .42, frosty * .7);
        roughnessFactor -= kind.w * step(.985, grit(floor(p * 60.))) * .55;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 tilted = normalize(vec3(-slope.x, 1., -slope.y) * vec3(1. - wetness * .8, 1., 1. - wetness * .8));
        // The map is laid flat on the world, then follows the hill below it.
        vec3 wn = inverseTransformDirection(normal, viewMatrix);
        normal = normalize((viewMatrix * vec4(normalize(wn + vec3(tilted.x, 0., tilted.z)), 0.)).xyz);`,
      )
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += embers;')
  }
  const ground = new T.Mesh(sheet, soil)
  ground.name = 'Ground'
  ground.receiveShadow = true
  local.add(ground)

  // --- grass: one tuft drawn many times ---
  const tuft = new T.InstancedBufferGeometry()
  {
    const dice = stream(3, 'tuft')
    const pos: number[] = [], along: number[] = [], ix: number[] = []
    for (let b = 0; b < 5; b++) {
      const a = (b / 5) * 6.283 + dice.integer(100) * 0.006
      const r = 0.025 + dice.integer(100) * 0.0011
      const lean = 0.16 + dice.integer(100) * 0.004
      const tall = 0.62 + dice.integer(100) * 0.0042
      const n = pos.length / 3
      for (let i = 0; i <= 3; i++) {
        const t = i / 3
        for (const s of i === 3 ? [0] : [-1, 1]) {
          pos.push(Math.cos(a) * r + Math.cos(a) * lean * t * t * 0.8, t * tall, Math.sin(a) * r + Math.sin(a) * lean * t * t * 0.8)
          along.push(-Math.sin(a) * s * (1 - t * 0.72), Math.cos(a) * s * (1 - t * 0.72), t, b / 5)
        }
      }
      ix.push(n, n + 1, n + 2, n + 1, n + 3, n + 2, n + 2, n + 3, n + 4, n + 3, n + 5, n + 4, n + 4, n + 5, n + 6)
    }
    tuft.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    tuft.setAttribute('normal', new T.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
    tuft.setAttribute('along', new T.Float32BufferAttribute(along, 4))
    tuft.setIndex(ix)
  }
  const most = 30000
  const seat = new T.InstancedBufferAttribute(new Float32Array(most * 4), 4)
  const look = new T.InstancedBufferAttribute(new Float32Array(most * 4), 4)
  tuft.setAttribute('seat', seat)
  tuft.setAttribute('look', look)
  const turf = new T.MeshLambertMaterial({ side: T.DoubleSide })
  turf.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u)
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 along, seat, look;
        uniform sampler2D marks, bend, roadMap;
        uniform bool hasRoad;
        uniform vec2 roadSize;
        uniform float time, wind;
        #ifdef OPEN_FIELD
          attribute vec3 coat0, coat1, coat2;
          varying vec3 root, tip, dry;
        #else
          uniform vec2 blade;
        #endif
        varying vec4 vBlade; varying vec4 vMark;
        ${noiseGL}`,
      )
      .replace(
        '#include <begin_vertex>',
        `float t = along.z, cr = cos(look.w), sr = sin(look.w);
        #ifdef OPEN_FIELD
          vec2 blade = vec2(1., seat.w);
          root = coat0; tip = coat1; dry = coat2;
        #endif
        vec2 uv0 = plotUV(seat.xz);
        float known = inside(uv0);
        vec4 mark = texture2D(marks, uv0) * known;
        vec4 lean = texture2D(bend, uv0) * known;
        float burnt = smoothstep(.1, .6, mark.r + (look.y - .5) * .3) * step(.02, mark.r);
        float tall = blade.x * look.x * (1. - burnt * .72) * (1. - lean.b * .55);
        if (hasRoad) tall *= 1. - .95 * smoothstep(.05, .65, texture2D(roadMap, seat.xz / roadSize + .5).r);
        vec3 q = vec3(position.x * cr - position.z * sr, position.y, position.x * sr + position.z * cr);
        vec2 across = vec2(along.x * cr - along.y * sr, along.x * sr + along.y * cr);
        float s2 = tall / .8;
        vec3 transformed = vec3(q.x * s2, q.y * tall, q.z * s2);
        transformed.xz += across * blade.y * .5 * (1. - burnt * .5);
        // Gusts travel across the field; blast and gravity push further.
        float gust = soft(seat.xz * .23 - vec2(time * .85, time * .3)) - .32;
        vec2 blow = vec2(1., .35) * (gust * 1.25 + .1 * sin(time * 3.1 + look.y * 40.)) * wind * .6;
        blow += lean.xy * 1.7;
        blow += vec2(sin(time * 23. + look.y * 60.), cos(time * 19. + look.y * 80.)) * lean.a * .55;
        float force = min(length(blow), 1.5);
        blow *= force / max(.0001, length(blow));
        transformed.xz += blow * t * t * tall;
        transformed.y *= 1. - .3 * force * force * t * .5;
        transformed += seat.xyz;
        vBlade = vec4(t, look.y, look.z, burnt);
        vMark = mark;`,
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        #ifdef OPEN_FIELD
          varying vec3 root, tip, dry;
        #else
          uniform vec3 root, tip, dry;
        #endif
        uniform float glow;
        varying vec4 vBlade; varying vec4 vMark;`,
      )
      .replace(
        '#include <color_fragment>',
        `float t = vBlade.x;
        vec3 leaf = mix(root, mix(tip, dry, vBlade.z), smoothstep(-.05, 1., t) * (.75 + .4 * vBlade.y));
        leaf = mix(leaf, vec3(.03, .025, .02) + .06 * vBlade.y, vBlade.w);
        leaf = mix(leaf, vec3(.82, .92, 1.), smoothstep(.1, .6, vMark.g) * (.3 + .7 * t));
        leaf *= 1. - .35 * smoothstep(.1, .6, vMark.b);
        diffuseColor.rgb = leaf * mix(.55, 1.12, t);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `totalEmissiveRadiance += leaf * t * t * .16 * glow * (1. - vBlade.w);
        totalEmissiveRadiance += vec3(2.4, .5, .04) * vMark.a * vMark.a * vBlade.w * step(.72, vBlade.y) * smoothstep(.7, 1., t);`,
      )
  }
  const field = new T.Mesh(tuft, turf)
  field.name = 'Grass'
  field.frustumCulled = false
  field.receiveShadow = true
  local.add(field)

  // --- props ---
  const wood = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 1 })
  function swaying(shader: { uniforms: object; vertexShader: string }) {
    Object.assign(shader.uniforms, u)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 tint; attribute vec2 surface;
        uniform sampler2D marks, bend; uniform float time, wind;
        varying vec4 vTint; varying float vRough; varying vec4 vMark;
        ${noiseGL}`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = position;
        vec4 stand = instanceMatrix * vec4(0., 0., 0., 1.);
        vec4 spot = instanceMatrix * vec4(position, 1.);
        vec2 uv0 = plotUV(stand.xz);
        float known = inside(uv0);
        vMark = texture2D(marks, uv0) * known;
        vec4 lean = texture2D(bend, uv0) * known;
        float grow = length(instanceMatrix[1].xyz);
        float gust = soft(spot.xz * .2 - vec2(time * .8, time * .3)) - .3;
        float flutter = sin(time * (3. + surface.y * 3.) + surface.y * 40.) * .05;
        vec2 blow = vec2(1., .35) * (gust * .24 + flutter) * wind + lean.xy * .5 + sin(time * 21. + surface.y * 50.) * lean.a * .08;
        // Instances only turn around the vertical axis.
        vec3 ax = instanceMatrix[0].xyz / grow, az = instanceMatrix[2].xyz / grow;
        transformed += vec3(dot(ax.xz, blow), -.1 * abs(blow.x), dot(az.xz, blow)) * tint.a / grow * min(1., .3 + grow * .7);
        vTint = tint; vRough = surface.x;`,
      )
  }
  wood.onBeforeCompile = (s) => {
    swaying(s)
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float glow;
        varying vec4 vTint; varying float vRough; varying vec4 vMark;`,
      )
      .replace(
        '#include <color_fragment>',
        `diffuseColor.rgb = vTint.rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.04, .034, .03), smoothstep(.15, .8, vMark.r) * .85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85, .93, 1.), smoothstep(.15, .8, vMark.g) * .7);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRough;')
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '// Leaves pass a little light.\ntotalEmissiveRadiance += vTint.rgb * step(.15, vTint.a) * .14 * glow;',
      )
  }
  const shade = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide })
  shade.onBeforeCompile = swaying
  const batches = new Map<string, T.InstancedMesh>()
  function batch(prop: PropId) {
    let b = batches.get(prop)
    if (!b) {
      const geometry = scenery.props[prop]
      if (!geometry) throw Error('Missing prop ' + prop)
      b = new T.InstancedMesh(geometry, wood, 140)
      b.name = prop
      b.customDepthMaterial = shade
      b.castShadow = !['pebble', 'daisy', 'poppy', 'cornflower'].includes(prop)
      b.receiveShadow = true
      b.frustumCulled = false
      b.count = 0
      local.add(b)
      batches.set(prop, b)
    }
    return b
  }

  // --- water ---
  const pond = new T.PlaneGeometry(128, 22, 180, 60).rotateX(-Math.PI / 2)
  pond.setAttribute('depth', new T.BufferAttribute(new Float32Array(pond.attributes.position.count), 1))
  const tide = { shallow: { value: c('#fff') }, deep: { value: c('#fff') } }
  const stream_ = new T.MeshStandardMaterial({ transparent: true, roughness: 0.06, depthWrite: false })
  stream_.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, tide)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float depth; varying float vDepth; varying vec2 vAt;')
      .replace('#include <begin_vertex>', 'vec3 transformed = position; vDepth = depth; vAt = position.xz;')
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vDepth; varying vec2 vAt;
        uniform vec3 shallow, deep; uniform float time; uniform sampler2D bend, marks;
        ${noiseGL}
        float wave(vec2 p) {
          return soft(p * vec2(1.1, 2.6) - vec2(time * .75, time * .12)) + .55 * soft(p * vec2(3.1, 5.7) - vec2(time * 1.25, -time * .2)) + .3 * soft(p * 11. - vec2(time * 1.6, time * .4));
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `if (vDepth < .004) discard;
        vec2 uv = plotUV(vAt);
        vec4 lean = texture2D(bend, uv) * inside(uv);
        float ice = smoothstep(.2, .7, texture2D(marks, uv).g * inside(uv));
        float e = .05;
        float w0 = wave(vAt);
        vec2 rip = vec2(wave(vAt + vec2(e, 0.)) - w0, wave(vAt + vec2(0., e)) - w0) / e;
        rip *= .1 + lean.a * .5;
        float lap = smoothstep(.07, .0, vDepth + (w0 - .9) * .05);
        float glitter = smoothstep(1.28, 1.5, w0 + .2 * soft(vAt * 23. - time));
        diffuseColor.rgb = mix(shallow, deep, smoothstep(.02, .45, vDepth));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.95), clamp(lap * .5 + glitter * .3 + lean.a * .25, 0., 1.));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .94, 1.), ice);
        diffuseColor.a = clamp(mix(.3, .84, smoothstep(.0, .4, vDepth)) + lap * .2 + ice * .4, 0., .95) * smoothstep(.004, .02, vDepth);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        'normal = normalize((viewMatrix * vec4(normalize(vec3(-rip.x, 1., -rip.y)), 0.)).xyz);',
      )
  }
  const water = new T.Mesh(pond, stream_)
  water.name = 'Water'
  water.receiveShadow = true
  water.renderOrder = 1
  local.add(water)

  // --- things in the air ---
  const mote = new T.InstancedBufferGeometry()
  mote.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  mote.setIndex([0, 1, 2, 0, 2, 3])
  {
    const dice = stream(8, 'drift')
    const seed = Float32Array.from({ length: 260 * 4 }, () => dice.integer(10000) / 10000)
    mote.setAttribute('seed', new T.InstancedBufferAttribute(seed, 4))
  }
  const flow = { shape: { value: 0 }, hue: { value: c('#fff') }, sunny: { value: c('#fff') }, facing: { value: new T.Matrix3() } }
  const floating = new T.Mesh(
    mote,
    new T.ShaderMaterial({
      uniforms: { time: u.time, wind: u.wind, ...flow },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      vertexShader: `
        attribute vec4 seed;
        uniform float time, wind, shape;
        varying vec2 at; varying vec4 vSeed; varying float fade;
        void main() {
          at = position.xy; vSeed = seed;
          // pollen, dust, snow, leaves, straw, mist
          vec3 speed = shape < .5 ? vec3(.22, .05, .1) : shape < 1.5 ? vec3(1.5, .06, .4) : shape < 2.5 ? vec3(.55, -.75, .25)
            : shape < 3.5 ? vec3(.75, -.42, .3) : shape < 4.5 ? vec3(.7, -.3, .2) : vec3(.18, 0., .04);
          vec3 box = vec3(34., shape > 4.5 ? .1 : 7., 24.);
          vec3 p = seed.xyz * box + speed * vec3(wind, 1., wind) * time * (.7 + .6 * seed.w);
          p.x += sin(time * (.7 + seed.w) + seed.y * 30.) * .5;
          p.z += cos(time * (.6 + seed.w) + seed.x * 30.) * .35;
          p = mod(p, box) - vec3(box.x * .5, 0., box.z * .55);
          p.y += shape > 4.5 ? .25 : 0.;
          float s = shape < .5 ? .018 + .018 * seed.w : shape < 1.5 ? .014 + .02 * seed.w : shape < 2.5 ? .022 + .03 * seed.w
            : shape < 3.5 ? .075 + .05 * seed.w : shape < 4.5 ? .05 : 1.8 + 1.6 * seed.w;
          fade = smoothstep(0., .9, p.y) * smoothstep(box.x * .5, box.x * .4, abs(p.x));
          if (shape > 4.5) fade = smoothstep(-1.5, -7., p.z) * smoothstep(box.x * .5, box.x * .3, abs(p.x));
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec2 q = position.xy;
          if (shape > 2.5 && shape < 4.5) {
            float a = time * (1.2 + seed.w * 2.) + seed.x * 40.;
            q.y *= shape > 3.5 ? .1 : .6;
            q = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
            q.x *= .35 + .65 * abs(sin(a * .7 + seed.y * 9.));
          }
          // Lay mist along the water so the ground never clips a billboard in half.
          if (shape > 4.5) {
            right = vec3(1., 0., .15);
            up = vec3(-.15, 0., 1.);
            q.y *= .48;
          }
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p + (right * q.x + up * q.y) * s, 1.);
        }`,
      fragmentShader: `
        uniform float shape, time; uniform vec3 hue, sunny;
        varying vec2 at; varying vec4 vSeed; varying float fade;
        ${noiseGL}
        void main() {
          float r = length(at), a;
          vec3 tone = hue * sunny;
          if (shape > 4.5) a = smoothstep(1., .1, r) * drifted(at * 1.7 + vSeed.xy * 20. + time * .05) * .26;
          else if (shape > 3.5) a = .9;
          else if (shape > 2.5) {
            a = step(abs(at.y), (1. - at.x * at.x) * .95);
            tone *= mix(vec3(.62, .4, .35), vec3(1.15, 1.25, 1.), vSeed.w) * (.8 + .3 * step(.06, abs(at.y)));
          } else a = smoothstep(1., .35, r) * (shape < 1.5 ? .5 : .95);
          if (a * fade < .01) discard;
          gl_FragColor = vec4(tone, a * fade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  )
  floating.name = 'Drift'
  floating.frustumCulled = false
  floating.renderOrder = 6
  local.add(floating)
  const shapes = ['pollen', 'dust', 'snow', 'leaves', 'straw', 'mist']

  let current: Habitat | undefined
  let budget = 0
  function sow(place: Habitat, compact: boolean) {
    const { density, clumps } = place.grass
    const wanted = Math.min(most, Math.round((compact ? 11000 : most) * Math.min(1, density)))
    const dice = stream(12, place.name, 'turf')
    const f = () => dice.integer(65536) / 65536
    let n = 0
    for (let tries = 0; n < wanted && tries < wanted * 6; tries++) {
      const x = f() * 42 - 22, z = f() * 32 - 20
      const share = noise(x * 0.55 + 20, z * 0.55)
      if (share < clumps * 0.52 * (density < 0.9 ? 1 : 0.7)) continue
      // Keep the plot itself short, let the rim grow.
      const rim = outside(x, z)
      if (place.water) {
        const edge = place.water.near + shore(x)
        if (z < edge + 0.25 && z > place.water.far + shore(x + 7) * 1.4 - 1.2) continue
      }
      seat.setXYZW(n, x, height(place, x, z) - 0.01, z, 0)
      look.setXYZW(n, (0.62 + f() * 0.5) * (0.72 + share * 0.5) * (1 + rim * 0.75), f(), Math.max(0, noise(x * 0.7, z * 0.7 + 40) * 1.5 - 0.62) * f(), f() * 6.283)
      n++
    }
    tuft.instanceCount = n
    seat.needsUpdate = look.needsUpdate = true
  }
  const matrix = new T.Matrix4(), turn = new T.Quaternion(), up = new T.Vector3(0, 1, 0)
  // The same meshes and wind shader are also used at landmarks.
  function vegetation(prop: PropId, count: number) {
    const group = new T.InstancedMesh(scenery.props[prop], wood, count)
    group.name = prop
    group.customDepthMaterial = shade
    group.castShadow = !['pebble', 'daisy', 'poppy', 'cornflower'].includes(prop)
    group.receiveShadow = true
    return group
  }

  let continent: ReturnType<typeof terrain> | undefined
  let open = false
  const wind = () => (open ? habitats.farm.wind : (current?.wind ?? 1))
  const sky = new T.Group()
  function outdoors(compact: boolean) {
    if (!continent) {
      continent = terrain(soil, tuft, turf, stream_, vegetation)
      parent.add(continent.group)
      continent.group.add(sky)
      for (const id of regions) {
        const { drift, light } = habitats[id]
        const mat = floating.material.clone()
        mat.uniforms = {
          time: u.time, wind: u.wind,
          shape: { value: shapes.indexOf(drift.kind) },
          hue: { value: c(drift.hue) },
          sunny: { value: c(light.sun).lerp(c(light.sky), 0.35) },
        }
        const cloud = new T.Mesh(mote.clone(), mat)
        cloud.position.set(centers[id].x, 0, centers[id].z)
        cloud.geometry.boundingSphere = new T.Sphere(new T.Vector3(0, 3, 0), 24)
        cloud.renderOrder = 6
        sky.add(cloud)
      }
    }
    sky.children.forEach((cloud, i) => {
      const count = habitats[regions[i]].drift.count
      ;(cloud as T.Mesh<T.InstancedBufferGeometry>).geometry.instanceCount = Math.round(count * (compact ? 0.5 : 1))
    })
    continent.resize(compact)
    u.glow.value = habitats.farm.light.power / 3.5
    const river = habitats.riverside.water!
    tide.shallow.value.set(river.shallow)
    tide.deep.value.set(river.deep)
  }
  function settle(id: HabitatId, compact: boolean, openWorld = false) {
    const place = habitats[id]
    const amount = compact ? 1 : 2
    if (openWorld === open && amount === budget && (open || current === place)) return false
    open = openWorld
    budget = amount
    local.visible = !open
    if (continent) continent.group.visible = open
    if (open) {
      outdoors(compact)
      return true
    }
    current = place
    const { ground: g, grass, water: w, drift, light } = place
    u.low.value.set(g.low)
    u.high.value.set(g.high)
    u.meadow.value.set(g.patch)
    u.mud.value.set(g.mud)
    u.kind.value.set(g.rough, g.stones, g.ripples, g.sparkle)
    u.grain.value = g.grain
    u.river.value.set(w ? w.near : 99, w ? w.far : 98)
    u.root.value.set(grass.root)
    u.tip.value.set(grass.tip)
    u.dry.value.set(grass.dry)
    u.blade.value.set(grass.height, grass.width)
    u.glow.value = light.power / 3.5
    u.wind.value = place.wind
    const p = sheet.attributes.position as T.BufferAttribute
    for (let i = 0; i < p.count; i++) p.setY(i, height(place, p.getX(i), p.getZ(i)))
    p.needsUpdate = true
    sheet.computeVertexNormals()
    sow(place, compact)
    for (const b of batches.values()) b.count = 0
    for (const spot of layout(id, compact ? 0.55 : 1)) {
      const b = batch(spot.prop)
      turn.setFromAxisAngle(up, spot.turn)
      b.setMatrixAt(b.count++, matrix.compose(new T.Vector3(spot.x, spot.y, spot.z), turn, new T.Vector3(spot.scale, spot.scale, spot.scale)))
    }
    for (const b of batches.values()) {
      b.visible = b.count > 0
      b.instanceMatrix.needsUpdate = true
    }
    water.visible = !!w
    if (w) {
      tide.shallow.value.set(w.shallow)
      tide.deep.value.set(w.deep)
      water.position.set(-2, waterLevel, (w.near + w.far) / 2)
      const at = pond.attributes.position, depth = pond.attributes.depth as T.BufferAttribute
      for (let i = 0; i < at.count; i++)
        depth.setX(i, Math.max(0, waterLevel - height(place, at.getX(i) - 2, at.getZ(i) + water.position.z)))
      depth.needsUpdate = true
    }
    flow.shape.value = shapes.indexOf(drift.kind)
    flow.hue.value.set(drift.hue)
    flow.sunny.value.set(light.sun).lerp(c(light.sky), 0.35)
    mote.instanceCount = Math.round(drift.count * (compact ? 0.5 : 1))
    return true
  }
  let shown = -1
  return {
    settle,
    vegetation,
    roads(map?: { texture: T.Texture; hue: number; width?: number; depth?: number }) {
      u.roadSize.value.set(map?.width ?? 26, map?.depth ?? 14)
      u.hasRoad.value = !!map
      u.roadMap.value = map?.texture ?? marks
      if (map) u.roadColor.value.setHex(map.hue)
    },
    wind,
    render(seconds: number, calm: boolean, version: number, particles: boolean) {
      u.time.value = seconds
      u.wind.value = calm ? 0 : wind()
      sky.visible = floating.visible = particles && !calm
      if (shown === version) return
      shown = version
      marks.needsUpdate = bend.needsUpdate = true
    },
    blades: () => (open ? continent!.blades() : tuft.instanceCount),
    rock: scenery.props.rock,
  }
}
export type Land = ReturnType<typeof land>
