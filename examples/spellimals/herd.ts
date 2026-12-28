import * as T from 'three'
import type { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import animals from './art/animals.glb?url'
import { chargeRatio, type Combat as Battle, type Fighter } from './battle'
import { clamp } from './flight'
import { joints, parents, pose, type Joint, type Moment } from './pose'
import { coatOf, species, speciesOf, type SpeciesId } from './species'
import type { Element } from './spell'

export const scale = 1 / 40
/** Energy colours follow the physics they stand for, not a school of magic. */
export const palette: Record<Element, readonly [string, string]> = {
  fire: ['#ff7a2a', '#ffd38a'],
  ice: ['#7fdcff', '#eefaff'],
  bolt: ['#8fa8ff', '#f1f4ff'],
  venom: ['#a4d63c', '#e4f7a4'],
  gravity: ['#8d6bff', '#d9ccff'],
  light: ['#ffd65c', '#fff8dc'],
  wind: ['#9fe8d0', '#f0fffa'],
}
export const colors = (element: Element) => palette[element][0]
export const team = { dawn: '#2f9bff', dusk: '#ff7a45' } as const

export const position = (p: { x: number; z: number }, height = 0) =>
  new T.Vector3(p.x * scale, height, p.z * scale)
export const kindOf = (u: Fighter) => speciesOf(u.animal, u.side)
export const sizeFor = (u: Fighter) => (u.radius / 27) * 1.02 * species[kindOf(u)].size

/** The battle renderer and value-only spectators use the same facing and cast timing. */
export function combatPose(
  u: Pick<Fighter, 'side' | 'hp' | 'heading' | 'wave' | 'lastCast' | 'lastHit'>,
  frame: number,
  charge: number,
  after = 0,
  over = 0,
  close = false,
) {
  const now = frame + after
  const dir = u.side === 'dawn' ? 1 : -1
  const release = clamp(1 - (now - u.lastCast) / 20, 0, 1)
  const hurt = clamp(1 - (now - u.lastHit) / 14, 0, 1)
  const peace = u.hp ? Math.max(1 - clamp(frame / 40, 0, 1), over) : 0
  const aim = Math.max(charge, release)
  // A little towards the camera, so that the face stays readable.
  const guard = dir * (dir > 0 ? 1.12 : 0.92) - 0.4 * Math.sin(u.heading)
  const shoot = Math.PI / 2 - u.heading
  const stroll = guard + Math.sin(u.wave * 5.3) * (close ? 0.2 : 1.25)
  const turnTo = (a: number, b: number, t: number) =>
    a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t
  const yaw = turnTo(turnTo(guard, stroll, peace), shoot, aim * 0.72 * (1 - peace))
  return { yaw, release, hurt, peace }
}

const FUR = 0.32
const width = joints.length * 3 + 3
type Socket = { joint: number; at: T.Vector3 }
export type Build = {
  geometry: T.BufferGeometry
  pivots: T.Vector3[]
  sockets: Record<'muzzle' | 'crown' | 'chest', Socket>
  height: number
  hip: number
}
export type Herd = Record<SpeciesId, Build>

/** Reads the contract written by art/source/animals.py. */
export async function loadHerd(): Promise<Herd> {
  const { scene } = await new GLTFLoader().loadAsync(animals)
  scene.updateMatrixWorld(true)
  const result = {} as Herd
  for (const id of Object.keys(species) as SpeciesId[]) {
    const mesh = scene.getObjectByName(id) as T.SkinnedMesh | undefined
    if (!mesh?.isSkinnedMesh) throw Error('Missing animal ' + id)
    const { skeleton, geometry: g } = mesh
    const order = skeleton.bones.map((b) =>
      joints.findIndex((j) => b.name === j || b.name.startsWith(j + '_')),
    )
    const pivots = joints.map((_, i) => {
      const bone = skeleton.bones[order.indexOf(i)]
      if (!bone) throw Error(id + ' has no joint ' + joints[i])
      return bone.getWorldPosition(new T.Vector3())
    })
    const geometry = new T.BufferGeometry()
    const float = (name: string, size: number, value: (i: number, k: number) => number) => {
      const count = g.attributes.position.count
      const data = new Float32Array(count * size)
      for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) data[i * size + k] = value(i, k)
      geometry.setAttribute(name, new T.BufferAttribute(data, size))
    }
    float('position', 3, (i, k) => g.attributes.position.getComponent(i, k))
    float('normal', 3, (i, k) => g.attributes.normal.getComponent(i, k))
    float('coat', 4, (i, k) => g.attributes.color.getComponent(i, k))
    float('surface', 2, (i, k) => g.attributes.uv.getComponent(i, k))
    float('joint', 4, (i, k) => order[g.attributes.skinIndex.getComponent(i, k)])
    float('weight', 4, (i, k) => g.attributes.skinWeight.getComponent(i, k))
    geometry.setIndex(new T.BufferAttribute(Uint32Array.from(g.index!.array), 1))
    geometry.computeBoundingBox()
    const socket = (name: string): Socket => {
      const empty = scene.getObjectByName(`socket_${name}_${id}`)
      if (!empty) throw Error(id + ' has no socket ' + name)
      const at = empty.getWorldPosition(new T.Vector3())
      return { at, joint: joints.indexOf(name === 'chest' ? 'body' : 'head') }
    }
    result[id] = {
      geometry,
      pivots,
      sockets: { muzzle: socket('muzzle'), crown: socket('crown'), chest: socket('chest') },
      height: geometry.boundingBox!.max.y,
      hip: pivots[joints.indexOf('legFL')].y,
    }
  }
  return result
}

const vertex = {
  head: `
    attribute vec4 coat;
    attribute vec2 surface;
    attribute vec4 joint;
    attribute vec4 weight;
    attribute vec2 strand;
    uniform highp sampler2D rig;
    uniform float time;
    uniform float wind;
    varying vec4 vCoat;
    varying vec3 vRest;
    varying vec3 vTone;
    varying vec4 vHair;
    varying vec3 vUp;
    vec4 rx, ry, rz, kin, mood, place;
    void bones() {
      int row = int(strand.x + .5);
      rx = ry = rz = vec4(0.);
      for (int i = 0; i < 4; i++) {
        int b = int(joint[i] + .5) * 3;
        rx += texelFetch(rig, ivec2(b, row), 0) * weight[i];
        ry += texelFetch(rig, ivec2(b + 1, row), 0) * weight[i];
        rz += texelFetch(rig, ivec2(b + 2, row), 0) * weight[i];
      }
      place = texelFetch(rig, ivec2(${width - 3}, row), 0);
      kin = texelFetch(rig, ivec2(${width - 2}, row), 0);
      mood = texelFetch(rig, ivec2(${width - 1}, row), 0);
    }
    vec3 skinned(vec3 p, float w) {
      vec4 q = vec4(p, w);
      return vec3(dot(rx, q), dot(ry, q), dot(rz, q));
    }
    vec3 combed() {
      // Straight hair lies back and down; wool stands up in clumps.
      float h = strand.y, wool = surface.y;
      float length = coat.a * ${FUR} * mood.x;
      vec3 lay = normalize(normal + vec3(0., -.75, -.62) * (1. - wool * .85) * h * (.5 + .5 * h));
      vec3 p = skinned(position + lay * length * h, 1.);
      float gust = sin(time * 2.3 + p.x * 1.1 + p.z * .7) + .6 * sin(time * 5.1 + p.x * 2.7 - p.y * 3.);
      p += (vec3(1., -.1, .35) * gust * .13 * wind + vec3(0., -.12, 0.) * (1. - wool)) * length * h * h * place.w;
      return p;
    }`,
}
const cell = `
    vec3 mess(vec3 p) {
      p = fract(p * vec3(.1031, .1030, .0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.xxy + p.yxx) * p.zyx);
    }
    float blot(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * (3. - 2. * f);
      float s = 0.;
      for (int k = 0; k < 8; k++) {
        vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2);
        vec3 w = mix(1. - f, f, o);
        s += mess(i + o).x * w.x * w.y * w.z;
      }
      return s;
    }`
/** Shared by the visible shells and by the one hull that casts a shadow. */
function dress(
  material: T.Material,
  shared: Record<string, T.IUniform>,
  strands: number,
  spots: boolean,
  depth = false,
) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared)
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>' + vertex.head,
    )
    if (depth) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        'bones(); vec3 transformed = combed();',
      )
      return
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        'bones(); vec3 objectNormal = normalize(skinned(normal, 0.));',
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = combed();
        vCoat = coat; vRest = position; vUp = normal; vTone = kin.rgb;
        vHair = vec4(strand.y, surface, kin.a);
        vFrost = mood.y; vPhase = mood.z; vSoak = mood.w;`,
      )
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vFrost; varying float vPhase; varying float vSoak;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vCoat; varying vec3 vRest; varying vec3 vTone; varying vec4 vHair; varying vec3 vUp;
        uniform float fine;
        varying float vFrost; varying float vPhase; varying float vSoak;
        ${cell}
        vec3 tuft; float root;`,
      )
      .replace(
        '#include <color_fragment>',
        `float h = vHair.x, wool = vHair.z;
        float hairy = smoothstep(.015, .06, vCoat.a);
        ${
          strands
            ? `// A strand is a line along the surface normal. The camera is
        // orthographic, so one density keeps every strand above a pixel.
        float many = clamp(fine, ${(strands * 0.55).toFixed(1)}, ${(strands * 3.4).toFixed(1)}) * mix(1., .8, wool);
        vec3 grid = vRest * many;
        vec3 id = floor(grid);
        tuft = mess(id + 7.);
        vec3 off = fract(grid) - .5 - (tuft - .5) * .55;
        off -= vUp * dot(off, vUp);
        // Neighbouring strands share a lock; wool gathers into round curls.
        float lock = blot(vRest * mix(6.5, 8., wool) + tuft * .22);
        float curl = 1. - abs(2. * blot(vRest * 15. + tuft * .3) - 1.);
        float reach = mix(.42 + .36 * tuft.x + .4 * (lock - .3), .5 + .42 * lock + .3 * (curl - .5) + .14 * (tuft.x - .5), wool);
        float thin = length(off) * mix(1.35, 1.1, wool);
        // Eyes, noses and hooves have no hair.
        if (h > 0. && (hairy < .5 || h > reach * (1.08 - thin * mix(.9, .45, wool)))) discard;
        root = mix(1., mix(mix(.46, .62, wool), 1.1, smoothstep(0., .9, h / max(reach, .2))), hairy);
        root *= mix(1., (.86 + .26 * tuft.y) * mix(1., .8 + .34 * smoothstep(.25, .75, lock * .6 + curl * .4), wool), hairy);`
            : `tuft = vec3(.5);
        // Bare hide: fine wrinkles that follow the body, and a damp sheen.
        float fold = blot(vRest * vec3(26., 60., 26.)) * .6 + blot(vRest * 70.) * .4;
        root = .8 + .32 * fold;`
        }
        vec3 hair = vCoat.rgb * mix(vec3(1.), vTone, step(.02, vCoat.a) + ${strands ? '0.' : '1.'} * step(.3, vHair.y));
        ${
          spots
            ? `vec2 dapple = vec2(vRest.z, vRest.y - .12 * abs(vRest.x)) * 8.2;
        vec2 di = floor(dapple); vec3 dr = mess(vec3(di, sign(vRest.x) + 2.));
        float fawn = smoothstep(.33, .2, length(fract(dapple) - .5 - (dr.xy - .5) * .45)) * step(.18, dr.z);
        fawn *= smoothstep(.78, .92, vRest.y) * smoothstep(1.24, 1.12, vRest.y) * smoothstep(.42, .25, vRest.z) * smoothstep(-.72, -.55, vRest.z);
        hair = mix(hair, vec3(.93, .82, .66), fawn * .85);`
            : ''
        }
        float dust = blot(vRest * 3.1 + vPhase);
        hair *= .9 + .2 * dust;
        hair = mix(hair, vec3(.86, .94, 1.), vFrost * smoothstep(.25, .75, h + dust * .4) * .9);
        hair *= 1. - .38 * vSoak;
        diffuseColor.rgb = hair * root;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = clamp(vHair.y - vSoak * .35, .06, 1.);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        strands
          ? 'normal = normalize(normal + (tuft - .5) * mix(.42, .7, wool) * hairy);'
          : 'normal = normalize(normal + (vec3(dFdx(root), dFdy(root), 0.)) * -3.2 + (tuft - .5) * .05);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `// Sun through the tips of the coat, and the short flash of a hit.
        float rim = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 3.);
        totalEmissiveRadiance += diffuseColor.rgb * rim * .3 * hairy * (.4 + h) + vHair.w * (diffuseColor.rgb * 1.6 + .16);`,
      )
  }
  material.customProgramCacheKey = () => 'fur' + strands + spots + depth
  return material
}

// Meshopt keeps silhouettes while a crowd grows; geometry data is shared.
const levels = new WeakMap<T.BufferGeometry, Map<number, T.BufferAttribute>>()
function detail(g: T.BufferGeometry, ratio: number, simplify?: typeof MeshoptSimplifier) {
  // In renderers without the optional WASM optimizer use the original authored mesh.
  if (!simplify) return g.index!
  let variants = levels.get(g)
  if (!variants) levels.set(g, (variants = new Map([[1, g.index!]])))
  let index = variants.get(ratio)
  if (!index) {
    const original = variants.get(1)!
    const [reduced] = simplify.simplifyWithAttributes(
      Uint32Array.from(original.array),
      g.attributes.position.array as Float32Array,
      3,
      g.attributes.coat.array as Float32Array,
      4,
      [0.12, 0.12, 0.12, 0.1],
      null,
      Math.floor((original.count * ratio) / 3) * 3,
      0.05,
      ['Prune', 'Permissive'],
    )
    index = new T.BufferAttribute(reduced, 1)
    variants.set(ratio, index)
  }
  return index
}

const seats = 110
type Rank = {
  build: Build
  rows: number
  data: Float32Array
  rig: T.DataTexture
  fur: T.Mesh<T.InstancedBufferGeometry>
  hull: T.Mesh<T.InstancedBufferGeometry>
  strand: T.InstancedBufferAttribute
  seat: T.InstancedBufferAttribute
}
export type Troupe = ReturnType<typeof troupe>
/** Draws every animal of a species in one call, whatever its pose. */
export function troupe(parent: T.Object3D, herd: Herd, simplify?: typeof MeshoptSimplifier) {
  const clock = { time: { value: 0 }, wind: { value: 1 }, fine: { value: 40 } }
  const ranks = new Map<SpeciesId, Rank>()
  function rank(id: SpeciesId): Rank {
    const known = ranks.get(id)
    if (known) return known
    const build = herd[id]
    const kind = species[id]
    const data = new Float32Array(width * seats * 4)
    const rig = new T.DataTexture(data, width, seats, T.RGBAFormat, T.FloatType)
    const uniforms = { rig: { value: rig }, ...clock }
    const clone = () => {
      const g = new T.InstancedBufferGeometry()
      for (const [name, a] of Object.entries(build.geometry.attributes)) g.setAttribute(name, a)
      g.setIndex(build.geometry.index)
      return g
    }
    const strand = new T.InstancedBufferAttribute(new Float32Array(seats * 34 * 2), 2)
    const seat = new T.InstancedBufferAttribute(new Float32Array(seats * 2), 2)
    strand.setUsage(T.DynamicDrawUsage)
    const coat = clone()
    coat.setAttribute('strand', strand)
    const shape = clone()
    shape.setAttribute('strand', seat)
    const fur = new T.Mesh(
      coat,
      dress(
        new T.MeshStandardMaterial({ roughness: 1, envMapIntensity: 1 }),
        uniforms,
        kind.strands,
        !!kind.spots,
      ),
    )
    const hull = new T.Mesh(shape, new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false }))
    dress(hull.material as T.Material, uniforms, kind.strands, false, true)
    const caster = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
    hull.customDepthMaterial = dress(caster, uniforms, kind.strands, false, true)
    fur.name = id
    hull.name = id + ' shadow'
    fur.receiveShadow = true
    hull.castShadow = true
    fur.frustumCulled = hull.frustumCulled = false
    parent.add(fur, hull)
    const made = { build, rows: 0, data, rig, fur, hull, strand, seat }
    ranks.set(id, made)
    return made
  }

  const pace = new WeakMap<Fighter, { steps: number; moving: number }>()
  function step(fight: Battle) {
    for (const u of fight.fighters) {
      const last = pace.get(u) ?? { steps: u.steps, moving: 0 }
      const speed = u.steps - last.steps
      last.moving += (clamp(speed / 0.42, 0, 1) - last.moving) * 0.16
      last.steps = u.steps
      pace.set(u, last)
    }
  }

  const root = new T.Matrix4()
  const local = new T.Matrix4()
  const turn = new T.Matrix4()
  const euler = new T.Euler()
  const world = joints.map(() => new T.Matrix4())
  const places = new Map<
    Fighter,
    { sockets: Record<'muzzle' | 'crown' | 'chest', T.Vector3>; top: number }
  >()
  /** One animal into the next free row of its species. */
  function seatAnimal(
    r: Rank,
    kind: SpeciesId,
    moment: Moment,
    at: T.Vector3,
    yaw: number,
    size: number,
    look: { coat: number; flash: number; fluff: number; frost: number; soak: number },
  ) {
    const row = r.rows++
    const p = pose(species[kind], moment)
    const drop = moment.down > 0 ? r.build.hip * 0.74 * clamp(moment.down * 1.3, 0, 1) : 0
    root.makeRotationY(yaw).scale(new T.Vector3(size, size, size))
    root.setPosition(at)
    root.multiply(local.makeTranslation(0, p.lift - drop, p.back))
    root.multiply(local.makeRotationZ(p.roll))
    for (const [i, name] of joints.entries()) {
      const { x, y, z } = r.build.pivots[i]
      turn.makeRotationFromEuler(euler.set(...p[name]))
      const parent = parents[name]
      world[i]
        .copy(parent ? world[joints.indexOf(parent as Joint)] : root)
        .multiply(local.makeTranslation(x, y, z))
        .multiply(turn)
        .multiply(local.makeTranslation(-x, -y, -z))
      const e = world[i].elements
      const o = (row * width + i * 3) * 4
      for (let k = 0; k < 3; k++) {
        r.data[o + k * 4] = e[k]
        r.data[o + k * 4 + 1] = e[k + 4]
        r.data[o + k * 4 + 2] = e[k + 8]
        r.data[o + k * 4 + 3] = e[k + 12]
      }
    }
    const tint = species[kind].coats[look.coat]
    const o = (row * width + width - 3) * 4
    r.data.set(
      [
        at.x,
        at.y,
        at.z,
        size,
        ...tint,
        look.flash,
        look.fluff * species[kind].nap,
        look.frost,
        moment.wave * 9,
        look.soak,
      ],
      o,
    )
    const reach = (name: 'muzzle' | 'crown' | 'chest') => {
      const s = r.build.sockets[name]
      return s.at.clone().applyMatrix4(world[s.joint])
    }
    return {
      sockets: { muzzle: reach('muzzle'), crown: reach('crown'), chest: reach('chest') },
      top: r.build.height * size - drop * size,
    }
  }
  function begin(seconds: number, wind: number) {
    places.clear()
    clock.time.value = seconds
    clock.wind.value = wind
    for (const r of ranks.values()) r.rows = 0
  }
  /** Shell and triangle budgets follow the crowd, not the frame rate. */
  function end(shells: number, ratio: number, shadows: boolean) {
    for (const [id, r] of ranks) {
      const bare = !species[id].strands
      const layers = bare ? 1 : Math.min(34, shells)
      r.fur.visible = r.hull.visible = r.rows > 0
      r.hull.castShadow = shadows
      if (!r.rows) continue
      r.rig.needsUpdate = true
      let n = 0
      for (let s = 0; s < layers; s++)
        for (let row = 0; row < r.rows; row++)
          r.strand.setXY(n++, row, layers > 1 ? s / (layers - 1) : 0)
      for (let row = 0; row < r.rows; row++) r.seat.setXY(row, row, bare ? 0 : 0.5)
      r.strand.needsUpdate = r.seat.needsUpdate = true
      r.fur.geometry.instanceCount = n
      r.hull.geometry.instanceCount = r.rows
      const index = detail(r.build.geometry, ratio, simplify)
      if (r.fur.geometry.index !== index) r.fur.geometry.setIndex(index)
      const low = detail(r.build.geometry, Math.min(ratio, 0.35), simplify)
      if (r.hull.geometry.index !== low) r.hull.geometry.setIndex(low)
    }
  }
  function draw(
    fight: Battle,
    seconds: number,
    calm: boolean,
    compact: boolean,
    after: number,
    wind: number,
    close?: Fighter,
    stamp?: (actor: Fighter) => number,
  ) {
    const count = fight.fighters.length
    const now = fight.frame + after
    begin(calm ? 0 : seconds, calm ? 0.2 : wind)
    const over = fight.outcome ? clamp((after - 14) / 46, 0, 1) : 0
    for (const u of fight.fighters) {
      const gone = u.fallen === -1 ? -1 : now - u.fallen
      if (count > 14 && gone > 70) continue
      const id = kindOf(u)
      const charge = u.hp ? chargeRatio(u, fight.frame) : 0
      const { yaw, release, hurt, peace } = combatPose(u, fight.frame, charge, after, over, close === u)
      const fluff = u.morphed > fight.frame ? 1.75 : 1
      const size =
        sizeFor(u) *
        (u.morphed > fight.frame ? 1.16 : 1) *
        (gone > 40 && count > 14 ? 1 - (gone - 40) / 30 : 1)
      const r = rank(id)
      if (r.rows >= seats) continue
      places.set(
        u,
        seatAnimal(
          r,
          id,
          {
            time: calm ? u.wave : seconds,
            steps: u.steps,
            moving: pace.get(u)?.moving ?? 0,
            stamp: stamp?.(u),
            wave: u.wave,
            charge,
            release,
            hurt,
            peace,
            down: gone < 0 ? 0 : clamp(gone / 34, 0, 1),
          },
          position(u),
          yaw,
          size,
          {
            coat: coatOf(u.animal, u.side),
            flash: hurt * (count > 12 ? 0.3 : 0.5),
            fluff,
            frost: u.hp && u.body.actor.readTagCount('State.Chill') ? 0.55 : 0,
            soak: 0,
          },
        ),
      )
    }
    const shells = close ? 34 : count > 50 ? 7 : count > 24 ? 11 : count > 12 ? 16 : 26
    const ratio = close ? 1 : count > 50 ? 0.22 : count > 24 ? 0.4 : count > 12 ? 0.62 : 1
    end(
      compact ? Math.ceil(shells * 0.55) : shells,
      compact ? ratio * 0.6 : ratio,
      !compact || count <= 30,
    )
  }
  return {
    step,
    draw,
    /** Device pixels across one world unit; strands never get thinner than that allows. */
    resolve: (pixels: number) => {
      clock.fine.value = pixels / 2.5
    },
    begin,
    end,
    seat(
      kind: SpeciesId,
      moment: Moment,
      at: T.Vector3,
      yaw: number,
      size: number,
      coat: number,
      outfit?: T.Group,
    ) {
      const seated = seatAnimal(rank(kind), kind, moment, at, yaw, size, {
        coat,
        flash: 0,
        fluff: 1,
        frost: 0,
        soak: 0,
      })
      if (outfit) {
        outfit.matrix.copy(world[joints.indexOf('body')])
        outfit.matrixWorldNeedsUpdate = true
      }
      return seated
    },
    spot: (u: Fighter, name: 'muzzle' | 'crown' | 'chest') =>
      places.get(u)?.sockets[name] ?? position(u, 1.1 * sizeFor(u)),
    top: (u: Fighter) => places.get(u)?.top ?? herd[kindOf(u)].height * sizeFor(u),
    dispose() {
      for (const r of ranks.values()) {
        r.rig.dispose()
        for (const mesh of [r.fur, r.hull]) {
          mesh.geometry.dispose()
          for (const material of [mesh.material].flat()) material.dispose()
          mesh.customDepthMaterial?.dispose()
        }
        parent.remove(r.fur, r.hull)
      }
    },
  }
}
