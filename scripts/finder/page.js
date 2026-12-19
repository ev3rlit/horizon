const $ = (id) => document.getElementById(id)
const { views, worlds, photos, groups, notices, version } = JSON.parse($('catalog').textContent)
$('catalog').remove()
for (const view of views) {
  view.feature = descriptor(view.lab)
  delete view.lab
}
const types = { all: '전체 시점', vista: '전망', walk: '눈높이', flight: '설산 횡단' }
const label = (t) => String(t).padStart(2, '0')
const note = (id, text) => ($(id).textContent = text)
let active = null,
  current,
  sample,
  results,
  ordered,
  first = 0,
  localURL,
  loading = 0
const sourceId = (scene) => 'Everlight-' + (active?.serial || 'photo') + '-' + scene.key + '.json'
const sceneName = (scene) => scene.region + '  /  ' + scene.label
const kind = (t) => types[t]
function link(url, title) {
  const a = document.createElement('a')
  a.target = '_blank'
  a.href = url
  a.rel = 'noreferrer'
  a.textContent = title
  return a
}

function show(index) {
  const hit = results[index]
  current = views[hit.index]
  const { label, region, type, pose, frame, image } = current
  $('view').src = image
  $('view').alt = sceneName(current)
  note('location', region)
  note('scene', label)
  note(
    'lens',
    kind(type) +
      '  ·  ' +
      frame +
      ' F  ·  수직 화각 ' +
      +pose.fov.toFixed(2) +
      '°  ·  Y ' +
      pose.eye[1].toFixed(1) +
      ' m',
  )
  Array.from($('hits').children).forEach((button, n) =>
    button.setAttribute('aria-pressed', String(n === index)),
  )
  note(
    'rank',
    '비교 거리 ' +
      hit.distance.toFixed(3) +
      '　/　명암 ' +
      hit.shape.toFixed(3) +
      '　색 ' +
      hit.colour.toFixed(3),
  )
}
function compareViews() {
  if (!sample) return
  const blend = Number($('blend').value) / 100
  const type = $('type').value
  const order = rank(sample, views, blend).filter(
    (hit) => type === 'all' || views[hit.index].type === type,
  )
  note('weight', $('blend').value + '%')
  const suggestions = distinct(order, views, 5)
  ordered = [...suggestions, ...order.filter((row) => !suggestions.includes(row))]
  browse(0)
}
function browse(start) {
  first = start
  results = ordered.slice(first, first + 5)
  note('found', first + 1 + '–' + (first + results.length) + ' / ' + ordered.length)
  $('back').disabled = first === 0
  $('next').disabled = first + 5 >= ordered.length
  $('hits').replaceChildren()
  for (const [i, hit] of results.entries()) {
    const view = views[hit.index]
    const button = document.createElement('button')
    const name = document.createElement('span'),
      text = document.createElement('small')
    const rankLabel = document.createElement('b')
    rankLabel.textContent = label(first + i + 1)
    name.textContent = view.label
    text.textContent = view.region
    const img = new Image()
    img.src = view.image
    img.alt = ''
    button.title = sceneName(view) + '  ·  비교 거리 ' + hit.distance.toFixed(3)
    button.dataset.key = view.key
    button.append(img, rankLabel, name, text)
    button.onclick = () => show(i)
    $('hits').append(button)
  }
  $('hits').scrollLeft = 0
  show(0)
}
function samplePhoto() {
  const image = $('ref')
  if (!image.naturalWidth) return
  const offset = Number($('offset').value) / 100
  const shift = 100 * offset + '%'
  image.style.objectPosition = shift + ' ' + shift
  const w = image.naturalWidth,
    h = image.naturalHeight
  const rect = windowRect(w, h, offset)
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(rect.w, 1920)
  canvas.height = Math.min(rect.h, 800)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height)
  sample = descriptor(signature(context.getImageData(0, 0, canvas.width, canvas.height)))
  compareViews()
}
function photoGrid(group) {
  const set = photos.filter((p) => p.serial.startsWith(group.key + '-'))
  $('group').value = group.key
  note('observe', group.observation)
  note('method', group.method)
  const buttons = set.map((photo, n) => {
    const button = document.createElement('button')
    button.dataset.id = photo.serial
    button.title = photo.serial.toUpperCase() + ' · ' + photo.title
    button.setAttribute('aria-label', button.title)
    const img = new Image()
    img.src = photo.image
    img.alt = ''
    const num = document.createElement('span')
    num.textContent = label(n + 1)
    button.append(img, num)
    button.onclick = () => void choose(photo)
    return button
  })
  $('thumbs').replaceChildren(...buttons)
  $('thumbs').scrollLeft = 0
}
async function choose(item, file = null) {
  const id = ++loading
  $('warning').hidden = true
  const image = new Image()
  let temp
  try {
    if (file) {
      if (file.size > 24 * 1024 * 1024) throw new Error('사진 크기는 24 MiB 이하여야 합니다.')
      const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
      const has = (...values) => values.every((value, i) => value === b[i])
      const mime = has(255, 216, 255)
        ? 'image/jpeg'
        : has(137, 80, 78, 71, 13, 10, 26, 10)
          ? 'image/png'
          : has(82, 73, 70, 70) && String.fromCharCode(...b.slice(8)) === 'WEBP'
            ? 'image/webp'
            : null
      if (!mime) throw new Error('JPEG, PNG, WebP 형식의 사진을 선택하세요.')
      temp = URL.createObjectURL(file.slice(0, file.size, mime))
    }
    image.src = item?.image ?? temp
    await image.decode()
    if (id !== loading) return
    const w = image.naturalWidth,
      h = image.naturalHeight
    if (w * h > 64 * 1024 * 1024 || w < columns || h < rows)
      throw new Error('24×10 이상, 6천7백만 화소 이하인 사진을 선택하세요.')
    if (file) {
      // Snapshot animated PNG/WebP once so visible and measured frames
      // agree. Composite transparent areas against the viewport background.
      const c = document.createElement('canvas')
      const k = Math.min(1, 3840 / Math.max(w, h))
      c.width = Math.round(w * k)
      c.height = Math.round(h * k)
      windowRect(c.width, c.height)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#101415'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(image, 0, 0, c.width, c.height)
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
      if (id !== loading) return
      if (!blob) throw new Error('사진 변환에 실패했습니다.')
      URL.revokeObjectURL(temp)
      temp = URL.createObjectURL(blob)
      image.src = temp
      await image.decode()
      if (id !== loading) return
    }
    if (localURL) URL.revokeObjectURL(localURL)
    localURL = temp
    temp = undefined
    active = item
    image.id = 'ref'
    image.alt = item?.title || '내 사진'
    $('ref').replaceWith(image)
    const vertical = w / h <= 2.4
    $('offset').value = '50'
    $('offset').disabled = w * 10 === h * 24
    note('axis', vertical ? '위' : '왼쪽')
    note('far', vertical ? '아래' : '오른쪽')
    if ($('offset').disabled) {
      note('axis', '전체 구도')
      note('far', '2.4 ∶ 1')
    }
    note('photoId', item?.serial.toUpperCase() || 'LOCAL')
    const group = item && groups.find((g) => item.serial.startsWith(g.key + '-'))
    if (group && $('group').value !== group.key) photoGrid(group)
    note('theme', group?.title || '내 사진')
    $('credit').title = item ? item.title + ' · ' + item.author + ' · ' + item.license : ''
    if (item) {
      $('credit').replaceChildren(
        link(item.file, item.author),
        '  ·  ',
        link(item.licenseURL, item.license),
      )
    } else {
      note('credit', w + ' × ' + h + ' px  ·  월드에 사진을 저장하지 않습니다.')
      note('observe', '사진에서 가장 밝은 곳을 보세요. 트인 하늘인가요, 빛을 받는 바위인가요?')
      note('method', '색 비중을 바꾸며 전경과 원경의 밝기 차이를 비교해 보세요.')
    }
    if (group) {
      note('observe', group.observation)
      note('method', group.method)
    }
    for (const button of $('thumbs').children)
      button.setAttribute('aria-pressed', String(button.dataset.id === item?.serial))
    samplePhoto()
  } catch (error) {
    if (id !== loading) return
    note(
      'warning',
      (error.name === 'EncodingError' ? '사진을 읽을 수 없습니다.' : error.message) +
        ' 이전 선택을 유지합니다.',
    )
    $('warning').hidden = false
  } finally {
    if (temp) URL.revokeObjectURL(temp)
  }
}

function large(split) {
  if (!current) return
  $('source').hidden = split
  $('wipe').hidden = !split
  note('largeTitle', split ? sceneName(current) : $('theme').textContent)
  if (split) {
    const [a, b] = $('wipe').querySelectorAll('img')
    a.src = current.image
    b.src = $('ref').src
    b.style.objectPosition = $('ref').style.objectPosition
    const slider = $('wipe').querySelector('input')
    const change = () => $('wipe').style.setProperty('--position', slider.value + '%')
    slider.oninput = change
    slider.value = 50
    change()
    note(
      'hint',
      '경계선을 드래그하거나 방향키로 움직이세요.   ·   ' +
        (active ? active.author + '   /   ' + active.license : '내 사진'),
    )
  } else {
    $('source').firstElementChild.src = $('ref').src
    note(
      'hint',
      active
        ? active.title + '   /   ' + active.author + '   /   ' + active.license
        : '내 사진 · 기기 안에서만 처리합니다.',
    )
  }
  $('large').showModal()
  if (split) $('wipe').querySelector('input').focus()
}

function saveView() {
  if (!current) return
  const world = addView(worlds[current.world], current, active?.serial)
  const link = document.createElement('a')
  link.download = sourceId(current)
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(world, null, 2) + '\n'], { type: 'application/json' }),
  )
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
$('run').onclick = () => {
  if (!current) return
  const name = sourceId(current)
  note('file', name)
  const args = ' -- --open=./' + name + ' --bookmark=finder --gate'
  note('studio', 'npm start' + args)
  note('player', 'npm run player' + args)
  note(
    'directions',
    '이미 실행 중인 Studio에서는 파일을 연 뒤 카메라 목록의 첫 북마크를 고르세요. ' +
      (active
        ? '참고 사진에서 ' + active.serial.toUpperCase() + '을 볼 수 있습니다.'
        : '직접 연 사진은 월드에 담기지 않습니다.'),
  )
  $('launcher').showModal()
}
$('save').onclick = $('again').onclick = saveView
$('photo').onclick = () => large(false)
$('reveal').onclick = () => large(true)
$('large').onclose = () => {
  for (const img of $('large').querySelectorAll('img')) img.removeAttribute('src')
}
$('about').onclick = $('why').onclick = () => $('help').showModal()
$('group').onchange = () => {
  const next = groups.find((g) => g.key === $('group').value)
  photoGrid(next)
  void choose(photos.find((p) => p.serial.startsWith(next.key + '-')))
}
$('back').onclick = () => browse(Math.max(0, first - 5))
$('next').onclick = () => {
  if (first + 5 < ordered.length) browse(first + 5)
}
$('blend').oninput = compareViews
$('offset').oninput = samplePhoto
$('type').onchange = compareViews
$('import').onclick = () => $('local').click()
$('local').onchange = () => {
  const file = $('local').files[0]
  if (file) void choose(null, file)
  $('local').value = ''
}
note('notices', notices)
note('count', photos.length + '장')
note('version', 'Everlight Engine  /  ' + version)
for (const [t, name] of Object.entries(types)) {
  if (t === 'all' || views.some((v) => v.type === t)) $('type').add(new Option(name, t))
}
for (const group of groups) $('group').add(new Option(group.title, group.key))
photoGrid(groups[0])
await choose(photos[0])
