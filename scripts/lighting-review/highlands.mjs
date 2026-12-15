// The scans are optional. Define the viewpoints independently so the
// unmodified engine at the pinned commit can frame the exact same shot.
export const highlandBase = '13e97efa1a1747cd4c51f0ac295003b621a2c1f6'
export const highlandGroups = [
  {
    file: '06-skye',
    name: '스카이',
    views: ['outcrop', 'daybreak', 'trailbed', 'pass', 'rimrock'],
    trace: ['outcrop', 'pass', 'trailbed'],
  },
  { file: '03-krossa', name: '크로사', views: ['outcrop', 'strand', 'moss', 'braids'], trace: [] },
  {
    file: '04-stokksnes',
    name: '스토크스네스',
    views: ['outcrop', 'strand', 'dawn', 'tide'],
    trace: [],
  },
  {
    file: '05-landmannalaugar',
    name: '란드만날뢰이가르',
    views: ['outcrop', 'talus', 'crest', 'snowfield', 'shelter'],
    trace: ['outcrop', 'crest', 'talus', 'snowfield'],
  },
  { file: '00-rime', name: '라임 계곡', views: ['outcrop', 'arrival', 'rimrock'], trace: [] },
  { file: '01-boreal', name: '보리얼', views: ['outcrop', 'arrival'], trace: [] },
  { file: '02-solace', name: '솔러스 분지', views: ['outcrop', 'crossing', 'rimrock'], trace: [] },
]
export const fieldNotes = {
  '06-trailbed':
    '지면에서 1.1m 높이로 걷는 길을 바라봅니다. 길 가운데의 마모와 자갈, 풀밭 가장자리의 그늘을 비교하세요.',
  '03-strand':
    '낮은 역광에서 물을 머금은 퇴적물과 바위가 만들어 낸 그늘을 봅니다. 지면 반사광을 꺼서 그늘의 밝기를 비교하세요.',
  '04-strand':
    '검은 모래 위에서 낮게 내려다본 물가입니다. 물 쪽으로 갈수록 젖은 모래의 광택이 강해집니다.',
  '05-snowfield':
    '계곡 안쪽의 눈과 드러난 유문암을 봅니다. 능선이 햇빛을 가린 자리와 볕을 받은 눈의 색을 비교하세요.',
  '05-talus':
    '지면 위 74cm에서 본 화산암과 이끼입니다. 발치 작은 돌에서 멀리 보이는 퇴적층까지 색이 어떻게 이어지는지 살펴보세요.',
  '06-outcrop':
    '현무암의 갈라진 면과 풀밭이 만나는 곳입니다. 경로 추적 화면에서 바위 틈으로 들어오는 빛을 확인하세요.',
  '06-daybreak': '원래 탐방로의 첫 장면입니다. 길을 따라 난 자갈과 양옆에 드러난 암벽을 살펴보세요.',
  '06-pass':
    '길 아래의 그늘과 건너편 절벽의 볕을 함께 봅니다. 하늘광을 끄면 그늘 속의 색이 어떻게 달라지는지 비교할 수 있습니다.',
  '06-rimrock':
    '같은 노두를 반대편에서 봅니다. 습기가 남는 윗면에는 풀과 이끼가 끼고 수직면은 바위 결이 드러납니다.',
  '03-outcrop': '낮은 용암층에 붙은 이끼와 강 쪽으로 갈수록 짙어지는 젖은 자갈을 살펴보세요.',
  '03-moss':
    '기존 강변 카메라입니다. 역광에서도 이끼와 물의 반사광을 구별할 수 있게 표면의 거칠기를 나눴습니다.',
  '03-braids': '물길이 여러 갈래로 나뉘는 곳입니다. 원경은 지형의 경사와 높이에 따른 색을 유지합니다.',
  '04-outcrop':
    '앞쪽의 낮은 용암층부터 검은 모래, 반사되는 수면과 뒤쪽 바위산까지 이어지는 해안선입니다.',
  '04-dawn': '해안 잔디 사이로 비치는 검은 모래와 자갈의 비율을 살펴보세요.',
  '04-tide': '물가의 젖은 띠와 마른 모래의 하이라이트 폭을 비교할 수 있는 지점입니다.',
  '05-outcrop':
    '철 산화물과 응회암의 색을 주변 낙석에도 반영했습니다. 경로 추적으로 돌 아래와 틈새의 간접광을 비교해 보세요.',
  '05-crest':
    '발치의 화산 자갈과 멀리 쌓인 눈을 한 장면에서 볼 수 있습니다. 기존 유문암 지층의 방향을 유지했습니다.',
  '05-shelter': '볕을 덜 받는 골짜기에 남은 눈과 능선의 드러난 지층을 확인하세요.',
  '00-outcrop':
    '고산 계곡의 완만한 사면에 낮은 용암층이 드러납니다. 햇빛 방향을 바꿔 층과 자갈의 높이를 확인하세요.',
  '00-arrival':
    '기존 호수 진입 장면입니다. 같은 위치에서 절차적으로 만든 바위와 화산암 스캔의 윤곽을 비교할 수 있습니다.',
  '00-rimrock': '호수 쪽으로 기운 바위의 그늘과 수면의 밝기를 살펴보세요.',
  '01-outcrop':
    '동쪽 사면의 그늘 속 바위와 구조물 너머의 밝은 하늘을 동시에 봅니다. ‘태양 반대편’을 선택해 균열을 살펴보세요.',
  '01-arrival': '기존 호수 상공에서 본 계곡입니다. 가까운 지점을 보려면 호수 동쪽의 암벽을 선택하세요.',
  '02-outcrop':
    '붉은 고원에는 사암과 마른 흙, 모래와 자갈을 썼습니다. 낮은 햇빛이 암벽의 가장자리를 비춥니다.',
  '02-crossing':
    '기존 카메라가 교각에 접근하는 장면입니다. 사암층이 능선에서 드러나는 위치와 그림자를 살펴보세요.',
  '02-rimrock':
    '교각 옆에 노출된 사암층을 가까이에서 봅니다. 바닥의 단단한 껍질과 느슨한 자갈이 섞입니다.',
}
export function reviewPose(doc, id) {
  if (id !== 'arrival' && id !== 'crossing') return doc.bookmarks?.find((b) => b.id === id)
  const { at, ...pose } = doc.camera[id === 'arrival' ? 0 : 1]
  return {
    id,
    label: id === 'arrival' ? '계곡 진입' : '고가교 진입',
    frame: Math.round(at * 24),
    ...pose,
  }
}
