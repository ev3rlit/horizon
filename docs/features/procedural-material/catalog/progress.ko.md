# 절차적 재질 카탈로그 구현과 사용법

2026-12-28~29 · [02 계약](contract.ko.md) · [인수 기준 K01~20](development.ko.md#tests) · [원본별 대조](diagnostics.tsv) · [재현 절차](#reproduce)

**줄눈과 얼룩의 미세 구조**　[추가 04B](microstructure.ko.md)는 두 무늬 중 하나 이상을 부르는 608개에 밝기와 법선 입력을 분리한다. **2026-12-29 마감 시점**에 후보 검산에서 1K와 128²를 함께 통과한 대상은 19개에서 273개로 늘었다. [마감 집계](microstructure/checkpoint.json)와 [후속 전수 재측정 절차](microstructure/reproduction.ko.md#resume)를 남겼다. 878개 전체 재측정과 최종 인수는 미완료이며 아래 첫 04B 자료는 이전 판의 결과다.

**현재 903개가 실제 크기로 실행된다. 품질과 성능의 최종 인수는 미완료다.** [보완 내역과 측정 조건](improvement.ko.md)에서 개선 전후 수치, 실패 목록, 남은 외부 검증과 재현 방법을 확인한다. [128² 품질](improvement/scorecard.tsv) · [1K 종합 품질](improvement/grid-score.tsv) · [주파수 오차 분해](improvement/impact.tsv) · [무늬 크기별 차이](improvement/bands.tsv) · [설치본 2K](improvement/large.tsv) ·  [1K 법선](improvement/native-slope.tsv) · [색·거칠기 구별](improvement/rank.tsv) · [무늬 제거 대조](improvement/negative.tsv) · [확대 영역 대조](improvement/windows.tsv)는 개발용 성적표다. [인수 항목별 근거와 미달 조건](improvement/checks.ko.md)을 함께 확인한다.

**구체 표시 관련 주의**　[강제 장치 소실 시험](improvement.ko.md#p4)에서 WebGPU는 한 프레임에 멈췄고 WebGL 2는 빈 화면이 됐다. 두 경우 모두 **그래프 저장**과 **캔버스에서 열기**로 편집한 선언을 보존할 수 있었다. 자동 복구는 미해결이다.

`byzantine_stone_wall`의 공급처 폭은 원자료에 보존했다. [제작 파일의 UV 평면](improvement/stone-plane.json)에서 검증한 두 변을 별도 근거로 연결해 2 m × 2 m를 사용한다. [설치 묶음별 크기](improvement/bytes.tsv)와 [독립 오프라인 재생](replay.jsonl)에 이 재질도 포함한다.

| 집합 | 편집 가능한 키 | 크기 확인 후 실행 | 독립 설치에 포함한 실행 파일 |
| --- | ---: | ---: | ---: |
| [Poly Haven](polyhaven-878.tsv) | 878 | 878 | 885. 대체 색 7개 포함 |
| [추가 재료](../../../../examples/rendering/materials/catalog/extra.ko.md) | 25 | 25 | 87. 기본 상태 포함 |
| 합계 | 903 | 903 | 972. 별도로 목록 한 개 |

<a id="sphere"></a>
## 3D 구체 미리보기

![스튜디오 조명을 받은 산화 구리 시편과 조절 항목](proof/sphere/browser.png)

**에디터에서 시작하기.** 워크트리 루트에서 `npm --prefix packages/editor run dev`를 실행한다. [예제 목록](http://127.0.0.1:5743/?project=open)의 **재질 미리보기** 또는 [구체 예제](http://127.0.0.1:5743/?sample=material-sphere)를 연다. 특정 재질은 [황동 문고리](http://127.0.0.1:5743/?sample=material-sphere&material=brass&variant=handle)처럼 ID와 상태로 열 수 있다.

**밝기와 요철을 따로 바꾸기.** [버드나무 껍질](http://127.0.0.1:5743/?sample=material-sphere&material=bark_willow_02)에서 **미세 구조** 아래 밝기 강도와 법선 요철 깊이를 각각 0으로 낮춘다. 먼저 밝기 강도와 간격으로 색의 입자를 맞춘다. 사광으로 바꿔 법선 요철 깊이와 간격을 조절한다. 거리 단위는 mm다. [네 입력과 저장되는 값](microstructure.ko.md#직접-조절하기)을 함께 확인한다.

**가까이서 비교하기.** [Concrete Debris](http://127.0.0.1:5743/?sample=material-sphere&material=concrete_debris)를 250%로 확대한다. 구체 오른쪽 아래(좁은 화면은 오른쪽 위)의 해상도에서 **2048² · 최고**와 **256 × 256**을 번갈아 고른다. 같은 위치에서 균열의 경계와 작은 돌의 윤곽을 비교한다. 해상도는 128, 256, 512, 1024, 2048 중에서 선택할 수 있다. 처음 열 때는 2048이며 같은 탭에서 재질을 바꿀 때는 선택을 유지한다. 해상도는 그래프 저장, 합성 캔버스로 전달하는 선언, 레벨의 품질 설정에 포함되지 않는다.

| 256² · 250% | 2048² · 250% |
| --- | --- |
| ![낮은 해상도에서 번진 콘크리트 표면](proof/sphere/concrete-256.png) | ![같은 위치에서 보이는 돌의 윤곽과 균열](proof/sphere/concrete-2048.png) |

1. 처음 보이는 구리에서 **거칠기**를 0.29에서 0.84로 높인다. 반사광의 윤곽이 [넓게 퍼지는지](proof/sphere/matte.png) 본다. **원본 비교**를 누르면 조건을 고정한 채 편집 전후를 오간다. 실행 취소·다시 실행과 재질별 수정 이력은 탭을 열어 둔 동안 유지된다.
2. 구체를 드래그해 뒤쪽을 본다. 휠로 확대하고 더블클릭으로 시점을 되돌린다. Shift를 누른 채 드래그하면 빛이 움직인다. **조명** 탭에서 [사광](proof/sphere/lighting.png)이나 흐린 날을 고르고 방위각, 고도, 주광, 환경광, 온도와 노출을 조절한다.
3. **황동**을 검색해 **손잡이**를 고른다. 산화량을 0.63으로 바꾼 뒤 **캔버스에서 열기**를 누른다. [표면 합성 캔버스](proof/sphere/graph.png)의 같은 함수에서 `oxide`를 확인하고 펼치거나 다시 조립한다. 기존 표면 미리보기에도 **구체 / 평면** 전환이 있다. 캔버스는 기존 타일 전체를 쓰므로 예제의 확대 구간과 해상도가 다를 수 있다.
4. **그래프 저장**은 편집한 재질과 상태, 의존 함수를 JSON으로 내보낸다. 조명·회전·시편 폭·반복·법선과 변위의 표시 강도는 관찰 조건이다. 그래프에 저장하지 않는다. 좁은 화면에서는 [왼쪽 위 책 아이콘](proof/sphere/phone.png)으로 목록을 연다.

**오프라인에서 시작하기.** `artifacts/catalog/04/delivery/preview/sphere.html` 한 파일을 열거나 같은 배포 폴더의 `preview.zip`을 풀고 `preview/index.html`에서 시편을 누른다. [압축본을 다시 만드는 절차](improvement/reproduction.ko.md#archive)와 [각 파일의 판](improvement/archives.json)을 함께 둔다. 오프라인은 그래프 저장까지 지원한다. 기존 캔버스의 전체 편집 도구는 에디터 예제에서 연다.

[선언과 시편 폭](../../../../examples/rendering/materials/sphere/specimen.ts), [타일 변환](../../../../examples/rendering/materials/sphere/bake.ts), [장치 렌더링](../../../../examples/rendering/materials/sphere/studio.ts), [예제 UI](../../../../packages/editor/src/MaterialSphere.tsx)를 분리했다. 기존 공개 그래프에 `set`을 적용해 새 표면을 계산한다. 기본 정사각 시편의 한 변은 원본 짧은 축 이내에서 주 무늬 간격 8배와 보조 간격 4배 중 큰 값이다. 실물 폭이 없는 초안은 임의 크기로 그리지 않는다.

새 재질은 48² 초안, 512² 중간 화면, 목표 해상도 순으로 갱신한다. 열어 둔 재질을 수정하면 초안에서 곧바로 목표로 넘어간다. 해상도만 바꾸면 이전 화면을 유지한다. [작업자](../../../../examples/rendering/materials/sphere/client.ts)가 [엔진의 미리보기 굽기](../../../../examples/rendering/materials/sphere/device.ts)를 호출한다. 장치 경로는 WebGPU, WebGL 2 순이며 둘 다 쓰기 어려우면 CPU가 분할 계산한다.

**확대 영역 정밀 계산**을 켜고 휠로 구체에 접근한다. 화면 중심을 옮기면 4K 또는 8K 가상 격자에서 필요한 512²만 다시 계산한다. 표시된 해상도와 해당 영역을 확인한다. 중심부 바깥은 기본 맵을 유지한다. 최대 확대는 10배다. [장치에서 국소 재계산을 확인한 결과](improvement/refinement-webgpu.json)도 남겼다.

완성된 2048² RGBA8 네 장은 64 MiB다. 기본 맵 캐시는 128 MiB, 확대 영역 캐시는 32 MiB다. 장치에서 쓰는 16바이트 레코드와 내려받은 맵, 화면용 텍스처, 밉맵은 별도다. 이 용량은 레벨 전체의 실시간 페이지 풀 예산과 따로 센다.

황동처럼 광학 시편이 있는 재료에서는 **파장별 광학 응답**에서 파장과 입사각을 바꾼다. 반사·투과·흡수·산란의 합과 잔차를 읽는다. 시편 중심의 광학 계산과 구체의 실시간 표시는 구분한다.

구체에는 자체 생성한 HDR 조명, 삼축 투영, 법선·높이, 가림·거칠기·금속도, 피복을 적용한다. 화면은 Three.js의 WebGPU 및 WebGL 2 경로로 그린다. 변위는 시편 폭에 맞춰 제한한다. 반투명 경계와 바닥 그림자는 근사다. 미리보기는 파장별 광학 시험과 원본 대조를 대신할 수 없다.

### 기본 제공 시 용량

[측정 코드](footprint.mjs)로 같은 다섯 공개 함수·값을 노출한 브라우저 ESM에 카탈로그 API를 추가했다. Node 24.18.0과 esbuild 0.28.2, ES2022, 축소, gzip 9 조건이다.

| 노출한 기능 | 축소 후 바이트 | gzip 바이트 | gzip 증가분 |
| --- | ---: | ---: | ---: |
| 합성 및 굽기 | 873,078 | 234,015 | — |
| 카탈로그 열기 포함 | 1,980,207 | 560,879 | 326,864 |
| 검색·상태 목록 포함 | 1,981,176 | 561,311 | 327,296 |

**제안.** 사용자는 에디터에서 기본 라이브러리를 바로 찾고 게임은 사용하는 그래프만 포함하는 구성이 적절하다. [실측](improvement/footprint.json)한 319.6 KiB는 선언과 합성·조회 코드의 증분이다. 구체 썸네일 834,608바이트, 3D 뷰어, 워커, 구운 텍스처와 GPU 메모리는 별도다. 완성 재질은 현재 [예제 경로](../../../../examples/rendering/materials/catalog/index.ts)에 유지한다.

### 최초 03 구체 검증 기록

아래 표는 보완 전 기록이다. 현재 실행 가능한 묶음과 정밀 계산 결과는 [04 측정](improvement.ko.md)에 기록했다.

| 항목 | 결과 |
| --- | --- |
| 재질 선언 | 903개 ID 중 폭 미확인 초안 한 건을 거절했다. 변형 포함 실행 가능 971개를 각 8²로 계산하고 각각 2048² GPU 굽기 선언을 생성했다. 실제 3D 화면은 대표 재질을 검사했다. |
| 장치 | [브라우저 시험](../../../../packages/editor/tests/material-sphere.mjs)과 [판독값](proof/sphere/checks.json). Chrome 159, macOS arm64, 1440×900에서 WebGPU와 WebGL 2 통과. 중심에서 짧은 화면 축의 28% 이내에 있는 픽셀 중 RGB 한 성분이라도 4/255를 초과해 변한 비율을 쟀다. 방위각만 바꾸면 양쪽 모두 약 94.8%, 거칠기만 바꾸면 약 72.2%였다. 원본 비교·실행 취소·조명과 시점 원복은 각 0%였다. |
| 근접 확대 | WebGPU와 WebGL 2에서 구리의 기본 2048²와 콘크리트의 250% 확대를 확인했다. 각 장치에서 256² → 2048² 변경 시 중심부의 약 74.8%가 달라졌다. 중앙 정사각형에서 인접한 세 픽셀의 RGB 성분별 가로 2차 차분 절댓값 평균은 약 3.44에서 14.55로 증가했다. 이 값은 작은 거리의 밝기 변화량이며 원본에 대한 유사도 점수는 아니다. 1024² 계산을 요청한 직후 256²로 복원하면 중심부 차이는 양쪽 모두 0%였다. |
| 편집과 저장 | 황동의 상태와 산화량, 그래프의 호출 본문을 캔버스로 넘겨 다시 내보낸 파일과 대조했다. 회전·확대·자동 회전, 재질 전환과 초안, 390×844 화면을 확인했다. Chrome 네트워크를 끈 별도 시험에서 로컬 목록 → 구체 → 수정 → 그래프 저장을 통과했다. |
| 미검증 | 독립 사용자 첫인상 평가, 모든 재질의 고해상도 화질, 모든 광학 경계의 정확한 재현, 장시간 성능은 미검증이다. 이 결과로 전체 카탈로그의 원본 충실도를 승인하지 않는다. |

```sh
s=examples/rendering/materials/sphere
p=docs/features/procedural-material/catalog
node "$p/footprint.mjs"
node --import tsx --test "$s"/*.test.ts
node --import tsx "$s/offline.mts"
# 기존 128² 파일이 없는 새 환경에서는 먼저 다음 줄을 실행한다.
# node --import tsx "$p/profiles.mts" 0 1 artifacts/catalog/previews > /tmp/everlight-profiles.jsonl
node --import tsx "$p/proof-sheet.mts" artifacts/catalog/previews --replace-index
npm --prefix packages/editor run build
PRODUCTION=1 node packages/editor/tests/material-sphere.mjs
GL=1 PRODUCTION=1 node packages/editor/tests/material-sphere.mjs
SPHERE_OFFLINE=1 PRODUCTION=1 node packages/editor/tests/material-sphere.mjs
```

## 사용하기

워크트리에서 `artifacts/catalog/04/sheet-final/index.html`을 열면 53개 재료군의 [정적 검토표](proof-sheet.mts)를 볼 수 있다. `artifacts/catalog/04/inspection/index.html`에서는 원본과 개선 전후 시편을 같은 조명에서 비교할 수 있다. [근거와 재생성 절차](improvement.ko.md)를 참고한다.

루트에서 `npm --prefix packages/editor run dev`를 실행한다. 기존 에디터의 [표면 합성](http://127.0.0.1:5743/?sample=materials)에서 다음과 같이 작업한다.

1. **함수 라이브러리**에서 `black_oak_veneer`를 검색한다. **열기**로 편집용 사본을 만들거나 기존 캔버스로 끌어 놓는다. 두 번째 방법은 다른 함수와 연결하고 원래 출력도 유지할 때 쓴다.
2. 함수를 선택하고 **함수 속성**에서 `pitchM`, `direction`, `depthM`, `strength`, `roughness`를 조절한다. **함수 펼치기**로 배치와 세부 조직을 분리한다. `fill`은 피복, `profile`은 단면, `detail`은 보조 무늬다. 각 포트에서 다른 함수로 연결하고 필요한 부분을 다시 추출할 수 있다.
3. **황동**의 `handle` 상태를 열어 접촉 마모와 산화량을 각각 바꾼다. 유리나 원석의 경우 표면의 바탕색과 경계에서 반사·투과한 빛을 따로 확인한다. [기존 캔버스의 두 재질](proof/pair.png) · [브라우저에서 연 키](proof/catalog.json).
4. [비의 공방 문고리](http://127.0.0.1:5743/?sample=material-walk&stop=handle)에서 부품을 선택하고 **B → 부품별 흔적 → 바탕 재료 → 황동 → handle → 이 부품에 적용**을 고른다. **바탕 원복**으로 되돌릴 수 있다. 배치 파일에는 부품 주소·형상 판·입력·바탕·도막 순서를 담는다. 다른 형상 판이나 다른 부품에는 복원할 수 없다.
5. 그래프 사본은 편집용, 패키지는 검사된 정의와 의존성 이송용이다. 내보내기의 **GLB 평면 시편**은 실제 두 축의 길이로 만든 불투명 평면에 256² 정적 맵을 연결한다. 사라지는 편집 이력·시드·동적 입력·광학 경계를 먼저 확인한다. 개구부와 반투명은 이 경로에서 거절한다.

[교체 전](proof/original.png) · [오른쪽 문고리에만 황동 적용](proof/brass.png) · [픽셀 대조](proof/checks.json) · [장치 환경](proof/environment.json). 1360×820에서 오른쪽 17,844픽셀, 왼쪽 0픽셀, 나머지 0픽셀이 변했다. 원복 후 처음 캡처와 파일 전체가 일치했다.

### 같은 재료를 코드와 CLI에서 사용하기

```ts
import { createMaterialGraph, packMaterialGraph } from '@everlight/rendering/material'
import { catalogHost, openCatalogEntry } from './examples/rendering/materials/catalog/index'

const source = openCatalogEntry('brass', 'handle')
const graph = createMaterialGraph({ ...catalogHost, source })
const edit = graph.apply(
  { op: 'set', as: 'material', input: 'oxide', value: 0.12 },
  graph.read().digest,
)
if (!edit.ok || !edit.value.valid) throw Error('적용할 수 없는 편집')
const snapshot = packMaterialGraph(graph.save(), catalogHost)
```

```sh
cli=examples/rendering/materials/cli.ts
node --import tsx "$cli" list material --query 황동 --json
node --import tsx "$cli" list material --key brass --json
node --import tsx "$cli" create material --key brass --variant handle -f handle.json --json
node --import tsx "$cli" graph material -f handle.json --finish catalog.x.brass --node material --port value --resolution 32 --json
node --import tsx "$cli" run material -f handle.json --finish catalog.x.brass --action bake --resolution 32 --json
```

같은 이름의 파일은 덮어쓰지 않는다. 변경은 `author material`의 `--dry-run`과 파일 판을 지정한 `--expected-revision`으로 진행한다. 정적 변환은 요청 결과의 손실 목록을 확인한 뒤 동일 요청의 `--accept-loss`에 승인 값을 전달한다. 파일 판·출력 이름·크기·입력이 달라지면 다시 확인한다. [실사용 시험](../../../../packages/cli/tests/material-catalog.test.ts)을 참조한다.

## 최초 03 구현 기록

이 절과 다음 절은 보완 전 기준값을 설명한다. 현재 903개를 포함하는 [04의 결과](improvement.ko.md)를 우선한다.

| 단계 | 구현과 근거 | 경계 |
| --- | --- | --- |
| P0 · K01~03 | [고정 표](targets-878.tsv)와 [파일 구성](channels.json)을 제공처의 원래 ID로 결합했다. [수집기](measure.mjs)는 Poly Haven의 1K JPG 중 색상 885장·거칠기 878장과 별도 법선 878장을 읽었다. [색과 거칠기](measurements.jsonl), [법선](normal-observations.jsonl)에 실제 URL·저작자·바이트 수·SHA-256·크기·자료 판을 남겼다. | [CC0 원자료와 예외](reference.ko.md). 모두 개발 자료다. 비표준 색 키를 원래 철자로 보존했고 첫 후보를 기본으로 사용한다. 절대 높이, 금속도·가림의 전체 채널 해석과 독립 관측은 남아 있다. |
| P1 · K04~08 | [목록 컴파일](make-catalog.mjs), [선택·생성](../../../../examples/rendering/materials/catalog/index.ts), [정의 의존성 및 판 고정](../../../../packages/rendering/src/features/material/bundle.ts)과 [세션](../../../../packages/rendering/src/features/material/graph.ts)을 연결했다. 본문은 선택할 때만 조립한다. 실제 호출을 따라 하위 정의를 한 번씩 넣고 호스트 판·포트·순환·충돌을 확인한다. | 기존 파일이 계속 열리도록 `material.graph`에 선택적 `catalog`를 추가했다. 물리 크기·응답·광학 경계도 실행 판의 일부다. 배포 시 별도 `material.bundle`을 만든다. 그래프 지문은 변경 검사용이며 전자 서명이 아니다. |
| P2 · K09~16 | [기존 에디터](../../../../packages/editor/src/material-library.ts), [도구](../../../../examples/rendering/materials/tool.ts), [배치](../../../../examples/rendering/materials/catalog/placement.ts), [상태 이력](../../../../examples/rendering/materials/catalog/placement-state.ts), [광학 전달](../../../../packages/rendering/src/features/material/optical-transfer.ts), [GLB](../../../../examples/rendering/materials/catalog/static-glb.ts)를 같은 선언으로 연결했다. | 안뜰은 동시에 64개 부품까지 별도 128² 바탕을 쓴다. 불투명 도막에 실제 구멍이나 유전체 경계가 필요한 재료는 거절한다. 장시간 이력 재생과 두 뷰의 실기 장치 소실·회수는 별도 검증이 필요하다. |
| P3 · K17~18 | [12개 공통 무늬](../../../../examples/rendering/materials/catalog/art-patterns.ts), [148개 경로의 길이 설정](../../../../examples/rendering/materials/catalog/art-dimensions.ts), [결합과 상태](../../../../examples/rendering/materials/catalog/art.ts), [추가군](../../../../examples/rendering/materials/catalog/extra.ts)을 조립한다. PH 878개 본문과 제어값은 ID를 제외하고도 모두 구별된다. 신규 `coverage@1`은 기존 표면의 알파 마스크를 선언으로 노출한다. | 색 정지점은 휘도 순으로 정렬한 구간 평균이다. 거칠기는 평균, 방향은 휘도 변화, 크기는 반상관 길이에서 얻었다. 실제 구조·깊이·광학 상수는 제작 추정이 포함된다. |
| P4 · K19~20 | [설치기](../../../../examples/rendering/materials/catalog/publish.mts)와 [독립 소비자](../../../../examples/rendering/materials/catalog/replay.mts)를 분리했다. 별도 폴더의 Node 읽기 권한을 그 폴더에 한정해 971개 실행 파일의 시드 변경·독립 재저장·재개·펼침·취소·타일 일치를 검증했다. [재생 지문](replay.jsonl) | 패키지는 원본 이미지·연구 자료·생성기·호스트 콜백을 포함하지 않는다. Node 파일 권한 제한과 샌드박스에서 실행했다. OS 수준 패킷 추적과 제3자 블라인드 검증은 수행하지 않았다. |

### 실행 결과

- 32² XY 시편에서 기준 CPU와 Chrome WebGPU·WebGL 2의 직접 계산, 네 평면 복원, 바탕을 구운 뒤 젖음 0.34를 결합한 결과를 대조했다. **각 API 902/902**. 색 세 성분과 거칠기의 평균 절대오차 최댓값은 차례로 0.000337247, 0.000575115, 0.00065584다. 복원 높이 평균 절대오차 최댓값은 0.00000986852 m였다. 고정 표본 시험이며 모든 상호작용·장면·프로필의 최대 픽셀 오차를 뜻하지 않는다.
- 양쪽 API에서 높이 오차가 0.00001 m 이상인 37개는 `precision: 'full'`로 재실행했다. [장치별 원자료](device-observations.jsonl)는 첫 관측과 재검을 모두 담는다. 32비트 모드는 64 B/texel과 실제 장치의 필터·첨부 한도를 계산한다. 기본 16비트 경로에서 이 37개의 오차가 사라진 것은 아니다. 개구부 4개는 피복 0의 숨은 색을 제외하고 알파를 별도로 대조했다. 이름이 `5h`로 끝나는 생성 셰이더를 반정밀도로 오판하던 문제는 렉서 토큰으로 확인하도록 고쳤다.
- 광학은 CPU에서 650·550·430 nm의 경계와 광로를 계산하고 장치에서 배경과 합성한다. [87개 상태 판독](proof/optical.jsonl)에서 API당 8,352개 채널 값의 최대 차이는 0.000568 미만이었다. 현재는 평판·구·볼록 절단면과 제한된 체적·산란 근사다. 임의 메시의 실시간 다중 산란이나 실물 굴절률 검증은 남았다.
- Node v24.18.0, macOS arm64. 관련 회귀 300개와 에디터 전체 179개가 각각 통과했다. 두 집합은 겹친다. 렌더링·렌더링 예제·CLI·에디터 타입 검사와 루트 및 에디터 빌드가 통과했다. `npm run check:public-api`의 에디터·렌더링 항목 오류는 0개다. 저장소 전체에는 타 모듈 분류 불일치 87건이 남았다. 빌드에서도 `@everlight/compose#aggregation`이 색인에서 제외된다는 경고가 있다.

## 최초 03 원본 충실도와 당시 재개 지점

[개별 진단표](improvement/before/diagnostics.tsv)의 한 행이 한 원본이다. [개발용 대조](improvement/before/development-observations.jsonl)는 시드 7, 24²에서 피복이 있는 표본의 중간 휘도 구간 선형 RGB와 평균 거칠기로 거리를 비교한다. `margin`이 양수이면 지정한 상대보다 자기 원본에 가깝다. 이 진단의 네 수치에는 표면 구조나 공간 분포 전체가 담기지 않는다.

- 비교 가능 872건 중 811건은 자기 원본, 61건은 상대에 더 가까웠다. 상대 관측이 없는 5건과 폭 미확인 1건을 따로 표시했다. 같은 설명 80건의 166쌍 중 양쪽이 자기 원본에 가까운 경우는 160쌍이었다.
- A는 중성색과 단순 구조, B는 색·거칠기 적합, C₀는 현재 제작 구조, C₁은 거칠기를 한 번 더 보정해 본 실험이다. 네 거리의 중앙값은 0.406123, 0.036473, 0.044447, 0.016103였다. `rusty_metal_grid`의 A·B는 이 격자에서 피복 표본이 없어 두 칸이 비었다. C₁은 제품에 자동 적용하지 않았다. 보조 무늬 강도를 0으로 바꿔도 처음에 344개에서 변화가 검출되지 않아 [근접 대조](detail.mts)를 추가했다.
- `stained_pine`에서 도막이 광택 조절을 가리는 문제를 발견했다. 녹이 없는 도장면을 연마할 때 겉면에서 같은 거칠기 함수를 쓰도록 고쳤다. 실측 거칠기 1인 소나무의 24² 평균이 0.49에서 0.909로 바뀌었다. `blue_metal_plate`도 지정 상대보다 자기 원본에 가까워졌다. [회귀 시험](../../../../examples/rendering/materials/catalog/art.test.ts)은 광택과 거칠기를 바꿔도 색·피복·금속도·높이는 보존되는지 확인한다. 설치본 전체의 파일 대조에서 두 본문과 목록만 바뀌었다. 이 두 개는 독립 설치 재생, 두 장치, 24² 및 128² 진단을 다시 실행했다.
- 수정 뒤에도 24² 전체 격자에서 차이가 반올림으로 0인 [343개의 근접 관측](detail-observations.jsonl)을 함께 보존한다. 실제 전체 폭과 높이를 그대로 두고 무늬 간격당 6개 표본, 축당 최대 8,192개로 맞췄다. 대각선의 ¼·½·¾ 지점에서 24²로 자른 세 영역 중 하나 이상에서 337개가 달라졌다. 별도로 무늬 간격 네 배 이내의 정사각 시편에서는 342개가 달라졌다. 두 검사 모두에서 차이가 없던 경우는 0개다. 판정 기준은 네 저장 평면 중 적어도 하나의 평균 절대차 0.000001 초과다. 이 검사는 조절의 효과만 확인한다. 관찰자가 원본을 구별할 수 있는지는 별도 평가해야 한다.
- 원본 법선과 [128² 생성 표본](profiles.jsonl)의 수직축 기준 각도 분포에서 P90 차이의 중앙값은 5.93°, 최댓값은 59.98°였다. `moon_track_02`는 원본 5.96°, 생성 65.95°다. 최초 보정 대상은 달 표면 계열의 요철과 미세 기울기다. 이 관측은 픽셀 대응 오차나 EMSS가 아니다.
- **03 미완료 항목**은 `byzantine_stone_wall`의 공식 폭 0.0000874227694680485 mm에 대한 정정 판 또는 독립 실측, 12개 예외의 물성 근거, K15의 임의 장면 가림 검증, K17의 고유 구조·대조군별 합격 및 저장소 전체 API 검사다. 04의 다중 시드·조명·성능 측정과 05의 독립 시편·사람 평가까지 완료로 집계하지 않는다. [예산·중단·재개 조건](development.ko.md#measure)은 유지한다.

<a id="reproduce"></a>
## 재현하기

워크트리 루트에서 Node 24를 사용한다. 아래 확인은 외부 원본을 다시 내려받지 않는다.

```sh
set -eu
p=docs/features/procedural-material/catalog
c=examples/rendering/materials/catalog
out=$(mktemp -d)
out=$(cd -P "$out" && pwd -P)
node "$p/design.mjs"
node "$p/make-catalog.mjs" > "$out/data.ts"
cmp "$out/data.ts" "$c/data.ts"
node "$p/check-release.mjs"
node "$p/check-release.mjs" --tsv > "$out/diagnostics.tsv"
cmp "$out/diagnostics.tsv" "$p/diagnostics.tsv"
node --import tsx "$c/publish.mts" "$out/library"
node_modules/.bin/esbuild "$c/replay.mts" --main-fields=module,main --bundle --platform=node --format=cjs --outfile="$out/replay.cjs"
node --permission --allow-fs-read="$out" "$out/replay.cjs" "$out/library" > "$out/replay.jsonl"
cmp "$out/replay.jsonl" "$p/replay.jsonl"
node --import tsx "$p/characterize.mts" > "$out/observations.jsonl"
cmp "$out/observations.jsonl" "$p/development-observations.jsonl"
node --import tsx "$p/detail.mts" > "$out/detail.jsonl"
cmp "$out/detail.jsonl" "$p/detail-observations.jsonl"
mkdir "$out/previews"
node --import tsx "$p/profiles.mts" 0 1 "$out/previews" > "$out/profiles.jsonl"
node --import tsx "$p/proof-sheet.mts" "$out/previews"
LC_ALL=C sort "$out/profiles.jsonl" > "$out/sorted.jsonl"
cmp "$out/sorted.jsonl" "$p/profiles.jsonl"
```

회귀와 실기 시험은 아래 순서로 실행한다. 브라우저 장치 시험은 다른 GPU 시험과 겹치지 않게 한다. 기존 장치 자료는 저장된 첫 실행과 재검 순서를 보존한다. 재실행 시 교정된 개구부 검사가 처음부터 적용된다.

```sh
node --import tsx --test --test-concurrency=3 packages/rendering/tests/material*.test.ts packages/rendering/tests/procedural*.test.ts packages/rendering/tests/shader-link.test.ts packages/editor/tests/material*.test.ts packages/cli/tests/material*.test.ts examples/rendering/materials/*.test.ts examples/rendering/materials/courtyard/*.test.ts examples/rendering/materials/catalog/*.test.ts packages/editor/tests/procedural-domain-model.test.ts docs/features/procedural-material/catalog/contract.test.mjs
node --import tsx --test packages/rendering/tests/gpu/catalog-material.test.ts
node --import tsx --test examples/rendering/materials/catalog/extra-transfer.gpu.ts
node packages/editor/tests/material-catalog.mjs
node packages/editor/tests/material-walk-coats.mjs
node --import tsx "$p/devices.mts" > "$out/initial.jsonl"
node --import tsx "$p/devices.mts" --full rocky_terrain_02
```

[전체 실행기](devices.mts)는 인자에 원하는 원본 ID들을 전달하면 해당 키만 실행한다. 두 번째 명령 형식에 첫 실행에서 높이 기준을 넘은 모든 키를 전달한다. 설치기를 다시 실행할 때는 새 경로를 사용한다. 기존 설치 파일은 교체하지 않는다.
