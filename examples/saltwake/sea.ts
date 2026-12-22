import { channels, height, lanes, width } from './chart'
import { halo, lighthouse, local, mark, oval, plate, trail, vessel } from './etching'
import type { Harbor, Pulse } from './harbor'
export function sea(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d', { alpha: false })!
  let fixed: HTMLCanvasElement
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  function resize() {
    const r = Math.max(1, Math.min(2, (devicePixelRatio * canvas.clientWidth) / width))
    canvas.width = Math.round(width * r)
    canvas.height = Math.round(height * r)
    c.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    fixed = plate(r)
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  let flashes: (Pulse & { birth: number })[] = []
  function draw(h: Harbor, time: number, events: Pulse[]) {
    const t = reduced.matches ? 0 : time
    for (const e of events) flashes.push({ ...e, birth: time })
    c.drawImage(fixed, 0, 0, width, height)
    lighthouse(c, t, h.light.read('Health') > 0)
    for (let i = 0; i < 95; i++) {
      const x = (i * 117.29 + 8 * t) % width,
        y = (i * 71.7) % height
      const glow = Math.max(0, Math.sin(i + t * 1.5))
      if (glow > 0.05) oval(c, x, y, 4 * glow, 0.8 * glow, '#9de3c969')
    }
    for (const l of lanes) {
      const path = channels[l]
      const reversed = h.view(l) < 0
      if (reversed) {
        trail(c, l, '#66f9df33', 58)
        trail(c, l, '#bfffe392', 3)
      }
      const offset = (((t * (reversed ? -130 : 39)) % 84) + 84) % 84
      for (let d = offset; d < path.length - 2; d += 84) {
        const p = path.at(d),
          q = path.at(d + 1)
        local(
          c,
          p,
          () =>
            mark(
              c,
              'M-6 -5L6 0L-6 5L-2 0Z',
              reversed ? '#edffdb' : l === 'north' ? '#ffdf84' : '#9ceaef',
            ),
          reversed ? 1.5 : 1,
          Math.atan2(q.y - p.y, q.x - p.x) + (reversed ? Math.PI : 0),
        )
      }
    }
    for (const b of h.state.fleet) {
      const p = channels[b.lane].at(b.d)
      vessel(c, p, t + b.id, h.view(b.lane) < 0)
    }
    flashes = flashes.filter((f) => time - f.birth < 1.2)
    for (const f of flashes) {
      const progress = (time - f.birth) / 1.2
      c.save()
      c.globalAlpha = (1 - progress) * 0.89
      if (f.kind === 'ring' && f.lane) {
        const path = channels[f.lane]
        if (!reduced.matches)
          for (let k = 0; k < 12; k++) {
            const p = path.at(path.length * (1 - Math.min(1, progress * 1.4)) + k * 6)
            halo(c, p, 40, '#c7ffdf66')
            oval(c, p.x, p.y, 10 + k, 23 + k, '#0000', '#f5ffca', 1.6)
          }
      }
      oval(c, f.p.x, f.p.y, 16 + progress * 120, 10 + progress * 63, '#0000', '#fffacf', 3)
      c.restore()
    }
  }
  return {
    draw,
    reset: () => {
      flashes = []
    },
    dispose: () => observer.disconnect(),
  }
}
