# 원본 878개의 범위와 비교에 쓸 수 있는 자료

[01 전체 분석](analysis.ko.md) · [원본 대조표](polyhaven-878.tsv) · [ID별 검토표](review-878.tsv) · [파일 구성](channels.json) · [검산 방법](verification.ko.md)

**보완 기록**　04에서 실제 원본을 해독했다. [채널 예외 12건](improvement/exceptions.tsv), [실물 높이가 미확정인 17건](improvement/unscaled.tsv), [UV 변 길이 복원](improvement/stone-plane.json)과 [실측 결과](improvement.ko.md)를 참조한다. 아래 본문은 최초 파일 목록 조사 시점의 기록이다.

**878개 전부의 카탈로그 입수와 파일 목록 확인을 마쳤다.** 다섯 기본 키를 같은 크기에서 찾을 수 있는 ID는 866개다. 나머지 12개도 원본 목록에 유지했다. 조사 범위는 메타데이터다. 실제 파일 해독과 색·형상·광학의 대조는 미실행이다.

## 1. 원본과 판을 다시 찾는 방법

2026-12-27에 확인한 [Poly Haven 공개 텍스처 목록](https://polyhaven.com/textures)과 [공식 카탈로그 응답](https://api.polyhaven.com/assets?type=textures)을 기준으로 삼았다. 수집 후 고정한 ID 집합과 저장 필드를 다시 대조한 결과 추가·누락·변경 각 0건이었다. [공식 API 명세](https://github.com/Poly-Haven/Public-API/blob/master/swagger.yml)와 [개별 파일 목록 예시](https://api.polyhaven.com/files/concrete_wall_005)를 함께 읽었다. ID별 링크는 `https://polyhaven.com/a/{asset_id}`, 자료 주소는 `https://api.polyhaven.com/files/{asset_id}`다.

| 기록 | 속성과 읽는 법 |
| --- | --- |
| [원본 대조표](polyhaven-878.tsv) | 원본 철자 그대로인 `asset_id`가 연결 키다. `category`는 공식 경로, `family`는 이 조사의 F01~47이다. 폭·높이는 `dimensions`의 mm, 최대 가로·세로는 `max_resolution`의 px다. `surface_use`, `origin`, `setting`, `aerial`, 정렬한 `condition`은 제공된 속성이다. 누락한 문자열은 `-`로 표시했다. |
| [파일 구성표](channels.json) | `byId[id]`로 찾은 C 번호를 `layouts`에서 열면 정확한 키, 해상도 이름, 형식 목록이 나온다. ID 정렬 순으로 처음 등장한 동일 구성을 묶었다. C 번호는 이번 조사에서만 유효하다. 파일 URL·사이즈·원본 바이트를 보관하지 않았다. |
| [검토표](review-878.tsv) | 각 ID에 [중분류 시험과 세부 관찰점](families.ko.md)을 연결한다. `field`와 `modifiers`는 실제 그룹 시험용 호출, `condition_probes`는 별도 시험할 효과 후보, `inspect_ko`는 확인할 가설이다. 나열된 효과를 자동으로 모두 겹치지 않는다. |
| 검토표의 판독 | `missing_keys`와 `common_8k`는 기본 다섯 키 기준이다. `same_description_first_id`는 설명이 같은 다른 ID와 함께 조사할 때의 묶음 대표다. `extent_probe`는 작은 계산의 결과다. `sampled`는 화질 판정이 아니다. |
| `review` 표시 | `aspect`는 종횡비 차이, `resolution`은 8,192 px 초과, `level2`는 중분류까지만 지정된 경우다. `few-family`·`few-detail`은 각각 중분류·세부 경로가 3개 미만, `metal`은 금속 분류에 별도 금속도 키가 없는 경우다. `condition`·`use`는 해당 속성 누락이다. 표시가 없어도 원본 측정은 필요하다. |

`files_hash`는 공식 파일 **목록 객체**에 대한 SHA-1이다. 서로 다른 값이 878개였다. 향후 실제로 선택한 각 파일의 바이트에는 별도로 SHA-256을 계산해 [참조 스키마와 검증기](../../../../packages/rendering/src/features/material/research-reference.ts)에 넣어야 한다. 조사 중간에 목록이 바뀔 가능성까지 배제하려면 가져오기 전후 판을 대조하고 각 파일의 내용을 검증한다. 카탈로그의 `origin`은 자연물·인공물 구분이다. `MaterialReference.origin`에는 파생본이 공유하는 원본의 식별자를 넣는다.

[Poly Haven 에셋 라이선스](https://polyhaven.com/license)는 CC0다. [공식 API 안내](https://polyhaven.com/our-api)와 [서비스 이용 조건](https://github.com/Poly-Haven/Public-API/blob/master/ToS.md)에 따라 온라인 조회는 식별 가능한 클라이언트 이름을 사용하며 원자료 제공처를 밝힌다. 엔진과 최종 생성 결과가 카탈로그 서비스에 접속할 이유는 없다.

## 2. 파일 목록에서 생기는 차이

전체 878건의 `/files/{id}` 응답을 읽어 41가지 구성으로 묶었다. 이 중 460개가 C02를 쓴다. 여기서 기본 다섯 키는 조사자가 정한 검색 기준이다. 특정 재료에 필요한 관측 항목은 [재료별 질문](families.ko.md)과 [추가군의 광학 조건](extensions.ko.md)으로 따로 정한다.

| 정확한 키 또는 조합 | ID 수 | 해석과 후속 확인 |
| --- | ---: | --- |
| `Diffuse` | 872 | 1k JPG도 872개다. 색 인코딩, 촬영 조명의 잔류, 색 변형 선택을 검증한다. |
| `nor_gl` · `Rough` | 각 878 | 1k JPG도 각각 878개다. 접선 좌표와 Y 부호, 정규화, 선형 거칠기 해석을 합의한다. |
| `Displacement` | 875 | 0 높이의 기준과 1단위당 실물 깊이가 필요하다. 법선과 도함수 부호도 확인한다. |
| `AO` | 873 | 외부 조명의 그림자와 분리하고 가림의 길이 척도를 확인한다. |
| 다섯 키가 모두 존재 | 866 | 1k, 2k, 4k, 8k 각각 866개다. 16k는 181개다. 같은 해상도 이름이 실제 픽셀 정렬까지 보장하지는 않는다. |
| `Metal` | 38 | 금속 분류 26개 중 7개, 직물·가죽 분류에서 31개다. 이미지 값과 할당 부위를 확인하기 전에는 금속의 유무를 추론할 수 없다. |
| `arm` · `nor_dx` | 각 877 | 전자는 `gravel_concrete`에서 `me_arm`을 확인해야 한다. 후자는 `beige_wall_002`에 없다. 묶음 맵의 채널 순서와 상수 채움 여부는 파일별 확인 대상이다. |
| `spec` · `Bump` · `rough_ao` | 105 · 92 · 83 | 반사, 국소 높낮이, 혼합 정보의 정의를 확인한 뒤 선택한다. 다른 키의 결측을 자동 보충하지 않는다. |
| `anisotropy_rotation` · `anisotropy_strength` · `spec_ior` | 각 30 | 섬유 방향, 반사 띠와 굴절률의 의미·범위·인코딩을 점검할 입력이다. |
| `Mask` · `translucent` | 13 · 5 | 구멍·선택·혼합을 구별한다. `translucent` 다섯 개는 F19 눈에 있다. 이것만으로 산란 거리나 매질 계수를 추정하지 않는다. |
| `blend` · `gltf` · `mtlx` | 각 878 | 해석이 모호하면 연결과 상수를 검토할 후보 자료다. 이 조사에서는 파일 목록만 읽었다. |

### 다섯 키에 예외가 있는 12개

| ID | 누락한 표준 키 | 다음에 확인할 근거 |
| --- | --- | --- |
| [book_pattern](https://api.polyhaven.com/files/book_pattern) | Diffuse | `col1`, `col2`, `page`의 역할과 색 선택을 확인한다. |
| [church_bricks_02](https://api.polyhaven.com/files/church_bricks_02) | Diffuse | `diff_png`에는 1k JPG·PNG·EXR이 함께 있다. 이름과 실제 형식을 분리한다. |
| [fabric_pattern_05](https://api.polyhaven.com/files/fabric_pattern_05) | Diffuse, Displacement | `col_01`·`col_02`·`col_03`의 연결을 확인한다. 높이는 독립 근거가 필요하다. |
| [fabric_pattern_07](https://api.polyhaven.com/files/fabric_pattern_07) | Diffuse, Displacement | `col_1`·`col_2`·`col_03`의 서로 다른 철자를 유지한다. 높이는 별도 확인한다. |
| [leather_red_02](https://api.polyhaven.com/files/leather_red_02) | Diffuse | `coll1`·`coll2`의 선택과 색 공간을 확인한다. 약 0.6 m 폭이다. |
| [leather_red_03](https://api.polyhaven.com/files/leather_red_03) | Diffuse | 같은 색 후보 이름을 쓰되 약 0.3 m 폭에서 모공 크기를 대조한다. |
| [fine_grained_wood](https://api.polyhaven.com/files/fine_grained_wood) | Displacement | 법선으로 방향은 비교해도 실측 높이는 미확인이다. |
| [cobblestone_01](https://api.polyhaven.com/files/cobblestone_01) | AO | `arm`의 실제 값과 가림 채널 연결을 확인한다. `Bump`는 별도다. |
| [cobblestone_floor_001](https://api.polyhaven.com/files/cobblestone_floor_001) | AO | 줄눈 가림을 상수로 가정하기 전에 `arm`과 렌더 자료를 확인한다. |
| [cobblestone_floor_13](https://api.polyhaven.com/files/cobblestone_floor_13) | AO | 둥근 돌 사이의 가림과 조명 그림자를 분리한다. |
| [faux_fur_geometric](https://api.polyhaven.com/files/faux_fur_geometric) | AO | 털 방향과 가림을 구분하고 종횡비도 재확인한다. |
| [quatrefoil_jacquard_fabric](https://api.polyhaven.com/files/quatrefoil_jacquard_fabric) | AO | 직조 방향과 틈을 따로 검증한다. 이방성 키로 AO를 대체하지 않는다. |

## 3. 실물 척도와 원본 구별

- **크기.** 44개는 최대 가로와 세로 픽셀 수가 다르고, 216개는 한 축 이상이 8,192 px를 넘는다. `abs((폭mm/높이mm)/(폭px/높이px) - 1) > 0.01`인 12개는 [실측 목록](results.json)의 `aspectDifferenceAboveOnePercent`에 남겼다. 1%는 조사용 경보다. 픽셀이 정사각형이라는 가정을 자동 적용하지 않는다.
- **거절된 치수.** [byzantine_stone_wall](https://polyhaven.com/a/byzantine_stone_wall)의 [카탈로그 값](https://api.polyhaven.com/info/byzantine_stone_wall)은 폭 0.0000874227694680485 mm, 높이 2,000 mm다. 폭이 약 8.74×10⁻⁸ m라서 [기존 굽기](../../../../packages/rendering/src/features/material/bake.ts)의 하한 10⁻⁶ m를 통과하지 못한다. F34의 나머지 40개는 통과했다. 8,192²라는 해상도를 근거로 2 m 정사각형이라 추정하여 덮어쓰지 않는다. 판이 확인되는 새 치수나 독립 측정과 그 근거가 필요하다.
- **구분 불가능한 설명.** ID와 `files_hash`를 제외한 원본 대조표 전 열에 C 번호까지 더해 정확히 비교해도 26묶음 80개가 겹친다. `black_oak_veneer`와 `red_oak_veneer`를 포함한 오크 무늬목 12개가 1 m 정사각형·8,192²·C02로 같다. [동일 구조에서 색만 바꾼 대조](../mapsynth.ko.md)를 먼저 만들고 각 원본의 방사 조직·도관·색 분포를 비교해야 한다. 이 결과는 시각적으로 같은 에셋이 80개라는 뜻이 아니다.
- **독립 시편.** 중분류 F02·24·26·27·28·30·39·41·42는 각 3개 미만이다. 137개 세부 경로 중 49개가 3개 미만이고 그중 29개는 1개다. 3개 이상이어도 같은 원본의 파생이면 독립 검증에 부족할 수 있다. [원본 분리 검사](../../../../packages/rendering/src/features/material/research-reference.ts)가 반환한 `missing`을 별도 보고한다. 확대·잘라내기·다른 시드는 독립 원본 수를 늘리지 않는다.
- **기존 자료와 연결.** [종전 파일 지문 목록](../verification/inputs.sha256)의 버드나무 껍질 `bark_willow`는 F44, `forrest_ground_01`과 `brown_mud_leaves_01`은 F13, `rock_face_04`는 F32다. [기존 미장 대조물](../../../../examples/rendering/materials/reference.ts) `concrete_wall_005`는 F12 Bare Plaster에 속한다. 기존 시험에는 1k 색·법선·거칠기만 고정했다. [현재 파일 목록](https://api.polyhaven.com/files/concrete_wall_005)에는 별도의 변위와 `arm`도 있다. 원본 시험에 없는 채널을 소급해 측정한 것으로 세지 않는다.

## 4. 속성을 함수 후보로 읽는 범위

| 카탈로그 상태 | 건수 | 한 번씩 연결해 본 대조 | 원본별 판단 |
| --- | ---: | --- | --- |
| clean | 188 | 효과 없는 바탕 | 제조 흔적과 오염을 구별한다. |
| cracked | 120 | `crack` | 기재 균열과 도막 균열의 깊이·분기를 비교한다. |
| damaged | 211 | `chipping` | 깨짐·함몰·찢김 중 실제 원인을 가린다. |
| dirty | 25 | `dirt` | 틈, 위로 향한 면, 흐름 자국의 위치를 본다. |
| mossy | 100 | `moss` | 습도와 돌 틈, 표면 색의 기여를 분리한다. |
| painted | 50 | `paint` | 인쇄·도료·칠의 두께와 피복이 다르다. |
| rusted | 19 | `corrosion` | 실제 기재와 녹슨 부분, 노출된 금속을 구분한다. |
| weathered | 548 | `weathering` | 퇴색·침식·퇴적 중 필요한 부분만 조립한다. |
| worn | 337 | `microScratch` | 접촉 광택과 파임을 대조한다. |

복수 상태가 겹친다. 4개는 상태가 없고, 19개는 사용처가 없다. 항공 표시는 30개다. 효과의 적용 순서·양·겹침 위치는 이 속성에 없다. 예를 들어 도장을 벗긴 뒤 산화한 면과 산화면을 덧칠한 경우에는 같은 속성 목록으로도 노출 재료와 반사 특성이 달라진다. 따라서 [실험](probe.mjs)은 효과를 하나씩 따로 시험했으며, 공통 마스크의 선택과 층 순서는 편집 가능한 선언에서 표현한다.
