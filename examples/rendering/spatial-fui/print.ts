import type { TextureData } from '@everlight/rendering/host'

const acid = '#ddfe49',
  white = '#f8fff7',
  black = '#101416'
// Only printed glyphs, registration marks and plots. No lighting or reference pixels.
function transfer(id: string, h: number, draw: (c: CanvasRenderingContext2D) => void): TextureData {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const c = canvas.getContext('2d')!
  c.scale(1, 1024 / h)
  draw(c)
  return {
    id,
    width: 1024,
    height: 1024,
    encoding: 'color',
    pixels: new Uint8Array(c.getImageData(0, 0, 1024, 1024).data.buffer),
  }
}
function type(
  c: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  tint = white,
  face = 'monospace',
) {
  c.font = 'bold ' + size + 'px ' + face
  c.fillStyle = tint
  c.fillText(text, x, y)
}
function marks(c: CanvasRenderingContext2D, x: number, y: number, size: number) {
  c.save()
  c.translate(x, y)
  c.transform(1, 0, -0.27, 1, 0, 0)
  c.fillStyle = acid
  for (let i = 0; i < 3; i++) c.fillRect(i * size * 0.86, 0, size * 0.56, size)
  c.restore()
}
const info = [
  'SURFACE TOPOGRAPHY   /   PHASE OFFSET',
  'POSITION         X        Y        Z',
  'NORMAL RESPONSE   0.018     0.124 m',
  'UV   01       PACKED   XY  /  1024',
  'LINE INTERVAL    AUTO       0.012 m',
]
function table(c: CanvasRenderingContext2D, x: number, y: number, s: number, tint = white) {
  info.forEach((line, i) => type(c, line, x, y + i * s * 1.19, s, tint))
}
export function prints() {
  return [
    transfer('plate', 460, (c) => {
      c.fillStyle = black
      c.fillRect(0, 0, 1024, 460)
      c.fillStyle = white
      c.fillRect(0, 0, 18, 460)
      type(c, 'FUZ', 350, 225, 233, white, 'Arial')
      type(c, '+9', 821, 224, 135, white, 'Arial')
      type(c, 'SURFACE   /   FIELD       SERIES  0X3       A17', 347, 34, 21)
      type(c, 'EVERLIGHT     —     03', 44, 40, 24)
      table(c, 45, 87, 13)
      table(c, 45, 191, 12)
      table(c, 45, 331, 16)
      table(c, 740, 337, 12)
      c.strokeStyle = white
      c.lineWidth = 4
      c.beginPath()
      c.moveTo(325, 460)
      c.lineTo(325, 236)
      c.lineTo(398, 236)
      c.lineTo(398, 301)
      for (let i = 0; i <= 94; i++)
        c.lineTo(398 + 6.3 * i, 300 - 42 * Math.sin(i * 0.09) ** 4 - 5 * Math.sin(i * 7.4))
      c.stroke()
      for (let i = 0; i < 75; i++) c.fillRect(386 + i * 4, 337, 1 + (i % 3), i % 5 === 0 ? 84 : 69)
      c.lineWidth = 2
      c.strokeRect(36, 147, 286, 145)
    }),
    transfer('tag', 1400, (c) => {
      c.fillStyle = black
      c.fillRect(0, 0, 1024, 1400)
      c.strokeStyle = acid
      c.lineWidth = 9
      for (let i = 0; i < 14; i++) {
        c.beginPath()
        for (let x = 0; x <= 1024; x += 4)
          c.lineTo(x, 200 + i * 59 + 125 * Math.sin(x * 0.0049 + i * 0.04) + 65 * Math.cos(x * 0.009))
        c.stroke()
      }
      type(c, 'X / 03', 75, 1174, 133, acid)
      table(c, 85, 1220, 22, acid)
    }),
    transfer('ink', 1024, (c) => {
      type(c, '03', 782, 893, 110, white, 'Arial')
      type(c, 'EL  /  030', 794, 919, 15)
      for (let i = 0; i < 33; i++) {
        c.fillStyle = white
        c.fillRect(102 + i * 4, 910, 2, i % 4 === 0 ? 15 : 6)
      }
      type(c, 'UV  +  NORMAL', 102, 943, 13)
    }),
    transfer('type', 778, (c) => {
      type(c, 'IG  DL8   3BXE53', 720, 89, 20)
      type(c, 'E−4.5°          2259', 683, 47, 19)
      marks(c, 689, 132, 18)
      type(c, 'A  /  SURFACE', 618, 408, 37, '#ff535d', 'Arial')
      type(c, 'FIELD', 558, 449, 33, '#ff535d', 'Arial')
      type(c, 'Y−2405', 558, 482, 28, '#ff535d', 'Arial')
      type(c, 'UV     0.124', 130, 522, 17)
      table(c, 130, 551, 9)
      table(c, 130, 632, 9)
      for (const [x, y] of [
        [432, 594],
        [379, 716],
      ]) {
        c.strokeStyle = acid
        c.lineWidth = 2
        c.strokeRect(x, y, 94, 27)
        type(c, 'R  0.012', x + 7, y + 19, 15, acid)
        table(c, x + 104, y + 4, 6, acid)
      }
      marks(c, 739, 631, 14)
    }),
  ]
}
