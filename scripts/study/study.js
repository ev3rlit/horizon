// The offline document embeds only verified assets. No server or module imports.
;(() => {
  const byId = (id) => document.getElementById(id)
  const { entries, version, notices, size, backend } = JSON.parse(byId('content').textContent)
  const write = (id, text) => {
    byId(id).textContent = text
  }
  const number = (i) => String(i).padStart(2, '0')
  const credit = (ref) => ref.title + ' · ' + ref.author
  let active
  write('device', [size, backend, '24 fps 시간축'].join('   ·   '))
  write('release', 'v' + version)
  write('notice', notices)
  write('keys', '1–' + entries.length + ' 주제 선택  ·  A / D / B 비교 방식  ·  Z 세부')

  function setLink(a, text, url) {
    a.href = url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = text
    return a
  }
  function setImage(id, src, description) {
    byId(id).src = src
    byId(id).alt = description
  }
  const nav = document.querySelector('nav')
  nav.style.setProperty('--chapters', entries.length)
  const buttons = entries.map((entry, i) => {
    const button = document.createElement('button')
    const thumb = document.createElement('img')
    thumb.src = entry.pair[1]
    thumb.alt = ''
    const span = document.createElement('span')
    const index = document.createElement('small')
    index.textContent = number(i + 1)
    span.append(index, entry.name)
    button.append(thumb, span)
    button.addEventListener('click', () => {
      choose(i)
      if (byId('stage').getBoundingClientRect().top < 0)
        document.querySelector('.heading').scrollIntoView()
    })
    nav.append(button)
    const p = document.createElement('p')
    const { ref } = entry
    p.append(
      ref.serial.toUpperCase() + ' · ',
      setLink(document.createElement('a'), credit(ref), ref.file),
      ' · ',
      setLink(document.createElement('a'), ref.license, ref.licenseURL),
    )
    byId('authors').append(p)
    return button
  })
  function command(side) {
    const file = 'Everlight-' + active.id + '-' + side + '.json'
    const camera = active.bookmark ? '--bookmark=' + active.bookmark : '--frame=' + active.frame
    write('command', 'npm run player -- --open=./' + file + ' ' + camera + ' --gate')
    return file
  }
  const stage = byId('stage')
  const detail = byId('detail')
  function crop(point) {
    const shift = (value) => Math.min(3, Math.max(0, 4 * value - 0.5))
    const [x, y] = point ?? [0, 0]
    const transform = point
      ? 'translate(' + -100 * shift(x) + '%, ' + -100 * shift(y) + '%) scale(4)'
      : 'none'
    stage.style.setProperty('--view', transform)
    detail.setAttribute('aria-pressed', String(!!point))
    detail.textContent = point ? '전체 구도' : '세부 4×'
  }
  detail.onclick = () => crop(detail.getAttribute('aria-pressed') === 'true' ? null : active.focus)
  stage.ondblclick = (event) => {
    const bounds = stage.getBoundingClientRect()
    crop(
      detail.getAttribute('aria-pressed') === 'true'
        ? null
        : [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height],
    )
    split(50)
  }
  function choose(i) {
    active = entries[i]
    crop(null)
    const { ref, pair, documents } = active
    if (location.hash !== '#' + active.id) {
      try {
        history.replaceState(null, '', '#' + active.id)
      } catch {
        location.hash = active.id
      }
    }
    buttons.forEach((b, n) => b.setAttribute('aria-current', String(i === n)))
    write(
      'count',
      number(i + 1) + ' / ' + number(entries.length) + '  ·  ' + documents[1].name.toUpperCase(),
    )
    for (const id of ['title', 'caption', 'math', 'path']) write(id, active[id])
    write('key', active.property)
    write('off', active.left)
    write('on', active.right)
    write(
      'lens',
      (active.bookmark ? active.bookmark + ' · ' : '') +
        '#' +
        active.frame +
        '  ·  수직 ' +
        active.fov.toFixed(1) +
        '°',
    )
    setImage('after', pair[1], active.title + ' · B ' + active.right)
    setImage('before', pair[0], active.title + ' · A ' + active.left)
    write('serial', ref.serial.toUpperCase())
    setImage('photo', active.photo, ref.title)
    write('author', credit(ref))
    setLink(byId('license'), ref.license + ' ↗', ref.licenseURL)
    byId('original').href = ref.file
    command('b')
  }
  function jump() {
    const found = entries.findIndex((entry) => entry.id === location.hash.slice(1))
    choose(Math.max(0, found))
  }
  window.addEventListener('hashchange', jump)
  for (const [id, step] of [
    ['prev', -1],
    ['next', 1],
  ]) {
    byId(id).onclick = () => choose((entries.indexOf(active) + step + entries.length) % entries.length)
  }
  const reveal = byId('reveal')
  function split(cut) {
    reveal.value = String(cut)
    reveal.setAttribute('aria-valuetext', 'A ' + cut + '%, B ' + (100 - cut) + '%')
    byId('stage').style.setProperty('--cut', cut + '%')
    byId('a').hidden = cut < 8
    byId('b').hidden = cut > 92
    byId('seam').hidden = cut === 100 || cut === 0
    byId('only-a').setAttribute('aria-pressed', String(cut === 100))
    byId('only-b').setAttribute('aria-pressed', String(cut === 0))
    byId('split').setAttribute('aria-pressed', String(cut > 0 && cut < 100))
  }
  reveal.oninput = () => split(Number(reveal.value))
  const modes = { 'only-a': 100, split: 43, 'only-b': 0 }
  for (const [id, value] of Object.entries(modes)) byId(id).onclick = () => split(value)
  window.addEventListener('keydown', (event) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.isComposing ||
      document.querySelector('dialog[open]')
    )
      return
    const key = event.key.toLowerCase()
    if (/^[1-9]$/.test(key) && Number(key) <= entries.length) choose(Number(key) - 1)
    if (key === 'z') detail.click()
    if (['a', 'd', 'b'].includes(key)) split({ a: 100, d: 43, b: 0 }[key])
  })
  byId('zoom').onclick = () => {
    setImage('image', active.photo, active.ref.title)
    write('description', credit(active.ref) + ' · ' + active.ref.license + ' · Wikimedia Commons')
    byId('large').showModal()
  }
  byId('credits').onclick = () => byId('about').showModal()
  for (const [index, side] of ['a', 'b'].entries()) {
    byId('save-' + side).onclick = () => {
      const anchor = document.createElement('a')
      const json = JSON.stringify(active.documents[index], null, 2) + '\n'
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      anchor.href = url
      anchor.download = command(side)
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    }
  }
  jump()
  split(43)
})()
