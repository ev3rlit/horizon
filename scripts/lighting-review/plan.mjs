import { resolve } from 'node:path'

import { highlandBase, highlandGroups } from './highlands.mjs'
export const highlands = process.argv.includes('--highlands')
export const base = highlands ? highlandBase : 'bc8b40ee82285838a239b5209c5f498f4c37e116'
export const root = resolve(
  process.env.OUT ?? (highlands ? 'artifacts/highland-review' : 'artifacts/light-review'),
)
export const width = Number(process.env.WIDTH ?? 1920)
export const height = Math.round(width / 2.4)
export const samples = Number(process.env.SAMPLES ?? 96)
export const path = process.env.NO_TRACE !== '1'
if (
  !Number.isInteger(width) ||
  width < 480 ||
  width > 3000 ||
  width * height > 4e6 ||
  !Number.isInteger(samples) ||
  samples < 1 ||
  samples > 512
)
  throw Error('검토 화면의 크기와 표본 수를 확인하세요.')
export const collections = highlands
  ? highlandGroups
  : [
      {
        file: '09-black-mountains',
        name: '블랙마운틴',
        views: [
          'scarp',
          'bedding',
          'ledge',
          'alcove',
          'screeField',
          'gravel',
          'washFloor',
          'cracks',
          'range',
          'sandSheet',
        ],
        trace: ['scarp', 'bedding', 'ledge', 'screeField', 'gravel'],
      },
      {
        file: '07-wadi-rum',
        name: '와디럼',
        views: ['gate', 'apron', 'ridge'],
        trace: ['gate', 'apron'],
      },
      { file: '08-namib', name: '나미브', views: ['crest', 'grains', 'clay'], trace: ['crest', 'clay'] },
    ]
export const key = (group, id) => group.file.slice(0, 2) + '-' + id
export const modes = {
  before: '변경 전',
  live: '실시간',
  path: '경로 추적',
  ...(highlands
    ? { ground: '기본 지표와 바위', relit: '조명만 적용' }
    : { plain: '스캔 끔', legacy: '조명만 · 이전', relit: '조명만 · 현재' }),
  direct: '직사광 끔',
  sky: '하늘광 끔',
  bounce: '지면 반사광 끔',
  side: '태양 반대편',
}
