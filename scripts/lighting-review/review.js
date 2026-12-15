'use strict'
const q = (id) => document.getElementById(id)
const { records, modes, movie, width, height, samples } = window.series
const n = (value) => String(value).padStart(2, '0')
const labels = {
  scarp:
    '태양을 등진 면과 빛을 받은 사암의 틈을 비교해 보세요. 스캔을 켜면 측량 지형의 경사와 기반암 분포에 따라 절벽과 낙석이 배치됩니다.',
  bedding:
    '밝은 암벽 아래에 있는 돌의 접지 그림자와 그늘 안의 색을 살펴보세요. 하늘광과 지면 반사광을 따로 끌 수 있습니다.',
  ledge: '앞쪽 낙석부터 멀리 있는 절벽까지 같은 방향으로 이어지는 그림자를 살펴보세요.',
  alcove: '절벽의 뒷면과 잘린 밑면을 지표 안에 묻고, 바위의 기울기를 사면에 맞췄습니다.',
  screeField:
    '먼 산의 밝기와 전경 바위의 반사광을 함께 비교할 수 있습니다. 산맥의 고도와 카메라 위치는 두 버전에서 같습니다.',
  gravel:
    '바닥의 자갈 스캔 위에 크기와 모양이 다른 입체 자갈을 올렸습니다. 돌 아래의 그림자와 표면의 요철을 살펴보세요.',
  washFloor: '마른 물길 위로 솟은 암석과 능선의 윤곽을 비교해 보세요.',
  cracks: '바닥의 갈라진 판 위에 마른 점토의 미세한 표면 기울기와 거칠기를 섞었습니다.',
  range: '산줄기마다 햇빛을 가리는 범위와 반대편 사면에서 돌아오는 빛이 달라집니다.',
  sandSheet: '풍향을 따른 모래결과 작은 자갈이 섞이는 경계를 살펴보세요.',
  gate: '낮은 역광을 등진 사암과 모래의 반사광입니다. 같은 구도에서 태양을 반대편으로 옮겨 볼 수 있습니다.',
  apron: '좁은 돌밭에서 빛을 받는 면과 그늘에 남는 빛을 따로 확인할 수 있습니다.',
  ridge: '사구를 넘어 절벽에 닿는 사광과 골짜기의 밝기 차이를 비교해 보세요.',
  crest:
    '햇빛이 사구의 날을 비스듬하게 스치는 곳입니다. 표면이 완만하게 휘어지는 부분의 그림자 경계를 확인해 보세요.',
  grains: '표면에 가까운 모래 알갱이와 바람결을 산등성이의 큰 명암과 함께 살펴보세요.',
  clay: '소금 평원의 마른 점토와 뒤쪽의 사구가 같은 낮은 햇빛을 받습니다.',
}
let index = Math.max(
  0,
  records.findIndex((r) => r.key === location.hash.slice(1)),
)
let version = 0
let saved = 385
const places = [...new Set(records.map((r) => r.place))]
function button(text, onclick) {
  const b = document.createElement('button')
  b.textContent = text
  b.onclick = onclick
  return b
}
for (const p of places)
  q('places').append(button(p, () => choose(records.findIndex((r) => r.place === p))))
q('movie').hidden = !movie
function choose(i) {
  index = (i + records.length) % records.length
  const current = records[index]
  const local = records.filter((r) => r.place === current.place)
  q('location').textContent = current.place
  q('title').textContent = current.shot.label
  const take = movie?.takes?.[current.key]
  q('take').hidden = !take
  document.querySelector('summary').textContent = take ? '촬영 경로와 측정값' : '촬영 조건과 측정값'
  if (take) {
    q('segment').textContent = '이 장면 재생 · ' + take.duration + '초'
    q('segment').href = 'film.mp4#t=' + take.start + ',' + (take.start + take.duration)
    q('camera').href = take.file
  }
  document.title = current.shot.label + ' · ' + document.querySelector('.lab').textContent
  q('count').textContent = n(index + 1) + ' / ' + n(records.length)
  q('note').textContent = current.note ?? labels[current.shot.id]
  Array.from(q('places').children).forEach((b) =>
    b.setAttribute('aria-pressed', b.textContent === current.place),
  )
  const nav = q('places')
  const active = nav.querySelector('[aria-pressed=true]')
  if (nav.scrollWidth > nav.clientWidth) {
    nav.scrollLeft +=
      active.getBoundingClientRect().left -
      nav.getBoundingClientRect().left -
      (nav.clientWidth - active.offsetWidth) * 0.5
  }
  q('strip').replaceChildren()
  for (const row of local) {
    const b = button('', () => choose(records.indexOf(row)))
    const img = new Image()
    img.alt = ''
    img.src = 'images/' + row.key + '.jpg'
    const t = document.createElement('span')
    t.textContent = row.shot.label
    b.append(img, t)
    b.setAttribute('aria-current', row === current)
    b.title = t.textContent
    q('strip').append(b)
  }
  const selected = q('strip').querySelector('[aria-current=true]')
  q('strip').scrollLeft +=
    selected.getBoundingClientRect().left -
    q('strip').getBoundingClientRect().left -
    (q('strip').clientWidth - selected.offsetWidth) / 2
  for (const [name, initial] of [
    ['left', 'before'],
    ['right', 'live'],
  ]) {
    const sel = q(name)
    const keep = sel.value
    sel.replaceChildren()
    for (const [id, label] of Object.entries(modes))
      if (current.images[id]) sel.add(new Option(label, id))
    sel.value = current.images[keep] ? keep : initial
  }
  if (q('left').value === q('right').value)
    q('left').value = q('right').value === 'live' ? 'before' : 'live'
  if (location.hash.slice(1) !== current.key) location.replace('#' + current.key)
  refresh()
}
function split(value) {
  const x = Math.max(0, Math.min(1000, Math.round(value)))
  q('mix').value = x
  if (x > 0 && x < 1000) saved = x
  q('screen').style.setProperty('--cut', x / 10 + '%')
  q('split').hidden = x === 0 || x === 1000
  q('a').hidden = (x / 1000) * q('screen').clientWidth < 112
  q('b').hidden = (1 - x / 1000) * q('screen').clientWidth < 112
  q('onlyA').setAttribute('aria-pressed', x === 1000)
  q('onlyB').setAttribute('aria-pressed', x === 0)
  q('dual').setAttribute('aria-pressed', x > 0 && x < 1000)
  q('mix').setAttribute(
    'aria-valuetext',
    'A ' + Math.round(x / 10) + '%, B ' + (100 - Math.round(x / 10)) + '%',
  )
}
const rowOf = () => records[index]
async function refresh() {
  const token = ++version
  const row = rowOf()
  const l = q('left').value,
    r = q('right').value
  q('loading').textContent = '장면 불러오는 중'
  q('loading').hidden = false
  const url = (id) => 'images/' + row.images[id].file
  const load = async (id) => {
    const picture = new Image()
    picture.src = url(id)
    await picture.decode()
    return picture
  }
  try {
    const [a, b] = await Promise.all([load(l), load(r)])
    if (version !== token) return
    q('first').src = a.src
    q('second').src = b.src
    q('a').textContent = 'A   ·   ' + modes[l]
    q('b').textContent = 'B   ·   ' + modes[r]
    q('source').href = url(r)
    const shot = row.shot
    const traced = [l, r].includes('path')
    const env = row.images[r].environment ?? row.images.live.environment
    q('info').textContent = [
      width + ' × ' + height,
      '화각 ' + shot.fov + '°',
      'B 고도 ' + env.elevation + '°',
      traced
        ? (r === 'path' ? 'B ' : 'A ') + samples + ' spp · 확산 2회'
        : '방위각 ' + env.azimuth + '°',
    ].join('   ·   ')
    const facts = q('facts')
    facts.replaceChildren()
    const info = (text) => {
      const v = document.createElement('span')
      v.textContent = text
      facts.append(v)
    }
    for (const [title, id] of [
      ['A', l],
      ['B', r],
    ]) {
      const data = row.images[id]
      const sun = data.environment ?? row.images.live.environment
      info(
        title +
          '  ' +
          modes[id] +
          '  ·  방위각 ' +
          sun.azimuth +
          '°  ·  고도 ' +
          sun.elevation +
          '° · 노출 ' +
          (data.exposure ?? row.images.live.exposure),
      )
    }
    info('조명만 바꿨을 때 평균 RGB 차이 ' + row.lightDelta.mean.toFixed(2))
    const stats = row.images.live.stats
    info('실시간 삼각형 ' + stats.triangles.toLocaleString('ko-KR') + '개')
    info('그리기 호출 ' + stats.calls + '회')
    const tracedData = row.images.path
    if (tracedData) {
      info('실시간과 경로 추적의 평균 RGB 차이 ' + tracedData.delta.mean.toFixed(2))
      info('경로 추적 저장 ' + (tracedData.stats.totalMs / 1000).toFixed(1) + '초')
    }
    q('loading').hidden = true
    split(Number(q('mix').value))
  } catch {
    if (version === token)
      q('loading').textContent = '장면을 불러올 수 없습니다. images 폴더를 확인하세요.'
  }
}
for (const id of ['left', 'right']) q(id).onchange = refresh
q('swap').onclick = () => {
  const left = q('left').value
  q('left').value = q('right').value
  q('right').value = left
  refresh()
}
q('mix').oninput = (e) => split(e.target.valueAsNumber)
q('onlyA').onclick = () => split(1000)
q('onlyB').onclick = () => split(0)
q('dual').onclick = () => split(saved)
q('prev').onclick = () => choose(index - 1)
q('next').onclick = () => choose(index + 1)
function closeViewer() {
  if (document.fullscreenElement) document.exitFullscreen()
  q('stage').classList.remove('expanded')
}
q('full').onclick = async () => {
  try {
    await q('stage').requestFullscreen()
  } catch {
    q('stage').classList.add('expanded')
  }
}
q('escape').onclick = closeViewer
window.addEventListener('resize', () => split(Number(q('mix').value)))
window.addEventListener('hashchange', () => {
  const i = records.findIndex((r) => r.key === location.hash.slice(1))
  if (i >= 0 && i !== index) choose(i)
})
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeViewer()
  if (e.metaKey || e.altKey || e.ctrlKey || e.target.matches('select,input')) return
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    choose(index + (e.key === 'ArrowRight' ? 1 : -1))
  }
})
choose(index)
