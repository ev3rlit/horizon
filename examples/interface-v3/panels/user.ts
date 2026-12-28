import { ui, type Part } from 'everlight-engine/ui'
import type { Visual } from './kit.js'

const caption = (label: string) =>
  ui.text('caption', label, { style: { color: '#8CDCD4', fontWeight: 600 } })

const column = (key: string, ...children: Part[]) =>
  ui.group(key, children, { layout: ui.distribute('block', 3) })

export const user: Visual = {
  value: ({ key, label, text, unit }) =>
    column(
      key,
      caption(label),
      ui.group(
        'measure',
        [
          ui.text('value', text, { name: label, style: { numeric: true, fontWeight: 700 } }),
          ...(unit ? [ui.text('unit', unit)] : []),
        ],
        { layout: ui.distribute('inline', 4) },
      ),
    ),

  draft: ({ key, label, field, raw, error, disabled }) =>
    column(
      key,
      caption(label),
      ui.control('draft', {
        role: 'textbox',
        name: label,
        value: raw,
        description: error,
        disabled,
        outputs: { edit: ui.emit('edit', { field: ui.constant(field), raw: ui.event('raw') }) },
      }),
      ui.text('issue', error, { role: 'status', style: { color: '#FFB693' } }),
    ),

  list: ({ key, label, items, keyBy, row }) =>
    column(
      key,
      caption(label),
      ui.repeat('entries', { items, keyBy, layout: ui.distribute('block', 10) }, row),
    ),
}
