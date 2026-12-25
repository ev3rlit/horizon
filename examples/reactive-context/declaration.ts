import {
  call,
  literal,
  read,
  select,
  variant,
  type ContextProgram,
  type ScopeDefinition,
} from '../../packages/engine/src/context/index.js'
import { openMessages } from '../../packages/engine/src/localization/index.js'
import { localizeUI, type ScreenBindings } from '../../packages/engine/src/ui/index.js'
import catalog from './catalog.json' with { type: 'json' }
import { inventoryTree } from './source.js'

export const book = openMessages(catalog, { 'en-GB': ['en-US'] })
const locale = read('locale.language')
export const inventory = localizeUI(inventoryTree, book, locale, {
  'iron_sword.name': { key: 'item.name' },
  'remaining.value': { key: 'inventory.remaining', args: { count: read('inventory.count') } },
  'equip.label': { key: 'inventory.equip' },
})
export const binding: ScreenBindings = {
  text: inventory.text,
  labels: inventory.labels,
  locale: 'locale.language',
  theme: 'ui.theme',
  size: 'ui.size',
  direction: 'ui.direction',
  font: 'font',
  watch: ['image', 'voice', 'subtitle', 'hint.normal', 'hint.reversed'],
}
export const locales = ['ko-KR', 'en-US', 'ja-JP', 'de-DE', 'ar-EG']
const channel = (key: string) => select(read(key), { follow: locale }, read(key))
const prompt = (button: string) =>
  select(
    read('hint.device'),
    {
      keyboard: read('hint.keyboard'),
      gamepad: read(button),
    },
    literal('Tap'),
  )
export const program: ContextProgram = {
  version: 1,
  inputs: [
    {
      id: 'inventory.count',
      type: 'number',
      integer: true,
      min: 0,
      default: 0,
      scopes: ['game'],
      source: 'Forge.count',
    },
    {
      id: 'locale.language',
      type: 'string',
      default: 'ko-KR',
      choices: locales,
      persistence: 'profile',
    },
    {
      id: 'locale.voiceLanguage',
      type: 'string',
      default: 'follow',
      choices: ['follow', ...locales],
      persistence: 'profile',
    },
    {
      id: 'locale.subtitleLanguage',
      type: 'string',
      default: 'follow',
      choices: ['follow', ...locales],
      persistence: 'profile',
    },
    {
      id: 'ui.theme',
      type: 'string',
      default: 'dark',
      choices: ['light', 'dark'],
      persistence: 'profile',
    },
    {
      id: 'ui.textScale',
      type: 'number',
      default: 1,
      unit: 'ratio',
      min: 0.75,
      max: 2,
      persistence: 'profile',
    },
    {
      id: 'ui.quality',
      type: 'string',
      default: 'high',
      choices: ['high', 'low'],
      persistence: 'profile',
    },
    {
      id: 'hint.device',
      type: 'string',
      default: 'keyboard',
      choices: ['keyboard', 'gamepad', 'touch'],
    },
    { id: 'hint.keyboard', type: 'string', default: 'Enter' },
    { id: 'hint.pad', type: 'string', default: 'A' },
    { id: 'hint.alternate', type: 'string', default: 'B' },
  ],
  derived: [
    ...inventory.derived,
    {
      id: 'ui.size',
      type: 'number',
      unit: 'px',
      value: call('times', literal(16, 'px'), read('ui.textScale')),
    },
    {
      id: 'ui.direction',
      type: 'string',
      value: select(locale, { 'ar-EG': literal('rtl') }, literal('ltr')),
    },
    { id: 'font', type: 'string', value: locale },
    { id: 'voice', type: 'string', value: channel('locale.voiceLanguage') },
    {
      id: 'subtitle',
      type: 'string',
      value: book.bind('equipped', 'text', channel('locale.subtitleLanguage')),
    },
    {
      id: 'image',
      type: 'string',
      value: variant({
        axes: { 'ui.quality': ['high', 'low'], 'locale.language': locales },
        choices: locales.map((id) => ({ id, when: { 'locale.language': id, 'ui.quality': 'high' } })),
        fallback: 'simple',
      }),
    },
    { id: 'hint.normal', type: 'string', value: prompt('hint.pad') },
    { id: 'hint.reversed', type: 'string', value: prompt('hint.alternate') },
  ],
}
export const ids = ['play', 'previewEn', 'previewJa'] as const
export type ViewId = (typeof ids)[number]
export const project: ScopeDefinition = {
  id: 'project',
  parent: 'game',
  kind: 'project',
  values: { 'locale.language': 'ko-KR', 'ui.theme': 'dark' },
}
export const screens: Record<ViewId, ScopeDefinition> = {
  play: { id: 'play', parent: 'project', kind: 'player' },
  previewEn: {
    id: 'previewEn',
    parent: 'project',
    kind: 'preview',
    values: { 'locale.language': 'en-US', 'ui.theme': 'light' },
  },
  previewJa: {
    id: 'previewJa',
    parent: 'project',
    kind: 'preview',
    values: { 'locale.language': 'ja-JP', 'ui.textScale': 1.25 },
  },
}
export const resources = [
  { key: 'font', fallback: ['fallback'] },
  { key: 'image', fallback: ['simple'] },
  { key: 'voice', fallback: ['ko-KR'] },
]
