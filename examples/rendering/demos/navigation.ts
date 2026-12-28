export const series = [
  { title: '풍경과 빛', ids: [8, 6, 1, 21, 13, 19, 20] },
  { title: '렌더링 비교', ids: [4, 7, 2, 5, 10, 16] },
  { title: '엔진 기능 시험', ids: [3, 11, 12, 14, 15, 17, 18] },
]
export function neighbor(id: number, by: number) {
  const { ids } = series.find((s) => s.ids.includes(id))!
  return ids[(ids.indexOf(id) + by + ids.length) % ids.length]
}

export function thumbnail(id: number) {
  const a = document.createElement('a')
  // Omit the old captions baked into the bottom of the original captures.
  if ([13, 19, 20].includes(id)) a.className = 'crop'
  const img = document.createElement('img')
  img.src =
    id === 21
      ? new URL('../meadow/preview.jpg', import.meta.url).href
      : new URL(`../../../docs/features/graphics/v1/demos/frames/${demoId(id)}.jpg`, import.meta.url)
          .href
  img.alt = ''
  a.append(img)
  return a
}
export const demoId = (id: number) => 'D' + String(id).padStart(2, '0')
