// Keep both pickers independent of the GPU modules until the scene is opened.
export const scanChoices = [
  { id: 25, title: '거대 구조물', observation: 'tower', edit: '스캔 끄기' },
  { id: 26, title: '검은 사막', observation: 'basin', edit: '해 반전' },
] as const

export const scanModes = [
  { policy: 'virtual', label: '가상화 GI' },
  { policy: 'direct', label: '직접광' },
  { policy: 'hybrid', label: '하이브리드' },
] as const

export function scanPolicy(params: URLSearchParams) {
  return scanModes.find((mode) => mode.policy === params.get('renderer'))?.policy ?? 'virtual'
}
