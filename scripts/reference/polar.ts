import { parseArgs } from 'node:util'
import { render } from './polar/render'

const { values } = parseArgs({
  options: { 'scene-only': { type: 'boolean' }, 'compare-only': { type: 'boolean' } },
})
if (values['scene-only'] && values['compare-only']) throw new Error('Choose one stage')
if (!values['compare-only']) render(values['scene-only'])
if (!values['scene-only']) {
  const { compare } = await import('./polar/compare')
  compare()
}
