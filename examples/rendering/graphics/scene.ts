import { render } from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import {
  boxMesh,
  createRenderer,
  sceneData,
  sceneHost,
  type RenderWorld,
} from '@everlight/rendering/host'
import { groundTape, road, take } from './ground'
import { boxes, camera, eyeZ, route, settings, spheres, type Height, type Mode } from './route'

/** A single depth writer for the two analytic surfaces. Ray length is converted to
 * forward distance before testing against the terrain and instanced meshes. */
function markers() {
  return f.boundedHit({
    id: 'road.markers',
    passId: 'road.hit',
    description: 'Two opaque survey markers',
    program: {
      uses: ['frame.position', 'gbuffer.codec', 'frame.motion'],
      code: `
        struct Hit {
          @builtin(frag_depth) depth:f32,
          @location(0) albedo:vec4f,
          @location(1) normal:vec4f,
          @location(2) material:vec4f,
          @location(3) motion:vec4f,
        }
        fn crossing(ray: vec3f, c: vec3f, radius: f32) -> f32 {
          let b = dot(ray,c);
          let d = b*b - dot(c,c) + radius*radius;
          if (d < 0.0) { return 1e6; }
          let t0 = b - sqrt(d);
          let t1 = b + sqrt(d);
          let t = select(t1, t0, t0 * dot(ray, view.forward) >= view.near);
          return select(1e6, t, t * dot(ray,view.forward) >= view.near);
        }
        @fragment fn fragment(in:Screen) -> Hit {
          let ray = frame_ray(in.uv);
          let eye = vec3f(view.cell)*1024.0 + view.origin;
          var best = 1e6;
          var center = vec3f(0.0);
          ${spheres
            .map(
              ({ position, radius }, i) => `
          let c${i} = vec3f(${position.map((v) => v.toFixed(3)).join(',')}) - eye;
          if (bounded_hit(dot(ray,c${i}) - ${radius}, best)) {
            let t${i} = crossing(ray,c${i},${radius});
            if (t${i} < best) { best = t${i}; center = c${i}; }
          }
          `,
            )
            .join('')}
          if (best >= 1e6) { discard; }
          let p = ray * best;
          let q = view.stableViewProjection * vec4f(p,1.0);
          let r = view.previousViewProjection * vec4f(p,1.0);
          let motion = frame_motion(q.xyw,r.xyw);
          return Hit(view.near/dot(p,view.forward), vec4f(0.09,0.32,0.52,1.0),
            gbuffer_pack_normal(normalize(p-center),0.32,0.6),
            gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,motion.z),
            vec4f(motion.xy,0.0,0.0));
        }`,
    },
  })
}

function graph(temporal: boolean) {
  return render.define(
    'road',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false }),
    f.standardMaterial('standard'),
    markers(),
    ...road(),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.skyLighting(),
    f.ambientOcclusion(),
    temporal ? f.temporalResolve() : f.bilinearResolve(),
    f.colorGrading(),
    f.toneMapping(),
    f.present(),
  )
}

export async function driving(device: Device, height: Height, mode: Mode, retain: boolean) {
  const { width, inner, temporal, scale } = settings(height, mode)
  const tape = groundTape()
  let ground = tape.advance(0, 0)
  const world: RenderWorld = {
    id: 'road',
    revision: 1,
    environment: { 'weather.wind': route.wind, 'weather.cloudCoverage': 0.45 },
    textures: [],
    meshes: [boxMesh('box')],
    surfaces: [
      {
        id: 'granite',
        program: 'standard',
        baseColor: [0.16, 0.15, 0.15, 1],
        roughness: 0.65,
        metallic: 0,
      },
      {
        id: 'ochre',
        program: 'standard',
        baseColor: [0.65, 0.235, 0.012, 1],
        roughness: 0.34,
        metallic: 0.45,
      },
    ],
    instances: [...boxes.map((item) => ({ ...item, mesh: 'box' })), ...tape.gravel],
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        color: [1, 0.94, 0.88],
        illuminance: 92000,
        direction: [0.63, -0.78, -0.28],
      },
    ],
  }
  const document = graph(temporal)
  const plan = take(f.checkFrame(document, device.capabilities))
  const renderer = createRenderer({
    device,
    modules: [
      sceneHost(),
      f.cloudHost(),
      f.shadowHost({ changes: ['terrain.casters.changes'] }),
      f.fieldHost({ rasters: tape.rasters }),
      f.terrainHost({ material: 'soil' }),
    ],
  })
  try {
    const view = await renderer.view({
      id: 'driver',
      world,
      document,
      size: [width, height],
      scale,
      jitter: temporal,
      retain,
      camera: camera(0),
      cycleBudget: route.steps,
      cycleOrder: 'dependency',
    })
    await device.idle()
    let next = 0
    return {
      view,
      inner,
      hash: plan.hash,
      instances: world.instances.length,
      async prepare(seq: number) {
        if (seq !== next++) throw Error('Unexpected frame sequence')
        const z = eyeZ(seq)
        if (seq && z !== eyeZ(seq - 1)) ground = tape.advance(z, seq)
        const gust =
          seq === route.change
            ? {
                world: {
                  ...world,
                  revision: 2,
                  environment: { ...world.environment, 'weather.wind': route.gust },
                },
              }
            : {}
        await view.update({ camera: camera(seq), ...gust })
        return { z, ...ground, weather: seq >= route.change ? 2 : 1 }
      },
      draw(seq: number) {
        view.render({ time: seq / route.fps, delta: seq ? 1 / route.fps : 0 })
      },
      close: () => renderer.dispose(),
    }
  } catch (error) {
    renderer.dispose()
    throw error
  }
}

export type Driving = Awaited<ReturnType<typeof driving>>
