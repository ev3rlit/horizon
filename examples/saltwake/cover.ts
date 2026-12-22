import { fade, halo, local, mark, oval, vessel, type Brush } from './etching'

const night = '#051528',
  gold = '#efb058'
function stars(c: Brush) {
  let value = 732
  const random = () => (value = (Math.imul(1664525, value) + 1013904223) >>> 0) / 4294967296
  c.fillStyle = fade(c, 0, 780, [
    '#030e21',
    '#092e48',
    '#12747c',
    '#b9e1ae',
    '#126076',
    '#05213a',
    '#031324',
  ])
  c.fillRect(-1800, -400, 4800, 1850)
  for (let i = 0; i < 530; i++) {
    const x = random() * 1900 - 220,
      y = random() * 445
    c.fillStyle = ['#fff2ba99', '#a4fae9b5', '#74ccc385'][i % 3]
    const r = random() * 1.4 + 0.3
    c.fillRect(x, y, r, r)
    if (i % 16 === 1)
      local(
        c,
        { x, y },
        () => mark(c, 'M0 -8L1 -1L6 0L1 1L0 8L-1 1L-6 0L-1 -1Z', '#fbf5cbb2'),
        0.38 + random() * 0.6,
      )
  }
  halo(c, { x: 1076, y: 257 }, 437, '#97ffdcb3')
  for (const radius of [176, 180, 193]) oval(c, 1076, 255, radius, radius, '#0000', '#d7ffcd65')
  c.save()
  oval(c, 1076, 255, 160, 160, fade(c, 95, 414, ['#fff1c5', '#ffdd90', '#feb969']))
  c.clip()
  for (let i = 0; i < 100; i++) {
    const x = 905 + random() * 332,
      y = random() * 309 + 110
    c.fillStyle = i % 2 ? '#ffc07075' : '#ffe5a687'
    c.fillRect(x, y, random() * 150, random() * 3)
  }
  c.restore()
  // Cloud bands curl in long unbroken strokes, like the edge of a print.
  for (const [x, y, s] of [
    [670, 361, 1.2],
    [949, 324, 0.75],
    [1200, 281, 1.6],
    [1190, 338, 1],
    [570, 407, 0.7],
    [-5, 280, 1.5],
    [270, 232, 0.7],
  ]) {
    local(
      c,
      { x, y },
      () => {
        mark(
          c,
          'M-218 2Q-139 -2 -114 -11Q-83 -16 -80 -28Q-66 -52 -41 -42C-1 -98 29 -54 46 -41Q88 -47 104 -24L206 -22L132 -15Q91 -11 98 -2L249 5Q112 14 -218 2Z',
          '#8dcec3b5',
        )
        mark(
          c,
          'M-122 14Q-85 -5 -54 -14Q-41 -34 -13 -25Q36 -67 70 -13L178 -3L145 1L340 8Q113 21 -122 14Z',
          '#498d96',
        )
        mark(c, 'M-186 6L-19 1L75 2L33 6L120 13L-145 11Z', '#367580')
        mark(
          c,
          'M-114 -10Q-71 -14 -75 -30Q-54 -53 -41 -42M-31 -52Q5 -79 28 -57M-168 -2L-79 -6M15 -34Q43 -42 59 -20M131 5H250',
          undefined,
          '#d4efc2c9',
          1.6,
        )
      },
      s,
    )
  }
  for (let i = 0; i < 3; i++) {
    c.beginPath()
    c.moveTo(-700, 521)
    for (let x = -700; x < 2150; x += 11) {
      const y =
        457 +
        16 * i -
        (58 * Math.max(0, Math.cos(x * 0.013 + i)) ** 4 + 76 * Math.abs(Math.sin(x * 0.005 - 1))) *
          (0.35 + random() * 0.73)
      c.lineTo(x, y)
    }
    c.lineTo(2100, 565)
    c.lineTo(-700, 565)
    c.closePath()
    c.fillStyle = ['#4e9394', '#245f75', '#153b55'][i]
    c.fill()
  }
  c.fillStyle = fade(c, 478, 885, ['#4b9e9b', '#0a5063', '#062940', '#051324'])
  c.fillRect(-780, 478, 3400, 850)
  for (let i = 0; i < 1050; i++) {
    const x = random() * 1980 - 280,
      y = 480 + random() * 360
    c.fillStyle =
      Math.abs(x - 1076) < (y - 400) * random() ? '#ffecab78' : i % 2 ? '#bee4c157' : '#001b397c'
    c.fillRect(x, y, random() * 58, random() * 1.7 + 0.5)
  }
}
function spire(c: Brush) {
  // Carved hexagonal sea stacks, keeper's cottage and stairway.
  mark(
    c,
    'M-247 252L-197 161L-158 154L-123 91L-95 82L-77 48L-35 37L76 35L97 58L114 69L134 121L182 138L222 186L247 263Z',
    night,
  )
  for (const [x, y, w] of [
    [-169, 168, 29],
    [-123, 116, 38],
    [-87, 82, 39],
    [-47, 76, 27],
    [-9, 64, 33],
    [37, 69, 24],
    [79, 70, 36],
    [114, 128, 30],
    [147, 153, 38],
    [184, 193, 25],
  ]) {
    local(c, { x, y }, () => {
      c.scale(w / 28, 1)
      mark(c, 'M-25 4L0 -12L20 -1L28 72L34 164H-38Z', '#071f36')
      mark(c, 'M-25 4L0 -12L-9 21L-21 158L-38 154Z', '#1b5063')
      mark(c, 'M-25 4L0 -12L20 -1L-8 7Z', '#42767b')
      mark(
        c,
        'M-24 17L-29 87M-15 12L-24 137M4 13L7 53M15 28L19 75M-20 96L-22 132',
        undefined,
        '#47818788',
        1.8,
      )
    })
  }
  mark(c, 'M-190 175L-142 139L-89 132L-119 111L-59 96L-92 78L-24 53', undefined, '#c09667', 4)
  mark(c, 'M-194 185L-144 146L-80 135M-118 118L-53 101M-93 83L-18 56', undefined, '#594047', 3)
  mark(c, 'M-120 76L-115 43L-95 20L-54 34L-46 74Z', '#daad78', night, 4)
  mark(c, 'M-122 47L-99 14L-44 24L-39 46L-95 37L-107 49Z', '#9d4141', night, 4)
  mark(c, 'M-92 38L-44 45V74L-91 81Z', '#4c3940')
  for (const x of [-110, -83, -65]) {
    c.fillStyle = '#ffe59c'
    c.fillRect(x, 52, 8, 12)
  }
  mark(c, 'M-76 42L-62 27L-46 26L-26 -188H26L47 26L64 27L77 42L74 56Q0 80 -77 54Z', '#102b43', night, 5)
  mark(
    c,
    'M-48 30L-26 -194H26L49 30Q2 46 -48 30Z',
    fade(c, -180, 66, ['#ffe0a1', '#e1915c', '#ffcf73']),
    night,
    4,
  )
  for (const [i, y] of [-160, -71, 13].entries())
    local(
      c,
      { x: 0, y },
      () => {
        mark(c, 'M-31 -21Q-11 0 31 -8L34 24Q-15 34 -35 13Z', '#bd4339')
        mark(c, 'M-31 -18Q-27 -7 -11 -6M-31 9L-18 15', undefined, '#ff9963', 3)
      },
      1 + i * 0.17,
    )
  mark(c, 'M-1 -193H27L50 29Q36 36 -1 37L-15 34Z', '#2d263697')
  mark(c, 'M16 -181L29 28L47 25L25 -183Z', '#35263ec2')
  mark(c, 'M-25 -188L-44 29', undefined, '#ffe1a2', 4)
  for (const y of [-145, -77, -12]) {
    local(c, { x: -9, y }, () => {
      mark(c, 'M-8 13V-6Q0 -22 8 -6V13Z', night, '#ebb26c', 2)
      mark(c, 'M-2 8V-4Q2 -8 3 -4V8Z', '#ffd27b')
    })
  }
  mark(c, 'M-64 -222V-208L-33 -191Q-5 -184 34 -191L65 -207V-222Z', '#122536', night, 4)
  mark(c, 'M-47 -224V-282H47V-224Q0 -211 -47 -224Z', gold, night, 7)
  for (const x of [-40, -20, 0, 20, 40]) {
    c.fillStyle = '#252a37'
    c.fillRect(x - 2, -281, 5, 60)
  }
  mark(
    c,
    'M-63 -222L-63 -237L-49 -240M62 -222L62 -237L49 -240M-65 -220Q0 -206 66 -220',
    undefined,
    '#ffe592',
    3,
  )
  mark(
    c,
    'M-61 -285L-55 -295L-43 -296Q-34 -329 0 -342Q35 -329 43 -296L55 -294L62 -284L48 -278H-48Z',
    '#ae3530',
    night,
    5,
  )
  mark(c, 'M-43 -298Q-33 -329 0 -341Q-16 -328 -22 -296Z', '#fc8f51')
  mark(c, 'M0 -340L2 -384M-53 -290H52M-47 -282H42', undefined, '#173347', 4)
  mark(c, 'M3 -384Q43 -385 71 -371L38 -366L64 -355L1 -362Z', '#e7553d', night, 2)
  mark(c, 'M7 -380L39 -378L30 -373L8 -375Z', '#ffbf73')
}
function swell(c: Brush) {
  mark(
    c,
    'M-405 118Q-222 35 -126 71Q-59 90 -23 38Q34 -71 173 -22Q224 -4 219 63Q201 20 155 45Q121 66 177 102L430 140L440 271L-432 270Z',
    '#10354c',
  )
  mark(
    c,
    'M-351 113Q-188 51 -108 97C23 161 41 -6 142 5Q163 4 175 19Q68 -5 82 97Q108 148 226 152L6 212L-363 160Z',
    '#0b5260',
  )
  mark(
    c,
    'M-270 71Q-131 33 -79 59Q-15 32 4 3Q54 -53 142 -36Q204 -32 222 28Q190 6 153 25Q110 40 134 72Q79 41 147 4Q86 -8 64 20Q51 44 78 31C71 69 34 51 23 98L3 76L-16 111Q-20 73 -67 100Q-81 61 -126 82L-151 65Z',
    '#43a89b',
  )
  mark(
    c,
    'M-116 57Q-37 51 -7 10Q93 -88 201 -15Q225 3 219 29Q200 0 163 8L178 16Q126 19 123 53Q110 37 131 18Q80 21 83 42C70 34 73 11 112 1Q64 0 58 26L34 11Q45 52 12 51Q22 8 -23 65Q-46 44 -81 77Z',
    '#b6e2c3',
  )
  mark(c, 'M-14 12Q70 -69 167 -33Q138 -27 119 -34L111 -19Q84 -34 62 -17Q24 -21 31 -3L20 -8Z', '#fff3ce')
  mark(
    c,
    'M-225 100Q-112 77 -72 120Q20 170 66 85M-195 115Q-119 100 -80 137Q19 187 69 109M-78 150Q39 214 85 121M103 99Q132 136 201 133M-50 180Q42 227 121 150',
    undefined,
    '#5ea493',
    3,
  )
  for (let i = 0; i < 25; i++) {
    const x = 62 + Math.sin(17.2 * i) * 140,
      y = -14 - Math.cos(0.76 * i) * 54
    oval(c, x, y, 2 + (i % 3), 2 + (i % 3), '#daebc8')
  }
}
export function cover(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d')!
  let w = 1,
    h = 1,
    r = 1,
    x = 0,
    y = 0,
    portrait = false
  const backdrop = document.createElement('canvas')
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    portrait = w / h < 1
    const ratio = Math.min(2, devicePixelRatio)
    r = portrait ? Math.min(w / 740, h / 1180) : Math.min(w / 1330, h / 804)
    x = portrait ? w * 0.67 - r * 1050 : w * 0.73 - r * 1040
    y = portrait ? h * 0.02 : h * 0.54 - r * 427
    canvas.width = backdrop.width = Math.ceil(w * ratio)
    canvas.height = backdrop.height = Math.ceil(h * ratio)
    const back = backdrop.getContext('2d')!
    back.setTransform(r * ratio, 0, 0, r * ratio, x * ratio, y * ratio)
    stars(back)
    c.setTransform(r * ratio, 0, 0, r * ratio, x * ratio, y * ratio)
    c.lineJoin = c.lineCap = 'round'
  }
  const size = new ResizeObserver(resize)
  size.observe(canvas)
  resize()
  function draw(time: number) {
    if (!w || !h) return
    const t = still.matches ? 0 : time
    c.drawImage(backdrop, -x / r, -y / r, w / r, h / r)
    const island = { x: 1050, y: 499 }
    const lamp = { x: island.x, y: island.y - 253 }
    for (let i = 0; i < 22; i++) {
      const f = Math.cos(i + t * 0.43)
      local(
        c,
        {
          x: 765 + (i % 8) * 74 + Math.sin(i * 19) * 126 + ((t * 4) % 240),
          y: 138 + (i % 6) * 38 + Math.cos(3 * i) * 48 + f * 6,
        },
        () => {
          c.scale(1, 1 + Math.sin(4 * t + 0.8 * i) * 0.53)
          mark(c, 'M-15 -3Q-6 -6 0 1Q5 -8 14 -8Q4 -4 0 5Q-7 -1 -15 -3Z', '#092b40')
        },
        0.4 + (i % 7) * 0.08,
      )
    }
    for (let i = 0; i < 4; i++)
      vessel(c, { x: 554 + 84 * i + 36 * Math.cos(i + t * 0.19), y: 517 - 9 * i }, t + i, false)
    local(c, island, () => spire(c))
    local(
      c,
      lamp,
      () => {
        const glow = c.createLinearGradient(-1070, 0, 0, 0)
        glow.addColorStop(0, '#ffe4a200')
        glow.addColorStop(0.74, '#ffe4a268')
        glow.addColorStop(1, '#fff3bdcf')
        mark(c, 'M0 13L-1180 243V-172L0 -12Z', glow)
        halo(c, { x: 0, y: 0 }, 127, '#ffbf40cb')
        halo(c, { x: 0, y: 0 }, 57, '#ffec88f0')
        oval(c, 0, 0, 21, 23, '#fffce2')
        mark(c, 'M-131 0H158', undefined, '#fff8ba', 2)
      },
      1,
      0.14 + 0.23 * Math.sin(t * 0.56),
    )
    for (const [i, p] of [
      [0, 640],
      [1, 1200],
      [2, 850],
      [3, 1500],
    ]) {
      local(
        c,
        { x: p + Math.sin(t * 0.73 + i) * 9, y: 670 + Math.sin(t * 1.13 + i) * 6 + 28 * i },
        () => {
          if (i % 2) c.scale(-1, 1)
          swell(c)
        },
        0.8 + i * 0.15,
      )
    }
    const shade = c.createLinearGradient(-x / r, 0, (w - x) / r, 0)
    shade.addColorStop(0, '#031324ee')
    shade.addColorStop(0.31, '#041529c7')
    shade.addColorStop(0.66, '#04132a00')
    if (!portrait) {
      c.fillStyle = shade
      c.fillRect(-x / r, -y / r, w / r, h / r)
    }
    const edge = fade(c, portrait ? (h * 0.3 - y) / r : 580, (h - y) / r, [
      '#04132a00',
      '#04152aba',
      '#041426',
    ])
    c.fillStyle = edge
    c.fillRect(-x / r, -y / r, w / r, h / r)
  }
  return {
    draw,
    dispose: () => {
      size.disconnect()
      backdrop.width = backdrop.height = 1
    },
  }
}
