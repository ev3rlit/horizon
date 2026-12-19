// A self-contained viewfinder log. User input is always text, never markup.
;(() => {
  const get = (id) => document.getElementById(id)
  const write = (id, text) => {
    get(id).textContent = text
  }
  const element = (type, content) => {
    const node = document.createElement(type)
    if (content !== undefined) node.textContent = content
    return node
  }
  const serial = (i) => String(i + 1).padStart(2, '0')
  const { entries, device, version, notices, photos, groups } = JSON.parse(get('content').textContent)
  get('content').remove()
  const release = 'v' + version
  write('release', release)
  write('authors', notices)
  write('source', device + ' · JPEG 미리보기 · 시간축 24 fps')
  const nav = document.querySelector('nav')
  const strip = get('strip')
  const pins = get('pins')
  const large = get('large'),
    notice = get('notice')
  const bindings = entries.map(() => new Map())
  const filename = (i) => 'Everlight-field-' + serial(i) + (bindings[i].size ? '-linked' : '') + '.json'
  const current = (button, yes) => button.setAttribute('aria-current', String(yes))
  let world = -1,
    view = -1,
    markerGroups = []
  const navButtons = entries.map((entry, i) => {
    const button = element('button')
    button.append(element('span', serial(i)), entry.name)
    button.addEventListener('click', () => select(i, 0))
    nav.append(button)
    return button
  })

  // Merge nearby markers only on the map. The field of view always starts
  // at the actual eye, and all entries remain individually selectable.
  function markers(shots) {
    const clusters = []
    for (const [i, { pose }] of shots.entries()) {
      const [x, , z] = pose.eye
      if (Math.max(Math.abs(x), Math.abs(z)) > 16000) continue
      const u = (x + 16000) / 32000,
        v = (z + 16000) / 32000
      let group = clusters.find((p) => Math.hypot(p.u - u, p.v - v) < 0.069)
      if (!group) {
        group = { u, v, members: [] }
        clusters.push(group)
      }
      group.members.push(i)
    }
    pins.replaceChildren()
    for (const c of clusters) {
      const button = element('button')
      const { u, v, members } = c
      button.style.left = 100 * Math.min(0.966, Math.max(0.034, u)) + '%'
      button.style.top = 100 * Math.min(0.966, Math.max(0.034, v)) + '%'
      if (members.length > 1) button.className = 'group'
      button.title = members.map((i) => serial(i) + ' ' + shots[i].label).join(' / ')
      button.setAttribute('aria-label', button.title)
      button.addEventListener('click', () => {
        const next = (members.indexOf(view) + 1) % members.length
        select(world, members[next])
      })
      c.button = button
      pins.append(button)
    }
    return clusters
  }
  function setWorld(index) {
    world = index
    const entry = entries[index]
    navButtons.forEach((button, i) => current(button, i === world))
    get('raster').src = entry.map
    markerGroups = markers(entry.shots)
    strip.replaceChildren()
    for (const [i, shot] of entry.shots.entries()) {
      const button = element('button')
      const image = element('img')
      image.src = shot.preview
      image.alt = ''
      button.title = serial(i) + ' · ' + shot.label
      button.setAttribute('aria-label', button.title)
      button.append(image, element('span', serial(i)))
      button.addEventListener('click', () => select(index, i))
      strip.append(button)
    }
  }
  function bearing({ eye: [x, y, z], target: [tx, ty, tz], fov }) {
    const dx = tx - x,
      dz = tz - z
    const degrees = 180 / Math.PI
    const a = Math.atan2(dx, -dz)
    const radius = Math.atan(2.4 * Math.tan((0.5 * fov) / degrees))
    // The wedge is a plan-view guide, not a visibility or coverage polygon.
    const u = 500 + x / 32,
      v = 500 + z / 32
    const point = (t) => [u + 240 * Math.sin(t), v - 240 * Math.cos(t)].join(' ')
    const inside = Math.max(Math.abs(x), Math.abs(z)) <= 16000
    const vertical = Math.hypot(dx, dz) < 1e-7
    get('field').style.display = inside ? '' : 'none'
    get('eye').setAttribute('cx', u)
    get('eye').setAttribute('cy', v)
    get('frustum').setAttribute(
      'd',
      vertical
        ? ''
        : ['M', u, v, 'L', point(a - radius), 'A 240 240 0 0 1', point(a + radius), 'Z'].join(' '),
    )
    const pitch = Math.atan2(ty - y, Math.hypot(dx, dz)) * degrees
    const compass = vertical ? '수직' : '방위 ' + (Math.round(a * degrees + 360) % 360) + '°'
    write('azimuth', inside ? compass + ' · 기울기 ' + pitch.toFixed(1) + '°' : '지도 밖')
    for (const { button, members } of markerGroups) {
      const active = members.includes(view)
      current(button, active)
      button.textContent = serial(active ? view : members[0])
    }
  }
  function select(i, j, update = true) {
    if (compare.open) compare.close()
    if (i !== world) setWorld(i)
    const { name, shots } = entries[i]
    view = j
    const item = shots[j]
    const { image, pose, frame, clearance, span } = item
    const tag = serial(i) + '-' + serial(j)
    const position = serial(j) + ' / ' + String(shots.length).padStart(2, '0')
    const description = name + ' · ' + item.label + ' · #' + frame
    write('series', 'VIEW ' + position + '  /  ' + item.id)
    write('title', item.label)
    write('label', description)
    for (const id of ['still', 'full']) {
      get(id).src = item.preview
      get(id).alt = description
    }
    write(
      'lens',
      [
        '#' + frame,
        '수직 화각 ' + Number(pose.fov.toFixed(1)) + '°',
        image.width + '×' + image.height,
      ].join(' · '),
    )
    write('position', pose.eye.map((x) => x.toFixed(2)).join(' / ') + ' m')
    const meters = (v) => (v == null ? '지도 밖' : v.toFixed(2) + ' m')
    write('height', meters(clearance))
    write('span', meters(span))
    updateLink()
    bearing(pose)
    Array.from(strip.children).forEach((button, k) => current(button, k === j))
    const a = strip.getBoundingClientRect(),
      b = strip.children[j].getBoundingClientRect()
    if (b.left < a.left || b.right > a.right)
      strip.scrollLeft += b.left - a.left + (b.width - a.width) / 2
    if (update && location.hash !== '#' + tag) location.hash = tag
  }
  function readHash() {
    const parts = /^#(\d+)-(\d+)$/.exec(location.hash)
    const i = Number(parts?.[1]) - 1,
      j = Number(parts?.[2]) - 1
    if (entries[i]?.shots[j]) {
      if (world !== i || view !== j) select(i, j, false)
    } else if (world !== 0 || view !== 0) select(0, 0, false)
  }
  function step(delta) {
    const count = entries[world].shots.length
    select(world, (view + delta + count) % count)
  }
  // Changes are held per world in memory. With no overrides the download
  // returns the original UTF-8 text, including all user formatting.
  const compare = get('compare')
  const original = () => entries[world].shots[view].reference
  const linked = () => bindings[world].get(view) ?? original()
  function exported(i) {
    if (!bindings[i].size) return entries[i].text
    const doc = JSON.parse(entries[i].text)
    for (const [index, value] of bindings[i]) doc.bookmarks[index].reference = value
    return JSON.stringify(doc) + '\n'
  }
  function updateLink() {
    const value = linked()
    write('reference', value ? value.toUpperCase() + ' · 비교 ↗' : '사진 고르기 ↗')
    const count = bindings[world].size
    write('save-label', count ? '연결본 저장 (' + count + ')' : '월드 JSON 저장')
    get('changes').hidden = !count
    write(
      'changes',
      '사진 연결 ' +
        count +
        '건 수정 · 월드 JSON을 저장해야 창을 닫은 후에도 변경을 유지할 수 있습니다.',
    )
    const id = entries[world].shots[view].id
    write('command', 'npm run player -- --open=./' + filename(world) + ' --bookmark=' + id + ' --gate')
  }
  let photo = 0
  const section = (p) => p.serial.split('-')[0]
  const category = get('category'),
    list = get('photo-number')
  for (const g of groups) category.add(new Option(g.title, g.key))
  function showPhoto(index) {
    photo = (index + photos.length) % photos.length
    const p = photos[photo]
    const group = groups.find((g) => g.key === section(p))
    category.value = group.key
    list.replaceChildren()
    photos.forEach((candidate, i) => {
      if (section(candidate) === group.key)
        list.add(new Option(candidate.serial.toUpperCase(), String(i)))
    })
    list.value = String(photo)
    get('photo').src = p.image
    get('photo').alt = p.title
    get('original').href = p.file
    get('license').href = p.licenseURL
    write('original', p.title)
    write('author', p.author)
    write('license', p.license)
    write('observation', group.observation)
    write('method', group.method)
    write('link-state', '현재 연결 · ' + (linked()?.toUpperCase() ?? '없음'))
    get('reset').disabled = !bindings[world].has(view)
    get('apply').disabled = linked() === p.serial
  }
  get('earlier').onclick = () => showPhoto(photo - 1)
  get('later').onclick = () => showPhoto(photo + 1)
  list.onchange = () => showPhoto(Number(list.value))
  category.onchange = () => showPhoto(photos.findIndex((p) => section(p) === category.value))
  get('reference').onclick = () => {
    const entry = entries[world]
    const shot = entry.shots[view]
    write('compare-title', '참고 사진 ' + photos.length + '장 · 렌더 비교')
    write('render-name', entry.name + ' · ' + shot.label + ' · #' + shot.frame)
    get('render').src = shot.preview
    get('render').alt = get('still').alt
    const index = photos.findIndex((p) => p.serial === linked())
    showPhoto(index >= 0 ? index : photo)
    compare.showModal()
  }
  function bind(id) {
    const marks = bindings[world]
    const previous = marks.get(view)
    if (id === original()) marks.delete(view)
    else marks.set(view, id)
    if (new Blob([exported(world)]).size > 1024 * 1024) {
      if (previous === undefined) marks.delete(view)
      else marks.set(view, previous)
      write('link-state', '월드 용량 제한 1 MiB를 초과하여 저장할 수 없습니다.')
      return
    }
    updateLink()
    compare.close()
  }
  get('apply').onclick = () => bind(photos[photo].serial)
  get('reset').onclick = () => bind(original())
  get('close-compare').onclick = () => compare.close()
  get('prev').onclick = () => step(-1)
  get('next').onclick = () => step(1)
  get('credits').onclick = () => notice.showModal()
  get('zoom').onclick = () => large.showModal()
  get('full').onclick = () => large.close()
  for (const panel of [large, notice]) panel.querySelector('button').onclick = () => panel.close()
  get('save').onclick = () => {
    const a = element('a')
    a.href = URL.createObjectURL(new Blob([exported(world)], { type: 'application/json' }))
    a.download = filename(world)
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  }
  addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || notice.open) return
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const delta = event.key === 'ArrowRight' ? 1 : -1
      if (compare.open) {
        if (event.target.tagName === 'SELECT') return
        showPhoto(photo + delta)
      } else step(delta)
      event.preventDefault()
    }
  })
  addEventListener('hashchange', readHash)
  readHash()
})()
