export const crew = [
  [
    '여울',
    '기관사',
    '출발 신호',
    '공격 가속',
    '첫차가 떠나요. 편지는 제가 맡을게요.',
    '새벽 첫 기적을 울릴 때면 늘 국장님을 생각해요.',
  ],
  [
    '단비',
    '호송원',
    '우산 아래',
    '광역 피해 감소',
    '비가 오네요. 제 우산, 같이 써요.',
    '오늘은 우산을 두고 왔어요. 비가 그친 걸 알려드리려고요.',
  ],
  [
    '온유',
    '의무관',
    '온기 처방',
    '최저 체력 회복',
    '커피 대신 따뜻한 차는 어때요?',
    '구급함에 찻잎을 숨겨 뒀어요. 지치는 밤이면 찾아오세요.',
  ],
  [
    '라온',
    '전신기사',
    '무음 구간',
    '적 시전 차단',
    '바다 건너에서 신호가 왔어요!',
    '처음 배운 부호는 안녕이었어요. 이제는 내일 또 봐요, 라고 보낼래요.',
  ],
  [
    '미로',
    '지도사',
    '길잡이별',
    '후열 집중 표식',
    '별 하나를 더 그려 넣었어요.',
    '길을 잃었던 밤에 그린 지도예요. 돌아올 곳에 별을 달았죠.',
  ],
  [
    '소하',
    '정비사',
    '볼트 해제',
    '장갑 감소',
    '바퀴 소리, 어제보다 가볍죠?',
    '작은 나사 하나도 제자리가 있더라. 내 자리도 여기겠지?',
  ],
  [
    '유리',
    '집배원',
    '샛길 배달',
    '후열 기습',
    '가장 먼 집부터 다녀올게요.',
    '반송됐던 편지를 드디어 전했어. 그 사람의 표정을 보여 주고 싶다.',
  ],
  [
    '해진',
    '등대지기',
    '등불 정화',
    '약화 해제와 면역',
    '불빛이 보이면 손을 흔들어 줘요.',
    '불을 켜는 건 작은 약속이에요. 당신이 돌아올 때까지 여기 있겠다고.',
  ],
].map(([name, role, skill, effect, line, letter], id) => ({
  id,
  name,
  role,
  skill,
  effect,
  line,
  letter,
  team: id < 4 ? '해안 우편국' : '등대 우편국',
}))
export const items = {
  ink: '야광 잉크',
  coin: '우편환',
  ticket: '승차권',
  book: '교본',
  stamp: '기념 우표',
  invite: '초대장',
  seal: '교환 인장',
  tea: '홍차',
  flower: '압화',
}
export type Item = keyof typeof items
export type Loot = Partial<Record<Item, number>>
export const describe = (x: Loot) =>
  Object.entries(x)
    .map(([k, v]) => items[k as Item] + ' × ' + v)
    .join('  ·  ')
export const chapters = ['유리 해안선', '꺼진 등대선']
export const enemies = ['태엽 까마귀', '잔향 해파리', '무인 기관차']
export const stations = [
  '유리 부두',
  '파도 우체국',
  '해무 대교',
  '등불 언덕',
  '침묵 터널',
  '새벽 종점',
  '연습 선로',
].map((name, id) => {
  const boss = id % 3 === 2,
    train = id === 6
  const repeat: Loot = train
    ? { ticket: 3 }
    : id === 1
      ? { ink: 2 }
      : id === 0
        ? { coin: 100, invite: 1, tea: 1 }
        : boss
          ? { stamp: 2, invite: 2, coin: 100 }
          : { book: 2, flower: 1, coin: 80 }
  const first: Loot = train ? {} : { invite: 2, coin: 120 }
  return {
    id,
    name,
    number: train ? 'FREE' : (id < 3 ? '1-' : '2-') + ((id % 3) + 1),
    boss,
    repeat,
    first,
    cost: train ? 0 : 1,
    foes: train ? [0] : [boss ? 2 : 0, ...(id === 0 ? [] : [1])],
    hp: [470, 510, 640, 570, 650, 820, 130][id],
    hit: [130, 95, 112, 105, 110, 125, 12][id],
    armor: !train && id >= 3 ? 6 : 0,
    curse: id === 4 || id === 5,
    reply: [
      '기적 소리에 갈매기가 돌아왔습니다. 등대의 소녀에게 이 소식을 전해 주세요.',
      '젖은 봉투가 마르자, 그리운 주소가 보였어요. 잉크를 조금 동봉합니다.',
      '안개 너머 신호가 보입니다. 다음 열차는 등대선으로 보내 주세요.',
      '낡은 등불에 기름을 채웠어요. 터널 건너편이 보이나요?',
      '어둠 속을 달려온 당신의 발소리가 먼저 들렸습니다. 이제 한 정거장이에요.',
      '그날 빨간 우산을 들고 기다리던 아이예요. 아버지의 마지막 편지가 드디어 도착했어요. 이제 제가 매일 아침 등대의 불을 밝힐게요. 고마워요, 국장님.',
    ][id],
  }
})
export const gear = [
  ['회중시계', '장신구', 6],
  ['유리 나침반', '장신구', 9],
  ['우편 제복', '제복', 4],
  ['방풍 코트', '제복', 7],
] as const
export type Member = { id: number; lv: number; rank: number; skill: number; bond: number }
export const member = (id: number): Member => ({ id, lv: 4, rank: 0, skill: 1, bond: 0 })
export const health = (level: number) => 90 + level * 5
export const power = (m: Member, equipment: number[]) =>
  12 + m.lv * 2 + gear.reduce((v, g, i) => v + (equipment[i] === m.id ? g[2] : 0), 0)
export const potency = (id: number, lv: number) =>
  [2, 85, 64, 2, 35, 8, 88, 3][id] + (lv - 1) * [1, 5, 15, 1, 10, 2, 20, 1][id]
export const units = ['배', '%', ' HP', '초', '%', '', ' HP', '초']

export const usage: Record<Item, string> = {
  coin: '상점과 레벨 업에 쓰는 화폐',
  ink: '목표 레벨당 3개 사용',
  ticket: '일반 역 출격에 한 장 필요',
  book: '스킬 강화에 사용',
  stamp: '레벨 5에서 두 장으로 돌파',
  invite: '한 장으로 대원 한 명 모집',
  seal: '두 개로 미보유 대원 영입',
  tea: '선물하면 호감도 +1',
  flower: '선물하면 호감도 +2',
}
