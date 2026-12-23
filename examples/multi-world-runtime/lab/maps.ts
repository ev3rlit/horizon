import { X, Z, sites, sources, colors, tile, type Village } from './settlement'
import type { Branch } from './laboratory'

export const number = (i: number) => String(i + 1).padStart(2, '0')
const x = (n: number) => X(n) * 10 + 75
const z = (n: number) => Z(n) * 8 + 44

function draw(c: CanvasRenderingContext2D, v: Village) {
  c.fillStyle = '#72944a'
  c.fillRect(0, 0, 150, 88)
  c.fillStyle = '#436e46'
  c.fillRect(0, 0, 48, 88)
  c.fillStyle = '#3ebcb9'
  c.fillRect(49, 0, 11, 88)
  v.traffic.forEach(({ mask }, i) => {
    if (!mask) return
    c.fillStyle = mask < 0 ? '#e7e2ca' : '#c2a560'
    c.fillRect(x(i) - 5, z(i) - 4, 10, 8)
  })
  c.fillStyle = '#824a2e'
  c.fillRect(47, 40, 17, 8)
  sources.forEach(({ kind, at }, i) => {
    if (v.patches[i].ready) return
    c.fillStyle = ['', '#1d5138', '#7c8179', '#a34036'][kind]
    c.fillRect(x(at) - 4, z(at) - 3, 8, 6)
  })
  const house = (n: number, stage: number) => {
    c.fillStyle = ['#957549', '#c1aa8b', '#754126', '#b44c2a', '#144d55'][stage]
    c.fillRect(x(n) - 6, z(n) - 5, 12, 10)
    if (stage >= 3) {
      c.fillStyle = '#ffd182'
      c.fillRect(x(n) - 6, z(n) - 4, 12, 2)
    }
  }
  house(tile(1, -1), 4)
  house(tile(4, -3), 3)
  sites.forEach(({ lot }, i) => house(lot, v.plots[i].stage))
  v.people.forEach(({ at }, i) => {
    c.beginPath()
    c.arc(x(at), z(at), 3.8, 0, Math.PI * 2)
    c.fillStyle = colors[i]
    c.fill()
    c.lineWidth = 1.6
    c.strokeStyle = 'white'
    c.stroke()
  })
}
export function maps(root: HTMLElement, choose: (i: number) => void) {
  const tiles = Array.from({ length: 100 }, (_, i) => {
    const button = document.createElement('button')
    button.setAttribute('aria-label', '마을 ' + number(i))
    button.onclick = () => choose(i)
    const canvas = document.createElement('canvas')
    canvas.width = 150
    canvas.height = 88
    const id = document.createElement('b')
    id.textContent = number(i)
    const time = document.createElement('small')
    button.append(canvas, id, time)
    root.append(button)
    return { button, c: canvas.getContext('2d')!, time }
  })
  return (worlds: Branch[], pending: number) => {
    worlds.forEach(({ tick, state }, i) => {
      const { button, c, time } = tiles[i]
      button.setAttribute('aria-pressed', String(i === pending))
      time.textContent = tick + '틱'
      draw(c, state)
    })
  }
}
