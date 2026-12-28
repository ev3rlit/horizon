/** Calibrated material feedback into the renderer's two lighting inputs. */
import { open, type Backend } from '../../packages/rendering/tests/gpu/temporal.kit'
import { lit } from '../../packages/rendering/tests/gpu/lighting.world'
import { geometry } from '../../packages/rendering/src/features'
import { boxMesh, type RenderWorld, type Vec3, type Camera } from '../../packages/rendering/src/host'
import {
  f32,
  feature,
  input,
  lifetime,
  pass,
  read,
  texture,
  wgsl,
  write,
} from '../../packages/rendering/src/index'
import { digest } from '../../packages/engine/src/cinematic/data.js'

export interface Traversal {
  revision: number
  albedo: Vec3
  paint: Vec3
  range: readonly [number, number]
}
type Config = {
  api: Backend
  width: number
  height: number
  visible: readonly [number, number]
  reset: number
  shots: Traversal[]
}

// Deliberately isolate one source of history. The platform's real G-buffer sample drives
// two receiver strips. Nothing samples the history before the first visible frame or at reset.
export function documentFor({ visible, reset }: Config) {
  return lit(
    'test.affected',
    geometry({ occlusion: false, pixelError: 0, transition: 0, counters: false }),
    feature(
      'test.receivers',
      {
        category: 'lighting',
        description: 'Known shadow and mirror response to the material under test.',
      },
      texture('test.memory', { format: 'rgba16float', lifetime: lifetime.history(1) }),
      texture('lighting.shadow', { format: 'rgba16float' }),
      texture('lighting.reflection', { format: 'rgba16float' }),
      pass.image('test.follow', {
        reads: [
          read('gbuffer.albedo', { as: 'paint' }),
          read('test.memory', { as: 'held', previous: 1 }),
        ],
        writes: [
          write('test.memory', { as: 'response' }),
          write('lighting.shadow', { as: 'transmission' }),
          write('lighting.reflection', { as: 'mirror' }),
        ],
        uniforms: {
          seconds: f32(input('time.seconds'), 's'),
          start_at: f32(visible[0]),
          end_at: f32(visible[1]),
          reset_at: f32(reset),
        },
        program: wgsl`
     fn kernel(id: vec3u) -> Out {
       let frame_num = round(u.seconds * 24.0);
       var response_rgb = vec3f(0.0);
       if (frame_num >= u.start_at && frame_num < u.end_at) {
         let middle = vec2i(textureDimensions(paint, 0) / 2u);
         response_rgb = textureLoad(paint, middle, 0).rgb;
       } else if (frame_num >= u.end_at && frame_num < u.reset_at) {
         response_rgb = textureLoad(held, vec2i(id.xy), 0).rgb;
       }
       let x = f32(id.x) / f32(u.target_size.x);
       let light = select(1.0, 1.0 - response_rgb.r, x < 0.33);
       let reflected = select(vec3f(0.0), response_rgb * 2400.0, x > 0.67);
       return Out(vec4f(response_rgb, 1.0), vec4f(light, 1.0, 1.0, 1.0), vec4f(reflected, 1.0));
     }
    `,
      }),
    ),
  )
}
const eye: Camera = {
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  fov: 0.5,
  near: 0.1,
  aperture: 4,
  iso: 100,
  shutter: 1 / 120,
}
function world(shot: Traversal, visible: boolean, revision: number): RenderWorld {
  const surface = { program: 'standard', roughness: 0.55, metallic: 0 }
  return {
    id: 'affected' + shot.revision,
    revision,
    meshes: [boxMesh('box', 1)],
    textures: [],
    environment: {},
    surfaces: [
      { ...surface, id: 'paint', baseColor: [...shot.paint, 1] },
      { ...surface, id: 'platform', baseColor: [...(visible ? shot.albedo : shot.paint), 1] },
      { ...surface, id: 'silver', baseColor: [0.92, 0.92, 0.92, 1], metallic: 1, roughness: 0.2 },
    ],
    instances: ['paint', 'platform', 'silver'].map((id, index) => ({
      id,
      mesh: 'box',
      surface: id,
      position: [(index - 1) * 1.5, 0, -4.05],
      scale: [1.45, 2, 0.1],
    })),
    lights: [
      { kind: 'directional', id: 'sun', direction: [0, 0, -1], color: [1, 1, 1], illuminance: 12000 },
    ],
  }
}

export async function affectedFrames(config: Config) {
  const { width, height, api, visible } = config
  const { device, view, close } = await open(api)
  try {
    if (device.capabilities.backend !== api) throw Error('Wrong backend')
    const document = documentFor(config)
    const runs = []
    for (const shot of config.shots) {
      const [first, end] = shot.range
      const active = (frame: number) => frame >= visible[0] && frame < visible[1]
      const item = await view({
        document,
        world: world(shot, active(first), first + 1),
        camera: eye,
        size: [width, height],
        frames: end - first,
      })
      try {
        await item.update({ jitter: false })
        const frames = []
        const pixels = new Uint8Array(width * height * 3)
        for (let frame = first; frame < end; frame++) {
          if (frame !== first && active(frame - 1) !== active(frame))
            await item.update({ world: world(shot, active(frame), frame + 1) })
          item.render({ time: frame / 24, delta: frame === first ? 0 : 1 / 24, cut: frame === first })
          const shotImage = await item.capture('display.color')
          const { data, channels } = shotImage
          if (shotImage.width !== width || shotImage.height !== height || channels < 3)
            throw Error('capture dimensions')
          for (let i = 0, o = 0; i < data.length; i += channels) {
            for (let c = 0; c < 3; c++) {
              const x = data[i + c]
              if (!Number.isFinite(x)) throw Error('Invalid readback')
              pixels[o++] = Math.min(255, Math.max(0, Math.round(x * 255)))
            }
          }
          const probe = (fraction: number) => {
            const i = 3 * (Math.floor(height / 2) * width + Math.floor(width * fraction))
            return (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]
          }
          frames.push({
            frame,
            digest: digest(pixels),
            shadow: probe(0.18),
            platform: probe(0.5),
            mirror: probe(0.82),
          })
        }
        runs.push(frames)
      } finally {
        item.dispose()
      }
    }
    return runs
  } finally {
    close()
  }
}
Object.assign(globalThis, { affectedFrames })
