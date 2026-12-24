import * as T from 'three'
import { combatRules } from './battle'
import { elements, type Element } from './spell'

// Drawing tools for energy and matter. They know light, heat, dust and
// refraction; which spell uses which tool is decided in cast.ts. Every pool is
// one draw call and never allocates while a battle runs.
const tau = Math.PI * 2
const grain = `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float soft(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
  }
  float cloud(vec2 p) { return soft(p) * .5 + soft(p * 2.1 + 5.) * .3 + soft(p * 4.3 + 9.) * .2; }`
const finish = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`
const time = { value: 0 }

/** Light that also covers: it stays readable on snow and on sunlit sand. */
function radiant(options: T.ShaderMaterialParameters) {
  return new T.ShaderMaterial({
    ...options,
    uniforms: { ...options.uniforms, time },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
  })
}
type Layout = Record<string, number>
/** Instances with named attributes; `put` takes their values in order. */
function pool(parent: T.Object3D, name: string, capacity: number, shape: T.BufferGeometry, material: T.Material, layout: Layout, order = 4) {
  const g = new T.InstancedBufferGeometry()
  for (const [key, a] of Object.entries(shape.attributes)) g.setAttribute(key, a)
  g.setIndex(shape.index)
  const columns = Object.entries(layout).map(([key, size]) => {
    const a = new T.InstancedBufferAttribute(new Float32Array(capacity * size), size)
    a.setUsage(T.DynamicDrawUsage)
    g.setAttribute(key, a)
    return { a, size }
  })
  const mesh = new T.Mesh(g, material)
  mesh.name = name
  mesh.frustumCulled = false
  mesh.renderOrder = order
  parent.add(mesh)
  let count = 0
  return {
    mesh,
    get count() {
      return count
    },
    put(...values: number[]) {
      if (count === capacity) return
      let k = 0
      for (const { a, size } of columns) for (let i = 0; i < size; i++) a.array[count * size + i] = values[k++]
      count++
    },
    clear() {
      count = 0
    },
    end() {
      g.instanceCount = count
      mesh.visible = count > 0
      if (count)
        for (const { a, size } of columns) {
          a.clearUpdateRanges()
          a.addUpdateRange(0, count * size)
          a.needsUpdate = true
        }
    },
  }
}
const tint = new T.Color()
const cache = new Map<string, readonly [number, number, number]>()
function rgb(hex: string) {
  let c = cache.get(hex)
  if (!c) {
    tint.set(hex)
    cache.set(hex, (c = [tint.r, tint.g, tint.b]))
  }
  return c
}

export const strokes = { trail: 0, laser: 1, spark: 2, gust: 3 } as const
export const panes = { aegis: 0, gate: 1, fork: 2, storm: 3, portal: 4, mirror: 5, reverse: 6, pillar: 7 } as const
export const bends = { ring: 0, pull: 1, heat: 2, lens: 3 } as const

export function brushes(scene: T.Scene, warp: T.Scene, rock: T.BufferGeometry) {
  const quad = new T.PlaneGeometry(2, 2)
  const billboard = `
    vec4 centre = viewMatrix * vec4(place.xyz, 1.);
    gl_Position = projectionMatrix * (centre + vec4(position.xy * place.w, 0., 0.));`
  const flat = `
    float c = cos(look.y), s = sin(look.y);
    vec2 q = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * place.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(place.x + q.x, place.y, place.z + q.y, 1.);`

  // Round light in the air.
  const glow = pool(scene, 'Glow', 1500, quad, radiant({
    vertexShader: `attribute vec4 place; attribute vec4 look; varying vec2 at; varying vec4 hue;
      void main() { at = position.xy; hue = look; ${billboard} }`,
    fragmentShader: `varying vec2 at; varying vec4 hue;
      void main() {
        float r = length(at);
        float a = pow(max(0., 1. - r), 2.6);
        gl_FragColor = vec4(hue.rgb * a * hue.a, min(.55, a * hue.a * .42));
        ${finish}
      }`,
  }), { place: 4, look: 4 }, 6)
  // Light and shade lying on the ground.
  const spot = pool(scene, 'Ground light', 500, quad, radiant({
    vertexShader: `attribute vec4 place; attribute vec2 look; attribute vec4 tone; varying vec2 at; varying vec4 hue; varying float kind;
      void main() { at = position.xy; hue = tone; kind = look.x; ${flat} }`,
    fragmentShader: `varying vec2 at; varying vec4 hue; varying float kind; uniform float time;
      void main() {
        float r = length(at);
        if (r > 1.) discard;
        float a = kind < .5 ? pow(1. - r * r, 3.) : smoothstep(1., .93, r) * smoothstep(.8, .92, r);
        vec3 light = hue.rgb * a * hue.a;
        gl_FragColor = kind < -.5 ? vec4(0., 0., 0., a * hue.a) : vec4(light, a * min(.8, hue.a) * (kind < .5 ? .22 : 1.));
        ${finish}
      }`,
  }), { place: 4, look: 2, tone: 4 }, 2)
  // Every line of energy: trails, lasers, discharges, streaks of wind.
  const strip = new T.PlaneGeometry(2, 1, 1, 1).translate(0, 0.5, 0)
  const ribbon = pool(scene, 'Ribbon', 4600, strip, radiant({
    vertexShader: `attribute vec3 start, finish; attribute vec4 look; attribute vec4 tone;
      varying vec2 at; varying vec4 hue; varying vec3 kind; varying float reach;
      void main() {
        vec4 a = viewMatrix * vec4(start, 1.), b = viewMatrix * vec4(finish, 1.);
        vec2 d = b.xy - a.xy;
        reach = max(.0001, length(b.xyz - a.xyz));
        vec2 dir = length(d) > .0001 ? normalize(d) : vec2(0., 1.);
        vec2 across = vec2(-dir.y, dir.x);
        vec4 p = mix(a, b, position.y);
        p.xy += across * position.x * look.x + dir * (position.y - .5) * 2. * look.x * step(.5, look.y) * .5;
        at = vec2(position.x, position.y);
        hue = tone; kind = look.yzw;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `varying vec2 at; varying vec4 hue; varying vec3 kind; varying float reach; uniform float time;
      ${grain}
      void main() {
        float v = abs(at.x), u = at.y * reach;
        vec3 light; float cover;
        if (kind.x < .5) {
          float a = exp(-v * v * 5.) * (1. - v * v) * mix(at.y, 1., kind.z);
          light = mix(hue.rgb, vec3(1.), a * a * .55) * a * hue.a; cover = a * min(1., hue.a) * .75;
        } else if (kind.x < 1.5) {
          // A high power beam: white core, coloured sheath, crawling filaments.
          float ends = smoothstep(0., .02, at.y) * smoothstep(1., .985, at.y);
          float flow = soft(vec2(u * 2.6 - time * 34., kind.y * 9.)) ;
          float core = exp(-pow(v / (.13 + .035 * flow), 2.));
          float sheath = exp(-v * v * 9.) * (1. - v * v);
          float thread = pow(1. - abs(2. * soft(vec2(u * 5. - time * 22., at.x * 7. + kind.y)) - 1.), 9.) * exp(-v * v * 5.);
          light = (vec3(1.) * core * 7. + hue.rgb * (sheath * 1.7 + thread * 3.)) * hue.a * ends;
          cover = clamp(core * 1.2 + sheath * .75, 0., 1.) * min(1., hue.a) * ends;
        } else if (kind.x < 2.5) {
          float core = exp(-v * v * 26.), sheath = exp(-v * v * 4.) * (1. - v * v);
          light = (vec3(1.) * core * 4.5 + hue.rgb * sheath * 1.25) * hue.a;
          cover = (core + sheath * .6) * min(1., hue.a);
        } else {
          float a = exp(-v * v * 5.) * (1. - v * v) * sin(at.y * 3.1416) * (.45 + .55 * soft(vec2(u * 3. - time * 9., kind.y * 7.)));
          light = hue.rgb * a * hue.a; cover = a * min(1., hue.a) * .8;
        }
        gl_FragColor = vec4(light, clamp(cover, 0., 1.));
        ${finish}
      }`,
  }), { start: 3, finish: 3, look: 4, tone: 4 }, 5)
  // Dust, smoke, steam, powder snow and spray are the same thing: lit haze.
  const sun = { value: new T.Vector3(-0.5, 0.8, 0.3) }
  const haze = pool(scene, 'Haze', 900, quad, radiant({
    uniforms: { sun },
    vertexShader: `attribute vec4 place; attribute vec4 look; attribute vec2 seed; varying vec2 at; varying vec4 hue; varying vec2 id;
      void main() { at = position.xy; hue = look; id = seed; ${billboard} }`,
    fragmentShader: `varying vec2 at; varying vec4 hue; varying vec2 id; uniform vec3 sun; uniform float time;
      ${grain}
      void main() {
        float r = length(at);
        float n = cloud(at * 1.6 + id.x * 17. + vec2(0., -time * .25));
        float a = smoothstep(1., .25, r + (n - .5) * .9) * hue.a;
        if (a < .01) discard;
        vec3 up = (viewMatrix * vec4(sun, 0.)).xyz;
        float lit = .62 + .5 * clamp(dot(vec3(at, sqrt(max(0., 1. - r * r))), up), 0., 1.) + (n - .5) * .35;
        gl_FragColor = vec4(hue.rgb * lit * a, a);
        ${finish}
      }`,
  }), { place: 4, look: 4, seed: 2 }, 4)
  // Fire: billboards with a rising noise front, soot at the edges.
  const flame = pool(scene, 'Flame', 700, quad, radiant({
    vertexShader: `attribute vec4 place; attribute vec4 look; varying vec2 at; varying vec4 k;
      void main() { at = position.xy; k = look; ${billboard} }`,
    fragmentShader: `varying vec2 at; varying vec4 k; uniform float time;
      ${grain}
      void main() {
        // look: heat, seed, turn, opacity
        float c = cos(k.z), s = sin(k.z);
        vec2 p = vec2(at.x * c + at.y * s, -at.x * s + at.y * c);
        float n = cloud(vec2(p.x * 2.2 + k.y * 13., p.y * 1.7 - time * 2.6 + k.y * 7.));
        float body = 1. - length(vec2(p.x * (1.15 + .7 * max(0., p.y)), p.y * .82 + .12));
        float f = body * 1.25 + (n - .52) * 1.25;
        float a = smoothstep(.0, .26, f) * k.w;
        if (a < .01) discard;
        vec3 hot = mix(vec3(.55, .05, .01), vec3(1., .3, .03), smoothstep(.05, .35, f));
        hot = mix(hot, vec3(1., .82, .36), smoothstep(.3, .75, f));
        gl_FragColor = vec4(hot * a * k.x, a * .92);
        ${finish}
      }`,
  }), { place: 4, look: 4 }, 5)

  // --- every live bolt, one instance each ---
  const ball = new T.SphereGeometry(1, 18, 14)
  const shot = pool(scene, 'Core', combatRules.inFlight, ball, new T.ShaderMaterial({
    uniforms: { time },
    vertexShader: `attribute vec4 place; attribute vec4 turn; attribute vec4 tone; attribute vec4 side; attribute vec2 look;
      varying vec3 n; varying vec3 hue; varying vec4 rim; varying vec2 kind; varying vec3 p;
      uniform float time;
      vec3 spin(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
      float lump(vec3 v) { return sin(v.x * 3.1) * sin(v.y * 2.7 + 1.) * sin(v.z * 3.3 + 2.); }
      void main() {
        // +Y is the direction of flight. Each energy keeps its own silhouette.
        float k = look.x, t = time + look.y;
        vec3 v = position, m = position;
        float tail = max(0., -v.y);
        if (k < .5) { v.y *= 1.25 + tail * .9; v.xz *= 1. - .55 * tail; v += normal * .16 * lump(v * 2. + vec3(0., t * 9., 0.)); }
        else if (k < 1.5) { v.y *= 1.75; v.xz *= .72 * (1. - .35 * abs(position.y)); }
        else if (k < 2.5) v += normal * .34 * pow(abs(lump(v * 3. + floor(t * 24.) * 1.7)), .6) * vec3(1., 1.4, 1.);
        else if (k < 3.5) { v.y *= 1.15 + tail * .35; v += normal * .13 * lump(v * 1.6 + t * 5.); }
        else if (k < 4.5) v *= 1.02;
        else if (k < 5.5) v.y *= 1.35;
        else { v.y *= 1.9; v.xz *= .62; float a = v.y * 2.4 - t * 16.; v.xz += .3 * vec2(cos(a), sin(a)); }
        n = normalize((viewMatrix * vec4(spin(normal, turn), 0.)).xyz);
        p = m; hue = tone.rgb * tone.a; rim = side; kind = look;
        gl_Position = projectionMatrix * viewMatrix * vec4(place.xyz + spin(v * place.w, turn), 1.);
      }`,
    fragmentShader: `varying vec3 n; varying vec3 hue; varying vec4 rim; varying vec2 kind; varying vec3 p; uniform float time;
      ${grain}
      void main() {
        vec3 m = normalize(n);
        float facing = clamp(m.z, 0., 1.), edge = 1. - facing;
        float k = kind.x, t = time + kind.y;
        vec3 c;
        if (k < .5) c = mix(vec3(1.7, .45, .06), vec3(2.6, 2., .95), smoothstep(.2, .95, facing + p.y * .35)) * (.8 + .5 * soft(p.xy * 5. - vec2(0., t * 9.)));
        else if (k < 1.5) {
          vec3 facet = normalize(floor(m * 2.4 + .5));
          c = mix(vec3(.32, .66, .92), vec3(1.05, 1.25, 1.35), pow(clamp(dot(facet, normalize(vec3(-.4, .7, .6))), 0., 1.), 2.)) * 1.25;
        } else if (k < 2.5) c = mix(vec3(.55, .65, 2.4), vec3(2.8), smoothstep(.35, .85, facing));
        else if (k < 3.5) c = vec3(.4, .62, .1) * (.5 + .7 * facing) + pow(clamp(dot(m, normalize(vec3(-.35, .6, .7))), 0., 1.), 22.) * 1.6;
        else if (k < 4.5) c = mix(vec3(.012, .008, .03), vec3(1.7, 1.25, 3.2), pow(edge, 3.) * 1.2);
        else if (k < 5.5) c = mix(vec3(1.9, 1.25, .35), vec3(3., 2.75, 2.2), facing);
        else c = mix(vec3(.55, .85, .78), vec3(1.5, 1.7, 1.6), step(.45, fract(p.y * 2.2 - t * 5. + p.x)));
        c = mix(c, c * hue * 1.6, .25);
        // The rim belongs to the herd, whatever the element.
        c = mix(c, rim.rgb * 1.5, smoothstep(.5, .72, edge) * rim.a);
        gl_FragColor = vec4(c * max(.25, max(hue.r, max(hue.g, hue.b))), 1.);
        ${finish}
      }`,
  }), { place: 4, turn: 4, tone: 4, side: 4, look: 2 }, 0)

  // --- areas, shields and walls ---
  const boundary = pool(scene, 'Area limits', combatRules.inFlight + 260, new T.RingGeometry(0.9, 1.1, 96, 1).rotateX(-Math.PI / 2), radiant({
    // The line keeps one width on screen, whatever area it surrounds.
    vertexShader: `attribute vec4 place; attribute vec4 tone; varying vec4 hue;
      void main() {
        hue = tone;
        float r = length(position.xz), side = sign(r - 1.);
        gl_Position = projectionMatrix * viewMatrix * vec4(place.xyz + position / r * (place.w + side * .024), 1.);
        // A rise in the ground must not cut the line.
        gl_Position.z -= .006;
      }`,
    fragmentShader: `varying vec4 hue;
      void main() { gl_FragColor = vec4(hue.rgb * hue.a, hue.a * .92); ${finish} }`,
  }), { place: 4, tone: 4 }, 3)
  const dome = pool(scene, 'Shield', 90, new T.SphereGeometry(1, 32, 20), radiant({
    vertexShader: `attribute vec4 place; attribute vec4 tone; attribute vec4 blow; varying vec3 n; varying vec3 w; varying vec4 hue; varying vec4 hit;
      void main() {
        hue = tone; hit = blow; w = normal;
        n = normalize((viewMatrix * vec4(normal, 0.)).xyz);
        gl_Position = projectionMatrix * viewMatrix * vec4(place.xyz + position * place.w, 1.);
      }`,
    fragmentShader: `varying vec3 n; varying vec3 w; varying vec4 hue; varying vec4 hit; uniform float time;
      ${grain}
      void main() {
        if (!gl_FrontFacing) discard;
        float edge = pow(1. - clamp(normalize(n).z, 0., 1.), 2.6);
        // blow: direction of the impact and how long ago it was (0..1)
        float away = acos(clamp(dot(normalize(w), normalize(hit.xyz + .0001)), -1., 1.));
        float front = hit.w * 2.7;
        float wave = exp(-pow((away - front) * 5., 2.)) * (1. - hit.w) + .5 * exp(-pow((away - front * .62) * 7., 2.)) * (1. - hit.w);
        float film = soft(w.xy * 3. + time * .3) * .5 + edge;
        vec3 thin = .5 + .5 * cos(6.283 * (film + vec3(0., .33, .67)));
        vec3 c = mix(hue.rgb, thin, .22) * (edge * 1.15 + wave * 2.1 + .03);
        float a = clamp(edge * .55 + wave * .75, 0., 1.);
        gl_FragColor = vec4(c * hue.a, a * hue.a * .7);
        ${finish}
      }`,
  }), { place: 4, tone: 4, blow: 4 }, 6)
  const sheet = new T.PlaneGeometry(1, 1, 24, 6).translate(0, 0.5, 0)
  const pane = pool(scene, 'Refracting plane', 60, sheet, radiant({
    vertexShader: `attribute vec3 start, finish; attribute vec4 look; attribute vec4 tone; varying vec2 at; varying vec4 hue; varying vec3 k; varying float len; uniform float time;
      void main() {
        vec3 d = finish - start;
        vec3 side = normalize(vec3(d.z, 0., -d.x));
        at = vec2(position.x + .5, position.y); hue = tone; k = look.xyz; len = length(d);
        vec3 p = mix(start, finish, at.x) + vec3(0., position.y * look.w, 0.);
        p += side * sin(at.x * 9. + time * 2.4 + position.y * 4.) * .035;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
      }`,
    fragmentShader: `varying vec2 at; varying vec4 hue; varying vec3 k; varying float len; uniform float time;
      ${grain}
      void main() {
        vec2 q = vec2(at.x * len, at.y * 2.4);
        float rimx = min(at.x, 1. - at.x) * len, rimy = min(at.y, 1. - at.y) * 2.4;
        float frame = exp(-min(rimx, rimy) * 16.) + .4 * exp(-min(rimx, rimy) * 4.);
        float kind = k.x, f;
        vec3 c = hue.rgb;
        if (kind < .5) f = .22 + .3 * pow(soft(q * 2. + time * .5), 2.);
        else if (kind < 1.5) f = .2 + .9 * pow(.5 + .5 * cos((at.y - .5) * 24. - time * 5.), 5.) * (1. - abs(at.y - .5));
        else if (kind < 2.5) { f = .65; c = mix(.5 + .5 * cos(6.283 * (at.y * .95 + vec3(0., .33, .67)) + .3), vec3(1.), .3); }
        else if (kind < 3.5) f = .1 + 1.3 * pow(1. - abs(2. * soft(q * vec2(1.4, 2.4) + floor(time * 14.) * 3.7) - 1.), 12.);
        else if (kind < 4.5) { float r = length((at - .5) * vec2(len, 2.4)); f = .28 + .5 * pow(.5 + .5 * sin(r * 9. - time * 7.), 4.); }
        else if (kind < 5.5) f = .3 + .9 * smoothstep(.47, .5, fract(q.x * .22 + q.y * .3 - time * .16)) * smoothstep(.62, .5, fract(q.x * .22 + q.y * .3 - time * .16));
        else if (kind < 6.5) f = .75 * smoothstep(.55, .85, soft(vec2(q.x * .7, q.y * 6. ) + vec2(time * 3., 0.)));
        else f = .05 + 1.5 * pow(1. - abs(2. * soft(q * vec2(1.1, 2.) + floor(time * 18.) * 2.3) - 1.), 14.);
        float a = clamp(frame * .8 + f * .42, 0., 1.) * hue.a;
        gl_FragColor = vec4(c * (frame * 1.1 + f) * hue.a, a * .62);
        ${finish}
      }`,
  }), { start: 3, finish: 3, look: 4, tone: 4 }, 5)

  // --- solid things ---
  const heat = new T.MeshStandardMaterial({ roughness: 0.95 })
  heat.onBeforeCompile = (s) => {
    s.uniforms.time = time
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tint, place, turn, look; varying vec3 vTint, vAt; varying vec4 vLook; vec3 spin(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(spin(normal / vec3(1., look.y, 1.), turn));')
      .replace('#include <begin_vertex>', 'vTint = tint.rgb; vAt = position; vLook = look; vec3 transformed = place.xyz + spin((position - vec3(0., .2, 0.)) * vec3(1., look.y, 1.) * place.w, turn);')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTint, vAt; varying vec4 vLook; uniform float time;' + grain)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vTint * mix(1., .25, vLook.x) * (.8 + .4 * vLook.z);')
      .replace('#include <emissivemap_fragment>', `float seam = pow(1. - abs(2. * soft(vAt.xy * 6. + vAt.z * 5. + vLook.z * 9.) - 1.), 4.);
        totalEmissiveRadiance += vec3(4.5, 1.1, .16) * vLook.x * (seam * 1.6 + .16);`)
  }
  const stone = pool(scene, 'Stone', 160, rock, heat, { place: 4, turn: 4, look: 4 }, 0)
  stone.mesh.castShadow = true
  const cast = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
  cast.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 place, turn, look; vec3 spin(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }')
      .replace('#include <begin_vertex>', 'vec3 transformed = place.xyz + spin((position - vec3(0., .2, 0.)) * vec3(1., look.y, 1.) * place.w, turn);')
  }
  stone.mesh.customDepthMaterial = cast
  const chip = pool(scene, 'Chips', 1100, new T.TetrahedronGeometry(1), radiant({
    vertexShader: `attribute vec4 place, turn, tone; attribute vec2 look; varying vec3 n; varying vec4 hue;
      vec3 spin(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
      void main() {
        hue = tone; n = (viewMatrix * vec4(spin(normal, turn), 0.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(place.xyz + spin(position * vec3(1., look.x, 1.) * place.w, turn), 1.);
      }`,
    fragmentShader: `varying vec3 n; varying vec4 hue;
      void main() { float l = .55 + .65 * abs(normalize(n).y); gl_FragColor = vec4(hue.rgb * l * hue.a, min(1., hue.a)); ${finish} }`,
  }), { place: 4, turn: 4, tone: 4, look: 2 }, 5)

  // --- refraction, drawn into its own target ---
  const lens = pool(warp, 'Refraction', 260, quad, new T.ShaderMaterial({
    uniforms: { time },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    side: T.DoubleSide,
    vertexShader: `attribute vec4 place, look; varying vec2 at; varying vec2 dir; varying vec4 k;
      void main() {
        at = position.xy; k = look;
        vec4 c = viewMatrix * vec4(place.xyz, 1.);
        vec4 p = look.w > .5 ? viewMatrix * vec4(place.x + position.x * place.w, place.y, place.z - position.y * place.w, 1.) : c + vec4(position.xy * place.w, 0., 0.);
        dir = p.xy - c.xy;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `varying vec2 at; varying vec2 dir; varying vec4 k; uniform float time;
      ${grain}
      void main() {
        float r = length(at);
        if (r > 1.) discard;
        vec2 d = dir / max(.0001, length(dir));
        float s;
        if (k.x < .5) { float w = (r - .84) / .15; s = exp(-w * w) * -w * 1.6; }
        else if (k.x < 1.5) { s = -pow(1. - r, 1.6) * smoothstep(0., .3, r) * 2.2; d = d * .8 + vec2(-d.y, d.x) * .75; }
        else if (k.x < 2.5) { d = vec2(soft(at * 4. + vec2(k.z, -time * 3.)) - .5, soft(at * 4. + vec2(9., -time * 3.6 + k.z)) - .5); s = pow(1. - r, 1.2) * 1.6; }
        else s = r * r * (1. - smoothstep(.86, 1., r)) * 1.3;
        gl_FragColor = vec4(d * s * k.y, 0., 1.);
      }`,
  }), { place: 4, look: 4 })

  const pools = [glow, spot, ribbon, haze, flame, shot, boundary, dome, pane, stone, chip, lens]
  const q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), euler = new T.Euler()
  return {
    dot: (p: T.Vector3, r: number, c: string, i = 1) => glow.put(p.x, p.y, p.z, r, ...rgb(c), i),
    pool: (p: T.Vector3, r: number, c: string, i = 1) => spot.put(p.x, p.y, p.z, r, 0, 0, ...rgb(c), i * 0.55),
    band: (p: T.Vector3, r: number, c: string, i = 1) => spot.put(p.x, p.y, p.z, r, 1, 0, ...rgb(c), i),
    shade: (p: T.Vector3, r: number, i = 0.4) => spot.put(p.x, p.y, p.z, r, -1, 0, 0, 0, 0, i),
    /** `solid` keeps a trail equally bright at both ends. */
    stroke: (a: T.Vector3, b: T.Vector3, w: number, c: string, i = 1, kind: number = strokes.trail, seed = 0, solid = 0) =>
      ribbon.put(a.x, a.y, a.z, b.x, b.y, b.z, w, kind, seed, solid, ...rgb(c), i),
    puff: (p: T.Vector3, r: number, c: string, alpha: number, seed = 0) => haze.put(p.x, p.y, p.z, r, ...rgb(c), alpha, seed, 0),
    fire: (p: T.Vector3, r: number, power: number, seed = 0, turn = 0, alpha = 1) =>
      flame.put(p.x, p.y, p.z, r, power, seed, turn, alpha),
    bolt(p: T.Vector3, dir: T.Vector3, r: number, element: Element, hue: string, side: string, light: number, id: number) {
      q.setFromUnitVectors(up, dir)
      shot.put(p.x, p.y, p.z, r, q.x, q.y, q.z, q.w, ...rgb(hue), light, ...rgb(side), light > 0.5 ? 1 : 0.6, elements.indexOf(element), (id % 97) * 0.37)
    },
    limits: (p: T.Vector3, r: number, c: string, light = 1) => boundary.put(p.x, p.y, p.z, r, ...rgb(c), light),
    dome: (p: T.Vector3, r: number, c: string, i: number, blow: T.Vector3, age: number) =>
      dome.put(p.x, p.y, p.z, r, ...rgb(c), i, blow.x, blow.y, blow.z, age),
    wall: (a: T.Vector3, b: T.Vector3, kind: number, tall: number, c: string, i: number) =>
      pane.put(a.x, a.y, a.z, b.x, b.y, b.z, kind, 0, 0, tall, ...rgb(c), i),
    stone(p: T.Vector3, r: number, squash: number, hot: number, spin: readonly [number, number, number], seed = 0) {
      q.setFromEuler(euler.set(...spin))
      stone.put(p.x, p.y, p.z, r, q.x, q.y, q.z, q.w, hot, squash, seed, 0)
    },
    chip(p: T.Vector3, r: number, long: number, c: string, i: number, spin: readonly [number, number, number]) {
      q.setFromEuler(euler.set(...spin))
      chip.put(p.x, p.y, p.z, r, q.x, q.y, q.z, q.w, ...rgb(c), i, long, 0)
    },
    bend: (p: T.Vector3, r: number, kind: number, strength: number, onGround = false) =>
      lens.put(p.x, p.y, p.z, r, kind, strength, 0, onGround ? 1 : 0),
    counts: () => ({
      cores: shot.count,
      boundaries: boundary.count,
      ribbons: ribbon.count,
      glows: glow.count,
      haze: haze.count,
      refractions: lens.count,
    }),
    refracting: () => lens.count > 0,
    begin(seconds: number, light: T.Vector3) {
      time.value = seconds
      sun.value.copy(light)
      for (const p of pools) p.clear()
    },
    end() {
      for (const p of pools) p.end()
    },
  }
}
export type Brushes = ReturnType<typeof brushes>
export { tau }
