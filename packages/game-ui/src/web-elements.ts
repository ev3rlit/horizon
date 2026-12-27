import type { UIFrame, UIItem } from './frame.js'

export function validateFrame(frame: UIFrame) {
  const keys = new Set<string>()
  if (![frame.width, frame.height].every((n) => Number.isFinite(n) && n > 0))
    throw RangeError('ui.viewport')
  for (const item of frame.items) {
    if (!item.key || keys.has(item.key)) throw Error('ui.duplicateKey')
    keys.add(item.key)
    if (
      ![
        item.x,
        item.y,
        item.width,
        item.height,
        ...(item.clip ?? []),
        ...(item.points?.flat() ?? []),
      ].every(Number.isFinite) ||
      item.width < 0 ||
      item.height < 0 ||
      (item.clip && (item.clip[2] < 0 || item.clip[3] < 0))
    )
      throw RangeError('ui.bounds')
    if (item.min !== undefined && item.max !== undefined && item.min > item.max)
      throw RangeError('ui.range')
    if (item.action && !(item.name || item.text)) throw Error('ui.name')
  }
}

export function tag(item: UIItem) {
  switch (item.role) {
    case 'meter':
      return 'meter'
    case 'progressbar':
      return 'progress'
    case 'combobox':
      return 'select'
    case 'slider':
    case 'spinbutton':
    case 'textbox':
    case 'checkbox':
    case 'switch':
      return 'input'
    case 'dialog':
      return 'section'
    case 'button':
      return 'button'
  }
  if (item.action) return 'button'
  return item.kind === 'image' ? 'img' : 'span'
}

function attr(el: HTMLElement, key: string, value?: string | number | boolean) {
  if (value === undefined) el.removeAttribute(key)
  else if (el.getAttribute(key) !== String(value)) el.setAttribute(key, String(value))
}

export function clipInset(item: UIItem) {
  const { x, y, width, height, clip } = item
  if (!clip) return ''
  const [l, t, w, h] = clip
  return (
    'inset(' +
    [t - y, x + width - (l + w), y + height - (t + h), l - x]
      .map((i) => Math.max(0, i) + 'px')
      .join(' ') +
    ')'
  )
}

export function setValue(node: HTMLElement, item: UIItem) {
  if (node instanceof HTMLInputElement) {
    if (node.type === 'checkbox') node.checked = Boolean(item.value)
    else if (node.value !== String(item.value ?? '')) node.value = String(item.value ?? '')
  } else if (node instanceof HTMLSelectElement) node.value = String(item.value ?? '')
}

export function paintElement(el: HTMLElement, item: UIItem, preserve: boolean, mirror: boolean) {
  const { kind, role, action, name, value, disabled, x, y, width, height, text, color, font } = item
  const isControl = !!action || kind === 'control'
  el.dataset.key = item.key
  el.dataset.kind = kind
  attr(el, 'role', role)
  attr(el, 'aria-label', name)
  attr(el, 'aria-description', item.description)
  attr(el, 'aria-hidden', !name && !role && !isControl && kind !== 'text' ? 'true' : undefined)
  attr(el, 'aria-disabled', disabled || undefined)
  attr(el, 'aria-modal', role === 'dialog' || undefined)
  const style = el.style
  style.position = 'absolute'
  style.boxSizing = 'border-box'
  style.margin = '0'
  style.left = x + 'px'
  style.top = y + 'px'
  style.width = width + 'px'
  style.height = height + 'px'
  style.color = color
  style.font = font ?? 'inherit'
  style.pointerEvents = isControl ? 'auto' : 'none'
  style.touchAction = item.draggable ? 'none' : ''
  style.clipPath = clipInset(item)
  style.backgroundColor = kind === 'rect' || kind === 'icon' ? color : ''
  style.opacity = mirror && !isControl ? '0' : ''
  if (kind === 'icon' && item.points?.length) {
    style.backgroundColor = ''
    const polygon = el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg')
    polygon.setAttribute('width', String(width))
    polygon.setAttribute('height', String(height))
    const path = el.ownerDocument.createElementNS(polygon.namespaceURI, 'polygon')
    path.setAttribute('points', item.points.map(([u, v]) => u - x + ',' + (v - y)).join(' '))
    path.setAttribute('fill', color)
    polygon.append(path)
    el.replaceChildren(polygon)
  }
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement
  ) {
    el.disabled = !!disabled || !action
  }
  if (el instanceof HTMLButtonElement) {
    el.type = 'button'
    const title = text ?? name ?? ''
    if (el.textContent !== title) el.textContent = title
  } else if (el instanceof HTMLInputElement) {
    const type =
      role === 'slider'
        ? 'range'
        : role === 'checkbox' || role === 'switch'
          ? 'checkbox'
          : role === 'spinbutton'
            ? 'number'
            : 'text'
    if (el.type !== type) el.type = type
    attr(el, 'min', item.min)
    attr(el, 'max', item.max)
    attr(el, 'step', item.step)
    if (!preserve) setValue(el, item)
  } else if (el instanceof HTMLSelectElement) {
    const choices = item.choices ?? []
    if (
      choices.length !== el.length ||
      choices.some(
        ({ label, value }, i) => el.options[i].value !== value || el.options[i].text !== label,
      )
    ) {
      el.replaceChildren(...choices.map(({ label, value }) => new Option(label, value)))
    }
    if (!preserve) setValue(el, item)
  } else if (el instanceof HTMLMeterElement || el instanceof HTMLProgressElement) {
    if (el instanceof HTMLMeterElement) el.min = item.min ?? 0
    el.max = item.max ?? 1
    attr(el, 'value', typeof value === 'number' ? value : undefined)
    attr(el, 'aria-valuetext', value === undefined ? (item.description ?? '확인 불가') : undefined)
  } else if (el instanceof HTMLImageElement) {
    if (!mirror) attr(el, 'src', item.src)
    el.alt = name ?? ''
  } else if (role === 'dialog') {
    el.tabIndex = -1
  } else if (kind === 'text' && el.textContent !== (text ?? '')) el.textContent = text ?? ''
}
