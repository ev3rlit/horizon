import { seed, tau } from './savanna.js'

// Four cutouts painted once at startup. Each canopy is a collection of
// boughs, each bough grows leaf clusters with a shaded core and lit tips.
export function foliage() {
  const sheet = document.createElement('canvas'),
    n = 512
  sheet.width = sheet.height = n * 2
  const c = sheet.getContext('2d'),
    r = seed(5763)
  const { sin, cos, PI } = Math
  function ellipse(x, y, w, h, a, color) {
    c.beginPath()
    c.ellipse(x, y, w, h, a, 0, tau)
    c.fillStyle = color
    c.fill()
  }
  function leaf(x, y, w, h, a, light) {
    const k = Math.round(210 * light)
    ellipse(
      x,
      y,
      w,
      h,
      a,
      'rgb(' + k + ',' + Math.round(174 * light + 45) + ',' + Math.round(108 * light + 77) + ')',
    )
  }
  for (let type = 0; type < 2; type++) {
    c.save()
    c.translate(n * type + n / 2, n / 2)
    const groups = Array.from({ length: 45 }, (_, i) => {
      const a = i * 2.4,
        q = Math.sqrt(r()) * (0.85 + 0.15 * sin(5 * a) + 0.075 * cos(a * 9))
      return [cos(a) * q * 184, sin(a) * q * 155, 19 + r() * 42, r()]
    }).sort((a, b) => b[1] - a[1])
    for (const [x, y, size, v] of groups) {
      const light = 0.76 - 0.00128 * y + 0.21 * v
      leaf(x, y, size * 0.87, size * 0.6, 0, light * 0.75)
      for (let j = 0; j < 30; j++) {
        const a = j * 2.4,
          d = size * Math.sqrt(r()),
          dx = d * cos(a),
          dy = d * sin(a) * 0.84
        const brightness = light * (0.75 + 0.47 * r() - (0.22 * dy) / size)
        leaf(x + dx, y + dy, 6 + 15 * r(), 2.8 + 5.8 * r(), r() * PI - 1.6, brightness)
      }
    }
    c.restore()
  }
  for (let type = 0; type < 2; type++) {
    c.save()
    c.translate(type * n + n / 2, n)
    for (let i = 0; i < 56; i++) {
      const x = (r() - 0.5) * 335,
        dx = x * 0.42 + (r() - 0.5) * 134,
        h = (145 + 315 * r()) * (1 - 0.002 * Math.abs(x))
      const w = 2 + r() * 6,
        top = 500 - h
      const g = c.createLinearGradient(0, top, 0, 499)
      g.addColorStop(0, '#fffcdc')
      g.addColorStop(0.56, i % 2 ? '#d2e8ae' : '#adcf8f')
      g.addColorStop(1, '#667555')
      c.fillStyle = g
      c.beginPath()
      c.moveTo(x - w, 506)
      c.quadraticCurveTo(x + dx * 0.2 - w, 500 - h * 0.74, x + dx, top)
      c.quadraticCurveTo(x + dx * 0.3 + w, 500 - h * 0.8, x + w, 506)
      c.fill()
      if (i % 8 === 0) {
        for (let j = 0; j < 8; j++)
          ellipse(
            x + dx - j * dx * 0.019,
            top + j * 4,
            3,
            10,
            (j % 2 ? 0.46 : -0.46) + dx * 0.002,
            '#fff1c9',
          )
      }
    }
    if (type)
      for (let i = 0; i < 8; i++) {
        const x = (r() - 0.5) * 380,
          y = 55 + r() * 189
        c.beginPath()
        c.moveTo(x * 0.72, 500)
        c.lineTo(x, y)
        c.strokeStyle = '#77a133'
        c.lineWidth = 4
        c.stroke()
        const k = 8 + 10 * r()
        for (let j = 0; j < 6; j++) {
          const a = (tau * j) / 6
          ellipse(x + cos(a) * k, y + sin(a) * k, k, k * 0.62, a, i % 3 ? '#fffde7' : '#ffd34e')
        }
        ellipse(x, y, k * 0.63, k * 0.63, 0, '#ff9828')
      }
    c.restore()
  }
  return sheet
}

// The cut ends stay together while the tips spread and droop.
export function grassBite() {
  const points = []
  for (let i = -2; i <= 2; i++) {
    const length = 0.72 + 0.135 * Math.cos(i * 2.4)
    function edge(t, sign) {
      const w = 0.027 * sign * (1 - t * t)
      return [
        length * t,
        (0.26 + i * 0.125) * t - 0.47 * t * t + w,
        i * 0.089 * t + w * 0.55,
        0.69 + 0.43 * t,
        sign,
      ]
    }
    for (let j = 0; j < 5; j++) {
      const a = j / 5,
        b = a + 0.2
      points.push(
        ...edge(a, -1),
        ...edge(a, 1),
        ...edge(b, -1),
        ...edge(b, -1),
        ...edge(a, 1),
        ...edge(b, 1),
      )
    }
  }
  return new Float32Array(points)
}

// One curved stem, five pairs of leaves and a terminal leaf. Each side of
// the midrib has its own slope and brightness. X runs from base to tip.
export function leafSpray() {
  const points = []
  function stem(t, offset = 0) {
    return [0.61 * t, 0.12 * t - 0.2 * t * t, offset, 0.44, 0]
  }
  for (let i = 0; i < 6; i++) {
    const t = i / 6,
      u = t + 1 / 6
    const a = stem(t, -0.006),
      b = stem(t, 0.006),
      c = stem(u, -0.005),
      d = stem(u, 0.005)
    points.push(...a, ...b, ...c, ...c, ...b, ...d)
  }
  for (let i = 0; i <= 10; i++) {
    const side = i % 2 === 0 ? 1 : -1
    const base = stem(Math.min(0.18 + i * 0.083, 1))
    const angle = i === 10 ? 0 : side * (1.31 - 0.046 * i)
    const L = 0.255 - 0.006 * i
    function blade(t, w, light) {
      const x = t * L,
        z = w * 0.23 * L
      return [
        base[0] + x * Math.cos(angle) - z * Math.sin(angle),
        base[1] + 0.078 * Math.sin(2.98 * t) + 0.029 * w * w + t * (0.057 * Math.sin(i * 2.4) - 0.048),
        base[2] + x * Math.sin(angle) + z * Math.cos(angle),
        light,
        w,
      ]
    }
    const a = blade(0, 0, 0.52),
      ridge = blade(0.47, 0, 1.07),
      tip = blade(1, 0, 1.31)
    for (const sign of [-1, 1]) {
      const edge = blade(0.44, sign, 0.88 + sign * 0.15)
      points.push(...a, ...edge, ...ridge, ...ridge, ...edge, ...tip)
    }
  }
  return new Float32Array(points)
}
