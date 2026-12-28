import { scanned } from './scanned'
import { render, material, module, wgsl, type DocumentPart } from '@everlight/rendering'
import * as f from '@everlight/rendering/features'
import {
  instancePublisher,
  sceneData,
  sceneHost,
  lookAt,
  type Camera,
  type RenderWorld,
  type RenderScene,
} from '@everlight/rendering/host'
import type { Frame, GalleryScene, Vec3 } from './spec'
import { shapes } from './kit'

export function camera(frame: Pick<Frame, 'eye' | 'target' | 'fov' | 'iso'>): Camera {
  return {
    position: frame.eye,
    rotation: lookAt(frame.eye, frame.target),
    near: 0.055,
    fov: frame.fov ?? 0.83,
    iso: frame.iso ?? 190,
  }
}
export function settings(frame: Frame) {
  const { mode = {} } = frame
  return {
    ...mode,
    probes: !!frame.probes?.length,
    textured: !!frame.textures?.length,
    scans: !!frame.scans,
    virtual: !!frame.geometry,
    grouped: !!frame.instanceGroups,
    gpuGeometry: frame.geometry?.policy.path === 'gpu' || frame.geometry?.policy.path === 'hybrid',
    software: frame.geometry?.policy.path === 'hybrid',
    materials: frame.materials,
    local: !!frame.lights?.length,
  }
}
export function compose(frame: Frame) {
  const m = settings(frame)
  const parts: DocumentPart[] = [
    sceneData({ textureSize: m.scans ? 1024 : m.textured ? 256 : 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({
      occlusion: m.virtual || m.grouped,
      virtual: m.gpuGeometry,
      virtualRaster: m.software,
    }),
    f.standardMaterial(),
    f.standardMaterial('glow', { emissive: true }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting({ ambient: m.ambient !== false, tiles: m.virtual || m.grouped }),
    f.terrainSlots(),
    ...(m.scans ? [scanned] : []),
    ...(frame.materials ?? []),
  ]
  if (m.stylize)
    parts.push(
      material('bands', {
        sets: ['opaque', 'solid'],
        description: 'Four tonal bands over the same wetness mask.',
        modules: [
          module('bands.surface', {
            description:
              'Quantise the response to the studio key while preserving the original texture.',
            uses: ['surface.types', 'surface.standard'],
            fills: 'material.surface',
            code: wgsl`
      fn material_surface(input: SurfaceInput) -> Surface {
        var s = surface_standard(input);
        let k = dot(s.normal,normalize(vec3f(-0.55,0.72,0.43)));
        let paint = select(select(0.32,0.62,k > -0.2),select(1.05,1.6,k > 0.79), k > 0.26);
        s.albedo = min(s.albedo * paint, vec3f(1.0));
        s.roughness = max(s.roughness,0.38);
        return s;
      }`,
          }),
        ],
      }),
    )
  if (m.local) parts.push(f.clusteredLights())
  if (m.clouds)
    parts.push(
      render.define(
        'daylight',
        f.skyLighting({
          shadowParts: 4,
          sharedNoise: true,
          cacheWeatherGradients: true,
          litBounds: true,
          ...(m.virtual ? { weatherHz: 4, shadowHz: 4, domeHz: 2, aerialPrefixes: true } : {}),
        }),
        render.override(f.groundFog({ extinction: 0.001, depth: 4, follow: 0 })),
      ),
    )
  else
    parts.push(
      f.skySlots(),
      f.atmosphere(),
      f.imageBasedLighting(),
      f.skyComposite(),
      f.cascadedShadows({ count: 3, resolution: 1024, nearest: 7, distance: 280, litBounds: true }),
      f.shadowMask(),
    )
  if (m.fog && !m.clouds) parts.push(f.groundFog({ extinction: 0.045, follow: 0 }), f.mediumMarch())
  if (m.probes && m.ambient !== false)
    parts.push(
      f.reflectionProbes({
        count: 2,
        size: 256,
        faces: 3,
        bounces: m.bounces ?? 2,
        irradiance: m.irradiance !== false,
      }),
    )
  if (m.ao !== false && m.ambient !== false) parts.push(f.ambientOcclusion({ samples: 8 }))
  parts.push(
    m.temporal
      ? f.temporalResolve({ freshBackground: true, limitMovingHighlights: true })
      : f.bilinearResolve(),
    f.toneMapping(),
    f.present(),
    f.frameDebug(),
  )
  return render.define('exhibit', ...parts)
}

function stable<T extends { id: string }>(prev: readonly T[], next: readonly T[]): readonly T[] {
  const items = next.map((value, i) => {
    const prior = prev[i]
    return prior &&
      (prior === value || (prior.id === value.id && JSON.stringify(prior) === JSON.stringify(value)))
      ? prior
      : value
  })
  return items.length === prev.length && items.every((v, i) => v === prev[i]) ? prev : items
}
const identical = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, i) => item === b[i])
// The simulation owns new values. Preserve identity of unchanged uploads and probe inputs.
export function publication() {
  const publishRows = instancePublisher()
  let old: RenderWorld | undefined
  let graph: ReturnType<typeof compose>
  let key = ''
  let modules: RenderScene['modules']
  return (frame: Frame): GalleryScene => {
    if (frame.scene) return frame.scene
    const variant = JSON.stringify(settings(frame))
    if (key !== variant) {
      graph = compose(frame)
      modules = [
        sceneHost(),
        f.shadowHost(),
        f.probeHost(),
        ...(frame.mode?.clouds ? [f.cloudHost()] : []),
      ]
      key = variant
    }
    const dir: Vec3 = frame.sun ?? [0.55, -0.72, -0.43]
    const lights = stable<RenderWorld['lights'][number]>(old?.lights ?? [], [
      {
        kind: 'directional',
        id: 'sun',
        color: [1, 0.944, 0.842],
        direction: dir,
        illuminance: frame.lux ?? 96000,
      },
      ...(frame.lights ?? []),
    ])
    const instances = frame.instanceGroups
      ? publishRows(...frame.instanceGroups)
      : publishRows(frame.instances)
    const surfaces = stable(old?.surfaces ?? [], frame.surfaces)
    const probes = stable(old?.probes ?? [], frame.probes ?? [])
    const meshes = [...shapes(), ...(frame.meshes ?? [])]
    const textures = frame.textures ?? []
    const environment = frame.environment ?? {}
    if (
      !old ||
      old.lights !== lights ||
      old.instances !== instances ||
      old.surfaces !== surfaces ||
      old.probes !== probes ||
      !identical(old.meshes, meshes) ||
      !identical(old.textures, textures) ||
      JSON.stringify(old.environment) !== JSON.stringify(environment)
    ) {
      old = {
        id: 'stage',
        revision: (old?.revision ?? 0) + 1,
        meshes,
        textures,
        surfaces,
        instances,
        lights,
        environment,
        probes,
      }
    }
    return { document: graph, world: old, camera: camera(frame), modules }
  }
}
