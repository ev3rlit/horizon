// Each pair changes one property. All camera poses live in the world files.
export const studies = [
  {
    id: 'moss',
    focus: [0.21, 0.81],
    world: '03-krossa',
    frame: 0,
    reference: 'lava-01',
    name: '이끼와 용암',
    title: '이끼가 남는 면',
    property: 'terrain.cover',
    off: 0,
    caption:
      '전경의 돌 윗면과 그 아래 틈을 비교하세요. 이끼가 모든 면을 덮으면 바위의 모서리와 돌 사이의 깊이가 잘 읽히지 않습니다.',
    math: '위쪽 법선 성분, 고도와 여러 크기의 표면 무늬로 피복률을 계산합니다. 햇빛과 바위의 위치, 풀 개체는 고정했습니다.',
    path: 'src/three/tundra.ts',
  },
  {
    id: 'water',
    focus: [0.7, 0.8],
    world: '03-krossa',
    frame: 492,
    reference: 'river-08',
    name: '빙하수',
    title: '강 안의 또 다른 물길',
    property: 'water.sediment.density',
    off: 0,
    unit: ' m⁻¹',
    caption:
      '여러 갈래가 모이는 곳에서 물빛을 따라가 보세요. 물속을 떠다니는 가루가 흐르는 방향으로 밝은 띠를 만듭니다.',
    math: '빛이 물속을 지난 거리를 수심과 시선 각도로 추정합니다. 투과율 exp(−σℓ)로 바닥색과 부유물 색을 섞습니다. 흐름은 시각적 근사입니다.',
    path: 'src/three/shading.ts',
  },
  {
    id: 'veil',
    focus: [0.56, 0.54],
    world: '03-krossa',
    frame: 720,
    reference: 'mist-02',
    name: '골안개',
    title: '능선 사이로 드러나는 거리',
    property: 'environment.mist.density',
    off: 0,
    unit: ' km⁻¹',
    caption: '먼 산 위의 눈과 계곡 바닥 사이를 살펴보세요. 얇은 안개가 겹친 능선을 하나씩 분리합니다.',
    math: '고도에 따른 밀도를 삼각형으로 놓고 시선이 통과하는 총량을 적분합니다. 그 안에서 밀도에 비례해 네 곳을 골라 구름 그림자와 습도를 읽습니다.',
    path: 'src/three/mist.ts',
  },
  {
    id: 'grass',
    focus: [0.37, 0.79],
    world: '04-stokksnes',
    frame: 0,
    reference: 'shore-02',
    name: '해안 사초',
    title: '모래 위에 생기는 크기의 기준',
    property: 'meadows',
    off: [],
    caption:
      '모래 언덕 위의 낮은 풀과 멀리 솟은 봉우리를 번갈아 보세요. 전경의 익숙한 크기가 먼 산의 높이를 짐작하게 합니다.',
    math: '시드와 군락 경계가 사초를 놓을 후보를 정합니다. 실제 지면과 수위를 검사한 뒤 줄기 길이와 방향을 달리해 인스턴스로 그립니다.',
    path: 'packages/engine/src/meadow.ts',
  },
  {
    id: 'mirror',
    focus: [0.59, 0.71],
    world: '04-stokksnes',
    frame: 300,
    reference: 'shore-08',
    name: '석호 반영',
    title: '수면 아래로 이어지는 산',
    property: 'render.passes.reflections',
    off: false,
    caption:
      '산기슭에서 반영으로 넘어가는 윤곽을 보세요. 두 장의 물결과 조명은 같습니다. 왼쪽은 반사광을 지평선 색으로 근사합니다.',
    math: '수면 대칭 카메라로 장면을 다시 그립니다. 클리핑 평면으로 수면 아래 물체를 배제하고, 수면을 비스듬히 볼수록 반사 비율을 높입니다.',
    path: 'src/three/oblique.ts',
  },
  {
    id: 'layers',
    focus: [0.56, 0.74],
    world: '05-landmannalaugar',
    frame: 156,
    reference: 'fold-08',
    name: '광물색',
    title: '깎인 능선에 남은 암층',
    property: 'terrain.strata.strength',
    off: 0,
    caption: '계곡 양쪽을 따라 이어지는 황토색과 비탈을 타고 떨어지는 가는 붉은 선을 구분해 보세요.',
    math: '기울어진 지층 평면을 불규칙하게 휘게 합니다. 내리막을 따라 생기는 무늬는 월드에 고정한 네 방향의 투영을 비탈 방향에 맞춰 섞습니다.',
    path: 'src/three/tundra.ts',
  },
  {
    id: 'snow',
    focus: [0.45, 0.73],
    world: '05-landmannalaugar',
    bookmark: 'shelter',
    reference: 'fold-11',
    name: '잔설',
    title: '같은 높이에서 눈이 남는 곳',
    property: 'terrain.snowDrift',
    off: 0,
    caption:
      '능선의 등과 골에 쌓인 눈을 비교하세요. 태양이 움직일 때 눈까지 따라 움직이지 않도록 장기적인 지형 효과를 따로 계산했습니다.',
    math: '31.25 m, 125 m, 375 m 떨어진 마주 보는 이웃의 평균 높이에서 중심의 높이를 뺍니다. 골짜기와 북향 사면의 잔설을 강조합니다.',
    path: 'packages/engine/src/shelter.ts',
  },
  {
    id: 'shore',
    focus: [0.77, 0.91],
    world: '04-stokksnes',
    frame: 0,
    reference: 'shore-07',
    name: '젖은 모래',
    title: '웅덩이 가장자리에서 보이는 모래',
    property: 'water.shoreDepth',
    off: 0,
    unit: ' m',
    caption:
      '세부 4×를 누르고 오른쪽 아래 웅덩이에서 분할선을 움직여 보세요. 물 높이와 지형을 고정한 채 얕은 물 아래로 비치는 모래의 범위를 조절합니다.',
    math: '지면의 삼각형에서 보간한 수심을 전이 깊이로 나눕니다. 모래 요철에 따라 물이 드러나는 시작점을 바꾸고 smoothstep으로 바닥과 수면을 섞습니다.',
    path: 'src/three/shading.ts',
  },
]
export function variants(source, study) {
  const b = JSON.parse(source)
  const a = structuredClone(b)
  const path = study.property.split('.')
  const key = path.pop()
  const parent = path.reduce((obj, name) => (obj[name] ??= {}), a)
  const on = parent[key] ?? true
  parent[key] = study.off
  const mark = study.bookmark ? b.bookmarks.find((p) => p.id === study.bookmark) : null
  if (study.bookmark && !mark) throw Error(study.bookmark)
  const frame = mark?.frame ?? study.frame
  const label = (value) =>
    Array.isArray(value)
      ? value.length + '개 군락'
      : typeof value === 'boolean'
        ? value
          ? '켜짐'
          : '꺼짐'
        : String(value) + (study.unit ?? '')
  return { a, b, frame, left: label(study.off), right: label(on) }
}
