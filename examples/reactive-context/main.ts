import { set, inherit, type ContextChange } from '../../packages/engine/src/context/index.js'
import { overlay } from '../../packages/game-ui/src/canvas.js'
import {
  browserMedia,
  missingGlyphs,
  type MediaEvent,
  type MediaSource,
} from '../../packages/game-ui/src/media.js'
import { openInventory, type InventoryView } from './inventory.js'
import { ids, locales, screens, type ViewId } from './declaration.js'
import { swordImage } from './sword.js'

declare const __FORGE_CLIPS__: Record<string, string>
declare const __FORGE_TEST__: boolean
const clips = typeof __FORGE_CLIPS__ === 'undefined' ? {} : __FORGE_CLIPS__
const testing = typeof __FORGE_TEST__ !== 'undefined' && __FORGE_TEST__
const silent = !Object.keys(clips).length
const languageNames: Record<string, string> = {
  'ko-KR': '한국어',
  'en-US': 'English',
  'ja-JP': '日本語',
  'de-DE': 'Deutsch',
  'ar-EG': 'العربية',
}
const faces: Record<string, string[]> = {
  'ko-KR': ['AppleSDGothicNeo-Medium', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK KR'],
  'en-US': ['ArialMT', 'Arial', 'Liberation Sans', 'DejaVu Sans'],
  'ja-JP': ['HiraginoSans-W4', 'Hiragino Sans', 'Yu Gothic', 'Noto Sans CJK JP'],
  'de-DE': ['ArialMT', 'Arial', 'Liberation Sans', 'DejaVu Sans'],
  'ar-EG': ['GeezaPro', 'Geeza Pro', 'Noto Sans Arabic', 'Arial', 'DejaVu Sans'],
  fallback: [],
}
const titles: Record<ViewId, string> = {
  play: '플레이',
  previewEn: '미리보기 1',
  previewJa: '미리보기 2',
}
const mediaEvents: MediaEvent[] = []
function resource(key: string, id: string): MediaSource {
  if (key === 'font') return { kind: 'font', local: faces[id], sample: languageNames[id] ?? 'Abc' }
  if (key === 'image') return { kind: 'image', url: swordImage(id) }
  if (key === 'voice' && clips[id]) return { kind: 'voice', url: clips[id] }
  throw Error('Unknown resource ' + key + '/' + id)
}
const media = browserMedia(resource, testing ? (event) => mediaEvents.push(event) : undefined)
const get = <T extends HTMLElement = HTMLElement>(selector: string, parent: ParentNode = document) => {
  const found = parent.querySelector<T>(selector)
  if (!found) throw Error('Missing element ' + selector)
  return found
}
const subtitle = get('#subtitle'),
  speaker = get('#speaker'),
  log = get('#log'),
  notice = get('#error')
const use = get<HTMLButtonElement>('#use'),
  restock = get<HTMLButtonElement>('#restock')
const pause = get<HTMLButtonElement>('#pause')
const dialog = get<HTMLDialogElement>('dialog')
const form = get<HTMLFormElement>('#settings')
function report(error: unknown) {
  notice.hidden = false
  notice.textContent = String(error)
}
function languages(select: HTMLSelectElement, follow = false) {
  if (follow) select.add(new Option('표시 언어 따름', 'follow'))
  for (const key of locales) select.add(new Option(languageNames[key], key))
}
function control(key: string) {
  return form.elements.namedItem(key) as HTMLSelectElement
}
const select = (id: ViewId, kind: string) => get<HTMLSelectElement>('#' + id + ' .' + kind)
const settings = [
  'locale.language',
  'ui.theme',
  'ui.textScale',
  'ui.quality',
  'locale.voiceLanguage',
  'locale.subtitleLanguage',
  'hint.device',
]
function checkLabels(view: InventoryView) {
  const frame = view.ui.presentation!
  return view.ui.items.flatMap((item) => {
    if (!item.typography || !item.text) return []
    const missing = missingGlyphs(item.text, item.typography.font, frame.locale)
    return missing.length || item.typography.overflow
      ? [
          {
            scope: view.id,
            locale: frame.locale,
            size: frame.size,
            widget: item.node.id,
            missing,
            overflow: item.typography.overflow,
          },
        ]
      : []
  })
}
function sync(view: InventoryView) {
  const { id, scope } = view
  select(id, 'locale').value = String(scope.read('locale.language'))
  select(id, 'scale').value = String(scope.read('ui.textScale'))
  select(id, 'theme').value = String(scope.read('ui.theme'))
}
async function start() {
  let paused = false,
    equips = 0
  const game = await openInventory({
    host: media.host,
    textOnly: silent,
    surface(id, command) {
      const el = get<HTMLTemplateElement>('#screen').content.firstElementChild!.cloneNode(
        true,
      ) as HTMLElement
      el.id = id
      el.setAttribute('aria-label', titles[id])
      get('h2', el).textContent = titles[id]
      languages(get<HTMLSelectElement>('.locale', el))
      get('#views').append(el)
      const canvas = get<HTMLCanvasElement>('.surface', el)
      canvas.setAttribute('aria-label', titles[id])
      canvas.setAttribute('aria-hidden', 'true')
      const surface = overlay(canvas, { command, embedded: true })
      const art = get<HTMLCanvasElement>('.art', el)
      const ctx = art.getContext('2d')!
      let lastImage: HTMLImageElement | undefined
      return {
        ui: surface.ui,
        font: (asset) => (asset.kind === 'font' ? asset.family : 'system-ui'),
        presented(view, frame, asset) {
          const image = asset('image')
          if (image.kind === 'image' && lastImage !== image.image) {
            ctx.clearRect(0, 0, art.width, art.height)
            ctx.drawImage(image.image, 0, 0, art.width, art.height)
            lastImage = image.image
          }
          el.dataset.theme = frame.theme
          el.dataset.version = String(frame.version)
          el.dataset.font = asset('font').id
          el.dataset.image = image.id
          sync(view)
          if (testing) {
            const errors = checkLabels(view)
            if (errors.length) el.dataset.diagnostics = JSON.stringify(errors)
            else delete el.dataset.diagnostics
          }
        },
        dispose() {
          surface.dispose()
          el.remove()
        },
      }
    },
    onCommand(id, name, accepted) {
      if (name === 'equip') {
        if (!accepted) {
          announce('철검이 남아 있지 않습니다.')
          return
        }
        const scope = game.view(id).scope
        speaker.textContent = titles[id]
        subtitle.textContent = String(scope.read('subtitle'))
        const lang = scope.read('locale.subtitleLanguage')
        subtitle.lang = String(lang === 'follow' ? scope.read('locale.language') : lang)
        subtitle.dir = 'auto'
        equips++
        if (!silent) void media.play(game.assets.retain(id, 'voice')).catch(report)
      }
      update()
    },
  })
  function announce(text: string) {
    speaker.textContent = '장착 자막'
    subtitle.lang = 'ko'
    subtitle.dir = 'ltr'
    subtitle.textContent = text
  }
  function update() {
    const count = Number(game.live.scope('game').read('inventory.count'))
    get('#count').textContent = String(count)
    use.disabled = paused || count < 1
    restock.disabled = paused || count >= 2
    log.textContent = '장착 ' + equips + '회'
    pause.setAttribute('aria-pressed', String(paused))
    get('span', pause).textContent = paused ? '계속하기' : '일시정지'
    get('path', pause).setAttribute('d', paused ? 'M6 4l9 6-9 6Z' : 'M6 5v10M14 5v10')
  }
  const pending = new Map<ViewId, number>()
  async function apply(id: ViewId, changes: ContextChange[]) {
    notice.hidden = true
    const serial = (pending.get(id) ?? 0) + 1
    pending.set(id, serial)
    const el = get('#' + id)
    el.setAttribute('aria-busy', 'true')
    // A pending selection must not mislabel the visible, previously committed frame.
    sync(game.view(id))
    const result = await game.apply(id, changes)
    if (pending.get(id) !== serial) return
    el.setAttribute('aria-busy', 'false')
    sync(game.view(id))
    if (!result.ok && result.error.code !== 'context.cancelled')
      report('이전 화면을 유지합니다. ' + result.error.code + ' · ' + result.error.path.join('.'))
  }
  const change = (key: string, value: string) =>
    value === 'inherit' ? inherit(key) : set(key, key === 'ui.textScale' ? Number(value) : value)
  languages(control('locale.language'))
  for (const key of ['locale.voiceLanguage', 'locale.subtitleLanguage']) languages(control(key), true)
  control('locale.voiceLanguage').disabled = silent
  for (const [key, name] of [
    ['ui.theme', 'theme'],
    ['ui.textScale', 'scale'],
  ]) {
    for (const option of select('play', name).options)
      control(key).add(new Option(option.text, option.value))
  }
  let selected: ViewId = 'play'
  for (const id of ids) {
    for (const [key, name] of [
      ['locale.language', 'locale'],
      ['ui.theme', 'theme'],
      ['ui.textScale', 'scale'],
    ]) {
      const input = select(id, name)
      input.onchange = () => void apply(id, [change(key, input.value)])
    }
    get('#' + id + ' .more').onclick = () => {
      selected = id
      const { scope } = game.view(id)
      get('#dialogTitle').textContent = titles[id] + ' 설정'
      for (const key of settings) {
        const field = control(key)
        field.value =
          key === 'ui.theme' && scope.inspect(key).provider !== id ? 'inherit' : String(scope.read(key))
        field.dataset.before = field.value
      }
      function describe() {
        const value = control('hint.device').value
        const preview = scope.preview([set('hint.device', value)])
        const normal = preview.read(id, 'hint.normal'),
          alternate = preview.read(id, 'hint.reversed')
        get('.hint').textContent =
          normal === alternate ? '장착 · ' + normal : '기본 ' + normal + ' · 대체 ' + alternate
      }
      control('hint.device').onchange = describe
      describe()
      dialog.showModal()
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    const patch = settings
      .filter((key) => control(key).dataset.before !== control(key).value)
      .map((key) => change(key, control(key).value))
    dialog.close()
    if (patch.length) void apply(selected, patch)
  }
  get('#cancel').onclick = () => dialog.close()
  use.onclick = () => game.command('use')
  restock.onclick = () => game.command('restock')
  pause.onclick = () => {
    paused = !paused
    game.pause(paused)
    update()
    announce(paused ? '일시정지 중에도 화면 설정을 바꿀 수 있습니다.' : '게임을 다시 시작합니다.')
  }
  function ready() {
    announce(
      silent
        ? '자막 미리보기입니다. 철검을 장착해 보세요.'
        : '철검을 장착하면 선택한 언어로 음성과 자막이 나옵니다.',
    )
    update()
  }
  get('#reset').onclick = async () => {
    paused = false
    game.pause(false)
    while (Number(game.live.scope('game').read('inventory.count')) < 2)
      if (!game.command('restock')) break
    await Promise.all(
      ids.map((id) =>
        apply(
          id,
          settings.map((key) => {
            const value = screens[id].values?.[key]
            return value === undefined ? inherit(key) : set(key, value)
          }),
        ),
      ),
    )
    equips = 0
    ready()
    game.view('play').ui.focus('equip')
  }
  const dispose = () => {
    game.dispose()
    return media.dispose()
  }
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) void dispose()
  })
  if (testing)
    Object.assign(window, {
      forge: { game, events: mediaEvents, media, checkLabels, missingGlyphs, dispose },
    })
  ready()
  document.body.dataset.ready = 'true'
}
void start().catch(report)
