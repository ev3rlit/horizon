// Record the real WebGPU canvas at wall-clock speed. Run separately from benchmark.mjs.
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { startBrowser, renderPage, output } from './test-browser.mjs'
import { trail } from './trail.mjs'

const browser = await startBrowser()
try {
  const paths = { walk: [1, 12], flight: [6, 15], forest: [3, 12] }
  const selected = process.argv[2]
  if (selected) assert.ok(Object.hasOwn(paths, selected))
  for (const [name, [view, seconds]] of Object.entries(paths)) {
    if (selected && name !== selected) continue
    const { page, check, hardware } = await renderPage(
      browser,
      'webgpu',
      1080,
      '&paused=1',
      'meadow/?view=' + view,
    )
    await page.waitForFunction(() => document.body.dataset.settled === '1')
    if (name === 'forest') await page.evaluate(trail, 0)
    const saved = page.waitForEvent('download')
    const info = await page.evaluate(
      async ({ seconds, name }) => {
        const canvas = document.querySelector('#field')
        const mimeType = [
          'video/mp4;codecs=avc1.64002a',
          'video/mp4;codecs=avc1.4d002a',
          'video/webm;codecs=vp9',
        ].find((m) => MediaRecorder.isTypeSupported(m))
        if (!mimeType) throw Error('No local video encoder')
        const file = name + (mimeType.startsWith('video/mp4') ? '.mp4' : '.webm')
        const stream = canvas.captureStream(60)
        const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 28000000 })
        const data = []
        rec.ondataavailable = (e) => {
          if (e.data.size) data.push(e.data)
        }
        const end = new Promise((resolve, reject) => {
          rec.onstop = resolve
          rec.onerror = (e) => reject(e.error)
        })
        const key = (down) =>
          dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code: 'KeyW' }))
        let walking = false
        const start = performance.now()
        const first = +document.body.dataset.frames
        rec.start()
        document.getElementById('pause').click()
        while (+document.body.dataset.time < seconds) {
          await new Promise(requestAnimationFrame)
          const t = +document.body.dataset.time
          if (performance.now() - start > 30000 || document.body.dataset.error)
            throw Error('Playback stalled')
          const move = name === 'walk' && t >= 2 && t < seconds - 1
          if (walking !== move) key((walking = move))
        }
        rec.stop()
        const wall = (performance.now() - start) / 1000
        document.getElementById('pause').click()
        await end
        stream.getTracks().forEach((track) => track.stop())
        const blob = new Blob(data, { type: mimeType })
        const a = document.createElement('a')
        a.download = file
        a.href = URL.createObjectURL(blob)
        a.id = 'video-file'
        document.body.append(a)
        a.click()
        return {
          file,
          mimeType,
          bytes: blob.size,
          wall,
          submitted: +document.body.dataset.frames - first,
        }
      },
      { name, seconds },
    )
    await (await saved).saveAs(join(output, info.file))
    console.log(info)
    assert.ok(info.bytes > 1000000 && info.wall >= seconds - 0.1 && info.wall < seconds + 1)
    // Decode the actual encoded bytes. A supported codec alone does not prove
    // the GPU surface was copied or that the clip contains moving pictures.
    const images = await page.evaluate(
      async (times) => {
        const video = document.createElement('video')
        video.muted = true
        const wait = (name) =>
          new Promise((ok, fail) => {
            video.addEventListener(name, ok, { once: true })
            video.onerror = () => fail(Error(video.error?.message))
          })
        const ready = wait('loadeddata')
        video.src = document.getElementById('video-file').href
        await ready
        const canvas = document.createElement('canvas')
        const c = canvas.getContext('2d', { willReadFrequently: true })
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        const shots = []
        let last
        for (const t of times) {
          const seek = wait('seeked')
          video.currentTime = t
          await seek
          c.drawImage(video, 0, 0)
          const bytes = c.getImageData(0, 0, canvas.width, canvas.height).data
          let changed = 0,
            lit = 0
          for (let i = 0; i < bytes.length; i += 4) {
            if (bytes[i + 1] > 18) lit++
            if (last && Math.abs(bytes[i + 1] - last[i + 1]) > 4) changed++
          }
          last = bytes
          shots.push({ t, changed, lit, data: canvas.toDataURL('image/jpeg', 0.92).split(',')[1] })
        }
        return { shots, size: [video.videoWidth, video.videoHeight], duration: video.duration }
      },
      [0.4, 2, 3.5, 5, 7, 8.5, 10, seconds - 0.4],
    )
    assert.deepEqual(images.size, hardware.size)
    const views = images.shots.map(({ data, ...shot }, i) => {
      assert.ok(shot.lit > 1000000 && (i === 0 || shot.changed > 50000), JSON.stringify(shot))
      writeFileSync(join(output, name + '-' + i + '.jpg'), Buffer.from(data, 'base64'))
      return shot
    })
    await check()
    writeFileSync(
      join(output, name + '.json'),
      JSON.stringify({ hardware, info, duration: images.duration, views }, null, 2) + '\n',
    )
    await page.close()
  }
} finally {
  await browser.close()
}
