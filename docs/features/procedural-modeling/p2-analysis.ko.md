# P2-01 디테일과 표면 분석

[개발 계획](development.ko.md#p2-디테일과-표면) · [v2의 공간 값과 세부 표현](proposal-v2.ko.md#공간-값과-세부-표현) · [실행 기록](progress.ko.md) · [1회차 Max 설계](prompt.ko.md#1회차-max)

2026-12-26에 P1-05를 마친 `a17a7963`에서 조사했다. **후보 생성, 월드 마모 계산, 코너별 메시 전개와 재질 합성은 기존 엔진으로 연결된다.** 구역 경계에서 어떤 후보를 남길지, 한 점에 모인 코너 중 어느 값을 읽는지, 낮은 예산에서도 무엇을 보존하는지는 그 결과만으로 알 수 없다. 아래 수치는 이 기준 커밋의 동작이다. 1회차 Max의 설계 결정(P2-02)과 3회차 Persistent의 실기 결과(P2-04)는 별도로 기록한다.

**2회차 이후 재현 시 주의.** [코너 시험](p2-corners.probe.mts)은 같은 입력에서 면 역할이 선택 결과까지 보존될 것을 요구한다. 이전 기대값은 `d093cdfd`의 같은 파일에 있다. [2회차 회귀 결과](progress.ko.md#2회차-ultra)에서 해결된 반례와 실기 전까지 남은 검증을 확인한다.

| ID | 그대로 쓸 경로 | 최초로 확인할 차이 | 02에 필요한 결정 |
| --- | --- | --- | --- |
| [P2-A](#p2-a-구역과-장소) | P1 배치 → 면 선택 → 집합 연산 → 전역 격자와 키 난수 | 양쪽 구역 안에서는 0쌍, 합치면 간격 위반 1쌍 | 경계 이웃, 우선순위, 선택과 변형의 키 |
| [P2-B](#p2-b-높이와-로컬-흠집) | 공간 필드 → CPU 평가와 렌더 슬롯 → 재질 레이어 | 수직 이동 시 지표 높이는 같고 마모는 0.125 증가 | 표본 좌표계, 단위, 자세와 읽을 시점 |
| [P2-C](#p2-c-한-점의-두-코너) | 원본 면·코너 → 재질별 메시 → 접선 생성과 선택 | 면 역할만 바꾸면 표시 산출물에서 차이가 사라짐 | 속성 전파, 새 측벽, 대응과 누락 판정 |
| [P2-D](#p2-d-예산과-보존-대상) | 컬렉션 정렬과 분류 → 형상 또는 재질 → 모델·렌더 검사 | 첫 축소 메시에서 관통 구멍의 중심선이 막힘 | 필수 형상·충돌·부착, 생략 이유와 추적 |

## 재현 방법

저장소 루트에서 Node.js 24.18.0과 설치된 의존성을 사용했다. `everlight-engine` 자기 참조를 쓰는 시험에는 이 사본의 `dist/core`가 필요하다. 새 사본에 없으면 먼저 `npm run build:core`를 실행한다. 아래 명령은 브라우저를 열지 않는다. 각 파일을 따로 실행해도 된다.

```sh
node --import tsx --test docs/features/procedural-modeling/p2-*.probe.mts
```

| 독립 입력 | 관측 지점 | 건수 |
| --- | --- | --- |
| [구역](p2-distribution.probe.mts)과 [B03 입력](p2-input.mts) | P2-A의 면 키, 후보, 거리 | 1 |
| [좌표계](p2-field.probe.mts) | P2-B의 원본 키, 배치 행렬, CPU 값 | 2 |
| [이음새](p2-corners.probe.mts) | P2-C의 정점·코너, 표시 메시, 선택과 UV 범위 | 3 |
| [디테일](p2-detail.probe.mts) | P2-A·B·D의 정렬, 인스턴스 값, 기록 장치, 광선, 부착 관계 | 5 |
| [표본 판독](p2-observation.probe.mts) | P2-B·C·D의 투영, 네 번째 성분, P1 보관 화면 | 3 |

14건은 정상 동작과 **현재의 한계가 재현됨**을 검사한다. 각 시험의 진단 출력에 첫 차이의 키나 수치를 남겼다. 이후 기능을 추가할 때는 같은 입력으로 새 결과와 기존 경로를 함께 검사해야 한다.

**공개 범위.** [CLI](../../../packages/cli/src/main.ts)의 가이드와 API 조회 뒤 [SDK](../../../package.json), [렌더링 패키지](../../../packages/rendering/package.json)의 내보내기와 소스를 대조했다. 배치 시험은 `everlight-engine/modeling`과 `everlight-engine/operation`을 쓴다. 좌표·코너 시험은 저장소의 엔진 진입점을 직접 불러온다. `@everlight/rendering`의 `features`·`material`·`host`·`integration`은 저장소 내부 패키지의 경로다. [예제 설정](../../../examples/rendering/tsconfig.json)은 이 경로를 소스에 연결한다. `createScenePack`은 내부 관측에만 썼다. 진단용 후보 고정, 두 면의 역할 부여, 거리·광선 검사와 사각형 판정은 이 문서의 시험 코드에만 있다.

## P2-A 구역과 장소

[장갑판 원본](armor.source.json)의 호출 8개를 유지하고 `part.place@1`으로 `plate`를 공유하는 `m0`부터 `m7`까지 출력했다. 각 판은 10 × 4 × 6 m이고 중심은 `(10i + 5, 0, 3)`이다. B03의 바닥만 만든 최소 입력이다. XZ 평면의 범위는 `[0,80) × [0,6)`, 구역 경계는 X = 40 m다.

1. [면 선택과 후보 생성](p2-distribution.probe.mts#L27)에서 월드 +Y 면은 모듈마다 60 m² 한 장이다. `(부품, 면 키)`를 JSON 문자열로 만들어 중복을 검사한다. [교집합과 차집합](../../../packages/engine/src/operation/collection.ts#L205)으로 허용한 +X 측면, 허용 목록에 없는 `m1`, 금지한 `m6`을 걸러낸다. 구조가 같은 배열을 서로 다른 객체로 만들어도 문자열 키로 비교할 수 있다.
2. [jitteredGrid](../../../packages/engine/src/modeling/placement.ts#L9)는 전역 셀 `(i,j)`와 [keyedRandom](../../../packages/engine/src/operation/math.ts#L51)을 쓰고 상한을 제외한다. [기존 분할 시험](../../../tests/operation-domains.test.ts#L179)처럼 셀 간격을 10 m로 두고 이 입력에서만 Z에 0.6을 곱했다. `3:0`과 `4:0`은 경계 양쪽 `(39.875,3)`과 `(40.125,3)`에 고정했다. [fields.cells](../../../packages/rendering/src/features/field/fields.ts#L191)는 위치에서 가까운 셀과 경계 정보를 평가한다. 배치 후보 목록은 `jitteredGrid`에서 얻는다.
3. 시드 42·43 각각에서 전체, 왼쪽 뒤 오른쪽, 오른쪽 뒤 왼쪽을 키로 대조했다. `0:0, 2:0, 3:0, 4:0, 5:0, 7:0` 여섯 후보의 위치·면·변형은 같은 시드에서 일치했다. 시드를 바꾸면 고정하지 않은 네 위치와 여섯 변형이 바뀌었다. 첫 후보의 XZ는 `(0.904419, 2.588104)`에서 `(4.313507, 4.790729)`로, 변형값은 0.327505에서 0.760457로 바뀌었다.
4. [간격 확인](p2-distribution.probe.mts#L79)에서 시험 기준 0.5 m보다 가까운 쌍은 각 구역 안에 0개다. 합치면 **0.25 m인 한 쌍**이 나타난다. 어느 쪽 하나를 빼도 남은 다섯 곳은 기준을 만족한다. [같은 우선순위로 한 개만 선택](p2-detail.probe.mts#L43)하면 입력 순서에 따라 `3:0` 또는 `4:0`이 남았다. `collection.sortBy`에 `asc('site')`까지 주면 두 번 모두 `3:0`이 남았다. 두 후보의 동점 해소 예이며 여러 후보의 연쇄 충돌은 따로 판정해야 한다.

**표시 단계의 두 번째 차이.** [같은 m4](p2-detail.probe.mts#L75)는 중심 `(45,0,3)`이 같아도 [표시 순번](../../../packages/engine/src/modeling/artifact.ts#L114)이 전체 `draw4`, 오른쪽만 만들면 `draw0`이다. [장면 패킹](../../../packages/rendering/src/scene/pack.ts#L359)의 난수는 0.975183과 0.608004다. [field.instance와 기본 물체 시드](../../../packages/rendering/src/features/material/shaders/field.ts#L187)가 이 값에 의존한다. 반면 `modelWorld.paint`에서 부품별로 준 `extra[0]`은 양쪽 모두 0.75였다. `field.extra(0)`으로 읽을 수 있다.

**02에서 비교할 것.** 전체 후보를 모아 판정하는 방식과 최소 간격만큼 이웃을 읽고 소유 구역만 출력하는 방식을 같은 충돌 입력으로 대조한다. 연쇄 충돌 시 필요한 이웃 범위, 경계 포함 규칙, 거리 단위, 동점 순서와 탈락 사유를 정한다. 위치와 장식 변형 중 시드가 바꿀 항목을 분리하고, 원본 장소 키로 구한 값을 전달할지 결정한다. `draw` 순번에 의존하면 형태가 같아도 무늬가 달라질 수 있다.

## P2-B 높이와 로컬 흠집

[B01 원본](../../../examples/procedural-modeling/crate.ts)의 폭 10 m, `port` 덮개에서 +X·+Z 쪽 정점 하나를 골랐다. [배치만 바꾼 세 자세](p2-field.probe.mts#L34)에서 정점 키와 로컬 위치 `(4.6, 2.5, 2.6)` m는 같다. 마모는 계획의 `clamp(월드 Y / 4 m, 0, 1)`, 흠집은 중심에서 2 cm까지 1에서 0으로 줄어드는 시험값이다.

| 자세 | 월드 XYZ (m) | 지표 높이 (m) | 월드 마모 | 로컬 흠집 | 처음의 월드 위치에 둔 흠집 |
| --- | --- | --- | --- | --- | --- |
| 처음 | (−1.4, 2.5, 2.6) | 3.475 | 0.625 | 1 | 1 |
| Y로 0.5 m 이동 | (−1.4, 3, 2.6) | 3.475 | 0.750 | 1 | 0 |
| 이동 유지, X축 −90° 회전 | (−1.4, 3.1, −2.5) | 2.200 | 0.775 | 1 | 0 |

**지표를 읽는 경로.** [엔진 Field](../../../packages/engine/src/field/index.ts)에서 X와 Z가 각각 −8~8 m인 2 × 2 격자에 `[0,2,4,6]`을 주었다. [지표 시험](p2-field.probe.mts#L53)에서 `compileField` 직접 판독, [surfacePort와 readSurface](../../../packages/engine/src/field/operations.ts#L21)의 위치 Y, [fieldRaster](../../../packages/rendering/src/integration/binding.ts#L54)를 거친 CPU 평가가 모두 `3 + x/8 + z/4`와 일치했다. 지표 위 배치의 위치·법선은 [Surface](../../../packages/engine/src/field/surface.ts#L88)에서 얻을 수 있다. 같은 XZ에서 위로 움직인 물체의 Y는 배치 행렬을 봐야 한다.

- 직접 변환은 미터 XZ, 양축 간격 동일, 전체 격자, 선형 보간, `clamp`, 단일 채널, 단위와 값 범위 일치가 필요하다. 창과 패딩은 허용하지 않는다. Float32로 옮긴다. 기본 경계 처리로 바꾸면 `render.fieldContract`가 발생했다.
- 연산 포트 이름을 `floor`로 쓰면 [내장 단항 연산 판정](../../../packages/engine/src/composition/record-plan.ts#L89)과 겹쳐 `operation.failed`와 `Invalid arity floor`가 나왔다. `ground`로 컴파일하면 정상이다. 래스터 ID `floor`는 그대로 사용했다.

**공간 값을 계산하는 경로.** [SpatialField](../../../packages/rendering/src/features/field/node.ts#L7)는 XZ의 `ground`와 Y까지 읽는 `volume`, 출력 성분 1~4개를 구분한다. [월드 시험](p2-field.probe.mts#L96)에서 `fields.remap(fields.altitude(), [0,4])`를 `evaluateField`의 슬롯에 연결했다. 여기에 로컬 좌표를 넣으면 세 자세 모두 0.625가 나온다. 흠집에는 시험 호출자가 로컬 좌표를 명시했다. 문서가 연결된 프레임의 값은 [hostField](../../../packages/rendering/src/features/field/host.ts#L206) 경로와도 대조할 수 있다.

**재질이 읽는 경로.** [declareField](../../../packages/rendering/src/features/field/declare.ts#L53)의 `surface.*`·`terrain.*`·`water.*` 슬롯은 기본적으로 `world-xz`다. `surface.wear`에 높이 식을 바로 선언하면 거부됐다. `space: 'world'`로 지정하면 스칼라를 [재질 field.slot](../../../packages/rendering/src/features/material/field.ts#L229)이 `input.position`에서 읽을 수 있다. 재질의 `Field`는 셰이더 식이다. 인스턴스의 `Surface.extra`는 상수 파라미터, `point.uv()`는 코너에서 보간된 좌표다. `point.object({shared:true})`는 정규화한 물체 축을 따라 미터로 읽고 인스턴스별 시드 차이를 없앤다. 비균일 확대 시 원본 로컬 길이와 일치하는지는 별도 조건이다.

**02에서 비교할 것.** 지표 표본, 움직인 정점의 월드 위치, 물체 축을 따른 길이, 표면 UV를 분리한다. 04에서 흠집을 비교할 동일 코너 UV를 고정하고, 물체 축을 따른 길이로 만든 무늬가 그 UV에서 어떻게 보이는지 정한다. 표본마다 부품·면·코너, 로컬 위치, 자세와 표시 버전, 월드 원점, 슬롯·단위와 프레임을 어떻게 맞출지 명시한다.

## P2-C 한 점의 두 코너

[위상 검사](../../../packages/engine/src/modeling/topology.ts#L110)에서 B01의 같은 로컬 정점 `(4.6, 2.5, 2.6)`을 공유하는 덮개와 +X 측벽을 찾았다. [두 코너 시험](p2-corners.probe.mts#L48)은 P1이 만든 UV를 그대로 쓰고 평가가 끝난 [SolidFace](../../../packages/engine/src/modeling/solid.ts#L8)에만 역할과 재질을 표시했다. [원본의 part.attribute](../../../packages/engine/src/modeling/source.ts#L79)가 부여한 부품 역할은 양쪽 모두 `mechanical-part`다.

| 면 | 시험 역할 / 재질 | UV | 법선 | 접선 XYZW | 금속도 |
| --- | --- | --- | --- | --- | --- |
| 덮개 | `cover` / `paint` | (0.96, 1/15) | +Y | (1, 0, 0, −1) | 0 |
| 측벽 | `wall` / `metal` | (0, 0.5) | +X | (0, 0, −1, −1) | 1 |

위치 하나로 표본을 합치면 두 UV 중 하나를 잃는다. [편집 시 생성한 면과 UV](../../../packages/engine/src/modeling/edits.ts#L66)를 [materializeModel](../../../packages/engine/src/modeling/artifact.ts#L49)이 재질별로 전개한다. [modelWorld](../../../packages/rendering/src/scene/model.ts#L25)는 재질별 `paint`를 적용하고 접선이 비어 있으면 [deriveTangents](../../../packages/rendering/src/scene/meshes.ts#L5)로 만든다. 이 경로는 V가 감소하는 방향을 고려한다. 기본 단계의 삼각형을 선택하면 각 부품·면 키·재질로 돌아왔다.

- [역할만 교체](p2-corners.probe.mts#L84)하면 원본 면은 달라지지만 표시 산출물은 동일하고 `losses`도 빈 배열이다. 원본 역할 확인은 전개 전이나 별도 대응표에서 해야 한다. 측벽 UV 한 개를 빼면 [품질 검사](../../../packages/engine/src/modeling/quality.ts#L40)가 `model.uv`와 `faces[4].uv`를 반환했다. 이것은 코너 수가 맞지 않는 오류다.
- [대응이 없는 표본](p2-corners.probe.mts#L106)은 P1 기준판과 B01의 서로 다른 원본에서 가져왔다. 둘 다 면 키가 `["lift","cap",["border","inner",["plate","face","+Y"]]]`다. B01 덮개 범위는 U가 0.04~0.96, V가 1/15~14/15다. 기준판의 `(0.5,0.5)`는 안에 있고 `(0.98,1/30)`은 밖에 있다. **두 표본 중 한 개 누락**은 시험이 사각형 범위로 센 수치다. 이 입력의 UV 개수는 정상이고 `losses`는 비어 있다.
- 두 원본은 독립된 판이다. 일반적인 고해상도→저해상도 투영은 실행하지 않았다. `pickModelFace`에 `level: 1`을 주면 `model.selectionLevel`로 거부된다. [bakeModel](../../../packages/engine/src/modeling/mesh.ts)은 삼각형 전개, [bakeField](../../../packages/rendering/src/features/field/declare.ts#L240)는 지표 필드 굽기를 담당한다. 두 함수에서 면 간 대응이나 누락 목록을 얻을 수 없다.

**02에서 비교할 것.** 정점에서 공유할 속성과 면·코너별로 복제할 속성, 잘린 변에서의 보간, 새 측벽의 투영축·이음새·접선 부호를 정한다. 같은 면 키의 UV 직접 대응과 방향·거리 제한을 둔 형상 투영을 위 두 표본으로 비교한다. 여러 면이 겹치거나 대응이 없을 때의 처리, 필수 표본 수와 누락된 원본 면 키를 남길 위치를 정한다.

## P2-D 예산과 보존 대상

**한 스타일을 두 장면에 연결할 수 있는 범위.** [P1 검사 장면](../../../examples/procedural-modeling/verify-scene.ts)의 `inspection`에 월드 마모 슬롯과 [재질 레이어](../../../packages/rendering/src/features/material/surface.ts)를 연결했다. [문서 왕복 시험](p2-detail.probe.mts#L101)에서 기본 거칠기에 마모를 넣고 UV의 U = 0.5를 지나는 선에 `field.extra(0)`을 곱해 금속층의 마스크로 썼다. 직렬화와 복원 뒤 B01은 메시 3개·인스턴스 3개, B03은 메시 1개·인스턴스 8개다. 두 장면 모두 160 × 90, 지터 끔, 시간 0에서 GLSL·WGSL 기록 장치별로 `geometry.draw/sample` 명령이 들어 있는 프레임을 한 번씩 제출했다. 셰이더의 실제 실행 결과와 최종 거칠기는 아직 측정하지 않았다.

[도장 예제](../../../examples/rendering/materials/paint.ts#L12)는 [금속](../../../examples/rendering/materials/metal.ts#L56)과 도료를 곡률·잡음으로 섞는다. `wear`는 수치 인수라 월드 필드 자체를 넘길 수 없다. [먼지 예제](../../../examples/rendering/materials/weather.scene.ts#L50)의 `surface.settle`과 함께 스타일 조합에 재사용할 수 있다. `paint({at: point.object({shared:true}), wear: 0.25, seed: 42})`를 `defineMaterial`로 감싸 JSON으로 복원하면 `opaque`·`solid` 집합과 `material.surface` 연결이 유지됐다. 완성 스타일은 B01과 B03 예제가 공유할 정의로 둘 수 있다.

| 같은 패널 선을 표현하는 후보 | 활용할 경로 | 예산을 줄이기 전에 확인할 차이 |
| --- | --- | --- |
| 실제 홈이나 돌출 | P1 면 편집, 원본 면 키와 조립 검사 | 외곽선·개구부·간섭이 변하는지 검사한다. |
| 재질의 선과 요철 | UV 또는 물체 좌표와 `surface.layers` | UV 이음새와 반사 방향을 검사한다. 광선 교차나 부착 기준은 생기지 않는다. |
| 저해상도 판의 텍스처 | 기존 메시 UV와 접선, 재질 매핑 | 동일한 선을 어느 고해상도 면에서 읽었는지, 누락과 뒤집힘을 구별할 대응이 필요하다. |

**형상 반례.** [B01 본체 검사](p2-detail.probe.mts#L165)는 `casing`의 `(x,8,0)`에서 −Y로 쏜 광선과 삼각형이 만난 높이를 센다. [withLevels](../../../packages/rendering/src/features/geometry/simplify.ts#L21)의 기본값으로 만든 각 단계의 인덱스를 직접 검사했다. [화면 오차에 따른 자동 선택](../../../packages/rendering/src/scene/cull.ts#L87)은 실행하지 않았다.

| 삼각형 수 | 구멍 중심 x = 0 | 안쪽 x = 0.59 | 바깥 x = 0.61 |
| --- | --- | --- | --- |
| 원본 64 | 통과 | 통과 | −6, −2 |
| 첫 축소 26 | **−6, −2** | 통과 | −6, −2 |
| 다음 축소 20 | −6, −2 | 통과 | −4.0057, −3.9943 |

**부착과 충돌 반례.** [B02에서 한 연결을 제거](p2-detail.probe.mts#L193)하면 `engine/support#top`에서 `engine/motor/body#base`로 가는 관계가 사라져 11개가 10개가 된다. 표시 산출물은 동일하다. [조립 검사](../../../packages/engine/src/modeling/assembly.ts#L124)에서 부착 키와 위치·축·간격을 보존해야 차이를 알 수 있다. [XZ 충돌체](../../../packages/engine/src/physics/geometry.ts#L8)와 [공의 이동 검사](../../../packages/engine/src/domains/physics.ts#L24)는 각자 정해진 형태를 입력으로 받는다. 여기서 B01의 임의 솔리드가 관통부까지 보존한 충돌체로 자동 변환되는 경로는 확인되지 않았다. 위 광선은 표시 형상만 검사했다.

**02에서 비교할 것.** 개구부·충돌·부착을 필수로 분류한 뒤 선택적인 장식만 줄이는 방식과 표시 메시 전체를 줄이는 방식을 같은 광선과 관계로 비교한다. [partition](../../../tests/operation-partition.test.ts)으로 탈락한 행도 보존하고 정렬·한도 전후의 키를 대조할 수 있다. [모델 검사](../../../packages/engine/src/modeling/inspect.ts#L5)와 [렌더 검사](../../../packages/rendering/src/host/inspect.ts#L8) 사이에서 어떤 레이어의 어느 후보가 왜 생략됐는지 연결할 기록은 더 필요하다. [기존 편집 세션과 Execution](../../../packages/engine/src/modeling/session.ts#L7)이 발행한 같은 리비전에 원본·후보·표시 결과를 맞추고, 취소·실패 시 이전 정상 결과를 어떻게 유지할지 정한다.

## 선형 표본과 화면을 확인하는 방법

1. **위치만으로는 보이는 면을 알 수 없다.** [P1 UV 정지 카메라](p2-observation.probe.mts#L10)에서 [projectPoint](../../../packages/rendering/src/scene/camera.ts#L189)로 덮개 모서리와 같은 시선 위의 더 먼 점을 투영했다. 두 점 모두 1280 × 720의 `(529,272)`에 들어가고 역방향 깊이는 0.00284412와 0.00142206이다. 깊이와 면 식별이 필요하다. 같은 깊이의 두 코너는 별개 표본으로 남겨야 한다.
2. **성분과 단위를 명시해야 한다.** [GPU 재질 시험](../../../packages/rendering/tests/gpu/material-fields.scene.ts#L122)처럼 XYZ에 기울기, W에 값을 갖는 [합성 표본](p2-observation.probe.mts#L34)을 만들었다. W만 0.625에서 0.75로 바꾸면 [difference](../../../packages/rendering/tools/images.ts#L47)의 기본 설정은 첫 세 성분을 1/255 단위로 보므로 최대 차이가 0이다. W를 따로 꺼내 `{channels: 1, unit: 1}`로 비교하면 평균·p99·최대 차이가 모두 **0.125**다.
3. **최종 화면은 별도로 확인한다.** [P1 보관 화면 재판독](p2-observation.probe.mts#L52)에서 [WebGL 2](verification/p1/webgl2/uv-still.png)와 [WebGPU](verification/p1/webgpu/uv-still.png)의 RGB8 성분 2,764,800개를 정수 단위로 비교했다. 평균 0.00000036169, p99 0, 최대 1이다. `(755,273)`의 녹색만 226에서 227로 바뀌었다. 이는 P1의 [화면 비교](verification/screens.ts) 자료다.

[RenderView.capture](../../../packages/rendering/src/host/view.ts#L871)와 [기존 캡처 시험](../../../packages/rendering/tests/gpu/material.kit.ts#L8)은 `retain`으로 저장 공간이 재사용되기 전에 필요한 자원을 보존할 수 있다. [화면 버퍼](../../../packages/rendering/src/features/frame/resources.ts#L17)의 색·거칠기·금속도는 이미 층을 섞은 값이다. [판독 형식](../../../packages/rendering/src/device/types.ts#L102)의 sRGB 변환과 채널도 구분해야 한다.

**02에서 비교할 것.** 조명 전 마모를 표본별로 직접 출력하는 검사와 실제 화면에서 같은 면이 보이는지 확인하는 검사를 함께 설계한다. 시드·모듈·코너·자세·프레임별 CPU 기준, 선형 성분의 위치와 형식, 픽셀 중심·가림·누락 처리, 최악 표본의 원본 키를 고정한다. [04의 256개 표본과 허용 오차](development.ko.md#p2-측정)를 유지한다. 최종 화면의 통계와 기록 장치의 제출 횟수로 누락된 표본을 채울 수 없다.
