import { tau, clamp, seed, smooth } from './savanna.js'
const { sin, cos, min, max, abs, PI } = Math
const colors = ['#fff7ca', '#ffcf16', '#ff6e1f', '#ff487f', '#78fff7']
export function effects(canvas) {
  const ctx = canvas.getContext('2d')
  const r = seed(882)
  const sparks = Array.from({ length: 98 }, (_, i) => [r() * tau, r(), r(), colors[i % 5]])
  function polygon(points, fill, stroke = '#462319', width = 2) {
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(x, y)
    ctx.closePath()
    ctx.strokeStyle = stroke
    ctx.lineWidth = width
    ctx.stroke()
    ctx.fillStyle = fill
    ctx.fill()
  }
  function star(x, y, size, rotation, color) {
    const points = []
    for (let i = 0; i < 10; i++) {
      const t = rotation + (tau * i) / 10,
        s = size * (i % 2 ? 0.46 : 1)
      points.push([x + cos(t) * s, y + sin(t) * s])
    }
    polygon(points, color, '#502123', size * 0.15)
  }
  let clear = true
  return (phase, growing, feet, run, time) => {
    if (clear && phase >= 1 && run < 0.1) return
    const W = canvas.width,
      H = canvas.height,
      s = min(W, H)
    ctx.clearRect(0, 0, W, H)
    clear = phase >= 1 && run < 0.1
    if (clear) return
    ctx.save()
    ctx.translate(W * 0.5, H * 0.5)
    ctx.scale(s, s)
    feet *= H / s
    if (run > 0.1)
      for (let i = 0; i < 16; i++) {
        const [a, v, l] = sparks[i],
          f = (time * 1.85 + v) % 1
        const radius = 0.27 + f * 0.46
        ctx.fillStyle = 'rgba(255,238,174,' + 0.41 * (1 - f) * run + ')'
        ctx.beginPath()
        ctx.arc(cos(a) * radius * 0.28, feet + f * 0.025 - 0.065 * l * f, 0.005 + 0.015 * f, 0, tau)
        ctx.fill()
      }
    if (phase >= 1) {
      ctx.restore()
      return
    }
    const t = phase,
      power = smooth(t * 7) * smooth((1 - t) * 4),
      dir = growing ? 1 : -1
    ctx.globalAlpha = power
    ctx.lineJoin = 'round'
    for (let i = 0; i < 55; i++) {
      const [a, v, l] = sparks[i],
        q = 0.36 + v * 0.43 + 0.055 * sin(t * 21 + i)
      const x = cos(a),
        y = sin(a),
        d = 1.7
      polygon(
        [
          [x * q, y * q],
          [x * d - y * 0.028, y * d + x * 0.028],
          [x * d + y * 0.028, y * d - x * 0.028],
        ],
        i % 3 ? '#fff6b680' : '#fff9f4c0',
        'transparent',
        0,
      )
    }
    // One gold ring expands from the hooves. Short arcs pass in front.
    for (let i = 0; i < 3; i++) {
      const f = (t * 2.4 + i / 3) % 1
      ctx.beginPath()
      ctx.ellipse(0, feet, f * 0.52, f * 0.135, 0, 0, tau)
      ctx.lineWidth = 0.013 * (1 - f)
      ctx.strokeStyle = i === 0 ? '#ff9b0a' : '#fffbc1'
      ctx.stroke()
    }
    for (let i = 0; i < 8; i++) {
      const f = (t * 2 + i / 8) % 1,
        angle = t * tau * 5 * dir + i * 1.7
      const radius = 0.18 + 0.1 * sin(PI * f)
      ctx.save()
      ctx.translate(0, feet - (0.54 * f * H) / s)
      ctx.rotate(-0.23 * dir)
      ctx.beginPath()
      ctx.ellipse(0, 0, radius, 0.045, 0, angle, angle + 2.18)
      ctx.lineWidth = (i % 2 ? 0.014 : 0.007) * sin(f * PI)
      ctx.strokeStyle = i % 3 ? '#fffbd0' : '#ff9012'
      ctx.stroke()
      ctx.restore()
    }
    for (let i = 0; i < sparks.length; i++) {
      const [angle, v, l, col] = sparks[i],
        f = (t * 1.2 + v) % 1
      const a = angle + dir * t * 3,
        r = 0.115 + f * (0.27 + l * 0.33)
      const x = cos(a) * r,
        y = sin(a) * r * 0.79 + 0.02
      ctx.globalAlpha = power * (1 - f * f)
      if (i % 5 === 0) star(x, y, 0.014 + 0.024 * l, a * 5, col)
      else {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(i + t * 18)
        ctx.fillStyle = col
        ctx.fillRect(0, 0, 0.012 * cos(20 * t + i), 0.024)
        ctx.restore()
      }
    }
    ctx.globalAlpha = power
    ctx.translate(0, (-0.374 * H) / s)
    ctx.rotate(-0.11 + 0.034 * sin(t * 28))
    const zoom = (0.85 + 0.21 * smooth(t * 6)) * (1 + 0.075 * sin(t * 18))
    ctx.scale(zoom, zoom)
    const burst = []
    for (let i = 0; i < 34; i++) {
      const a = (i * tau) / 34,
        r = i % 2 ? 0.71 : 1
      burst.push([0.282 * cos(a) * r, 0.086 * sin(a) * r])
    }
    polygon(burst, growing ? '#ffce23' : '#55e1f4', '#51251b', 0.006)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '1000 84px system-ui, sans-serif'
    ctx.scale(0.00098, 0.00098)
    ctx.lineWidth = 15
    ctx.strokeStyle = '#411e22'
    ctx.fillStyle = growing ? '#ff4f27' : '#fff'
    const label = growing ? '폭풍 진화!!' : '응애 회귀!!'
    ctx.strokeText(label, 0, 4)
    ctx.fillText(label, 0, -3)
    ctx.restore()
  }
}
