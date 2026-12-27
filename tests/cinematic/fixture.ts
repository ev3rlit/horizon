import raw from '../../docs/features/cinematic-engine/fixtures/02/scene.json' with { type: 'json' }
import {
  read,
  compile,
  library,
  rig,
  type Result,
  type Request,
  type OpenOptions,
} from '../../packages/engine/src/cinematic/index.js'
import { ok } from '../../packages/engine/src/cinematic/result.js'
import type { PresentationOptions } from '../../packages/engine/src/cinematic/render.js'
import { authorize } from '../../packages/engine/src/observation/index.js'

export function get<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value
}
export const scene = get(read(raw)).scene
export const presets = library(
  ...scene.rigs.map(({ call }, i) =>
    rig(call, {
      mode: i === 2 ? 'mount' : i === 6 ? 'rail' : 'follow',
      offset: [0, 0, i < 3 ? 6 : 8],
      verticalRad: Math.atan(0.5) * 2,
      damping: 0,
      ...(i === 6
        ? {
            rail: [
              [-0.21650635, 1, 8],
              [0.42, 1.15, 7],
              [0, 1, 8],
            ] as [number, number, number][],
          }
        : {}),
    }),
  ),
)
export const plan = get(compile(scene, presets))
export const grant = () =>
  authorize({
    id: 'public1',
    scope: 'testWorld',
    generation: 3,
    fields: Object.keys(scene.roles),
    span: [0, 7801],
  })
export function settings(
  view = 'edit',
  use: OpenOptions['use'] = 'preview',
  generation = 1,
): PresentationOptions {
  return {
    producerRate: [60, 1],
    ...(use === 'preview'
      ? {
          readFrame: (frame: number) =>
            ok({ observation: request(frame, frame).observation, aspect: 2.32 }),
        }
      : {}),
    scope: { id: view, generation },
    view,
    use,
    source: scene.uses[use]!.read,
    contracts: scene.roles,
    grant: grant(),
  }
}
export function request(
  frame: number,
  seq: number,
  source: Request['observation']['source'] = 'take',
  intent: Request['intent'] = 'advance',
): Request {
  const at = Math.floor((frame * 60) / 24)
  const x =
    0.25 *
      Math.sin(((source === 'live' || source === 'public' ? (at * 24) / 60 : frame) * Math.PI) / 144) +
    (source === 'stage' ? 0.8 : 0)
  return {
    frame,
    seq,
    intent,
    observation: {
      source,
      scope: 'testWorld',
      generation: 3,
      revision: 7,
      at,
      committedThrough: at,
      values: {
        actor: { marker: [x, 1, 0], hand: [x, 1, 0], shoulder: [x, 1, 0] },
        cart: { hook: [x, 1, 0], rim: [x, 1, 0] },
        panel: { hinge: [x, 1, 0], tip: [x, 1, 0] },
        stage: { boxes: [] },
      },
    },
  }
}
