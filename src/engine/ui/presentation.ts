import { z } from 'zod'
import type { ContextScope } from '../context/runtime.js'
import { contextKey } from '../context/schema.js'
import { id } from '../identifier.js'
import { checkTree, freeze } from '../declarations.js'
import { language as languageTag } from '../localization/message.js'
import { EngineFault, issue } from '../result.js'
import type { Screen } from './index.js'
import type { UINode } from './schema.js'

const targets = z.record(id, contextKey)
export const screenBindingsSchema = z.strictObject({
  text: targets.optional(),
  labels: targets.optional(),
  locale: contextKey,
  size: contextKey,
  theme: contextKey,
  direction: contextKey,
  font: contextKey,
  watch: z.array(contextKey).optional(),
})
export type ScreenBindings = z.infer<typeof screenBindingsSchema>
export type Presentation = Readonly<{
  version: number
  text: Readonly<Record<string, string>>
  labels: Readonly<Record<string, string>>
  locale: string
  size: number
  theme: 'dark' | 'light'
  direction: 'ltr' | 'rtl'
  family: string
}>
export type MeasureText = (text: string, font: string, direction: Presentation['direction']) => number
export type TextLines = {
  font: string
  lines: readonly string[]
  lineHeight: number
  widths: readonly number[]
  overflow: boolean
}

/** One subscription for a screen. A frame is sampled only after the entire
 * context batch commits, including its font lease. The UI tree stays authored. */
export function bindScreen(
  screen: Screen,
  scope: ContextScope,
  source: ScreenBindings,
  options: {
    font?: (resource: string) => string
    presented?: (frame: Presentation) => void
  } = {},
) {
  checkTree(source)
  const {
    text = {},
    labels = {},
    locale,
    size,
    theme,
    direction,
    font,
    watch = [],
  } = freeze(screenBindingsSchema.parse(source))
  const reads = new Set([
    ...Object.values(text),
    ...Object.values(labels),
    locale,
    size,
    theme,
    direction,
    font,
    ...watch,
  ])
  function invalid(key: string): never {
    throw new EngineFault(issue('ui.context', { phase: 'validation', path: [scope.id, key] }))
  }
  function string(key: string) {
    const value = scope.read(key)
    if (typeof value !== 'string') invalid(key)
    return value
  }
  function values(mapping: Record<string, string>) {
    return Object.fromEntries(Object.entries(mapping).map(([id, key]) => [id, string(key)]))
  }
  function publish() {
    const px = scope.read(size),
      scheme = string(theme),
      dir = string(direction),
      resource = string(font)
    if (typeof px !== 'number' || !Number.isFinite(px) || px <= 0) invalid(size)
    if (scheme !== 'light' && scheme !== 'dark') invalid(theme)
    if (dir !== 'rtl' && dir !== 'ltr') invalid(direction)
    const language = string(locale)
    if (!languageTag.safeParse(language).success) invalid(locale)
    const frame = freeze({
      version: scope.version,
      text: values(text),
      labels: values(labels),
      size: px,
      locale: language,
      theme: scheme,
      direction: dir,
      family: options.font?.(resource) ?? resource,
    } as const)
    screen.presentContext(frame)
    options.presented?.(frame)
  }
  // Watch-only outputs (images, voices, etc.) are consumed by the host, not
  // by the frame fields above. Link them before the first paint as well.
  for (const key of watch) scope.read(key)
  publish()
  return scope.observe((delta) => {
    if (delta.changed.some((key) => reads.has(key))) publish()
  })
}

export function projectWidget(node: UINode, frame?: Presentation): UINode {
  if (!node.id || !frame) return node
  if (node.kind === 'text' && Object.hasOwn(frame.text, node.id))
    return { ...node, value: frame.text[node.id] }
  if ((node.kind === 'button' || node.kind === 'progress') && Object.hasOwn(frame.labels, node.id))
    return { ...node, label: frame.labels[node.id] }
  return node
}

/** Wrap at word boundaries, falling back to grapheme clusters for a long
 * unbroken word. The canvas and the hit map consume this exact line plan. */
export function textLayout(frame: Presentation, measure?: MeasureText) {
  const words = new Intl.Segmenter(frame.locale, { granularity: 'word' })
  const glyphs = new Intl.Segmenter(frame.locale, { granularity: 'grapheme' })
  return (node: Extract<UINode, { kind: 'text' }>, max: number, scale: number): TextLines => {
    const size = frame.size * scale
    const font = (node.weight === 'bold' ? 700 : 500) + ' ' + size + 'px ' + frame.family
    const width = (s: string) =>
      measure ? measure(s, font, frame.direction) : Array.from(s).length * size
    const lines: string[] = []
    const lineHeight = Math.ceil(size * 1.5)
    // State/frame numbers keep a single line and are sampled by Screen.present.
    if (typeof node.value !== 'string')
      return { font, lineHeight, lines: [], widths: [], overflow: false }
    for (const paragraph of node.value.split(/\r?\n/)) {
      let line = ''
      for (const { segment } of words.segment(paragraph)) {
        if (width(line + segment) <= max) {
          line += segment
          continue
        }
        if (line.trim()) {
          lines.push(line.trimEnd())
          line = ''
        }
        if (!segment.trim()) continue
        if (width(segment) <= max) {
          line = segment
          continue
        }
        for (const { segment: cluster } of glyphs.segment(segment)) {
          if (line && width(line + cluster) > max) {
            lines.push(line)
            line = ''
          }
          line += cluster
        }
      }
      lines.push(line.trimEnd())
    }
    const widths = lines.map(width)
    return { font, lineHeight, lines, widths, overflow: widths.some((w) => w > max) }
  }
}
