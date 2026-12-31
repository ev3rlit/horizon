import { scanChoices } from '../spatial-scan/choices'

export const series = [
  { title: '풍경과 빛', ids: [8, 6, 1, 21, 22, 13, 19, 20, 23] },
  { title: '렌더링 비교', ids: [4, 7, 2, 5, 10, 16, ...scanChoices.map((s) => s.id)] },
  { title: '엔진 기능 시험', ids: [3, 11, 12, 14, 15, 17, 18] },
]
export function neighbor(id: number, by: number) {
  const { ids } = series.find((s) => s.ids.includes(id))!
  return ids[(ids.indexOf(id) + by + ids.length) % ids.length]
}

// The original D09 bookmark now targets the replacement meadow, with all view options intact.
export function standalone(id: number, params: URLSearchParams) {
  const path =
    id === 23 ? 'copperbend' : id === 22 ? 'basalt' : id === 9 || id === 21 ? 'meadow' : undefined
  if (!path) return
  const query = new URLSearchParams(params)
  query.delete('d')
  return '../' + path + '/' + (query.size ? '?' + query : '')
}

const previews = new Map<number, URL>([
  [scanChoices[0].id, new URL('../spatial-scan/tower.jpg', import.meta.url)],
  [scanChoices[1].id, new URL('../spatial-scan/basin.jpg', import.meta.url)],
  [23, new URL('../copperbend/preview.jpg', import.meta.url)],
  [22, new URL('../basalt/preview.jpg', import.meta.url)],
  [21, new URL('../meadow/preview.jpg', import.meta.url)],
])

export function thumbnail(id: number) {
  const a = document.createElement('a')
  // Omit the old captions baked into the bottom of the original captures.
  if ([13, 19, 20].includes(id)) a.className = 'crop'
  const img = document.createElement('img')
  img.src =
    previews.get(id)?.href ??
    new URL(`../../../docs/features/graphics/v1/demos/frames/${demoId(id)}.jpg`, import.meta.url).href
  img.alt = ''
  a.append(img)
  return a
}
export const demoId = (id: number) => 'D' + String(id).padStart(2, '0')
