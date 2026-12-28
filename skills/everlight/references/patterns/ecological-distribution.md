---
id: patterns/ecological-distribution
kind: pattern
parent: patterns
title: 서식 조건으로 군락 배치하기
summary: 지형과 빛으로 밀도를 정하고 수종·수령·지피층을 함께 조율한다.
keywords: [vegetation placement, ecological distribution, scatter, procedural scattering, dense forest, habitat, procedural vegetation, forest distribution, rock placement, path clearance, 식생 배치, 숲, 설원, 바위 배치]
related: [fundamentals/spatial-fields, patterns/large-scale-instancing, guides/photorealistic-vegetation, guides/basalt-reach]
guideRefs: [rendering/wilderness#habitat, rendering/basalt#slots]
tests: [examples/rendering/meadow/germination.test.ts, examples/rendering/meadow/watershed.test.ts, examples/rendering/meadow/meadow.test.ts, examples/rendering/basalt/island.test.ts]
---

1. [조사 원본](../../../../examples/rendering/meadow/land.ts)에서 공통 높이, 경사, 수분과 노출 조건을 정한다. 큰 지형으로 숲의 범위를 결정하고 작은 변동으로 숲 가장자리와 빈터를 만든다. 한 난수를 크기·나이·방향에 재사용하면 키가 큰 나무가 모두 같은 쪽을 본다.
2. 균일 격자 안에서 후보 위치를 흔들고 지역 확률로 채택한다. D21의 수목 4m 격자와 구도용 고정 수목은 작품의 값이다. 최소 간격이 필요한 건물이나 큰 바위는 인접 셀까지 검사하고 경계에서 동일한 우선순위로 승자를 정한다.
3. 채택한 수관과 그늘을 하층의 입력으로 돌려준다. 숲 아래에는 다른 지피종과 낙엽을 둔다. [야생화 후보](../../../../examples/rendering/meadow/germination.ts)처럼 어떤 세부 난수로도 자랄 수 없는 후보만 미리 거른다. 불확실하면 남긴다.
4. 설원에 옮길 때는 바람받이 능선, 눈이 쌓인 골, 수관 아래를 다른 분포로 만든다. 수종별 수, 연령 분포, 맨땅 비율과 군락 경계를 비교한다. 밀도 지도를 고친 뒤 먼 숲까지 재배치되면 시드와 캐시 범위를 먼저 확인한다.

### 바위 사이에 길을 낼 때

[D22의 조사](../../../../examples/rendering/basalt/island.ts)는 8m 셀마다 0.5m 간격의 후보를 둔다. 길과 해안이 풀의 밀도를 먼저 정한다. 고갯길의 큰 바위를 배치하고 같은 균열 주위에 작은 파편을 흩뿌린다. 바위가 차지한 자리와 그늘을 반영한 다음 식생을 채택한다. `farSurface.white`에 월드 격자 좌표를 주고 위치·채택·크기에 서로 다른 시드를 쓴다.

[배치와 통행 시험](../../../../examples/rendering/basalt/island.test.ts)에서 같은 후보가 한 번만 생성됐는지 본다. Float32에 저장한 위치가 반올림되어 이웃 셀 경계에 걸릴 수 있다. 원래 후보의 격자 좌표와 시드로 소유권을 확인한다.

새 레벨에서는 자갈을 밟고 지나가는지, 이웃 셀의 큰 바위에도 막히는지, 바위 위로 올라가면 통과할 수 있는지 확인한다. 충돌을 현재 보이는 목록에만 의존시키면 시선을 돌릴 때 길도 달라진다.
