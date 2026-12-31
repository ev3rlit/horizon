// Use the normal, presented scene. Readbacks validate the displayed RGB and are
// deliberately outside the timing loop for the separate fixed-camera measurements.
import { structureCamera } from '../../../../examples/rendering/spatial-scan/structure.ts'
import { desertCamera } from '../../../../examples/rendering/spatial-scan/desert.ts'

async function snapshot(view, size, n, save) {
  const { data, width, height, channels } = await view.capture('display.color')
  if (width !== size[0] || height !== size[1] || channels !== 4 || !(data instanceof Float32Array))
    throw Error('Unexpected display layout')
  const dst = new ImageData(width, height)
  let min = 1,
    max = 0,
    total = 0
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = data[i + c]
      if (!Number.isFinite(v)) throw Error('Invalid color')
      min = Math.min(min, v)
      max = Math.max(max, v)
      total += v
      dst.data[i + c] = v * 255
    }
    dst.data[i + 3] = 255
  }
  if (max - min < 0.01) throw Error('Constant output')
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d').putImageData(dst, 0, 0)
  const bytes = await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
  await save('n' + n + '.png', new Uint8Array(bytes))
  return { n, min, max, mean: total / (width * height * 3), sha256: digest }
}

export async function motion(renderer, device, preview, index, save, extra) {
  const { scene } = preview
  const aspect = scene.size[0] / scene.size[1]
  const [begin = 0, end = 288] = extra === '' ? [] : extra.split('-').map(Number)
  if (!(
    Number.isSafeInteger(begin) &&
    Number.isSafeInteger(end) &&
    begin >= 0 &&
    end <= 288 &&
    end > begin
  ))
    throw Error('Bad segment')
  const view = await renderer.view({ ...scene, id: 'survey.live', retain: true, jitter: false })
  const samples = [],
    frames = []
  for (let n = begin; n < end; n++) {
    const time = n / 24
    const camera = {
      ...scene.camera,
      ...[structureCamera, desertCamera][index](aspect, 0, 0, 1, Math.sin((Math.PI * time) / 12)),
    }
    await view.update({ camera })
    const t = performance.now()
    view.render({ time, delta: n === begin ? 0 : 1 / 24, cut: n === begin })
    await device.idle()
    frames.push({ n, time, position: camera.position, elapsedMs: performance.now() - t })
    if ([0, 52, 117, 144, 151, 184, 216, 287].includes(n))
      samples.push(await snapshot(view, scene.size, n, save))
  }
  if (new Set(samples.map((x) => x.sha256)).size !== samples.length)
    throw Error('Unexpectedly frozen display')
  return { begin, end, samples, frames }
}
