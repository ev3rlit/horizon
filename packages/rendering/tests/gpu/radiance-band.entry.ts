import { openScene } from '../../../../examples/rendering/radiance-band/scene'

async function run(backend: 'webgpu' | 'webgl2') {
  const canvas = document.querySelector('canvas')!
  canvas.width = 1920
  canvas.height = 1080
  const start = { left: 10, right: 0, blocked: false }
  const scene = await openScene(canvas, backend, start)
  try {
    const frames = [await scene.draw()]
    for (const edit of [
      { ...start, left: 0, right: 10 },
      { ...start, blocked: true },
      { ...start, left: 0 },
      { ...start, left: 6.25 },
      { ...start, left: 6.25 },
      start,
    ])
      frames.push(await scene.draw(edit))
    return frames
  } finally {
    scene.dispose()
  }
}
export type Scope = { radianceBand: typeof run }
;(globalThis as unknown as Scope).radianceBand = run
