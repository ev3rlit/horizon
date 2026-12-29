import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

// Capture only Chrome's actual composited viewport. Keep timestamps on their
// original clock. Encode after the run, without captions, interpolation or audio.
export async function recordViewport(page, dir) {
  const stream = await page.context().newCDPSession(page)
  const frames = [],
    pending = [],
    failures = []
  const location = resolve(dir, 'frames')
  await mkdir(location, { recursive: true })
  const frame = ({ metadata, sessionId, data }) => {
    void stream.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    const file = 'frame-' + String(frames.length).padStart(6, '0') + '.jpg'
    frames.push({
      file,
      time: metadata.timestamp,
      width: metadata.deviceWidth,
      height: metadata.deviceHeight,
    })
    pending.push(
      writeFile(resolve(location, file), Buffer.from(data, 'base64')).catch((e) => failures.push(e)),
    )
  }
  stream.on('Page.screencastFrame', frame)
  await stream.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 88,
    maxWidth: 1920,
    maxHeight: 1080,
    everyNthFrame: 1,
  })
  return async () => {
    await stream.send('Page.stopScreencast')
    stream.off('Page.screencastFrame', frame)
    await stream.detach()
    await Promise.all(pending)
    assert.deepEqual(failures, [])
    assert(frames.length > 1)
    // JPEG encoding can finish out of order. Keep arrival order in frames.json.
    const timeline = frames.toSorted((a, b) => a.time - b.time)
    const input =
      timeline
        .map(({ file, time }, n) => {
          const next = timeline[n + 1]
          return (
            "file '" +
            file +
            "'\noption framerate 1000" +
            (next ? '\nduration ' + Math.max(0.001, next.time - time).toFixed(6) : '')
          )
        })
        .join('\n') + '\n'
    await writeFile(resolve(location, 'frames.json'), JSON.stringify(frames))
    await writeFile(resolve(location, 'frames.ffconcat'), input)
    return { count: frames.length, seconds: frames.at(-1).time - frames[0].time }
  }
}
export function encodeViewport(dir) {
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      'frames/frames.ffconcat',
      '-an',
      '-fps_mode',
      'vfr',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '16',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      'viewport.mp4',
    ],
    { cwd: dir },
  )
}
if (process.argv[1] && import.meta.url === new URL('file://' + resolve(process.argv[1])).href) {
  for (const dir of process.argv.slice(2)) encodeViewport(dir)
}
