# Poly Haven 47개 중분류별 합성 가능성

[01 전체 분석](analysis.ko.md) · [878개 원본 ID와 치수](polyhaven-878.tsv) · [추가 재료군](extensions.ko.md) · [재현 방법](verification.ko.md)

**한 행은 한 종류의 시험이다.** F 번호는 분류표를 찾기 위한 키다. 엔진이 이 번호를 읽고 분기하거나 모든 중분류에 전용 생성기를 둘 필요는 없다. [공식 카탈로그](https://polyhaven.com/textures)의 단일 `category` 경로로 묶었고, 복수 태그 `categories`로 중복 집계하지 않았다. 표의 수량은 [공식 API](https://api.polyhaven.com/assets?type=textures) 기준이다.

[검산 코드](probe.mjs)는 각 행의 **시작 필드와 후속 효과**를 그대로 읽는다. 모두 기존 공개 등록부의 `@1` 호출이다. 점 뒤는 출력 포트이며 생략하면 `value`다. 필드 → 범위 변환 → 안료와 요철 → 바탕 → 후속 효과 순으로 잇는다. 단순한 고정값으로 조립 가능성과 직렬화를 검사한다. **오른쪽 두 열은 앞으로 원자료에서 식별하고 평가할 대상이다.** 예를 들어 F04의 기본 줄눈 시험만으로 헤링본이 생성되지는 않는다.

## Asphalt & Bitumen · 22개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F01 | Asphalt | 아스팔트 | 16 | `cells.random` | `aggregate grain` | 역청과 골재의 노출 면적, 균열 폭 | 밝은 골재가 결합재보다 튀어나오는지 본다. 낡은 길은 바퀴가 지난 띠와 그 밖의 거칠기를 분리한다. |
| F02 | Roads | 파손 도로 | 2 | `path.mask` | `fracture aggregate` | 패인 영역과 파편의 높이 차 | 균열을 어둡게 칠한 결과가 패인 도로와 사광에서 구분돼야 한다. |
| F03 | Tracks | 트랙·타르 자갈 | 4 | `stripes.mask` | `aggregate microScratch` | 진행 방향의 마찰 띠와 자갈 밀도 | 주행선은 곡선 경로를 따르고 입자는 경로를 따라 늘어나지 않아야 한다. |

## Brick & Block · 158개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F04 | Clay Brick | 점토 벽돌 | 84 | `brickPattern.brick` | `chipping pore` | 길이, 줄눈, 반 장 오프셋 | 헤링본과 바구니 짜기는 방향이 바뀌는 반복 셀을 구성한다. 쌓기 방향만 바꿔 모서리의 기공이 남는지 본다. |
| F05 | Concrete Block & Paver | 콘크리트 블록·포장 | 51 | `tilePattern.tile` | `aggregate chipping` | 한 셀의 윤곽, 줄눈 폭, 인접 셀 정합 | 맞물림·육각·CMU·외장판을 한 직사각형의 색 차이로 축소하지 않는다. 관통구는 형상과도 대조한다. |
| F06 | Stone Block & Paver | 석재 블록 | 23 | `brickPattern.cellId` | `strata erosion` | 단 높이와 블록별 사암 결의 방향 | 절단면에서 층이 끊기고 단 안에서만 정렬돼야 한다. |

## Ceramic · 26개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F07 | Glazed Tiles | 유약 타일 | 6 | `tilePattern.tile` | `microScratch` | 몸체와 유약의 피복, 반사 폭 | 줄눈까지 유약 반사가 번지는지 확인한다. 광학 코트는 별도로 검증한다. |
| F08 | Quarry & Unglazed | 무유약 타일 | 3 | `tilePattern.tile` | `pore dust` | 거친 가장자리와 기공 | 줄눈을 넓혀도 태토의 입경이 일정해야 한다. |
| F09 | Terracotta | 테라코타 | 14 | `stripes.mask` | `pore erosion` | 소성 얼룩, 홈의 주기, 겹침 단차 | 기와의 옆모습과 바닥 타일을 구분한다. 처마 실루엣은 메시가 필요하다. |
| F10 | Terrazzo & Mosaic | 테라조·모자이크 | 3 | `cells.facet` | `aggregate microScratch` | 조각의 크기 분포, 바인더 또는 줄눈 | 연마된 매입 조각과 돌출된 타일의 높이 분산을 따로 잰다. |

## Concrete · 127개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F11 | Cast Walls & Floors | 타설 콘크리트 | 66 | `noise` | `aggregate pore` | 거푸집, 흙손 결, 골재와 기포 | 타설·노출 골재·도장·잔해를 구분한다. 거푸집을 회전해도 기포는 같은 크기여야 한다. |
| F12 | Plaster & Stucco | 미장·스터코 | 61 | `fractal` | `pore peeling` | 밑벽 노출 면적과 도막 경계 단차 | 도장·황토·노출 미장·벽돌 바탕을 분리한다. 박리율만 바꿔 바탕 위치를 검산한다. |

## Ground & Terrain · 150개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F13 | Forest Floor | 숲 바닥 | 21 | `scatter.mask` | `organicGrowth sediment` | 흙 위에 겹친 낙엽·솔잎·칩·뿌리 | 원형 점만으로 잎맥과 말림을 표현할 수 없다. 윤곽, 접힘, 겹침 순서를 따로 본다. |
| F14 | Grass & Vegetation | 초지 | 4 | `gabor` | `fiber fading` | 밀도와 눕는 방향, 말라가는 끝 | 시점을 내렸을 때 풀의 옆면과 그림자가 필요한 범위를 표시한다. |
| F15 | Gravel & Pebbles | 자갈·조약돌 | 31 | `cells.distance` | `aggregate sediment` | 둥근 강자갈과 각진 쇄석의 입경 분포 | 입자 접촉·모래 매몰·틈의 그림자를 구분한다. |
| F16 | Regolith | 달 표토 | 20 | `cells.edge` | `grain erosion` | 분화구 림과 바닥, 발·바퀴 자국 | 함몰 부호와 밀려난 가장자리, 연속 발자국의 보폭을 확인한다. 강우는 기본 물리 조건에서 제외한다. |
| F17 | Rocky Ground | 바위 지면 | 23 | `fractal` | `fracture sediment` | 암반과 길, 노출석 점유율 | 항공 시점의 지형 단차와 발밑 표면을 서로 다른 대역으로 본다. |
| F18 | Sand | 모래 | 20 | `gabor` | `grain sandDeposition` | 모래결 파장, 다짐과 습윤도 | 잔물결을 회전해도 낱알의 크기와 반사 분포는 유지한다. |
| F19 | Snow | 눈 | 7 | `noise` | `snow frost` | 새 눈, 다져진 자국, 진흙 노출 | 다짐으로 낮아진 깊이와 먼지 때문에 달라진 색을 분리한다. |
| F20 | Soil & Mud | 흙·진흙 | 24 | `cells.edge` | `mud crack` | 건조 균열, 물 고임, 바퀴 홈 | 갈라짐과 눌림은 다른 원인이다. 물은 낮은 곳에 고이고 균열의 깊이는 따로 변한다. |

## Metal · 26개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F21 | Cladding & Shutters | 외장판·셔터 | 6 | `stripes.mask` | `paint corrosion` | 접힌 리브, 도막, 끝단 산화 | 강판 접힘의 음영과 녹의 위치를 분리한다. 도장 아래 금속 노출을 확인한다. |
| F22 | Plate & Grating | 발판·철망 | 3 | `checker` | `brushing oxidation` | 돌출 무늬와 실제 관통 여부 | 철망의 구멍 뒤 물체와 그림자를 확인한다. 체크무늬 강판은 막혀 있어야 한다. |
| F23 | Sheet & Corrugated | 판금·골강판 | 17 | `stripes.mask` | `brushing corrosion` | 골 단면, 도금, 산화 피복 | 평판과 파형판의 사광 반응을 대조한다. 녹층에서만 금속 반사가 줄어야 한다. |

## Organic · 6개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F24 | Food | 분말·곡물 | 2 | `noise` | `grain dust` | 미세 입자와 응집체의 두 크기 | 밀가루의 뭉침과 개별 알갱이의 그림자를 분리한다. |
| F25 | Thatch & Reed | 갈대·초가지붕 | 4 | `gabor` | `fiber weathering` | 다발 방향과 줄기 끝의 층 | 겹친 묶음의 깊이와 처마에서 드러나는 줄기 단면을 구분한다. |

## Paper & Card · 1개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F26 | Wallpaper | 벽지 | 1 | `shape.mask` | `peeling stain` | 반복 인쇄와 들뜬 종이의 경계 | 밑벽만 보이는 박리와 종이가 말려 생긴 그림자를 구분한다. |

## Plastic & Rubber · 8개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F27 | Foam | 발포 소재 | 1 | `cells.edge` | `pore grain` | 닫힌 알갱이와 기공의 크기 | 발포 비드 경계가 구멍처럼 사라지지 않는지 본다. |
| F28 | Plastic | 플라스틱 | 1 | `fractal` | `fading microScratch` | PVC의 햇빛 탈색과 표면 흠집 | 곡률에 따른 반사와 재료색 변화를 분리한다. 투명 수지는 X05와 함께 본다. |
| F29 | Rubber | 고무 | 4 | `scatter.cellId` | `grain microScratch` | 트랙 알갱이와 고무 타일 미끄럼 방지 무늬 | 닳은 곳의 광택과 돌출부 높이를 함께 본다. |
| F30 | Vinyl & Linoleum | 비닐·리놀륨 | 2 | `tilePattern.cellId` | `stain microScratch` | 인쇄, 얇은 보호층, 이음매 | 인쇄 무늬를 높이 변화로 잘못 옮기지 않는지 확인한다. |

## Stone · 160개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F31 | Cobblestone & Paving | 돌 포장 | 37 | `cells.edge` | `chipping moss` | 절단석·둥근 돌·거친 돌의 줄눈 | 줄눈 폭, 접촉점, 길가의 이끼를 별도로 편집한다. |
| F32 | Rock & Cliffs | 암석·절벽 | 40 | `fractal` | `strata fracture` | 절리, 지층의 각도, 해안 침식 | 큰 절리와 작은 결정의 척도를 분리하고 경사면에 이끼가 생기는 위치를 본다. |
| F33 | Slabs & Tiles | 석판·석재 타일 | 42 | `tilePattern.tile` | `mineralVein microScratch` | 슬레이트 층리, 대리석 결, 화강암 결정 | 연마와 절단을 따로 바꾼다. 결정이 판 경계를 넘어 복제되지 않는지 확인한다. |
| F34 | Walls & Rubble | 석벽·잔해 | 41 | `cells.random` | `fracture erosion` | 불규칙 맞춤, 성벽의 단과 무너진 틈 | 쐐기돌과 결손부의 지지 관계가 필요한 경우 메시와 대조한다. |

## Textiles & Leather · 45개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F35 | Carpet & Matting | 카펫·매트 | 3 | `weavePattern.over` | `thread fuzz` | 다다미의 교차와 카펫의 털 방향 | 테두리 유무와 파일 높이가 빛에 다르게 반응해야 한다. |
| F36 | Denim | 데님 | 6 | `weavePattern.warp` | `thread fading` | 사선 능직의 주기와 경사·위사의 염색 차 | 평직의 방향만 돌려서는 실의 위아래 순서가 달라지지 않는다. |
| F37 | Knit | 니트 | 7 | `path.mask` | `thread fuzz` | 고리 교차와 늘어난 코의 이방성 | 고리 연결, 앞뒤 가림, 신축 후 간격을 점검한다. |
| F38 | Leather | 가죽 | 6 | `cells.facet` | `pore microScratch` | 잔주름과 모공, 눌려 반들거리는 부분 | 주름 방향을 고정하고 마모만 바꿔 반사 폭을 비교한다. |
| F39 | Patterned & Jacquard | 자카드·무늬 | 2 | `weavePattern.over` | `thread stitch` | 큰 도안과 그 아래 직조의 교차표 | 무늬 경계에서 색만 바뀌는 인쇄와 실의 교차가 달라지는 직조를 구분한다. |
| F40 | Pile & Velvet | 파일·벨벳 | 6 | `gabor` | `fuzz fiber` | 털 길이, 골, 눕는 방향 | 시선과 접선 방향을 뒤집어 광택 변화를 본다. 긴 털의 실루엣은 별도다. |
| F41 | Sackcloth | 마대 | 2 | `weavePattern.weft` | `fiber thread` | 굵은 실의 간격과 비는 틈 | 폭을 줄이면 바탕이 드러나야 한다. 실 섬유의 굵기는 독립 변수다. |
| F42 | Technical | 기능성 원단 | 1 | `weavePattern.relief` | `pore fuzz` | 네오프렌 표피와 바탕의 미세공 | 신축 후 직조 방향과 압축된 기공의 변화를 분리한다. |
| F43 | Woven | 직조 원단 | 12 | `weavePattern.relief` | `thread stitch` | 면·리넨·체크·새틴의 반복표와 실 굵기 | 새틴의 긴 건너뜀과 체크의 색 반복이 각각 바뀌는지 본다. |

## Wood · 149개

| 키 | 공식 중분류 | 재료 | 수 | 시작 필드 | 후속 효과 | 독립적으로 바꿀 값 | 확인할 차이와 한계 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| F44 | Bark | 나무껍질 | 24 | `gabor` | `bark peeling` | 수종별 골 방향, 깊은 틈과 벗겨짐 | 줄기 둘레의 연결과 가지 방향을 맞추고 수피의 박리 크기를 따로 본다. |
| F45 | Boards & Planks | 판재 | 78 | `tilePattern.cellId` | `annualRing knot` | 판 배치, 절단 방향, 옹이, 도장 | 판 길이 방향의 결, 목구면 나이테, 헤링본 회전과 바니시를 따로 확인한다. |
| F46 | Engineered Wood | 가공목 | 6 | `scatter.mask` | `woodFiber fiber` | 합판 단면·OSB 조각·라미네이트 인쇄 | 잘린 면에서 층 순서와 칩의 방향이 유지돼야 한다. |
| F47 | Veneer | 무늬목 | 41 | `gabor` | `annualRing woodFiber` | 수종별 도관·나이테 폭과 대응 무늬 | 월넛·오크·대나무의 결 구조를 비교한다. 색이나 시드만 달라진 복제본은 탈락이다. |

## 세부 경로의 수량과 예외

총 137개 세부 분류에 831개가 속한다. 나머지 47개는 중분류에서 끝난다. 이 47개를 각 중분류의 세부 항목과 섞지 않고 **세부분류 없음**으로 표시했다. 세 번째 이름이 없다고 새 재질을 만들거나 ID를 제외하지 않는다. 원본 ID의 철자 역시 보존한다. 예를 들어 `denmin_fabric_02`의 철자를 정규화하면 원래 항목을 찾을 수 없다.

아래 마지막 열은 해당 경로에 속한 **각 ID에서 먼저 측정할 차이의 후보**다. 분류명은 조사 순서를 정하는 데 썼다. 실제로 그 특성이 있는지, 어떤 값인지, 물성·조명·촬영 조건 중 어디서 생겼는지는 원본별로 확인해야 한다. 중분류에서 끝나는 경우도 별도 행으로 다뤘다. [검산](audit.mjs)이 각 ID에서 이 표의 단 한 행으로 연결되는지 확인한다.

| 키 | 공식 세부 분류 | 수 | 원본별로 구별할 형태와 반응 |
| --- | --- | ---: | --- |
| F01 | Aggregate-Embedded Asphalt | 1 | 골재 입경별 노출률과 돌출 높이 |
| F01 | Cracked Asphalt | 2 | 균열의 분기 수·폭과 패인 깊이 |
| F01 | Fresh Asphalt | 2 | 결합재가 메운 면적과 잔기공 간격 |
| F01 | Worn Road Surface | 10 | 주행 띠 안팎의 노출률과 광택 차이 |
| F01 | **세부분류 없음** | 1 | 길 가장자리·골재·보수 흔적 중 주된 원인부터 판별 |
| F02 | Damaged Roads | 2 | 포트홀의 꺼짐과 가장자리 파편의 높이 차 |
| F03 | Race Tracks | 2 | 진행선에 따른 마찰 흔적과 차선 경계 |
| F03 | Tarred Gravel | 2 | 자갈 사이 역청의 연결 비율과 돌출량 |
| F04 | Basketweave | 2 | 묶음 안 조각 수와 묶음별 방향 교대 |
| F04 | Decorative Bond | 5 | 장식 단위의 반복·대칭과 채움 벽돌 차이 |
| F04 | Herringbone | 10 | 두 방향의 접합각과 꺾이는 줄눈의 연속성 |
| F04 | Running-Bond | 64 | 단별 엇갈림 비율과 세로 줄눈의 반복 거리 |
| F04 | **세부분류 없음** | 3 | 방향 히스토그램과 단의 정렬 여부부터 판별 |
| F05 | Cast-Stone Block | 5 | 성형 모서리의 반경과 면 안의 골재 크기 |
| F05 | Concrete Block (CMU) | 5 | 블록 길이 대비 깊은 기공·줄눈 폭 |
| F05 | Concrete Brick | 4 | 벽돌 단수와 성형면의 입자 균일성 |
| F05 | Facade Panels | 4 | 패널 경계와 고정 구멍의 상대 위치 |
| F05 | Herringbone Pavers | 5 | 지그재그 방향에 따른 포장재 끝의 맞물림 |
| F05 | Interlocking Pavers | 22 | 요철의 대응과 이웃 조각의 빈틈·겹침 |
| F05 | **세부분류 없음** | 6 | 포장·벽·패널 중 실제 조각의 방향과 치수부터 판별 |
| F06 | Ashlar & Coursed Stone | 7 | 돌 높이의 단별 편차와 수평 맞춤 |
| F06 | Sandstone Brick & Block | 16 | 잘린 면에서 사암 결의 방향과 침식 깊이 |
| F07 | Glossy Glazed | 6 | 유약 반사 띠의 폭과 줄눈에서 끊기는 위치 |
| F08 | **세부분류 없음** | 3 | 무유약 면의 기공 밀도와 모서리 닳음 |
| F09 | **세부분류 없음** | 14 | 구운 흙의 색 편차와 성형·겹침의 실제 단면 |
| F10 | Mosaic | 1 | 낱조각 크기·색 군집과 줄눈의 연결 |
| F10 | Terrazzo | 2 | 연마면의 칩 면적과 높이 단차의 독립성 |
| F11 | Bare Cast | 25 | 거푸집 자국·기포의 지름과 깊이 분포 |
| F11 | Board-Form & Panels | 6 | 판재 이음과 결의 전사 방향·반복 간격 |
| F11 | Exposed Aggregate | 18 | 노출 골재 크기와 바인더 침식 깊이 |
| F11 | Painted Concrete | 4 | 도막 두께·벗겨짐과 바탕 요철의 잔존율 |
| F11 | Rubble & Debris | 2 | 깨진 모서리의 각도와 파편 크기 분포 |
| F11 | Stamped & Decorative | 4 | 찍힌 문양 피치와 표면 미세결의 분리 |
| F11 | Trowel & Brushed Finish | 7 | 흙손 자국이나 빗질의 방향·고랑 간격 |
| F12 | Bare Plaster | 34 | 기공과 흙손 자국의 길이 대역 |
| F12 | Clay & Earth Plaster | 4 | 흙 입자·섬유와 수축 균열 간격 |
| F12 | Decorative Plaster | 1 | 의도한 양각 반복과 불규칙한 마감결의 분리 |
| F12 | Painted Plaster | 10 | 도장 경계 안팎의 색과 거칠기 변화 |
| F12 | Plaster Over Brick & Stone | 12 | 박리 단차와 드러난 벽돌·돌 줄눈의 정렬 |
| F13 | Exposed Roots | 1 | 뿌리 분기·굵기와 흙에 파묻히는 경계 |
| F13 | Forest Soil | 5 | 유기물 입경과 흙의 작은 함몰 분포 |
| F13 | Leaf Litter | 9 | 잎 크기·방향·겹침과 바탕의 노출률 |
| F13 | Mossy Ground | 1 | 이끼 군집 폭과 습한 저지대의 상관 |
| F13 | Mulch & Wood Chips | 4 | 나뭇조각의 종횡비와 쌓인 방향 |
| F13 | Pine Needle Litter | 1 | 침엽 길이와 다발 밀도·교차 순서 |
| F14 | Dry & Sparse Grass | 3 | 맨땅 노출률과 마른 잎의 방향 편차 |
| F14 | Lush & Green Grass | 1 | 잎 길이별 피복과 사광에서의 자가 가림 |
| F15 | Coastal Gravel | 5 | 물가의 자갈 원형도와 젖음 경계 |
| F15 | Crushed Aggregate | 7 | 파쇄 입자의 모서리 각도·입경 분포 |
| F15 | Driveway Gravel | 9 | 바퀴 띠 안팎의 다짐과 입자 간격 |
| F15 | River Pebbles | 5 | 수마된 돌의 둥근 단면과 크기별 분포 |
| F15 | Sandy Gravel | 4 | 모래에 묻힌 깊이와 자갈 사이의 미세결 |
| F15 | **세부분류 없음** | 1 | 입도와 공극률로 쇄석·둥근 돌·혼합 여부 판별 |
| F16 | Cratered Regolith | 2 | 분화구 지름 대비 테두리 높이와 함몰 깊이 |
| F16 | Lunar Surface | 12 | 촬영 폭에 따른 큰 기복과 미세 표토의 분리 |
| F16 | Tracked Regolith | 6 | 발자국·주행 궤적의 반복과 눌린 테두리 |
| F17 | Rocky Landscape | 3 | 노두 크기와 지형 경사에 따른 퇴적 |
| F17 | Rocky Paths & Trails | 7 | 통행 폭 안팎의 암편 크기·흙 노출 차이 |
| F17 | Stony Dirt | 5 | 흙 바탕에서 돌이 드러난 면적·높이 |
| F17 | **세부분류 없음** | 8 | 지형 기복과 독립 돌의 비중을 길이 대역별로 판별 |
| F18 | Beach & Coastal Sand | 12 | 잔물결 파장과 젖은 경계의 기울기 |
| F18 | Compacted & Trampled Sand | 8 | 눌린 윤곽·깊이와 주변 밀려난 모래의 양 |
| F19 | Dirty & Muddy Snow | 5 | 눈·진흙 경계와 오염의 깊이 의존성 |
| F19 | Fresh Snow | 1 | 미세결이 원경에서 사라질 때의 반사 폭 |
| F19 | Trampled Snow | 1 | 발자국의 압밀 깊이와 주변 뭉침 |
| F20 | Bare Dirt & Soil | 6 | 작은 흙덩이의 크기와 바닥 노출률 |
| F20 | Compacted Soil | 7 | 누른 띠의 높이 분산과 주변 입경 |
| F20 | Cracked Dry Mud & Clay | 5 | 갈라진 조각의 지름과 말려 올라간 가장자리 |
| F20 | Tire-Tracked Mud | 2 | 바퀴 폭·무늬 피치와 옆으로 밀린 점토 |
| F20 | Wet Mud | 4 | 고인 물의 경계와 지면 높이의 일관성 |
| F21 | Container Panels | 1 | 골 간격·접힌 단면과 도막 손상 위치 |
| F21 | Shutters & Doors | 5 | 셔터 단 사이의 틈과 레일·접촉부의 마모 |
| F22 | Diamond & Checker Plate | 1 | 돌기 길이와 교차 방향·눌린 반사 띠 |
| F22 | Grating & Mesh | 2 | 개구 면적과 사선 시점의 실제 투과·가림 |
| F23 | Corrugated Iron | 8 | 파형 단면의 진폭과 골 안쪽 부식률 |
| F23 | Flat Sheet | 9 | 판의 큰 휨과 연마 흠집의 방향 분리 |
| F24 | Powders & Grains | 2 | 입경·뭉침 크기와 가장자리의 미세 음영 |
| F25 | Reed & Straw | 1 | 줄기 굵기·마디 간격과 다발 방향 |
| F25 | Thatched Roofing | 3 | 단별 겹침 길이와 끝단에서 보이는 섬유 밀도 |
| F26 | Peeling & Distressed Wallpaper | 1 | 인쇄 반복과 벗겨진 종이 뒷면의 높이 차 |
| F27 | **세부분류 없음** | 1 | 발포 입자 크기와 기포 벽의 연결·파열 |
| F28 | Textured Plastic | 1 | 성형 요철의 반복과 사용 흠집의 방향 차이 |
| F29 | Athletic Track Surfaces | 2 | 고무칩·바인더 경계와 주행 띠의 마찰 |
| F29 | Rubber Flooring | 2 | 시트 이음과 눌린 엠보싱의 광택 변화 |
| F30 | Linoleum | 2 | 인쇄 얼룩과 표면 코팅 닳음의 공간 상관 |
| F31 | Cut Setts & Pavers | 23 | 자른 돌의 정렬 오차와 모따기 폭 |
| F31 | Rough & Irregular Setts | 9 | 불규칙한 윤곽에 따른 줄눈 폭과 채움 |
| F31 | Rounded Cobbles & Pebbles | 5 | 둥근 윗면의 곡률과 돌 사이 접점 깊이 |
| F32 | Boulder Surfaces | 5 | 큰 곡면 위 파단면의 크기·방향 |
| F32 | Coastal Rock | 4 | 파식 흔적과 물때 경계의 높이 분포 |
| F32 | Marble & Metamorphic | 9 | 결정 띠의 휘어짐과 암체 내부의 연속성 |
| F32 | Mossy & Lichened Rock | 5 | 지의류와 두꺼운 이끼의 면적·단차 분리 |
| F32 | Rough Rock Faces | 12 | 절리의 교차각과 파단면 거칠기 대역 |
| F32 | Stratified & Layered Rock | 5 | 층별 두께와 경계를 따라 깎인 깊이 |
| F33 | Flagstones | 7 | 판석 두께 편차와 모서리 불규칙성 |
| F33 | Granite | 4 | 결정 입경·반사 입자의 면적 비율 |
| F33 | Marble | 5 | 맥의 분기·굵기와 판 경계에서의 연결 |
| F33 | Mixed-Stone | 10 | 돌 종류별 군집과 같은 줄눈의 연속성 |
| F33 | Polished Stone | 3 | 반사 띠 폭과 잔여 미세 긁힘의 방향 |
| F33 | Sandstone | 1 | 사립의 정렬·층 두께와 마모 방향 |
| F33 | Slate | 12 | 쪼개짐 방향과 얇은 단차의 면적 분포 |
| F34 | Decorative Stonework | 3 | 장식 조각의 대칭과 줄눈 반복 길이 |
| F34 | Fortress & Castle Walls | 14 | 큰 석재의 높이 순서와 메움돌·모르타르 비율 |
| F34 | Rubble & Random Stone | 24 | 크기가 다른 돌의 맞춤과 빈틈의 연결 |
| F35 | Carpet | 1 | 보풀 길이와 눌림 방향별 반사 변화 |
| F35 | Woven Mats & Tatami | 2 | 왕골 다발의 폭과 날실이 교차하는 주기 |
| F36 | **세부분류 없음** | 6 | 능직 대각선의 방향·주기와 탈색 위치 |
| F37 | Fleece & Napped | 4 | 기모 길이와 뭉침으로 가려지는 실 비율 |
| F37 | Jersey & Stretch Knit | 2 | 늘어나는 축에 따른 코의 종횡비 |
| F37 | Wool & Looped Knit | 1 | 고리 크기·연결 순서와 실 사이 틈 |
| F38 | Upholstery Leather | 6 | 모공과 접힘 주름의 길이 대역·광택 차 |
| F39 | Floral Weave | 1 | 꽃무늬 윤곽과 실 방향의 상대적 반복 |
| F39 | Jacquard & Brocade | 1 | 장식 무늬 안에서 뜬실 길이와 반사 방향의 변화 |
| F40 | Corduroy | 1 | 골 간격과 골 사이 파일 길이 |
| F40 | Faux Fur | 1 | 털의 방향장과 외곽 잔털의 실제 가림 |
| F40 | Fleece & Plush | 2 | 섬유 다발의 높이와 눌린 면적 |
| F40 | Terry & Loop Pile | 1 | 세운 고리의 밀도와 고리 사이의 음영 |
| F40 | Velvet & Velour | 1 | 결을 따라 달라지는 사광과 정면 반사 비율 |
| F41 | **세부분류 없음** | 2 | 굵은 실의 간격과 배경이 보이는 구멍 분포 |
| F42 | Neoprene & Scuba | 1 | 표피 직조 주기와 발포층 기공의 분리 |
| F43 | Linen & Hessian-weave | 1 | 올 굵기의 편차와 틈의 불균일성 |
| F43 | Plaid & Check | 3 | 격자 색 반복과 실제 직조 주기의 분리 |
| F43 | Plain Weave Cotton | 3 | 한 올씩 번갈아 교차하는 단면과 꼬임 |
| F43 | Satin & Crepe | 2 | 뜬실 길이와 꼬인 실의 반사 띠 변화 |
| F43 | Stretch & Synthetic Weaves | 3 | 늘어남에 따른 간격과 합성섬유의 방향 반사 |
| F44 | Conifer Bark | 2 | 비늘 조각의 크기와 줄기 축 정렬 |
| F44 | Fissured Bark | 7 | 깊은 틈의 분기·폭과 외피 두께 |
| F44 | Furrowed Bark | 5 | 세로 홈 간격과 능선 단면 변화 |
| F44 | Smooth & Peeling Bark | 7 | 얇게 벗겨지는 말림과 매끈한 기저의 차 |
| F44 | Tropical Bark | 3 | 표피 흉터·마디의 간격과 섬유 방향 |
| F45 | Bamboo Paneling | 3 | 대나무 마디와 이어 붙인 폭의 관계 |
| F45 | Clapboard & Siding | 3 | 겹친 판의 경사와 아랫단 가림 |
| F45 | Finished & Varnished | 26 | 칠막 반사와 나뭇결 요철의 잔존율 |
| F45 | Log & Timber Walls | 3 | 통나무 곡률과 이음부의 접촉 음영 |
| F45 | Painted Planks | 10 | 벗겨진 도막과 드러난 결·못 위치의 관계 |
| F45 | Parquet | 3 | 조각별 결 회전과 이음의 교차 규칙 |
| F45 | Raw Sawn Timber | 4 | 톱질 주기와 수종 고유 결 방향의 분리 |
| F45 | Weathered Planks | 24 | 결을 따라 깎인 깊이와 탈색 폭 |
| F45 | **세부분류 없음** | 2 | 판재와 띠쇠·조립 경계 등 복합 부위부터 확인 |
| F46 | Laminate | 3 | 인쇄 결의 반복과 실제 요철의 정렬 여부 |
| F46 | OSB & Particleboard | 1 | 칩 종횡비·방향별 겹침과 수지 노출률 |
| F46 | Plywood | 1 | 단판 두께·결 교차와 단면 노출 구분 |
| F46 | Wood-Look Cladding | 1 | 외장판 조립 주기와 인쇄된 나뭇결의 독립성 |
| F47 | Bamboo Veneer | 1 | 마디 간격과 얇게 켠 방향의 반복 |
| F47 | Dark & Exotic Veneer | 8 | 짙은 결 띠의 간격과 도관 분포 |
| F47 | Light Hardwood Veneer | 8 | 낮은 명암에서도 드러나는 도관 밀도와 결 방향 |
| F47 | Oak Veneer | 14 | 조재·만재 경계와 방사 조직 무늬의 길이 |
| F47 | Walnut Veneer | 10 | 물결 결의 곡률과 도관·색 대역의 상관 |
