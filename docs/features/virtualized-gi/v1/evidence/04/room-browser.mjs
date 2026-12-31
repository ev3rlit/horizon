import { feature, render, texture, extent, pass, write, uniformArray, input } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import { createRenderer } from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { freezeFrame } from '@everlight/rendering/offline'
import { boxMesh } from '../../../../../../packages/rendering/src/scene/index.ts'
import { lit } from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
import '../../../../rendering/precomputed-lighting/evidence/04/calibration.mjs'

const size = [1920, 1080]
const region = { x: 928, y: 508, width: 64, height: 64 }
const zero = [0, 0, 0]
const panel = (id, z, surface = 'white') => ({
  id,
  mesh: 'sheet',
  surface,
  position: [1, 1, z],
  scale: [40, 40, 0.01],
})
const scene = (closed, power) =>
  freezeFrame(
    {
      size,
      document: lit('thinWall'),
      camera: { position: [1, 1, 0.5], rotation: [0, 0, 0, 1], fov: 0.85, near: 0.012 },
      world: {
        id: 'thinWall',
        revision: 1,
        meshes: [boxMesh('sheet', 1)],
        textures: [],
        environment: {},
        surfaces: [
          {
            id: 'white',
            program: 'standard',
            baseColor: [0.68, 0.68, 0.68, 1],
            metallic: 0,
            roughness: 0.9,
          },
          { id: 'black', program: 'standard', baseColor: [0, 0, 0, 1], metallic: 1, roughness: 1 },
        ],
        instances: [
          panel('receiver', -0.005),
          panel('reflector', 3.005),
          ...(closed ? [panel('screen', 0.685, 'black')] : []),
        ],
        lights: [
          {
            id: 'lamp',
            kind: 'point',
            position: [1, 1, 2.2],
            color: [1, 1, 1],
            range: 1.6,
            candela: power,
          },
        ],
      },
    },
    { time: 0, sky: { horizon: zero, zenith: zero } },
  )
// Independent probe of the actual box supplier across a 1 cm opaque plate.
// Both measurements ask for the same incident direction; this is a visibility test, not a camera BRDF.
const sides = feature(
  'room.sides',
  { category: 'lighting', description: 'Check box occlusion on the two faces of a thin sheet.' },
  texture('room.rays', { format: 'rgba32float', size: extent.fixed(6, 1) }),
  pass.image('room.sides', {
    effect: true,
    writes: [write('room.rays', { as: 'rays' })],
    uniforms: { normals_test: uniformArray('vec4f', 16, input('lighting.normals')) },
    program: {
      uses: ['lighting.cells', 'environment.probes', 'frame.facet'],
      code: `
   fn kernel(id:vec3u)->Out {
     if(u.cell_count==0u){return Out(vec4f(0.0));}
     let n=u.normals_test[0];
     if(id.x==5u){
       let nearBack=u.cell_center[0].xyz-n.xyz*(n.w+0.0005);
       return Out(environment_probes(nearBack,n.xyz,0.2));
     }
     if(id.x>=2u){
       let at=frame_point(vec2i(960,540));
       let path=at-u.cell_center[0].xyz;
       if(id.x==2u){return Out(vec4f(at.z, dot(n.xyz,path)+n.w, length(path), n.w));}
       if(id.x==3u){return Out(environment_probes(at,n.xyz,0.2));}
       return Out(environment_probes(at,n.xyz,0.9));
     }
     let p=u.cell_center[0].xyz-n.xyz*(n.w+0.01*f32(id.x));
     return Out(environment_probes(p,n.xyz,0.2));
   }
 `,
    },
  }),
)
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
const luminance = (a) =>
  Array.from(
    { length: a.length / 3 },
    (_, i) => a[3 * i] * 0.2126 + a[3 * i + 1] * 0.7152 + a[3 * i + 2] * 0.0722,
  )
const energy = (a, b) => mean(a.map((x, i) => Math.abs(x - b[i])))
const assert = (x, name) => {
  if (!x) throw Error(name)
}
window.room = async (api, mode) => {
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = size
  document.body.appendChild(canvas)
  const device = await (api === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({ canvas })
  assert(device.capabilities.backend === api, 'backend')
  const rig = lighting.projector()
  const renderer = createRenderer({
    device,
    modules: rig.modules,
    residency: rig.controller.residency(device),
  })
  const group = createDisplayGroup()
  const policy = render.define(
    'room.virtual',
    lighting.virtualized(),
    render.override(lighting.volume({ placement: 'surface', levels: 1 })),
    render.override(lighting.visibility({ mode })),
  )
  const journal = (window.roomLog = [])
  let seq = 0
  const start = performance.now()
  async function take(closed, power, index) {
    const frame = scene(closed, power)
    const { scene: source } = rig.project(frame, policy)
    const document = render.define(
      'room.diagnostic',
      source.document,
      lighting.layers({ hybrid: true, virtual: true }),
      sides,
    )
    const view = await renderer.view({ id: 'room' + index, ...source, document, scale: [1, 1] })
    const row = { index, closed, power, source: frame.sourceKey, events: [] }
    journal.push(row)
    try {
      for (let i = 0; i < 180 && performance.now() - start < 72000; i++) {
        rig.controller.begin(device, ++seq)
        const selection = rig.controller.select(device, source.world, seq, [view])
        const input = { time: 0, delta: 1 / 60, cut: false }
        const receipt = selection && group.render({ views: [view], selection, seq, ...input })
        if (!receipt) view.render(input)
        const report = view.inspect()
        rig.controller.observe(report)
        await rig.controller.done()
        const sample = rig.controller.inspect()
        const b = sample.budget
        row.events.push([
          seq,
          report.submission,
          !!receipt,
          b.reason,
          b.mainMs ?? null,
          b.timer,
          sample.demanded,
          report.metrics['lighting.admitted'],
          sample.published,
          sample.cells.length,
        ])
        assert(
          report.renderSize.every((v, j) => v === size[j]),
          'native',
        )
        if (!i) assert(!sample.cells.length, 'warm first frame')
        if (!sample.cells.length) continue
        assert(receipt, 'absent selection')
        const { direct, indirect } = await lighting.readLayers(view, region)
        const { confidence, surface } = await lighting.readConfidence(view, region)
        const data = Array.from((await view.capture('room.rays')).data)
        assert(surface.every(Boolean) && data.length === 24, 'observation')
        const pixel = luminance(indirect)
        Object.assign(row, {
          frames: i + 1,
          indirect: mean(pixel),
          direct: mean(luminance(direct)),
          support: mean(confidence),
          front: data.slice(0, 4),
          back: data.slice(4, 8),
          receiver: data.slice(8, 12),
          reflected: data.slice(12, 16),
          rough: data.slice(16, 20),
          nearBack: data.slice(20),
          cells: sample.cells.map((c) => ({
            key: c.cell,
            row: c.value.row,
            position: c.value.position,
          })),
        })
        return pixel
      }
      throw Error('No published row in time')
    } finally {
      view.dispose()
    }
  }
  try {
    const open = await take(false, 160, 0)
    const dark = await take(false, 0, 1)
    const closed = await take(true, 160, 2)
    const off = await take(true, 0, 3)
    const repeat = await take(false, 160, 4)
    const light = energy(open, dark),
      blocked = energy(closed, off),
      noise = energy(open, repeat)
    const stable = journal.every(
      (r) => r.cells.length === 1 && r.cells[0].key === journal[0].cells[0].key,
    )
    const ratio = stable && light > noise ? blocked / light : null
    const leak = energy([journal[0].back[0]], [journal[1].back[0]])
    const exposed = energy([journal[0].front[0]], [journal[1].front[0]])
    return {
      journal,
      size,
      region,
      mode,
      stable,
      light,
      blocked,
      noise,
      ratio,
      leak,
      exposed,
      backRatio: stable && exposed > 0 ? leak / exposed : null,
    }
  } finally {
    rig.dispose()
    renderer.dispose()
    device.dispose()
  }
}
