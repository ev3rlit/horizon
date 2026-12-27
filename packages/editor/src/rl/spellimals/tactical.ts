import type { SpeciesId } from '../../../../../examples/spellimals/species'
import type { GameFrame } from '../../../../../examples/spellimals/learning/frame'
// A tactical, top-down projection of the actual spell simulation. Its clock
// belongs to the viewport and has no connection to the training session.
export function draw(canvas: HTMLCanvasElement, fight: GameFrame) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('화면을 그릴 수 없습니다.')
  const ink = '#10171b'
  const dot = (x: number, y: number, r: number, color: string) => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  const pet = (kind: SpeciesId, color: string, elite: boolean) => {
    const ears = kind === 'rabbit' || kind === 'llama'
    for (const side of [-1, 1]) {
      if (kind === 'deer') {
        ctx.strokeStyle = color
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(side * 9, -11)
        ctx.lineTo(side * 17, -29)
        ctx.lineTo(side * 17, -38)
        ctx.moveTo(side * 17, -29)
        ctx.lineTo(side * 26, -34)
        ctx.stroke()
      } else if (kind === 'cat') {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(side * 20, -23)
        ctx.lineTo(side * 19, 1)
        ctx.lineTo(side * 3, -12)
        ctx.fill()
      } else {
        ctx.beginPath()
        ctx.ellipse(side * 11, -15, 7, ears ? 18 : 7, side * 0.27, 0, 2 * Math.PI)
        ctx.fillStyle = color
        ctx.fill()
      }
    }
    if (kind === 'sheep') for (let i = -1; i <= 1; i++) dot(11 * i, -13, 10, '#e7f1f5')
    dot(0, 0, 19, color)
    if (kind === 'hippo' || kind === 'camel' || kind === 'llama') dot(0, 8, 11, '#ffffff99')
    for (const side of [-1, 1]) dot(side * 8, -1, 2.8, ink)
    dot(0, 5, 2.25, ink)
    if (elite) {
      ctx.strokeStyle = '#ffe590'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(0, 0, 32, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
  ctx.resetTransform()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.lineCap = 'round'
  for (const f of fight.fields) dot(f.center.x, f.center.z, f.radius, '#93b5ff29')
  for (const m of fight.missiles) {
    ctx.beginPath()
    ctx.lineWidth = 6
    ctx.strokeStyle = m.side === 'dawn' ? '#a1f9da' : '#ffc0a3'
    ctx.moveTo(m.previous.x, m.previous.z)
    ctx.lineTo(m.x, m.z)
    ctx.stroke()
    dot(m.x, m.z, 4, '#fff')
  }
  for (const c of fight.events) {
    if (c.kind !== 'beam' && c.kind !== 'link') continue
    ctx.beginPath()
    ctx.strokeStyle = '#fff5ba'
    ctx.lineWidth = 4
    ctx.moveTo(c.from.x, c.from.z)
    ctx.lineTo(c.to.x, c.to.z)
    ctx.stroke()
  }
  for (const f of fight.fighters) {
    const color = f.side === 'dawn' ? '#8df5cc' : '#ffac97'
    ctx.save()
    ctx.translate(f.x, f.z)
    if (f.hp <= 0) ctx.globalAlpha = 0.25
    dot(0, 0, 26, ink)
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(0, 0, 26, -Math.PI / 2, Math.PI * ((Math.max(0, f.hp) / f.maxHp) * 2 - 0.5))
    ctx.stroke()
    pet(f.kind, color, f.elite)
    ctx.textAlign = 'center'
    ctx.font = '600 22px system-ui'
    ctx.strokeStyle = ink
    ctx.lineWidth = 6
    ctx.strokeText(f.name, 0, 54)
    ctx.fillStyle = '#fff'
    ctx.fillText(f.name, 0, 54)
    ctx.restore()
  }
}
