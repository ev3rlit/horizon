'use strict'
const el = (id) => document.getElementById(id)
const { photos, groups, date } = JSON.parse(el('records').textContent)
const node = (tag, text, cls) => {
  const e = document.createElement(tag)
  if (text) e.textContent = text
  if (cls) e.className = cls
  return e
}
const link = (title, href) => {
  const a = node('a', title)
  a.href = href
  a.rel = 'noopener noreferrer'
  a.target = '_blank'
  return a
}
const serial = (i) => String(i + 1).padStart(2, '0')
const category = (item) => groups.find((t) => item.serial.startsWith(t.key + '-'))
const selected = new Set()
let current = groups[0],
  filtered = [],
  position = 0,
  dual = false
const dialog = el('lightbox')
const nav = el('groups')
const cards = el('grid')
function choose(group) {
  current = group
  el('search').value = ''
  render()
  window.scrollTo(0, 0)
}
for (const [i, g] of groups.entries()) {
  const button = node('button')
  button.dataset.key = g.key
  button.append(node('span', serial(i)), node('span', g.title))
  button.onclick = () => choose(g)
  nav.append(button)
}
el('total').textContent = groups.length + '개 주제  /  ' + photos.length + '장'
function update() {
  el('compare').disabled = selected.size !== 2
  el('n').textContent = selected.size
  el('clear').hidden = selected.size === 0
  for (const btn of document.querySelectorAll('button.pick')) {
    const active = selected.has(btn.dataset.id)
    btn.setAttribute('aria-pressed', String(active))
    btn.textContent = active ? '✓ 선택됨' : '+ 비교'
    btn.disabled = !active && selected.size >= 2
  }
}
function pick(item) {
  const btn = node('button', '', 'pick')
  btn.dataset.id = item.serial
  btn.setAttribute('aria-label', item.serial + ' 비교 선택')
  btn.onclick = () => {
    if (selected.has(item.serial)) selected.delete(item.serial)
    else if (selected.size < 2) selected.add(item.serial)
    update()
  }
  return btn
}
function picture(item, detail = false) {
  const img = node('img')
  img.alt = category(item).title + ' · ' + item.title
  if (!detail) img.loading = 'lazy'
  img.decoding = 'async'
  img.src = item.src
  return img
}
function step(offset) {
  if (dual || !filtered.length) return
  show((position + offset + filtered.length) % filtered.length)
}
function show(index, comparing = false) {
  dual = comparing
  position = index
  const items = dual
    ? Array.from(selected, (id) => photos.find((p) => p.serial === id))
    : [filtered[position]]
  el('caption').textContent = dual
    ? '두 장 비교'
    : category(items[0]).title + ' · ' + (index + 1) + ' / ' + filtered.length
  el('prev').hidden = el('next').hidden = dual
  const view = el('view')
  view.className = dual ? 'dual' : ''
  view.replaceChildren()
  for (const p of items) {
    const holder = node('figure')
    const details = node('figcaption')
    const save = node('a', 'JPEG 저장')
    save.download = p.serial + '.jpg'
    save.href = p.src
    const controls = node('div', null, 'links')
    controls.append(link('원본 페이지', p.file), link(p.license, p.licenseURL), save, pick(p))
    details.append(
      node('b', p.serial.toUpperCase() + '  ·  ' + category(p).title),
      node('p', p.title),
      node('p', p.attribution || p.author, 'credit'),
      controls,
    )
    holder.append(picture(p, true), details)
    view.append(holder)
  }
  update()
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
function render() {
  const query = el('search').value.toLowerCase().trim()
  filtered = photos.filter((p) => {
    const g = category(p)
    if (!query) return g === current
    return [p.serial, p.title, p.author, p.attribution || '', g.title, p.license]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
  for (const btn of nav.children)
    btn.setAttribute('aria-current', String(!query && btn.dataset.key === current.key))
  document.querySelector('h1').textContent = query ? '검색 결과' : current.title
  el('counter').textContent = filtered.length + '장'
  el('observation').textContent = query
    ? filtered.length
      ? '사진을 열면 출처와 이용 조건을 확인할 수 있습니다.'
      : '다른 검색어나 주제를 선택하세요.'
    : current.observation
  el('method').textContent = query ? '' : current.method
  cards.replaceChildren()
  for (const [index, item] of filtered.entries()) {
    const box = node('figure')
    const open = node('button', null, 'open')
    open.onclick = () => show(index)
    open.append(picture(item))
    const row = node('figcaption')
    const credit = node('div', null, 'meta')
    const name = link(item.attribution || item.author, item.file)
    name.title = name.textContent
    credit.append(name, link(item.license, item.licenseURL))
    const toolbar = node('div', null, 'links')
    toolbar.append(node('b', item.serial.toUpperCase()), pick(item))
    row.append(toolbar, credit)
    box.append(open, row)
    cards.append(box)
  }
  update()
}
el('search').oninput = render
el('compare').onclick = () => show(0, true)
el('clear').onclick = () => {
  selected.clear()
  update()
}
el('close').onclick = () => dialog.close()
el('next').onclick = () => step(1)
el('prev').onclick = () => step(-1)
dialog.onkeydown = (e) => {
  if (e.key === 'ArrowLeft') step(-1)
  if (e.key === 'ArrowRight') step(1)
}
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close()
})
dialog.addEventListener('close', () => el('view').replaceChildren())
// Local study links can point to an individual credited photograph.
// Resolve a known catalogue entry only. Never fetch a URL from the hash.
function openReference() {
  const ref = photos.find((photo) => '#' + photo.serial === location.hash.toLowerCase())
  if (!ref) return false
  choose(category(ref))
  show(filtered.indexOf(ref))
  return true
}
window.addEventListener('hashchange', openReference)
if (!openReference()) render()
