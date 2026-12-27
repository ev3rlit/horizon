// The paths in datum.json are independently authored, in millimetres, V upwards.
// Print the vector drawing to stdout. Do not obtain any curves from the engine.
import { readFileSync } from 'node:fs'
const d = JSON.parse(readFileSync(new URL('./datum.json', import.meta.url), 'utf8'))
const { masks, vehicle: v, anchors: a } = d
const ink = '#0e3037',
  teal = '#14655e',
  pale = '#e2efea',
  warm = '#ae4e2d',
  grey = '#476369'
const sheet = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1760 1190" width="1760" height="1190">
<title>Everlight / Rally 07 · orthographic body reference, millimetres</title>
<desc>Body mask in green. Wheels, glass, trim and construction marks are guides only. Front of car at left in the longitudinal views.</desc>
<defs><pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M0 48V0H48" fill="none" stroke="#d8e5e2" stroke-width="1"/></pattern></defs>
<rect width="1760" height="1190" fill="#f7f9f6"/>
<rect y="118" width="1760" height="978" fill="url(#grid)"/>
<rect width="1760" height="118" fill="${ink}"/>
<g font-family="Helvetica Neue,Arial,sans-serif" fill="${ink}">`,
]
const push = (s) => sheet.push(s)
function label(x, y, t, size = 19, color = ink, align = 'start', weight = 500) {
  push(
    `<text x="${x}" y="${y}" text-anchor="${align}" fill="${color}" font-size="${size}" font-weight="${weight}">${t}</text>`,
  )
}
function path(data, fill = 'none', stroke = grey, width = 5, dash = '') {
  push(
    `<path d="${data}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"${dash ? ' stroke-dasharray="' + dash + '"' : ''}/>`,
  )
}
function circle(x, y, r, fill = 'none', stroke = grey, width = 6) {
  push(
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`,
  )
}
function hdim(x1, x2, y, t) {
  const mid = (x1 + x2) / 2
  path(`M${x1} ${y - 8}v16m0 -8H${mid - 40}M${x2} ${y - 8}v16m0 -8H${mid + 40}`, 'none', warm, 1.6)
  label(mid, y + 6, t, 19, warm, 'middle', 650)
}
function start(x, y, key) {
  push(`<g transform="translate(${x} ${y}) scale(.24 -.24)">`)
  path(masks[key], pale, teal, 10)
}
function end() {
  push('</g>')
}
const x = 585,
  right = 1400
label(68, 74, 'Rally 07', 52, '#fbf6e9', 'start', 700)
label(327, 71, 'Body reference   /   02', 28, '#b7d7ce')
label(1686, 70, 'EVERLIGHT     /     MODELING     V3', 21, '#dceddf', 'end', 650)
path('M1100 146 V1071 M64 571 H1696', 'none', '#bccfca', 1.5)
label(68, 165, '01    SIDE', 21, teal, 'start', 700)
label(1165, 165, '02    FRONT', 21, teal, 'start', 700)
label(68, 615, '03    PLAN', 21, teal, 'start', 700)
label(1165, 615, '04    REAR', 21, teal, 'start', 700)
start(x, 520, 'side')
path(
  'M-780 883 L-238 1320 Q-172 1345 425 1328 L508 884Z M590 887 L522 1326 Q916 1319 1070 1262 L1572 912Z',
  '#f7f9f6',
)
path(
  'M-1590 766 Q-1150 864 -695 854 L1644 861 M-727 854 L-687 292 Q-688 260 -651 260 L579 260 L619 848 M-1785 670 L-1643 673 M1688 684 L1940 646 M356 815 L518 815',
)
circle(-21, 583, 185, '#fbf9ee', '#a89167')
path('M-80 683 H42 L-35 478', 'none', ink, 34)
for (const u of [-v.wheelbase / 2, v.wheelbase / 2]) {
  circle(u, 326, v.tireRadius, '#dce3e1', ink, 9)
  circle(u, 326, v.rimDiameter / 2, '#f7f9f6')
  for (let k = 0; k < v.spokes; k++) {
    const t = (k * 2 * Math.PI) / v.spokes
    path(`M${u} 326 l${180 * Math.sin(t)} ${180 * Math.cos(t)}`, 'none', '#91a5a5', 26)
  }
  circle(u, 326, 62, '#f7f9f6')
  path(`M${u} -52 V935 M${u - 408} 326h816`, 'none', warm, 4, '32 20')
  circle(u, 326, 13, warm, warm, 0)
}
path('M-2060 0H2060', 'none', grey, 4)
end()
hdim(x - 290.4, x + 290.4, 547, v.wheelbase)
path('M79 186 V520 M71 186 H87 M71 520 H87', 'none', warm, 1.4)
push('<g transform="translate(62 353) rotate(-90)">')
label(0, 0, v.height, 19, warm, 'middle', 650)
end()
start(x, 830, 'plan')
path('M-1980 0H1980 M1210 -1020V1020 M-1210 -1020V1020', 'none', warm, 4, '32 20')
path('M-838 -737 L-235 -611 L1032 -595 L1581 -708 L1581 708 L1032 595 L-235 611 L-838 737Z', '#f7f9f6')
path('M-232 -611 L1032 -595 L1032 595 L-232 611Z', '#fdf6df')
for (const sign of [-1, 1]) {
  push(`<g transform="scale(1 ${sign})">`)
  path('M-1824 584 Q-1320 572 -838 719 M-1820 702 Q-1370 872 -716 814 L746 814 Q1350 888 1830 726')
  path('M-1948 22 H-852 V79 H-1948Z', '#fbf5de', '#958965', 3)
  const [mx, , mz] = a.mirrorLeft
  path(`M${-mz - 47} 843 L${-mz} ${-mx}`, 'none', grey, 12)
  circle(-mz, -mx, 44, '#f7f9f6')
  end()
}
end()
hdim(x - v.length * 0.12, x + v.length * 0.12, 1080, v.length)
for (const [key, y] of [
  ['front', 520],
  ['rear', 1023],
]) {
  start(right, y, key)
  for (const s of [-1, 1]) {
    push(`<g transform="scale(${s} 1)">`)
    path('M668 160V20 Q770 -8 872 20 V253', 'none', grey, 6)
    if (key === 'front') {
      circle(-a.lampLeft[0], a.lampLeft[1], 137, '#faf9ee', ink, 12)
      circle(-a.lampLeft[0], a.lampLeft[1], 113)
      circle(-a.fogLeft[0], a.fogLeft[1], 58, '#e4ab54')
    } else path('M433 575 L806 568 L811 700 H443Z', '#d79177')
    end()
  }
  path('M-705 906 L-607 1290 Q0 1359 607 1290 L705 906 Q0 875 -705 906Z', '#f7f9f6')
  path('M-778 817Q0 854 778 817 M-776 316 H776')
  if (key === 'front') {
    path('M-415 467 H415 L435 690 H-435Z', '#b3c8c3')
    for (let y = 495; y < 690; y += 31) path(`M-409 ${y}H409`)
  } else path('M-706 812L-663 438H663L706 812 M-231 638H231V492H-231Z')
  path('M0 52V1430', 'none', warm, 4, '32 20')
  end()
}
hdim(right - v.track * 0.12, right + v.track * 0.12, 547, v.track)
hdim(right - v.width * 0.12, right + v.width * 0.12, 1061, v.width)
label(64, 1153, 'BODY MASK', 18, teal, 'start', 700)
label(226, 1153, 'Teal perimeter only   /   Wheels, glazing and trim are guides.', 19, grey)
label(1696, 1153, 'ALL DIMENSIONS IN mm     •     DATUM  01', 18, grey, 'end')
push('</g></svg>')
console.log(sheet.join('\n'))
