import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { FlyCamera } from 'everlight-engine/core'
import { browserTest } from '../../tests/browser.mjs'
import { measureRGB } from '../../../../tests/pixels.mjs'
import { annotate } from './gpano.mjs'
import { lens } from './sphere.mjs'

const out = process.env.OUT ?? 'artifacts/panorama'
const source = JSON.parse(await readFile(join(out, 'capture.json'), 'utf8'))
const { size, shots, device } = source
const hash = (b) => createHash('sha256').update(b).digest('hex')
assert.equal(source.lens, lens)
assert.ok(size >= 256 && size <= 2048 && Number.isInteger(size))
const results = []
await browserTest(async (browser, url) => {
  for (const { number, world, mark, files, seconds } of shots) {
    assert.match(number, /^\d{2}$/)
    const page = await browser.newPage()
    try {
      await page.goto(url + '/examples/studio/tests/bench.html')
      let direct
      for (const [i, file] of files.entries()) {
        assert.equal(file.name, number + '-' + i + '.png')
        const bytes = await readFile(join(out, file.name))
        assert.equal(hash(bytes), file.sha256)
        if (i === 0) direct = bytes
        await page.evaluate(
          async ({ src, i, size }) => {
            const bitmap = await createImageBitmap(await (await fetch(src)).blob())
            const canvas = document.createElement('canvas')
            canvas.width = bitmap.width
            canvas.height = bitmap.height
            const ctx = canvas.getContext('2d', { willReadFrequently: true })
            ctx.drawImage(bitmap, 0, 0)
            bitmap.close()
            if (!i) {
              if (canvas.width !== 1440 || canvas.height !== 600) throw Error('원본 구도 해상도 오류')
              const small = document.createElement('canvas')
              small.width = 336
              small.height = 140
              const dest = small.getContext('2d')
              dest.imageSmoothingQuality = 'high'
              dest.drawImage(canvas, 0, 0, 336, 140)
              window.thumbnail = small.toDataURL('image/jpeg', 0.93)
              window.faces = []
            } else {
              if (canvas.width !== size || canvas.height !== size) throw Error('정육면체 해상도 오류')
              faces.push(ctx.getImageData(0, 0, size, size))
            }
          },
          { src: 'data:image/png;base64,' + bytes.toString('base64'), i, size },
        )
      }
      const { yaw, pitch, fov } = new FlyCamera(mark)
      const images = await page.evaluate(
        async ({ size, yaw, pitch, fov }) => {
          const { unwrap, view } = await import('/examples/studio/scripts/panorama/sphere.mjs')
          const canvas = document.createElement('canvas')
          const w = (canvas.width = 4 * size),
            h = (canvas.height = 2 * size)
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          const target = ctx.createImageData(w, h)
          const overlap = unwrap(faces, target)
          faces.length = 0
          ctx.putImageData(target, 0, 0)
          const jpeg = canvas.toDataURL('image/jpeg', 0.96)
          const decoded = new Image()
          decoded.src = jpeg
          await decoded.decode()
          ctx.drawImage(decoded, 0, 0)
          const pano = ctx.getImageData(0, 0, w, h)
          canvas.width = 1440
          canvas.height = 600
          const rect = ctx.createImageData(1440, 600)
          view(pano, rect, yaw, pitch, fov)
          ctx.putImageData(rect, 0, 0)
          return { overlap, jpeg, png: canvas.toDataURL(), thumbnail }
        },
        { size, yaw, pitch, fov },
      )
      const data = (uri) => Buffer.from(uri.split(',')[1], 'base64')
      const panorama = annotate(data(images.jpeg), size, { yaw, pitch, fov })
      const preview = data(images.png),
        thumb = data(images.thumbnail)
      const delta = measureRGB(direct, preview)
      assert.ok(delta.sigma > 0 && Number.isFinite(delta.mean))
      assert.ok(images.overlap.pairs > 0 && Number.isFinite(images.overlap.mae))
      await writeFile(join(out, number + '.jpg'), panorama)
      await writeFile(join(out, number + '-thumb.jpg'), thumb)
      await writeFile(join(out, number + '-view.png'), preview)
      results.push({
        number,
        world: world.name,
        id: mark.id,
        frame: mark.frame,
        seconds,
        eye: mark.eye,
        yaw,
        pitch,
        fov,
        faces: files.slice(1).map((f) => f.sha256),
        direct: hash(direct),
        panorama: hash(panorama),
        thumbnail: hash(thumb),
        reprojection: hash(preview),
        overlap: images.overlap,
        delta,
      })
      console.log(
        number,
        world.name,
        mark.id,
        images.overlap,
        'lens Δ',
        delta.mean.toFixed(3),
        delta.p99,
      )
    } finally {
      await page.close()
    }
  }
  await writeFile(
    join(out, 'results.json'),
    JSON.stringify({ size, lens, width: size * 4, height: size * 2, device, results }, null, 2) + '\n',
  )
})
