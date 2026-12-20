import { asIssue, span } from './core.js'
import { reject, text } from './protocol.js'

export const frameTime = text.describe('Elapsed seconds or duration (default 0)').optional()

// A fade or effect can finish after the last game tick. Each presentation
// reader rounds to its own ticks, including sub-microsecond requests.
export function presentationSeconds(at = '0') {
  try {
    const value = Number(at)
    return at.trim() && Number.isFinite(value) ? value : span(at).Seconds()
  } catch (error) {
    reject(
      'time.invalid',
      ['arguments', 'at'],
      '유효한 경과 시간을 지정하세요.',
      { value: at },
      asIssue(error, 'validation', 'duration.invalid'),
    )
  }
}
export function presentationTime(domain: 'music' | 'vfx', at?: string) {
  const time = presentationSeconds(at)
  if (time < 0 || !Number.isFinite(time))
    reject(domain + '.time', ['arguments', 'at'], '경과 시간은 0 이상이어야 합니다.', { option: 'at' })
  return time
}
