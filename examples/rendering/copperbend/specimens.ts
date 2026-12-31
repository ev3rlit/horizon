/// <reference types="vite/client" />
import bark from '../meadow/bark_brown_01_diff_1k.jpg?inline'
import ridges from '../meadow/bark_brown_01_nor_gl_1k.jpg?inline'
import cuticle from '../meadow/cuticle.webp?inline'
import veins from '../meadow/veins.webp?inline'
import { atlas, packSurface, type Specimens } from './botany'

// The four source scans and their CC0 provenance live in D21. Both the Vite
// and file:// builds embed them. Only the two packed maps cross the device bus.
async function pixels(source: string, side: number) {
  const image = new Image()
  image.src = source
  await image.decode()
  const scaled = document.createElement('canvas')
  scaled.width = scaled.height = side
  const ctx = scaled.getContext('2d')
  if (!ctx) throw Error('Cannot prepare the Copperbend vegetation surfaces')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, side, side)
  return ctx.getImageData(0, 0, side, side).data
}

export async function specimens(): Promise<Specimens> {
  const [wood, groove, leaves, relief] = await Promise.all([
    pixels(bark, atlas.rind),
    pixels(ridges, atlas.rind),
    pixels(cuticle, atlas.lamina),
    pixels(veins, atlas.lamina),
  ])
  return {
    rind: packSurface(wood, groove, atlas.rind),
    lamina: packSurface(leaves, relief, atlas.lamina),
  }
}
