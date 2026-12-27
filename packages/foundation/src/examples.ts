/** @module Reproducible examples for foundation catalogues. */
import { ui } from 'everlight-engine/ui'
import { components } from './index.js'
const defaults: Record<string, unknown> = {
  label: '확인',
  text: '내구도',
  title: '내구도',
  amount: { current: 75, max: 100 },
  ratio: 0.75,
  confirmed: 40,
  choices: [{ value: 'ko', label: '한국어' }],
  close: '닫기',
  items: [{ id: 'shield-7', name: '방패' }],
  points: [
    [0, 0],
    [12, 6],
    [0, 12],
  ],
  src:
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#135577" d="M12 0 15 9 24 12 15 15 12 24 9 15 0 12 9 9Z"/></svg>',
    ),
}
export const examples = components
  .filter((d) => d.kind === 'widget')
  .map((d) => ({
    id: d.id,
    root: ui.ref('everlight', d.id, d.version),
    inputs: Object.fromEntries(
      Object.entries(d.inputs ?? {}).map(([k, p]) => [
        k,
        p.default ?? defaults[k] ?? (p.type === 'boolean' ? false : 'ko'),
      ]),
    ),
    context: {},
    actions: Object.keys(d.outputs ?? {}),
    expect: { source: d.id },
  }))
