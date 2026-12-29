# 878개를 구성하는 공통 함수와 세부 설계

[02 전체 설계](contract.ko.md) · [ID별 배정](targets-878.tsv) · [01 관찰점과 시작 필드](families.ko.md) · [근거와 합격 조건](quality.ko.md)

**단위는 원인이 같은 무늬다.** 예를 들어 헤링본의 맞물림은 조각 좌표에서 한 번 정한다. 그 좌표에 기공을 넣으면 벽돌, 결을 넣으면 마루가 된다. 줄눈까지 결이 번지면 좌표가 잘못된 것이다. 양쪽에서 시드만 바뀐 같은 에셋을 세는 일도 방지한다.

아래 영문 단어는 **제작 설계에서 사용하는 함수의 역할**이다. 목록을 읽는 렌더러나 전용 문법을 추가하지 않는다. 03은 이 선택을 [기존 함수 본문](composition.ko.md)으로 작성하고, 단일 기존 호출과 같은 경우 그 호출을 그대로 쓴다. 여러 곳이 실제로 공유하는 본문만 이름 붙여 추출한다. 표에서는 최초 합성 두 가지와 결합 방식 하나를 고정한다. 관측으로 반증되면 대안, 변경 전후 값과 영향받는 ID를 남기고 본문을 교체한다. 공통 규격을 유지한 채 분기와 층을 더할 수 있다.

## 같은 뜻을 여러 재료에서 쓰는 방법

좌표 입력은 각자 `at`을 받는 함수에 한해 명시한다. 실물 좌표 m를 쓰고 `sizeM`, 축별 피치, 방향, 강도, 종횡비, 경계 조건, 국소 시드를 역할에 맞게 노출한다. 아래 연결은 조립 후보이고 각 호출의 명시 인자 및 포트는 공개 등록부에서 검사한다. `fill`은 피복 [0,1], `profile`은 물리 깊이를 적용하기 전 단면 [0,1]이다. 필요할 때만 국소점 `local`, 조각별 `choice`를 더 내보낸다. `cellId`는 분포 선택에 쓰고 영속 키로 쓰지 않는다.

| 역할 | 기존 공개 호출로 작성할 본문 | 재료 간에 바꿔 끼울 부분 |
| --- | --- | --- |
| joint | `transform` 후 `tileSampler.point`와 `tilePattern.tile` 또는 `brickPattern.brick`을 같은 치수로 묶는다. 교대 배치는 `repeat`과 `checker`로 두 방향을 가르고 `shape.mask`로 끝을 닫는다. | 단·행 이동과 조각별 방향을 분리한다. 행마다 접점이 일치하는지 검사한다. |
| grain | `cells.distance` 또는 `scatter.mask`의 대·소입자 두 분포에 `smooth`와 `combine`을 적용한다. `cells.random`으로 낱알별 표면 변형을 선택한다. | 돌출·함몰의 부호, 입경과 섞이는 비율을 독립적으로 바꾼다. |
| band | `transform`과 `warp`를 거친 `stripes.mask` 또는 방향성 `gabor`를 `curve`로 성형한다. | 골강판의 주름과 모래 파문의 피치는 같은 길이 입력이다. 파형, 결 방향과 광택 반응만 교체한다. |
| patch | `fractal` 대역을 `levels`로 자르거나 `scatter`의 국소 분포에 `shape`·`path`를 결합한다. | 조각 편평도·가장자리 침식·겹침 순서를 보존한다. 원본의 개별 윤곽을 상수로 옮기지 않는다. |
| fissure | `warp`한 `cells.edge`에 `smooth`를 쓰고 다른 길이 대역의 가지를 `path.mask`와 교차한다. | 가지의 길이와 연결, 홈의 폭과 깊이를 구분한다. 주름·암석 절리·수축 균열에 재사용한다. |
| vein | `bezier`나 `path.mask`의 굵은 가지에 `warp`한 가는 가지를 합친다. `combine`으로 부모 가지 근처에서만 새 가지를 남긴다. | 꺾임, 분기 위치, 끝의 감쇠는 구조이고 색·융기는 응답이다. |
| strand | `gabor` 또는 `stripes.mask`와 `path.mask`를 반복한다. 끝단과 방향 분산을 별도 피복으로 만든다. | 섬유 폭, 길이, 다발, 눕는 방향을 나눠 초지·털·긁힘에 함께 사용한다. |
| weave | `weavePattern.warp`·`weft`·`over`·`relief`를 분기한다. 능직은 반복 좌표의 행별 위상, 니트는 `path`의 고리로 교차 순서를 바꾼다. | 교차 높이와 색 반복을 분리한다. 실의 위아래가 바뀌어도 인쇄가 움직이면 안 된다. |
| growth | `point`·`transform`·`warp`로 절단면과 옹이 주위의 좌표를 만들고 `axis`·`stripes`·`gabor`로 연륜과 도관을 분기한다. | 목재의 절단 방향과 수종별 간격을 분리한다. `annualRing`·`knot`·`woodFiber` 효과와 같은 부분은 한 번만 쓴다. |
| pool | 먼저 만든 단면에서 낮은 곳을 `remap`·`smooth`로 고른 뒤 별도 `noise` 경계와 결합한다. 흐름·이웃·누적량이 필요할 때만 [상태와 래스터](execution.ko.md)로 보충한다. | 젖은 구역, 미세 퇴적, 부식 및 이끼에 같은 선택을 쓴다. 물질과 지속 시간은 각자 정한다. |

[현재 등록부](../../../../packages/rendering/src/features/material/primitives.ts) · [좌표와 무늬](../../../../packages/rendering/src/features/material/operators.ts) · [효과 모음](../../../../packages/rendering/src/features/material/collection.ts). 각 `@1`의 `build`를 모두 펼칠 수 있는 것은 아니다. 여러 연산을 숨기는 고수준 함수는 공개 본문과 동등성 시험을 먼저 만들고 변환할 수 없는 부분은 [연산 도입 절차](contract.ko.md#core)에 남긴다. `fill`과 `profile`은 결과의 역할이며 `surface@1`에 새 필드를 쓰지 않는다.

### 결합의 방향과 배제 조건

먼저 A가 차지한 위치와 단면을 만들고 B에 전달한다. 단면을 m로 펼친 중간 높이를 H, B의 피복을 b, 정규화된 단면을 p, 관측한 진폭을 h m라 한다. 실제로는 고정한 깊이 범위에서 비율 연산을 만들고 `surface.depthM`·`coat.riseM`에서 m로 복원한다. 역방향 홈의 기준면·부호와 범위 밖 결과도 기록한다. 단위 없는 덧셈으로 m와 비율을 섞지 않는다.

| 선택 | 공개 합성에서 바뀌는 값 | 대조 |
| --- | --- | --- |
| raise | H에 h·b·p만큼 국소 융기를 더하고 같은 위치의 기울기를 재계산 | h=0이면 높이는 원본과 같다. 젖음만 추가했을 때 입자의 위치는 같다. |
| cut | H에서 h·b·p를 뺀다. 절단면과 바닥의 거칠기를 별도로 선택한다. | 같은 피복으로 raise와 cut을 교체하면 높이 변화의 부호가 뒤집힌다. |
| inside | A의 조각 좌표에서 B를 계산하고 A 내부에서만 노출한다. 조합형 패턴이면 이웃 위상을 같이 쓴다. | 줄눈·외부·다른 조각의 표본이 달라지면 실패다. |
| inlay | `mixColor` 또는 `pigment` 및 거칠기에 b를 보낸다. 기본은 같은 높이다. | 인쇄나 연마된 칩을 껐을 때 불필요한 기복 변화가 없어야 한다. |
| cover | A와 B가 만든 표면을 `coat@1`에 주고 b·강도, `follow`, `riseM`로 부착한다. | 강도 0과 1, 두 층 순서 교체를 검사한다. 기재를 바꿔도 독립 피복은 유지한다. |
| polish | b와 방향으로 거칠기·반사 방향을 바꾼다. 마모로 깎이는 깊이는 별도 cut이다. | 광원 각도에 따른 띠와 같은 높이를 함께 확인한다. |
| open | A와 B가 정의한 실선의 합집합을 남기고 나머지를 구멍으로 전달한다. | 사선·후면·그림자·깊이까지 통과해야 한다. 가림만 어둡게 칠하면 실패다. |

**예외 처리.** 국소 좌표가 없는 공급자에서 `inside`를 쓰려면 명시적 `transform`·`repeat`로 같은 조각 좌표를 구성하거나 해당 연결을 거절한다. 측정되지 않은 높이를 임의로 만들지 않는다. `open`의 불투명도·실루엣은 현재 `surface@1` 옵션에 없으므로 형상 또는 공개 가시성 경로와 연결한다. `pool`은 이미 계산한 단면만 읽고, 같은 시점에서 자기 출력을 다시 읽지 않는다.

<a id="routes"></a>
## 세부 경로별 배정

137개 세부 경로와 세부분류를 모르는 11개 중분류별 경로에 각각 한 줄을 배정했다. F 번호는 [01의 공식 상위 경로](families.ko.md), D 번호는 이 설계의 검토 위치다. A와 B는 첫 조립, 시험 열은 [우선 판정할 관측값](quality.ko.md#measure)이다. 마지막 열은 01의 미측정 가설이다. 이 표를 고정 원본과 결합한 [878개 행](targets-878.tsv)에서 예외와 개별 대조 대상을 찾을 수 있다.

| 경로 | 군 | 세부 분류 | 수 | A | B | 결합 | 시험 | 확인할 차이 |
| --- | --- | --- | ---: | --- | --- | --- | --- | --- |
| D001 | F01 | Aggregate-Embedded Asphalt | 1 | grain | grain | raise | size | 골재 입경별 노출률과 돌출 높이 |
| D002 | F01 | Cracked Asphalt | 2 | grain | fissure | cut | network | 균열의 분기 수·폭과 패인 깊이 |
| D003 | F01 | Fresh Asphalt | 2 | grain | grain | cut | size | 결합재가 메운 면적과 잔기공 간격 |
| D004 | F01 | Worn Road Surface | 10 | grain | band | polish | lobe | 주행 띠 안팎의 노출률과 광택 차이 |
| D005 | F01 | **세부분류 없음** | 1 | grain | patch | cover | area | 길 가장자리·골재·보수 흔적 중 주된 원인부터 판별 |
| D006 | F02 | Damaged Roads | 2 | patch | grain | cut | step | 포트홀의 꺼짐과 가장자리 파편의 높이 차 |
| D007 | F03 | Race Tracks | 2 | band | grain | polish | axis | 진행선에 따른 마찰 흔적과 차선 경계 |
| D008 | F03 | Tarred Gravel | 2 | grain | grain | raise | size | 자갈 사이 역청의 연결 비율과 돌출량 |
| D009 | F04 | Basketweave | 2 | joint | joint | inside | axis | 묶음 안 조각 수와 묶음별 방향 교대 |
| D010 | F04 | Decorative Bond | 5 | joint | patch | inlay | pitch | 장식 단위의 반복·대칭과 채움 벽돌 차이 |
| D011 | F04 | Herringbone | 10 | joint | joint | inside | pitch | 두 방향의 접합각과 꺾이는 줄눈의 연속성 |
| D012 | F04 | Running-Bond | 64 | joint | grain | cut | pitch | 단별 엇갈림 비율과 세로 줄눈의 반복 거리 |
| D013 | F04 | **세부분류 없음** | 3 | joint | patch | inside | axis | 방향 히스토그램과 단의 정렬 여부부터 판별 |
| D014 | F05 | Cast-Stone Block | 5 | joint | grain | inside | size | 성형 모서리의 반경과 면 안의 골재 크기 |
| D015 | F05 | Concrete Block (CMU) | 5 | joint | grain | cut | size | 블록 길이 대비 깊은 기공·줄눈 폭 |
| D016 | F05 | Concrete Brick | 4 | joint | grain | inside | pitch | 벽돌 단수와 성형면의 입자 균일성 |
| D017 | F05 | Facade Panels | 4 | joint | patch | cut | pitch | 패널 경계와 고정 구멍의 상대 위치 |
| D018 | F05 | Herringbone Pavers | 5 | joint | joint | inside | axis | 지그재그 방향에 따른 포장재 끝의 맞물림 |
| D019 | F05 | Interlocking Pavers | 22 | joint | patch | inside | network | 요철의 대응과 이웃 조각의 빈틈·겹침 |
| D020 | F05 | **세부분류 없음** | 6 | joint | patch | inlay | pitch | 포장·벽·패널 중 실제 조각의 방향과 치수부터 판별 |
| D021 | F06 | Ashlar & Coursed Stone | 7 | joint | fissure | cut | step | 돌 높이의 단별 편차와 수평 맞춤 |
| D022 | F06 | Sandstone Brick & Block | 16 | joint | band | inside | axis | 잘린 면에서 사암 결의 방향과 침식 깊이 |
| D023 | F07 | Glossy Glazed | 6 | joint | grain | polish | lobe | 유약 반사 띠의 폭과 줄눈에서 끊기는 위치 |
| D024 | F08 | **세부분류 없음** | 3 | joint | grain | cut | size | 무유약 면의 기공 밀도와 모서리 닳음 |
| D025 | F09 | **세부분류 없음** | 14 | band | grain | cut | step | 구운 흙의 색 편차와 성형·겹침의 실제 단면 |
| D026 | F10 | Mosaic | 1 | joint | patch | inlay | area | 낱조각 크기·색 군집과 줄눈의 연결 |
| D027 | F10 | Terrazzo | 2 | grain | patch | inlay | step | 연마면의 칩 면적과 높이 단차의 독립성 |
| D028 | F11 | Bare Cast | 25 | patch | grain | cut | size | 거푸집 자국·기포의 지름과 깊이 분포 |
| D029 | F11 | Board-Form & Panels | 6 | joint | growth | inside | pitch | 판재 이음과 결의 전사 방향·반복 간격 |
| D030 | F11 | Exposed Aggregate | 18 | grain | grain | raise | size | 노출 골재 크기와 바인더 침식 깊이 |
| D031 | F11 | Painted Concrete | 4 | grain | patch | cover | area | 도막 두께·벗겨짐과 바탕 요철의 잔존율 |
| D032 | F11 | Rubble & Debris | 2 | patch | grain | raise | size | 깨진 모서리의 각도와 파편 크기 분포 |
| D033 | F11 | Stamped & Decorative | 4 | patch | joint | cut | pitch | 찍힌 문양 피치와 표면 미세결의 분리 |
| D034 | F11 | Trowel & Brushed Finish | 7 | patch | band | cut | axis | 흙손 자국이나 빗질의 방향·고랑 간격 |
| D035 | F12 | Bare Plaster | 34 | patch | grain | cut | size | 기공과 흙손 자국의 길이 대역 |
| D036 | F12 | Clay & Earth Plaster | 4 | patch | strand | raise | axis | 흙 입자·섬유와 수축 균열 간격 |
| D037 | F12 | Decorative Plaster | 1 | patch | joint | raise | pitch | 의도한 양각 반복과 불규칙한 마감결의 분리 |
| D038 | F12 | Painted Plaster | 10 | grain | patch | cover | lobe | 도장 경계 안팎의 색과 거칠기 변화 |
| D039 | F12 | Plaster Over Brick & Stone | 12 | joint | patch | cover | step | 박리 단차와 드러난 벽돌·돌 줄눈의 정렬 |
| D040 | F13 | Exposed Roots | 1 | patch | vein | raise | network | 뿌리 분기·굵기와 흙에 파묻히는 경계 |
| D041 | F13 | Forest Soil | 5 | grain | patch | cover | size | 유기물 입경과 흙의 작은 함몰 분포 |
| D042 | F13 | Leaf Litter | 9 | grain | patch | cover | area | 잎 크기·방향·겹침과 바탕의 노출률 |
| D043 | F13 | Mossy Ground | 1 | patch | pool | cover | area | 이끼 군집 폭과 습한 저지대의 상관 |
| D044 | F13 | Mulch & Wood Chips | 4 | grain | patch | raise | size | 나뭇조각의 종횡비와 쌓인 방향 |
| D045 | F13 | Pine Needle Litter | 1 | grain | strand | raise | axis | 침엽 길이와 다발 밀도·교차 순서 |
| D046 | F14 | Dry & Sparse Grass | 3 | patch | strand | cover | area | 맨땅 노출률과 마른 잎의 방향 편차 |
| D047 | F14 | Lush & Green Grass | 1 | patch | strand | raise | axis | 잎 길이별 피복과 사광에서의 자가 가림 |
| D048 | F15 | Coastal Gravel | 5 | grain | pool | cover | size | 물가의 자갈 원형도와 젖음 경계 |
| D049 | F15 | Crushed Aggregate | 7 | grain | fissure | cut | size | 파쇄 입자의 모서리 각도·입경 분포 |
| D050 | F15 | Driveway Gravel | 9 | grain | band | cut | step | 바퀴 띠 안팎의 다짐과 입자 간격 |
| D051 | F15 | River Pebbles | 5 | grain | grain | raise | size | 수마된 돌의 둥근 단면과 크기별 분포 |
| D052 | F15 | Sandy Gravel | 4 | grain | pool | cover | step | 모래에 묻힌 깊이와 자갈 사이의 미세결 |
| D053 | F15 | **세부분류 없음** | 1 | grain | patch | raise | size | 입도와 공극률로 쇄석·둥근 돌·혼합 여부 판별 |
| D054 | F16 | Cratered Regolith | 2 | patch | grain | cut | step | 분화구 지름 대비 테두리 높이와 함몰 깊이 |
| D055 | F16 | Lunar Surface | 12 | patch | grain | raise | size | 촬영 폭에 따른 큰 기복과 미세 표토의 분리 |
| D056 | F16 | Tracked Regolith | 6 | grain | patch | cut | pitch | 발자국·주행 궤적의 반복과 눌린 테두리 |
| D057 | F17 | Rocky Landscape | 3 | patch | fissure | cut | network | 노두 크기와 지형 경사에 따른 퇴적 |
| D058 | F17 | Rocky Paths & Trails | 7 | grain | band | cut | area | 통행 폭 안팎의 암편 크기·흙 노출 차이 |
| D059 | F17 | Stony Dirt | 5 | patch | grain | raise | size | 흙 바탕에서 돌이 드러난 면적·높이 |
| D060 | F17 | **세부분류 없음** | 8 | patch | grain | raise | step | 지형 기복과 독립 돌의 비중을 길이 대역별로 판별 |
| D061 | F18 | Beach & Coastal Sand | 12 | band | grain | raise | pitch | 잔물결 파장과 젖은 경계의 기울기 |
| D062 | F18 | Compacted & Trampled Sand | 8 | grain | patch | cut | step | 눌린 윤곽·깊이와 주변 밀려난 모래의 양 |
| D063 | F19 | Dirty & Muddy Snow | 5 | patch | pool | cover | area | 눈·진흙 경계와 오염의 깊이 의존성 |
| D064 | F19 | Fresh Snow | 1 | grain | grain | raise | lobe | 미세결이 원경에서 사라질 때의 반사 폭 |
| D065 | F19 | Trampled Snow | 1 | grain | patch | cut | step | 발자국의 압밀 깊이와 주변 뭉침 |
| D066 | F20 | Bare Dirt & Soil | 6 | patch | grain | raise | size | 작은 흙덩이의 크기와 바닥 노출률 |
| D067 | F20 | Compacted Soil | 7 | grain | band | polish | step | 누른 띠의 높이 분산과 주변 입경 |
| D068 | F20 | Cracked Dry Mud & Clay | 5 | grain | fissure | cut | network | 갈라진 조각의 지름과 말려 올라간 가장자리 |
| D069 | F20 | Tire-Tracked Mud | 2 | grain | joint | cut | pitch | 바퀴 폭·무늬 피치와 옆으로 밀린 점토 |
| D070 | F20 | Wet Mud | 4 | patch | pool | cover | area | 고인 물의 경계와 지면 높이의 일관성 |
| D071 | F21 | Container Panels | 1 | band | patch | cover | pitch | 골 간격·접힌 단면과 도막 손상 위치 |
| D072 | F21 | Shutters & Doors | 5 | band | joint | cut | step | 셔터 단 사이의 틈과 레일·접촉부의 마모 |
| D073 | F22 | Diamond & Checker Plate | 1 | band | patch | raise | axis | 돌기 길이와 교차 방향·눌린 반사 띠 |
| D074 | F22 | Grating & Mesh | 2 | joint | band | open | opening | 개구 면적과 사선 시점의 실제 투과·가림 |
| D075 | F23 | Corrugated Iron | 8 | band | pool | cover | pitch | 파형 단면의 진폭과 골 안쪽 부식률 |
| D076 | F23 | Flat Sheet | 9 | patch | band | polish | axis | 판의 큰 휨과 연마 흠집의 방향 분리 |
| D077 | F24 | Powders & Grains | 2 | grain | patch | raise | size | 입경·뭉침 크기와 가장자리의 미세 음영 |
| D078 | F25 | Reed & Straw | 1 | strand | band | inside | pitch | 줄기 굵기·마디 간격과 다발 방향 |
| D079 | F25 | Thatched Roofing | 3 | band | strand | cover | step | 단별 겹침 길이와 끝단에서 보이는 섬유 밀도 |
| D080 | F26 | Peeling & Distressed Wallpaper | 1 | joint | patch | cover | step | 인쇄 반복과 벗겨진 종이 뒷면의 높이 차 |
| D081 | F27 | **세부분류 없음** | 1 | grain | grain | cut | network | 발포 입자 크기와 기포 벽의 연결·파열 |
| D082 | F28 | Textured Plastic | 1 | grain | band | polish | pitch | 성형 요철의 반복과 사용 흠집의 방향 차이 |
| D083 | F29 | Athletic Track Surfaces | 2 | grain | patch | inlay | area | 고무칩·바인더 경계와 주행 띠의 마찰 |
| D084 | F29 | Rubber Flooring | 2 | joint | grain | raise | lobe | 시트 이음과 눌린 엠보싱의 광택 변화 |
| D085 | F30 | Linoleum | 2 | patch | band | inlay | lobe | 인쇄 얼룩과 표면 코팅 닳음의 공간 상관 |
| D086 | F31 | Cut Setts & Pavers | 23 | joint | patch | cut | pitch | 자른 돌의 정렬 오차와 모따기 폭 |
| D087 | F31 | Rough & Irregular Setts | 9 | patch | fissure | cut | network | 불규칙한 윤곽에 따른 줄눈 폭과 채움 |
| D088 | F31 | Rounded Cobbles & Pebbles | 5 | grain | pool | cover | step | 둥근 윗면의 곡률과 돌 사이 접점 깊이 |
| D089 | F32 | Boulder Surfaces | 5 | patch | fissure | cut | network | 큰 곡면 위 파단면의 크기·방향 |
| D090 | F32 | Coastal Rock | 4 | patch | pool | cut | area | 파식 흔적과 물때 경계의 높이 분포 |
| D091 | F32 | Marble & Metamorphic | 9 | band | vein | inlay | network | 결정 띠의 휘어짐과 암체 내부의 연속성 |
| D092 | F32 | Mossy & Lichened Rock | 5 | patch | pool | cover | step | 지의류와 두꺼운 이끼의 면적·단차 분리 |
| D093 | F32 | Rough Rock Faces | 12 | patch | fissure | cut | axis | 절리의 교차각과 파단면 거칠기 대역 |
| D094 | F32 | Stratified & Layered Rock | 5 | band | fissure | cut | pitch | 층별 두께와 경계를 따라 깎인 깊이 |
| D095 | F33 | Flagstones | 7 | patch | fissure | cut | step | 판석 두께 편차와 모서리 불규칙성 |
| D096 | F33 | Granite | 4 | joint | grain | inlay | size | 결정 입경·반사 입자의 면적 비율 |
| D097 | F33 | Marble | 5 | joint | vein | inlay | network | 맥의 분기·굵기와 판 경계에서의 연결 |
| D098 | F33 | Mixed-Stone | 10 | joint | patch | inlay | area | 돌 종류별 군집과 같은 줄눈의 연속성 |
| D099 | F33 | Polished Stone | 3 | joint | band | polish | lobe | 반사 띠 폭과 잔여 미세 긁힘의 방향 |
| D100 | F33 | Sandstone | 1 | joint | grain | inside | axis | 사립의 정렬·층 두께와 마모 방향 |
| D101 | F33 | Slate | 12 | joint | band | raise | step | 쪼개짐 방향과 얇은 단차의 면적 분포 |
| D102 | F34 | Decorative Stonework | 3 | joint | patch | raise | pitch | 장식 조각의 대칭과 줄눈 반복 길이 |
| D103 | F34 | Fortress & Castle Walls | 14 | joint | grain | raise | size | 큰 석재의 높이 순서와 메움돌·모르타르 비율 |
| D104 | F34 | Rubble & Random Stone | 24 | patch | grain | raise | network | 크기가 다른 돌의 맞춤과 빈틈의 연결 |
| D105 | F35 | Carpet | 1 | weave | strand | cover | lobe | 보풀 길이와 눌림 방향별 반사 변화 |
| D106 | F35 | Woven Mats & Tatami | 2 | weave | band | inside | pitch | 왕골 다발의 폭과 날실이 교차하는 주기 |
| D107 | F36 | **세부분류 없음** | 6 | weave | band | inlay | axis | 능직 대각선의 방향·주기와 탈색 위치 |
| D108 | F37 | Fleece & Napped | 4 | weave | strand | cover | area | 기모 길이와 뭉침으로 가려지는 실 비율 |
| D109 | F37 | Jersey & Stretch Knit | 2 | weave | strand | raise | pitch | 늘어나는 축에 따른 코의 종횡비 |
| D110 | F37 | Wool & Looped Knit | 1 | strand | weave | raise | network | 고리 크기·연결 순서와 실 사이 틈 |
| D111 | F38 | Upholstery Leather | 6 | fissure | grain | cut | size | 모공과 접힘 주름의 길이 대역·광택 차 |
| D112 | F39 | Floral Weave | 1 | weave | vein | inlay | pitch | 꽃무늬 윤곽과 실 방향의 상대적 반복 |
| D113 | F39 | Jacquard & Brocade | 1 | weave | band | inside | axis | 장식 무늬 안에서 뜬실 길이와 반사 방향의 변화 |
| D114 | F40 | Corduroy | 1 | band | strand | raise | pitch | 골 간격과 골 사이 파일 길이 |
| D115 | F40 | Faux Fur | 1 | patch | strand | cover | axis | 털의 방향장과 외곽 잔털의 실제 가림 |
| D116 | F40 | Fleece & Plush | 2 | strand | patch | polish | lobe | 섬유 다발의 높이와 눌린 면적 |
| D117 | F40 | Terry & Loop Pile | 1 | weave | strand | raise | network | 세운 고리의 밀도와 고리 사이의 음영 |
| D118 | F40 | Velvet & Velour | 1 | strand | band | polish | lobe | 결을 따라 달라지는 사광과 정면 반사 비율 |
| D119 | F41 | **세부분류 없음** | 2 | weave | strand | open | opening | 굵은 실의 간격과 배경이 보이는 구멍 분포 |
| D120 | F42 | Neoprene & Scuba | 1 | weave | grain | cut | size | 표피 직조 주기와 발포층 기공의 분리 |
| D121 | F43 | Linen & Hessian-weave | 1 | weave | strand | inside | size | 올 굵기의 편차와 틈의 불균일성 |
| D122 | F43 | Plaid & Check | 3 | weave | band | inlay | pitch | 격자 색 반복과 실제 직조 주기의 분리 |
| D123 | F43 | Plain Weave Cotton | 3 | weave | strand | raise | step | 한 올씩 번갈아 교차하는 단면과 꼬임 |
| D124 | F43 | Satin & Crepe | 2 | weave | band | polish | lobe | 뜬실 길이와 꼬인 실의 반사 띠 변화 |
| D125 | F43 | Stretch & Synthetic Weaves | 3 | weave | strand | inside | axis | 늘어남에 따른 간격과 합성섬유의 방향 반사 |
| D126 | F44 | Conifer Bark | 2 | patch | fissure | cut | axis | 비늘 조각의 크기와 줄기 축 정렬 |
| D127 | F44 | Fissured Bark | 7 | patch | fissure | cut | network | 깊은 틈의 분기·폭과 외피 두께 |
| D128 | F44 | Furrowed Bark | 5 | band | fissure | cut | pitch | 세로 홈 간격과 능선 단면 변화 |
| D129 | F44 | Smooth & Peeling Bark | 7 | patch | patch | cover | step | 얇게 벗겨지는 말림과 매끈한 기저의 차 |
| D130 | F44 | Tropical Bark | 3 | band | strand | raise | pitch | 표피 흉터·마디의 간격과 섬유 방향 |
| D131 | F45 | Bamboo Paneling | 3 | joint | band | inside | pitch | 대나무 마디와 이어 붙인 폭의 관계 |
| D132 | F45 | Clapboard & Siding | 3 | joint | growth | inside | step | 겹친 판의 경사와 아랫단 가림 |
| D133 | F45 | Finished & Varnished | 26 | growth | patch | polish | lobe | 칠막 반사와 나뭇결 요철의 잔존율 |
| D134 | F45 | Log & Timber Walls | 3 | band | growth | inside | step | 통나무 곡률과 이음부의 접촉 음영 |
| D135 | F45 | Painted Planks | 10 | growth | patch | cover | area | 벗겨진 도막과 드러난 결·못 위치의 관계 |
| D136 | F45 | Parquet | 3 | joint | growth | inside | axis | 조각별 결 회전과 이음의 교차 규칙 |
| D137 | F45 | Raw Sawn Timber | 4 | growth | band | cut | pitch | 톱질 주기와 수종 고유 결 방향의 분리 |
| D138 | F45 | Weathered Planks | 24 | growth | fissure | cut | step | 결을 따라 깎인 깊이와 탈색 폭 |
| D139 | F45 | **세부분류 없음** | 2 | joint | growth | inside | pitch | 판재와 띠쇠·조립 경계 등 복합 부위부터 확인 |
| D140 | F46 | Laminate | 3 | joint | growth | inlay | pitch | 인쇄 결의 반복과 실제 요철의 정렬 여부 |
| D141 | F46 | OSB & Particleboard | 1 | patch | strand | inside | axis | 칩 종횡비·방향별 겹침과 수지 노출률 |
| D142 | F46 | Plywood | 1 | band | growth | inside | step | 단판 두께·결 교차와 단면 노출 구분 |
| D143 | F46 | Wood-Look Cladding | 1 | joint | growth | inlay | pitch | 외장판 조립 주기와 인쇄된 나뭇결의 독립성 |
| D144 | F47 | Bamboo Veneer | 1 | band | growth | inside | pitch | 마디 간격과 얇게 켠 방향의 반복 |
| D145 | F47 | Dark & Exotic Veneer | 8 | growth | band | inlay | pitch | 짙은 결 띠의 간격과 도관 분포 |
| D146 | F47 | Light Hardwood Veneer | 8 | growth | grain | cut | size | 낮은 명암에서도 드러나는 도관 밀도와 결 방향 |
| D147 | F47 | Oak Veneer | 14 | growth | strand | inlay | axis | 조재·만재 경계와 방사 조직 무늬의 길이 |
| D148 | F47 | Walnut Veneer | 10 | growth | vein | inlay | network | 물결 결의 곡률과 도관·색 대역의 상관 |
