# Precomputed Lighting & Hybrid Rendering 통합 설계

2026-12-30 · 02 Max · [제안서](../precomputed-lighting.ko.md) · [01 관측과 반례](analysis.ko.md#handoff) · [개발 계획](development.ko.md#phases) · [03 Ultra](prompt.ko.md#implementation) · [03 실행 기록](progress.ko.md)

**장면을 열면 직접광과 그림자가 먼저 보인다.** 다음 프레임부터 보이는 표면에 필요한 빛을 조금씩 계산한다. 카메라 두 대가 같은 다리를 보면 다리 주변의 계산은 공유하고, 각 카메라의 노출과 화면 이력은 따로 가진다. 사막의 태양을 뒤집으면 이전 태양의 조도를 즉시 빼고, 그대로인 지형과 거리 자료를 재사용한다.

목표는 별도 조명 베이크·배치·전용 파일·예열 없이, WebGPU와 WebGL 2 각각 네이티브 FHD 이상에서 고유 60 fps 이상이다. 아래 값은 03에서 검증할 계약과 초기 가설이다. [고정 입력과 검산](#checks)은 장치 성능이나 제품 구현의 증거가 될 수 없다.

[출력과 합성](#compose) · [빛과 단위](#light) · [실행 순서](#graph) · [저장과 게시](#state) · [편집](#edits) · [장치와 예산](#device) · [성능 판정](#gates) · [화질 판정](#quality) · [구현 인계](#handoff)

<a id="compose"></a>
## 1. 같은 관측에서 출력만 바꾼다

[01의 세 경로](analysis.ko.md#paths) 중 라이브 전용 월드는 촬영용 변위·조명 입력과 다르다. 촬영용 래스터 **A01**은 보존한다. 대기 계산이 다르고 `sun.visibility`가 기본값 1이라 이 출력과 B의 차이에는 하늘과 그림자도 들어간다. 다음 세 비교를 구별한다.

| 비교 | 고정할 것 | 구할 값 |
| --- | --- | --- |
| A01 → A | 원본 관측과 기기 | 공통 하늘·직접 그림자·상주 입력을 연결한 비용과 차영상. A01의 86,400건을 A로 대체 기록하지 않는다. |
| A → B | 호스트, 관측, 장치, 기하·재질·광원·그림자·표시, 첫 화면 경로 | 런타임 캐시를 붙인 비용과 개선. 빈 캐시나 완전 제거 상태에서 A와 같은 기여를 반환한다. |
| A, B → R | 같은 장면·광원·피복·시각, 노출 전 기여와 관측 범위 | 256 SPP 두 시드와의 차이. 실시간 추적은 독립 회귀 대상이다. R 파일은 게임 실행에 필요하지 않다. |

### 두 장면과 네 출력

아래 `lighting.*`는 [01 분석](analysis.ko.md) 이후의 **제안 API**다. `project`는 불변 관측을 받는 순수 투영이다. 반환한 `scene`과 `modules`, 입력 변경 명세를 기존 호스트가 실행한다. 각 선택지는 필요할 때 하나만 연다. 추적 세션은 호스트가 열고 닫는다.

```ts
import { render } from '@everlight/rendering'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import * as lighting from '@everlight/rendering/lighting' // 03에서 추가할 후보
import * as scan from './examples/rendering/spatial-scan/offline.ts'
import * as policy from './examples/rendering/spatial-scan/trace-policy.ts'

const play = scan.scanPlayback()
const still = { time: 7.68, travel: 0 } as const
const tower = play(0, { ...still, size: [1080, 1920], gain: 1 })
const basin = play(1, { ...still, size: [1920, 1080], sunSide: 1 })
const hybrid = lighting.progressive()

type Session = Parameters<typeof tracing.prepare>[2]['device']
function outputs(frame: ReturnType<typeof play>) {
  return {
    raster: () => lighting.project(frame, lighting.direct()), // A
    hybrid: () => lighting.project(frame, hybrid),           // B
    live: (device: Session) => tracing.prepare(frame, policy.scanLivePolicy(), { device }),
    film: (device: Session, seed: number) => tracing.prepare(frame, policy.scanTracePolicy(256, seed), { device }),
  }
}

// 각 호스트의 선택 핸들러에서 같은 관측을 넘긴다.
const structure = outputs(tower)
const desert = outputs(basin)
structure.hybrid()
desert.hybrid()
// 회귀를 위해 원래 출력도 보존한다. 장치·월드를 매 프레임 새로 만들지 않는다.
const original = () => offline.output(tower, offline.realtime()) // A01
```

`device`는 [기존 추적 호스트](../../../../examples/rendering/spatial-scan/trace.worker.ts)의 해당 API 세션이다. `prepare`는 실행 계획까지 만든다. 실시간은 `tracing.present`, 필름은 [촬영 경로](../../../../examples/rendering/spatial-scan/trace-shutter.ts)를 따른다. B만 선택할 때 추적 세션을 만들지 않는다. `scanLivePolicy`의 선택적 래스터 첫 적중 기능과 이 피처의 B를 별도 정책 ID로 기록한다.

### 편의 함수를 펼치고 다시 합성한다

```ts
const field = render.compose(
  lighting.volume({ spacingM: 2, levels: 3 }),
  lighting.capture({ source: 'raster' }),
  lighting.visibility({ mode: 'moments' }),
  lighting.irradiance({ order: 2 }),
)
const parts = render.compose(field,
  lighting.reflection({ faces: 1 }),
  lighting.refresh({ targetMs: 2, maxAgeMs: 500 }),
)
const full = render.define('lighting.progressive', lighting.direct(), parts)
const distance = render.define('compare.distance', full,
  render.override(lighting.visibility({ mode: 'distance' })),
)
const off = render.define('compare.off', distance, render.remove('lighting.visibility', 'feature'))
const restored = render.define('compare.restored', off, lighting.visibility({ mode: 'moments' }))

// 시험실 관측에도 같은 문서를 넘겨 한 공급자의 영향만 비교한다.
const compare = (frame: ReturnType<typeof play>) =>
  [full, distance, off, restored].map(doc => lighting.project(frame, doc))
```

- `direct()`는 원본의 빛 슬롯, 표면·지연 조명, 표시를 유지한다. [실행 가능한 조립 예](fixtures/02/composition.mts)처럼 대기와 기존 하늘 합성 부품을 한꺼번에 교체하고 `sky.radiance`, `sky.irradiance`, `skyBackground`와 `cascadedShadows({ count: 3, resolution: 1024 })`를 제공한다. `sceneHost`와 그림자 호스트를 연결한다. CSM 범위·바이어스·알파 컷오프·태양 원반 설정은 A/B 동일하게 기록한다. 원본에 다른 공급자가 있으면 명시적 교체가 필요하다.
- [제안서의 조립 예](../precomputed-lighting.ko.md#composition)에서 IBL과 전체 프로브를 즉시 붙이던 부분을 조정했다. [첫 주기 67개 명령과 6면 혼합](analysis.ko.md#probes) 때문에 첫 화면의 하늘은 분석식으로 계산하고 반사 조회·필터만 분리해 재사용한다. `irradiance: false`만으로 캡처와 SH 생산이 사라진다고 가정하지 않는다.
- 각 `lighting.*` 역할은 `render.defineFeature`와 기존 매개변수·슬롯·모듈·자원·패스의 조합이다. 정책은 `Document`로 직렬화한다. `progressive()`와 `full`의 기본값·역할·의존성·단위·선택 구현, 원복 후 유효 출력이 일치해야 한다. 문서 ID와 편집 이력은 비교에서 분리한다. 빛의 세기와 카메라 값은 선언 리터럴 대신 `render.input`으로 연결한다.
- `distance`는 동일 거리에서 평균과의 단순 비교만 사용한다. `off`는 선택 가시성 입력을 미관측으로 해석해 국소 조도 가중치가 0이 된다. 직접광과 독립된 상자 반사는 유지한다. `restored`는 제거된 역할을 새로 추가한다. B 전체를 빼면 A, 출력 선택을 해제하면 원래 래스터로 복귀한다. [벽 시험실](../../../../packages/rendering/tests/gpu/lighting-leak.scene.ts)에서도 같은 변경을 재생한다.
- **지금 검증한 범위**는 구조물·전경·근접·[조명 시험실](../../../../packages/rendering/tests/gpu/lighting.world.ts)에 기존 `reflectionProbes` 한 부품을 붙여 반사만 → 확산 포함 → 제거 → 복구하는 두 기록 장치 조건이다. 슬롯 충돌과 직렬화 왕복도 검사한다. 이 시험은 실제 WGSL/GLSL 실행, 제안 API와 가시성의 검증을 대신하지 않는다.

<a id="light"></a>
## 2. 빛의 의미와 합성 순서

### 선언과 호스트 사이의 데이터

[기존 매개변수](../../../../packages/rendering/src/ir/feature.ts)의 `choice`, `integer`, `number`로 다음 입력을 기술한다. `render.describeFeature`, [선언 원본 도구](../../../../packages/rendering/src/ir/source.ts), 타입·CLI·에디터가 한 정의를 읽는다. 사용자가 만든 공급자에도 같은 슬롯과 검사를 적용한다.

| 역할 ID | 선언 입력과 초기 제한 | 읽기 → 쓰기 |
| --- | --- | --- |
| `lighting.volume` | `spacingM` 양의 실수, `levels` 1~3 정수 | 각 뷰의 가시 범위·월드 원점 → 절대 셀 수요 |
| `lighting.capture` | `source = raster` | 형상·피복·고정 광원·이전 판 → 면별 선형광과 거리 |
| `lighting.visibility` | `mode = moments 또는 distance` | 방향별 첫 거리·표본 수 → 지지 가중치 |
| `lighting.irradiance` | `order = 2` | 입사광·지지 가중치 → `probe.irradiance` |
| `lighting.reflection` | `faces = 1`, 한 작업당 한 면 | 확정 상자·거칠기 → `environment.probes` |
| `lighting.refresh` | `targetMs` 0 이상, `maxAgeMs` 양수 | 수요·이전 비용·큐 → 허용한 작업과 보류 이유 |

`project`는 정책을 원본에 합성하고 매개변수 입력과 의존성 명세를 반환한다. 실행 시에는 세션이 요청과 결과를 아래처럼 구별한다. 이 형식은 [티켓 반례](fixtures/02/cases.json)의 필드를 펼친 설계 예다. 세대·번호는 음수가 아닌 안전한 정수이며 내부 셀 문자열은 단계와 부호 있는 세 정수의 정규 표현을 쓴다.

```ts
type Ticket = Readonly<{
  device: number, session: number, world: number, cell: string, format: number
  slot: number, generation: number, dependency: number, request: number
  readBank: 0 | 1, writeBank: 0 | 1
}>
type Completed = Readonly<{
  ticket: Ticket, observedAtMs: number, faceMask: number
  kind: 'diffuse' | 'reflection', ready: boolean
}>
type Decision =
  | { status: 'publish', version: number }
  | { status: 'wait', reason: 'budget' | 'incomplete' | 'busy' }
  | { status: 'discard', reason: 'cancel' | 'stale' | 'alias' | 'duplicate' | 'coverage' }
```

`dependency`는 세션 내 불변 의존 목록을 가리킨다. `ready`는 호스트가 필수 비트와 장치 완료를 확인해 만든다. 작업자가 임의로 게시할 수 없다. 수요 수집은 읽기, 할당·제출·교체·해제는 호스트 효과로 분리한다. `faceMask=63`만으로 중복과 판 혼합을 검출할 수 없어 면별 요청도 검사한다.

### 좌표와 값

장면은 미터, +Y 위쪽이다. 셰이더의 카메라 상대 위치에 해당 뷰의 월드 원점을 더해 절대 위치를 얻는다. 방향 `ω`는 관측점에서 입사광이 온 곳을 향한다. 법선·방향은 단위 벡터다. 원본 태양의 광선 진행 방향을 정규화하고 수신점에서 본 방향으로 한 번만 뒤집는다. `time`은 장면 초, `observedAt`과 `publishedAt`은 세션의 단조 시계다. 서로 빼지 않는다.

| 값 | 성분과 범위 | 저장·읽기 계약 |
| --- | --- | --- |
| 입사광 L | 선형 RGB, cd/m², 각 성분 유한·0 이상 | 노출·톤 매핑·블룸·표시 감마 적용 전. 하늘, 다른 표면이 되돌려 준 빛, 고정 발광의 단위 응답을 분리한다. 원반과 이동 신호를 제외한다. |
| 첫 거리 d, d² | 셀 중심부터 m, m² | 캡처 반경 D = 64 × 해당 간격. 2 m 단계면 D = 128 m. 선형화한 방사 거리로 `μ/D, q/D²`를 저장한다. `μ=mean(d), q=mean(d²)`다. |
| 유효성·가시성 V | 표본 수 0~16, 열린 방향 수 0~표본 수, V ∈ [0,1] | 미관측·내부·후면 오류·범위 밖은 가중치 0. 관측한 빈 방향은 반경 안에서 열림이다. 표본이 없으면 하늘로 판정하지 않는다. |
| SH와 조도 E | 실수 SH 9개 × RGB, 부호 있는 계수. 복원한 E는 0 이상, lx | 구면에서 방향별 L에 입체각을 곱해 투영한다. 각 차수에 `π, 2π/3, π/4`를 한 번 적용한다. 합산 후 음의 잔물결만 0으로 제한하고 잘린 양을 기록한다. |
| 신뢰도 c | 무차원 [0,1] | 전체 후보 중 유효하게 지지하는 비중이다. 하늘 노출 면적과 별개다. 빈 값·옛 판·잘못된 의존성은 정확히 0이다. |
| 정반사 | 거칠기 [0,1], 방향별 선형 RGB cd/m²와 피복 w ∈ [0,1] | 기존 상자 보정과 거칠기별 필터를 쓴다. `environment.probes`의 RGB에만 w를 미리 곱한다. |

각 묶음에는 [주소와 요청 표](#state), 실제 읽은 입력 판 목록, 관측 시각과 유효 방향 수, 단위·표현 버전을 붙인다. 매 프레임 달라지는 시각 자체를 정적 조도의 판에 넣지 않는다. 시간에 따른 피복·광원·변위가 바뀌면 해당 의존성만 바꾼다.

### 계산과 단위의 검산

1. [기준 환경 함수](../../../../packages/rendering/src/offline/native/transport.hpp)와 똑같이 `L(ω) = H + (Z−H) max(0,ω.y)`를 쓴다. 하늘의 기본 조도는 `πH + (Z−H) × 2/3 × (sin θ + (π−θ) cos θ)`, `θ = acos(n.y)`다. 위·수평·아래 법선에서 추가 항 계수는 `2π/3, 2/3, 0`이다. 원반은 하늘 적분에 넣지 않는다.
2. 캡처 축 순서는 `+X,−X,+Y,−Y,+Z,−Z`다. 위 벡터는 차례로 `−Y,−Y,+Z,−Z,−Y,−Y`다. 가로축은 `cross(forward,up)`, 텍셀 원점은 좌상단이다. API의 Y 반전은 입출력 경계에서 한 번만 한다. 실수 정규 직교 기저 순서는 `1,y,z,x,xy,yz,3z²−1,xz,x²−y²`, 양의 축 부호를 쓴다. 큐브 텍셀 구면 면적의 합을 `4π`로 검산한다. +Y 단방향 단위 임펄스의 2차 근사 응답은 위 1.0625, 수평 0.09375, 아래 0.0625다. 이 값으로 순서와 부호를 검사하고 벽 누광은 따로 잰다.
3. `r=|수신점−셀|`에 대해 유효 관측이 있고 `r≤μ+0.02 m`이면 V=1이다. 더 멀면 `s²=max(q−μ²,0.02²)`, `V=s²/(s²+(r−μ)²)`다. 단순 거리 대조군은 같은 경계 밖에서 0이다. 저장 반올림 오차 이내의 음분산만 보정한다. FP32 원본에서 `q<μ²−10⁻⁶ m²`이면 거부한다. 양자화한 입력은 각 값의 반 ULP를 전파한 구간으로 검사한다. 얇은 벽 반대편과 내부 표본은 보간 전에 별도 기하 가림 검사로 차단한다. 이 판정이 없으면 `unknown`으로 남긴다.
4. 수신점 주변 8개 셀의 삼선형 가중치를 `bᵢ`라 한다. 동일 판·유효 거리·법선 같은 쪽·기하 연결이 확인된 후보에만 `wᵢ=bᵢ Vᵢ × (관측 수/16)`를 준다. 방향 구간마다 4×4 표본이다. `c=clamp(Σwᵢ,0,1)`, `local=Σ(wᵢEᵢ)/Σwᵢ`다. 분모가 0이면 `(0,0,0,0)`이다. 계층은 유효한 가장 세밀한 한 단계부터 선택한다. 여러 계층의 빛을 더하지 않는다. 잡음·표본 수·차폐는 별도 디버그 값으로도 남긴다.

### 같은 빛은 한 곳에서 더한다

| 경로 | 소유자와 중복 방지 |
| --- | --- |
| 카메라가 직접 보는 하늘·발광, 직접 태양과 동적 광원 | 원본 표면과 현재 프레임. `sun.radiance × cloud.transmittance × sun.visibility`를 한 번 적용한다. 현재 스캔·고리의 발광과 주변광은 현재 깊이로 평가하고 장기 캡처에서 뺀다. |
| 주변 확산 | [표면 평가](../../../../packages/rendering/src/features/lighting/shade.ts)의 `probe.irradiance`에 `(local,c)`를 공급한다. `local=E열린하늘+E반사+gE단위응답`이다. `mix(기본 하늘, local, c)` 뒤에 BRDF를 적용한다. 같은 기여의 `lighting.indirect`는 바인딩하지 않는다. `around.visible`에는 아직 반영하지 않은 미세 차폐만 남긴다. |
| 고정 틈 | `g=seam / (1 cd/m²)`. 고정 피복·선형 수송에서만 단위 응답을 쓴다. 틈 자체와 수신점에서 직접 보이는 틈의 근거리 기여는 현재 프레임이 맡는다. 반사된 틈의 빛만 확산 단위 응답에 넣는다. 직접 본 틈은 정반사에 한 번 포함한다. 단위 응답이 없으면 해당 간접 항만 보류한다. |
| 주변 정반사 | `environment.radiance = near.rgb + (1−near.a) × sky.reflection`. 유효한 상자가 없으면 `near=0`이다. 정반사에 확산 SH를 넣지 않는다. 직접 정반사와 같은 광원 표본을 두 번 더하지 않는다. |

**검증 경계.** [슬롯의 단위 문자열](../../../../packages/rendering/src/features/lighting/slots.ts)만으로는 연결을 보증할 수 없다. [현재 포트 검사](../../../../packages/rendering/src/ir/semantics.ts)는 m→m을 받지만 lx→lx, cd/m²→cd/m², m²→m²도 거부한다. H1에서 [공용 단위 목록](../../../../packages/engine/src/units/catalog.ts)에 `lx`, `cd/m^2`, `m^2`의 물리량·표기와 대응 검사 스키마를 등록한다. m에서 m²는 명시적인 제곱으로만 변환한다. 정규화 저장과 물리 단위 변환을 구별한다.

검사는 선언 경로, 역할 ID, 기대·실제 수량과 단위·좌표·시계, 기기와 입력 판을 돌려준다. 중복 슬롯, 조도와 휘도 혼용, 월드와 뷰 혼용, 비유한 값, 0 이하 간격, 지원 밖 차수, 같은 패스의 읽기·쓰기 별칭은 실행 전 거부한다. 잘못 편집한 선언은 직전 유효 계획과 진단을 유지한다. 선택 공급자의 명시적 제거, 미관측, 지원 불가, 늦은 완료는 각기 다른 사유다.

<a id="graph"></a>
## 3. 첫 화면과 다음 화면의 의존 관계

```text
세션 열기 → 원본 관측 → 공통 화면 A + 조작 가능 표시
                           ↓ 주 화면 제출 확인
                  뷰별 수요 → 월드별 합집합 → 허용량 확인
                                                 ↓ 여유가 있을 때만
     확정 판 Rₙ ───→ 면 캡처 → 거리·SH 투영 → 필터 → 비공개 W → 완료 표식
        ↓                                                   ↓
  다음 주 화면의 독자 ← 프레임 경계에서 검증 후 새 판 고정 ← 완료한 묶음만
        └── 미완료·예산 0·거절이면 유효한 Rₙ 또는 빈 값으로 진행
```

1. 첫 프레임에 필요한 것은 A와 유효 표본 0개의 상수 바인딩이다. 조명 아틀라스 전체 할당·전량 초기화, 반사 캡처, IBL 생성, 환경 파일 조회, 기기 대기를 선행시키지 않는다. 조명 생산과 소비 파이프라인을 준비하는 동안 A를 사용한다. B 전용 준비 비용과 실패를 첫 실행 기록에서 빼지 않는다.
2. [호스트의 공유 규칙](../../../../packages/rendering/src/host/shared.ts)을 유지한다. 뷰마다 수요와 이력만 쓰고, 장치·월드 단위의 별도 생산 계획이 이를 읽는다. `render.lifetime.persistent('world')`로 풀의 소유 범위를 정하고 외부에서 가져온 읽기 판은 `external('world')`로 연결한다. 화면 이력은 뷰별 `history(1)`이다. 한 주기 안에 두 범위를 섞어 쓰지 않는다.
3. `render.update.onChange`는 판 변화, `onDemand`는 실제 수요를 표시한다. `render.cycle`은 기존 첫 주기 완주 규칙을 유지한다. 허용량을 검사한 뒤에만 **작은 작업 하나**에 해당하는 생산 계획을 실행한다. 여섯 면 전체를 한 주기의 첫 실행에 넣지 않는다. 면, 방향 모멘트, SH 부분합, 정반사 밉, 복사에 서로 다른 완료 비트를 둔다.
4. 모든 뷰가 프레임 시작 시 동일한 주소표를 고정한다. 캡처도 그 표에서만 이전 바운스를 읽는다. 1차 캡처는 직접광을 받은 표면을 기록한다. 다음 보강은 의존하는 이웃의 직전 확정 확산광만 읽어 **대체**한다. 최초 정책은 직접 반사와 추가 확산 한 단계로 제한한다. 순환 재발행을 막기 위해 같은 원본 판과 바운스의 결과를 다시 요청하지 않는다. 광원 편집으로 무효화된 값은 큐가 밀려도 즉시 차단한다.

**코어 변경 판단.** [헌법 5·14·15장](../../../../rules/constitution/README.md)에 따라 새 기본 연산을 추가하지 않는다. 예산 0에도 시작되는 주기는 제출 전에 수요를 걸러 해결한다. 여섯 면의 판이 섞이는 문제는 기존 장치 완료와 호스트의 묶음 검증으로 처리한다. 두 현상 모두 전역 스케줄 의미를 바꿀 이유가 없다. 역할별 한 가지 책임, 독립 교체, 결과의 재합성, 공간과 정책의 직교성, 기존 조회와 중복 제거, 고정 입력에서의 예측 가능성, 스키마와 읽기·쓰기의 분석 가능성을 각각 시험한다. 단위 항목 확장과 호스트의 소유권 표는 각각 데이터와 실행 상태다. 장면명, 콜백, 기기 핸들을 선언에 숨기지 않는다.

<a id="state"></a>
## 4. 셀의 주소, 소유권과 게시

| 층 | 키 및 수명 |
| --- | --- |
| 논리 셀 | `(deviceEpoch, sessionId, worldGeneration, formatVersion, level, floor(worldPosition / spacing))`. 간격은 2·4·8 m, 대표점은 셀 중심이다. 음수도 내림한다. 상대 원점·카메라·노출은 키에 포함하지 않는다. |
| 물리 슬롯 | `(pool, slot, allocationGeneration, bank)`. 같은 주소에 돌아와도 재할당할 때 세대를 증가시킨다. 사용 중인 뱅크는 덮어쓰지 않는다. |
| 작업 | 논리 셀 + 슬롯 + 고유 증가 요청 번호 + 의존한 기하·피복·광원·재질·하늘·이전 바운스 판 + 역할 버전. 의존 목록을 정렬해 비교한다. 해시 일치만으로 내용 일치를 보장하지 않는다. |
| 독자 | 프레임이 고정한 주소표와 뷰 참조, 전송·읽기·쓰기 완료 표식. 발행 번호와 취소 상태는 세션이 소유한다. |

**게시 조건.** 여섯 면은 순서와 관계없이 인덱스별로 한 번씩 모은다. 같은 티켓의 면 0~5, 필수 투영·필터와 복사, 성공한 완료 표식을 모두 확인한다. 다음 경계에서 소유자·주소·세대·요청·의존성·상태를 다시 대조한다. 확산 묶음은 거리·조도·지원 비트와 함께, 반사 묶음은 밉 전체와 함께 개별 슬롯의 읽기 인덱스를 한 번 바꾼다. 독립된 묶음 사이에 의존성이 있으면 필요 판까지 확인한다. 전역 뱅크를 통째로 뒤집지 않는다. 미완료는 대기, 같은 면이나 게시의 중복은 오류, 취소·옛 판은 폐기다.

- [고정 사례](fixtures/02/cases.json)의 두 뷰는 `[A,B]`와 `[B,C]`를 요청한다. 한 월드에서 4요청·3생산, 별도 두 월드에 각각 실행하면 6생산이다. 두 번째 뷰의 B가 첫 번째 뷰의 B와 동일한 판을 읽는다. 첫 뷰를 닫아도 B의 작업은 남는다.
- 입력 판 8로 0~2면을 받은 후 판 9로 3~5면을 채우면 게시 0, 새 판 6면으로 재시작한다. `A→B→A` 원복은 이전에 **완료**되어 핀으로 보존한 A의 내용·의존성이 맞을 때만 재연결한다. A 시절의 미완료 요청 10, B의 요청 11은 새 요청 12에 게시할 수 없다. 메모리에서 사라진 A는 빈 값부터 다시 만든다.
- 마지막 독자가 떠나면 수요를 걷고 대기 작업을 취소한다. 이미 제출한 쓰기·읽기의 완료까지 반납을 늦춘다. 두 뷰와 GPU 독자·작성자 4개 핀이 모두 빠진 시점에 한 번 해제한다. 취소된 완료 콜백도 핀을 반환한다. 장치 손실은 epoch를 증가시키고 손실된 장치의 대기 표식을 종료 처리한다. 이전 핸들·이력·주소표를 폐기하고 새 장치에서 A부터 재개한다. 실패한 장치에 무한 대기하지 않는다.

<a id="edits"></a>
## 5. 편집이 무효화하는 범위

[01 편집 비용](analysis.ko.md#edit)에서 `sunSide` 변경 뒤 동일한 메시를 재생성하는 데 긴 시간이 들었다. `gain`의 `sourceKey`는 같아도 알파 피복은 달라졌다. `seam`의 값 변경은 새로운 파이프라인을 만들었다. [원본 관측](../../../../examples/rendering/spatial-scan/offline.ts)에서 다음 의존성을 구별한다.

- 세션 연결 시에만 원본 월드를 준비한다. 메시·높이 함수·절단·세분화 수준·피복·표면 입력·광원·카메라·출력 정책의 판을 따로 둔다. 같은 절단과 허용 오차를 가진 기하는 재사용한다. 카메라 이동으로 실제 절단이나 세분화가 달라진 범위만 기하 변경으로 처리한다.
- 값 편집은 호스트 입력과 `view.update`로 적용한다. 원본 지문은 보존하고 호스트의 변경 목록과 파생 판을 별도 기록한다. 표면에서 다른 표면으로 전파되는 의존성은 이전·새 경계와 그 사이의 이동 범위, 광원 방향으로 드리운 가림, 보간 반경과 역참조 이웃에서 얻는다. 누락을 증명할 수 없는 변경은 해당 월드 전체로 넓힌다.
- 구조 편집은 새 계획·필요 범위만 준비한 뒤 경계에서 교체한다. 컴파일·할당 실패 시 직전 계획으로 복귀한다. 값 편집 중 재컴파일과 구조 편집 중 정지 시간을 분리한다.

**작은 시험의 정확한 기대 횟수.** [입력 표](fixtures/02/cases.json)의 셀 A~D에는 각 1개 반사 영역이 대응한다. A의 반사광을 B가, B의 반사광을 C가 읽는다. D는 별개다. 각 행은 원래 상태로 되돌린 뒤 독립 실행한다. 아래 수치는 한 편집으로 영향받은 고유 묶음 수다. 방향별 측정 횟수·바운스·실제 장면의 셀 수와 구별한다.

| 입력 | 거리 | 기본광 | 단위 응답 | 반사 | 기하 재생성 | 파이프라인 생성 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 한 뷰의 ISO, 같은 범위의 컷, 피복 유지 시간 변화, 수신 전용 거칠기 | 0 | 0 | 0 | 0 | 0 | 0 |
| B의 캡처 재질 변경 | 0 | 2 | 2 | 2 | 0 | 0 |
| 고리 `gain` 1→0, B의 피복도 변경 | 1 | 2 | 2 | 2 | 0 | 0 |
| `sunSide` 반전 또는 전역 하늘 변경 | 0 | 4 | 0 | 4 | 0 | 0 |
| `seam` 6500→0, 단위 응답 유효 | 0 | 0 | 0 | 0 | 0 | 0 |
| 고정 응답 누락, B에서 시작 | 0 | 0 | 2 | 2 | 0 | 0 |
| 판재 이동으로 A·B 가림 변경 | 2 | 3 | 3 | 3 | 0 | 0 |
| 동일 범위의 메시 절단 한 건 | 2 | 3 | 3 | 3 | 1 | 0 |
| 영향 범위를 모르는 피복 편집 | 4 | 4 | 4 | 4 | 0 | 0 |

ISO 편집은 월드 업로드도 0건이다. 컷은 해당 뷰 이력만 끊는다. 고정 응답이 유효하면 광량만 바꿔 현재 프레임의 기여를 다시 평가한다. 고정 피복, 선형성 또는 같은 가림을 보장할 수 없으면 응답을 버린다. 실제 장면은 각 편집 뒤 캐시를 비워 다시 수렴시킨 대조군과 차영상·영향 주소를 비교한다.

<a id="device"></a>
## 6. 장치 구현과 예산

[기존 프로브 호스트](../../../../packages/rendering/src/features/lighting/probe-host.ts)에서 장면 캡처와 필터 입력을 가져오고, 생산 단위와 게시 시점을 분리한다. `render.implementation`으로 다음 두 구현 중 하나를 고른다. 같은 장면과 단위로 두 장치를 검사한다.

| 계약 | WebGPU | WebGL 2 |
| --- | --- | --- |
| 캡처 | 레이어별 래스터 색·깊이, RGBA16F 텍스처와 별도 깊이 | 면별 FBO, RGBA16F와 깊이. MRT 제한 시 같은 판으로 패스를 나눈다. |
| 투영 | 워크그룹 FP32 부분합, 별도 컴퓨트 축소, 비활성 영역에 저장 | highp 프래그먼트와 `texelFetch`로 부분합, 독립 FBO 두 개에 교대로 기록. 한 번에 수용 가능한 타일로 나눈다. |
| 수치 | FP32 연산, 최종 계수·거리 통계는 RGBA16F | 마지막 저장은 동일하다. FP16 임시 반올림 횟수와 최대 오차를 덧붙인다. 부동소수점 블렌딩이나 선형 필터 확장을 전제하지 않는다. |
| 완료 | 비동기 큐 완료를 묶음에 연결한다. 완료 전 매핑·대기 금지 | `fenceSync` 후 다음 프레임에 무대기 확인한다. 프레임마다 `finish`, 동기 픽셀 회수 금지 |
| 지원 조건 | 계산, 색 렌더·샘플·저장, 깊이·완료 표식, 바인딩·크기 한도 | `EXT_color_buffer_float`, 실제 FBO 완전성, highp·정수 주소 조회·깊이·동기, 텍스처 한도 |

**공통 배치.** 셀 한 개의 첫 캡처는 16×16×6방향이다. 면마다 4×4개 거리 구간에 각 16표본을 모은다. RGBA는 정규화 평균, 정규화 제곱 평균, 유효 수, 열린 수다. 방사량 세 항은 하늘·반사·고정 발광 응답이며 각각 SH 9개 RGB와 상자 반사 밉을 갖는다. 타일 주소는 `slot → (page, tile, bank)`로 조회한다. 2D 아틀라스의 경계에서 이웃 타일을 섞지 않는다. 큐브 경계는 방향으로 이웃 면을 다시 찾아 읽는다. 정반사 밉 0~6의 선택은 두 API에서 같은 거칠기 함수로 한다.

저장 전 정규화와 복원에 쓸 2의 거듭제곱 스케일을 묶음·항별로 기록한다. 기준 스케일은 해당 판의 광량 상계에서 고른다. 부호 있는 유효 저장 범위는 절댓값 60,000 이하다. 캡처·부분합에서 보수적 상계를 보장할 수 없으면 스케일을 늘려 해당 작업만 재시도한다. 비유한 값과 범위 초과는 게시하지 않는다. 반올림으로 인한 복원 오차는 균일광 2%와 방향 시험에서 판정한다. WebGL 2에서는 같은 텍스처의 다른 타일도 동시에 읽고 쓰지 않는다. 읽기 전용 풀에서 임시 타깃으로 계산한 뒤, 샘플링이 끝난 시점에 핀이 풀린 비활성 타일로 별도 복사한다.

**지원 실패.** 호스트는 [필수 기능 목록](fixtures/02/cases.json)을 실제 형식·최대 크기·타일 배치·셰이더 시험과 대조한다. 하나라도 빠지면 B를 `unsupported`로 기록하고 가능한 A를 유지한다. A도 불가능하면 지원 불가 이유와 원래 출력 선택을 표시한다. 초기 할당·셰이더 실패, 실행 중 손실, 타이머 부재를 구별한다. 다른 API, 8비트 대체, 낮은 화면 해상도를 요청한 결과로 집계하지 않는다.

### 최고 메모리

초기 풀은 3단계 × 16³ = 12,288슬롯, 상자 8개를 **상한**으로 잡는다. 페이지를 필요한 만큼만 할당한다. 모든 셀을 채우는 대기 단계는 없다. [산식 검산](fixtures/02/lifecycle.mjs)은 바이트 단위다.

```text
T = 8                                  # RGBA16F
C = 12,288 × ((3 × 9 + 6 × 4²) × T + 32)
F = 8 × 6 × 3 × T × (64² + 32² + 16² + 8² + 4² + 2² + 1)
M = 2 × (C + F) + (4 + 2 + 1) × 2²⁰ = 44,891,392 B
기존 풀 + 교체 중 새 풀 = 89,782,784 B
세 풀 = 134,674,176 B > 128 MiB = 134,217,728 B
```

32 B는 셀의 상태·판·스케일 인덱스다. 임시 캡처·깊이·투영·필터·복사에 4 MiB, CPU 표와 대기 묶음에 2 MiB, 주소표·세대·보조 테이블에 1 MiB를 가정했다. 두 뱅크에 읽는 판과 다음 판을 포함한다. **실제 최고점**은 각 시점에 모든 월드·장치·뷰가 보유한 추가 CPU·GPU 할당의 합 중 최대다. 정렬·페이지 빈칸·스테이징·폐기 대기·중복 자원·추가 뷰 이력과 디버그용 상주분까지 센다. 별칭은 물리 할당 ID로 한 번 센다. 추정한 항은 실측값으로 교체하고 드라이버 내부 등 알 수 없는 부분은 명시한다. 세 번째 풀 요청은 할당 전에 보류한다. 미사용 타일, 예측 요청, 보강 순으로 줄이고 필수 판까지 부족하면 A를 유지한 채 자원 미달로 기록한다.

### 주 화면을 먼저 제출한다

1. 뷰 전체 주 화면을 먼저 제출한다. 완료를 기다리는 주 화면은 최대 2개다. 가득 차면 새 입력을 보존하고 비동기 완료를 기다린다. 입력 지연·밀린 시간을 측정 구간 밖으로 옮기지 않는다.
2. 동일 API·기기·작업 크기별 최근 유효 60건의 지연 수집 p95를 쓴다. `예산(ms)=max(0,min(2,14−주 화면 비용))`이다. 예상 작업 비용의 합이 이 값을 넘기 전에 멈춘다. 잔여 약 2.67 ms는 표시·변동 여유다. 큐가 2개면 0건이다. 타이머가 없거나 표본이 부족하면 직전 주 화면 완료 지연을 보수적으로 쓰고 여유가 있을 때 가장 작은 작업 1개만 허용한다. 첫 완료 전에는 0개다. GPU 시간을 CPU 알림 시각으로 채우지 않는다.
3. 가장 오래 기다린 가시 무효 셀을 먼저, 이후 화면 점유와 변화량, 새로 드러난 영역, 보강과 예측 순으로 고른다. 같은 등급의 두 뷰는 교대로 뽑고 동일 주소를 합친다. 대기 500 ms부터 지연으로 보고한다. 여유가 돌아온 첫 기회에 가장 오래 기다린 작업을 처리한다. 실행 가능한데도 연속 두 기회에서 해당 최우선 수요를 건너뛰면 기아로 실패한다. 비용이 상한보다 크면 더 작은 타일로 나누거나 지원 한계로 보고한다. 유효한 정적 셀은 시간만으로 만료시키지 않는다.
4. [01의 여섯째 면](analysis.ko.md#probes)에서 WebGL 2 중앙값 차이가 3.15 ms였다. 마지막 면·투영·필터·복사를 분리해 각각 비용을 잰다. 0.25 ms라는 **합성 시험값**으로 주 화면 12/13.5/14 ms에서 허용량은 8/2/0개다. 실제로 한 작업이 한 면뿐이라면 120프레임 × 8건으로도 최대 160셀의 6면만 얻는다. 2초 수렴은 유효 픽셀의 수요 분포, 다중 셀 묶음 비용과 투영 비용을 함께 재야 판정할 수 있다. 풀 크기로 수렴을 주장하지 않는다.

<a id="gates"></a>
## 7. 관측과 완료 판정

[고정 관측](fixtures/02/observations.json)에 원본·편집 `sourceKey`와 정지 `viewKey`, 이동열의 SHA-256, 하늘·태양·노출·변위·잘라내기·영역을 담았다. [생성 검사](fixtures/02/observations.mjs)는 [01 입력](evidence/01/inputs/observations.jsonl)과 기존 [세 구도](../offline-path-tracing/fixtures/02/native.json)를 함께 읽는다. 지문은 각 프레임의 `[i,time,sourceKey,viewKey]`를 JSON 한 줄과 LF로 순서대로 연결한 바이트에서 구한다. 소스나 시계를 변경해 검사가 실패하면 차이를 설명하고 실행본을 분리한다. 기대값을 자동으로 덮어쓰지 않는다.

| ID | 실제 활성 격자 | 촬영 입력 | 첫 실행 → 재방문 → 편집 → 원복 |
| --- | --- | --- | --- |
| tower-fhd | 1080×1920 | shot 0 | gain 1 → 1 → 0 → 1 |
| basin-fhd | 1920×1080 | shot 1 | sunSide 1 → 1 → −1 → 1 |
| tower | 1280×1920 | shot 0 | gain 1 → 1 → 0 → 1 |
| basin | 2582×1080 | shot 1 | sunSide 1 → 1 → −1 → 1 |
| detail | 1400×1960 | shot 1, detail | seam 6500 → 6500 → 0 → 6500 |

### 두 호스트와 장치

- 기준 성능 호스트는 [독립 실행본](../../../../examples/rendering/spatial-scan/project.tsx)의 실제 표시 창으로 고정한다. 첫 기기는 M1 Max 32 GiB를 우선한다. [에디터](../../../../packages/editor/src/main.tsx)의 `sample=spatial-scan`에서도 같은 크기에 같은 카메라·정지 관측·입력 순서·출력 선택을 재현한다. 에디터 비용을 독립 실행본의 통계와 합치지 않는다. 01의 헤드리스·완료 알림 자료는 실기 표시의 대리값으로 쓰지 않는다.
- 두 호스트 × 두 API에서 다섯 관측 각각 `열기 → 이동 → 편집 → 원복 → 래스터 → 하이브리드 → 닫기 → 재개`를 수행한다. 호스트별 선택 입력과 그리기 버퍼 크기, 실제 동작과 장치 ID를 저장한다. 테스트는 지원 기능 하나씩 제거, 타이머 없음, 실제 손실 또는 모의 손실, 늦은 완료, 재할당 실패, 닫는 중 작업을 각각 주입한다. A 유지·진단·누수 0·새 세션 재수렴을 구별하고 모의 결과에 표시한다.
- 장치·OS·브라우저·그래픽 API·정밀도·기능 비트·전원·화면 주사율·배율·호스트·실행 파일과 변경 파일 지문·측정 시계를 남긴다. 한 장치에서 한 작업만 실행한다. [작업당 90초](../precomputed-lighting.ko.md#acceptance) 이내에 완주한 세션만 세며, 중단한 실행과 남은 표본을 기록한다. 성능 구간을 이어 붙이지 않는다. R은 독립 타일과 표본 범위로 체크포인트를 둔다.

### 한 행의 증거와 집계기

행의 기본키는 `(build, host, device, api, policy, observation, run, segment, i)`다. 각 행에 요청·실제 6격자, 전체 픽셀 처리 여부, 두 관측 키와 카메라·편집 판, 입력·제출·완료 알림·실제 표시 ID와 시각, 큐 길이와 주 화면·조명 작업량, 타이머 종류·유효성, 비용, 메모리, 수요·재사용·폐기·게시 수와 사유를 연결한다. 원시 시계와 단위를 보존한다. 시계끼리 기준점을 맞출 수 없으면 해당 차이는 미측정이다. 타임스탬프가 같은 서로 다른 완료와 같은 프레임의 중복 통지를 구분한다.

1. **동작**. `i=0…719, frame=i, time=i/60, travel=sin(π×time/12)`를 명시한다. 24 Hz 기본값을 쓰지 않는다. 구간마다 카메라 경로를 되감고 월드는 유지한다. 입력 변경·이전 구간 미완료 비용도 기록한다. A와 B 각각 API 2 × 관측 5 × 새 세션 3 × 구간 4 × 720 = 86,400행이다. 결측·중복·역순·다른 지문은 해당 실행을 거부한다.
2. **네이티브**. 가시성·깊이·표면·화면 조명·합성·표시의 활성 영역이 각각 요청 크기여야 한다. CSS 상한, 동적 축소, 희소 픽셀·체커보드 복원, 프레임 생성·반복 표시는 실패다. 첫 두 행은 처음부터 해당 종횡비로 촬영한다. 조명 캐시 밀도는 별도 축이다.
3. **첫 반응**. 열기 요청부터의 절대 지연과 입력 준비부터 조작을 반영한 첫 유효 표시까지를 모두 잰다. 입력 준비는 원본 카메라·월드·에셋이 전달된 시점이다. B 전용 컴파일을 준비 시간으로 옮기지 않는다. 동일 조건과 회차마다 `(표시−준비)B−(표시−준비)A ≤ 1000/60 ms`, 필수 베이크·파일·캐시 대기 0건이다. 빈 화면과 이전 판은 제외한다.
4. **처리량**. 각 구간의 첫 완료부터 마지막까지 `719/(t719−t0) ≥ 60`, t는 초다. 719개 간격의 오름차순 684번째가 `1/60초 이하`여야 한다. 동시 통지는 0 간격과 묶음 수를 보존한다. 제출→완료 p95·p99, 구간 경계의 지연, 세 회의 중앙값·범위와 개별 실패를 전부 남긴다. 한 구간의 실패도 평균으로 덮지 않는다.
5. **표시**. 실제 표시 ID를 입력에 연결해 같은 구간에서 고유 60 fps 이상, 누락·반복 0을 확인한다. 알림 묶음이나 rAF만 얻은 경우, 주사율 제한·표시 시각 공급자 부재·창 가림 등은 사유와 함께 `display.unknown`으로 둔다. 관측한 반복·누락은 실패다. 완료 알림과 실제 표시의 도착 순서를 미리 가정하지 않는다.
6. **편집**. 조작별 최소 20회, 입력 접수부터 최초 변경 표시까지 오름차순 `ceil(0.95N)`번째 ≤ 2프레임이다. 직접광·발광은 해당 입력을 받은 첫 화면부터 바뀐다. 1프레임은 `1000/60 ms`다. 파이프라인 0건 조건과 독립 판정한다. [합성 판정기](fixtures/02/gates.mjs)는 1 ms를 3,000틱으로 표현한다. 주기 50,000틱에서 긴 간격 35/36개, 2초 정각/1틱 초과를 구분한다.

<a id="quality"></a>
## 8. 화질과 수렴

**기준 영상.** 다섯 관측의 정지는 `time=7.68, travel=0`으로 고정하고 정수 프레임은 생략한다. 각 상태에서 R은 독립 시드 1306·1879, 각각 픽셀마다 실제 `[0,256)` 표본을 사용한다. 입력·실행본·타일·기여·시드별 범위와 합계, 누락·중복, 재개 이력, 선형 원본과 복원본 지문을 저장한다. [01 자료](analysis.ko.md#reference)의 184/24초 필름은 시간과 뷰 키가 다르다. 8,192 SPP 두 시드는 정지 영역의 잡음 검산에 한정한다. 원본 전체 화면의 두 시드 R은 아직 필요하다.

**비교할 빛.** [기준 수송](../../../../packages/rendering/src/tracing/kernel/transport.ts)을 따라 카메라가 직접 본 하늘·자체 발광 E, 첫 수신점에서 광원·환경·발광면과 바로 연결되는 D, 그 사이에 다른 표면에서 적어도 한 번 더 반사된 I를 구분한다. 같은 적중의 발광과 반사도 분리한다. 각 항은 수신점의 재질·반사율까지 반영한 카메라 방향 선형 RGB다. 확산·정반사는 보조 열로 기록한다. `E+D+I`가 전체와 성분별 `max(10⁻⁴,0.001×|전체|)` 안에서 맞아야 한다. 하늘 조도의 차이를 I 개선으로 집계하지 않는다. A에서 I=0을 쓸 때도 실제 공급 경로가 없음을 기록한다. 분리할 수 없으면 전체·차영상만 보고하고 개선은 미검증으로 둔다.

**영역과 잡음.** [좌상단 기준 영역](fixtures/02/observations.json)은 `[x,y,width,height]`의 반열린 정수 구간이다. 구조물 wall·ring·bridge, 전경 shoulder·sand·front, 근접 left·right·seam을 유지한다. FHD 두 행에는 임의로 재조정한 영역을 추가하지 않는다. 전체와 원본 9영역의 측광은 모든 픽셀을 포함한다. 추가 표면 마스크는 같은 시각의 독립적인 첫 적중과 알파 피복에서 먼저 얻는다. B의 유효도나 밝기로 비교 픽셀을 빼지 않는다. 적중 불일치는 별도로 센다.

```text
Y = 0.2126 R + 0.7152 G + 0.0722 B
r = (Y₁ + Y₂) / 2
den = max(Σ|r|, 0.01 × N)
err(X) = Σ|Yₓ − r| / den
noise = Σ|Y₁ − Y₂| / den
```

- [01의 선형 비교 기록](evidence/01/reference/results.json)에서 정지 I의 두 시드 차이는 구조물 bridge 41.40%, 전경 shoulder 13.34%, 근접 left 15.32%다. 이 세 곳을 미리 고정한다. 다리 밑과 부유체의 무광 면을 포함하고 직접 발광·스캔이 지배하는 영역은 별도로 보호한다. 측정 후 유리한 위치로 바꾸지 않는다.
- API별·장면별로 고정한 I 영역의 `median(err(B)) ≤ 0.8 × median(err(A))`를 판정한다. 사막은 두 값의 산술평균이 중앙값이다. 각 영역에서 A가 잡음 범위 이내면 B도 그 범위에 있어야 한다. 지정 영역 전체가 잡음 이내거나 신호가 없으면 개선 폭은 미판정이다. 전체 화면과 9영역의 전체광·I는 모두 `err(B) ≤ max(err(A), noise)`를 검사한다. 근접의 각 면과 틈도 따로 공개한다. 복원·블룸 결과는 시각 검토용이다.
- 이동 검사는 모든 구간의 프레임에서 불일치 픽셀 수, 이전 판 기여, 직접광 변경 지연과 신뢰도를 기록한다. 구간별 `i=0,1,2,119,359,719` 및 각 오류 지표의 최대 프레임(동률이면 가장 이른 것)을 고정 재생하여 같은 시각의 A·B·두 시드 R을 대조한다. 720장 전체의 R이 없으면 표본 중 최악과 전수 검사한 오류 지표를 구분한다. 정지 R을 이동에 재사용하지 않는다.
- 고정 직후부터 실제 경과 2초 이내에 전체 유효 표면 픽셀 중 90% 이상이 `c≥0.8`이어야 한다. 분모는 원본의 표면 마스크로 고정한다. 새 판을 게시하지 못한 픽셀은 0점이다. 표본 없음·이전 세대·숨은 표면·누락을 높은 신뢰도로 위장하면 거부한다. 최초 도달과 2초 시점의 비율, 이후 하락, 나이 p95, 과부하 후 회복, 재방문의 재사용량을 남긴다. 직접광만 보이는 정지 화면으로 수렴을 대체하지 않는다.
- [물리 검산](fixtures/02/light.mjs)을 실제 기기에서도 실시한다. 균일 하늘은 선형 RGB별 `E=πL` 상대 오차 ≤ 2%, 한 방향 빛의 축별 SH 복원은 단위 임펄스 대비 절대 오차 ≤ 0.02다. 우회광 없는 시험실의 얇은 벽 양쪽에서 동일 수신 영역과 광원을 고정한다. 광원 켜기·끄기의 평균 절대 휘도 차이를 열림과 닫힘에서 구한다. 열림이 같은 조건 반복 간 잡음 이하면 미판정, 닫힘/열림 ≤ 5%면 통과다. 가시성 역할만 바꾼 결과를 짝지어 남긴다.

<a id="handoff"></a>
## 9. H0~H7 구현 인계

03 Ultra 한 번으로 아래 순서대로 구현하고 각 단계의 정상·거부·회귀 검사를 누적 실행한다. [기존 범위](development.ko.md#phases)와 이 문서가 만나는 지점이다. `lighting.*` 이름과 아래 제품 시험 파일은 03에서 만들 대상이다. 02의 검산 파일을 제품 실행기에 가져오지 않는다.

H0에서는 [기존 API로 조립한 하늘과 그림자](fixtures/02/composition.mts)를 측정 호스트에 먼저 연결해 A를 저장한다. H1은 같은 구성을 `lighting.direct()`로 제공하고 빈 캐시 화면과 A의 기여가 일치하는지 검사한다. H1에서 공통 화면의 비용이나 출력이 바뀌면 그 변경만 담은 A를 다시 고정한 뒤 B의 생산자를 켠다. 이전 측정은 실행본별로 보존한다.

| 단계와 선행 | 변경할 경계와 산출물 | 지금 실행할 검사 | 03에서 통과·거부할 증거 |
| --- | --- | --- | --- |
| H0 · 01, 02 | [관측](../../../../examples/rendering/spatial-scan/offline.ts)·촬영·집계. A01과 같은 입력의 A, R 시드·범위와 지문 보존 | O, G, R | 다섯 관측 일치. 축소·중복·단위·잘못된 시각 거부. A 측정 후 B와 비교 |
| H1 · H0 | [조립](../../../../packages/rendering/src/ir/compose.ts)·단위·조명 정책·호스트 연결. 빈 캐시 A와 정책 문서 | C, T | 확장과 편의 함수 일치. 공급자 교체·제거·원복, 갱신 0에서도 조작. `--require-units` 통과와 이종 단위 거부 |
| H2 · H1 | [공유 자원](../../../../packages/rendering/src/host/shared.ts)·세션 풀·주소표·게시 | L, T | 4요청 3생산, 음수 주소와 원점 이동. 혼합 6면·주소 재사용·취소 시 게시 0, 해제 후 잔류 0 |
| H3 · H1, H2 | [캡처](../../../../packages/rendering/src/features/lighting/probe-host.ts)·거리·SH·양쪽 장치 구현 | P, L | 균일광·축·얇은 벽·회전 시험. 내부·미관측·범위 초과, 이전 태양과 새 빛의 혼합 거부 |
| H4 · H2, H3 | [지연 조명](../../../../packages/rendering/src/features/lighting/deferred.ts)·표면·반사·현재 스캔 | C, P | 기여 합, 근접 틈과 다리 반응, 블룸 꺼짐. 같은 빛·차폐의 중복과 거짓 개선 거부 |
| H5 · H2~H4 | [상주 뷰](../../../../packages/rendering/src/host/view.ts)·변위 재사용·편집 입력 | O, L, T | 12행 횟수와 두 뷰·원복, 전체 재계산과 비교. 값 입력 시 파이프라인 생성·늦은 게시 0 |
| H6 · H2~H5 | [기기 시간](../../../../packages/rendering/src/device/observe.ts)·[할당](../../../../packages/rendering/src/host/storage.ts)·제출 허용량 | L, G | 큐 과부하 0건과 회복. 기아·세 풀 초과·거짓 신뢰도·조명 영구 정지 검출 |
| H7 · H0~H6 | 공용 장면 컴포넌트·두 진입점·[검사기](../../../../packages/rendering/src/host/inspect.ts)·타입·내보내기·CLI·가이드 | O~T, 제품 빌드와 실기 | 네 조합에서 출력 복귀·실패·재개. 픽셀 → 기여 → 역할과 입력 → 셀·판·신뢰도·거부 이유·비용 추적. 미지원·미측정의 성공 집계 거부 |

<a id="checks"></a>
### 02에서 바로 재현하는 검사

저장소 루트와 설치된 의존성을 사용한다. [관측 파일](fixtures/02/observations.json)과 [기대값](fixtures/02/cases.json)은 입력이다. 각 스크립트는 불일치 시 비정상 종료한다.

```sh
p=docs/features/rendering/precomputed-lighting
f="$p/fixtures/02"
node --import tsx "$f/observations.mjs"        # O
node "$f/gates.mjs"                          # G
node_modules/.bin/tsc -p "$f/tsconfig.json"   # C
node --import tsx "$f/composition.mts"         # C
node "$f/lifecycle.mjs"                      # L
node "$f/light.mjs"                          # P
node "$p/evidence/01/raster/verify.mjs"       # R
node "$p/evidence/01/raster/reject.mjs"
node "$p/evidence/01/raster/compare.mjs"
node --import tsx --test packages/rendering/tests/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts examples/rendering/spatial-scan/trace-policy.test.ts  # T
```

**02 실행 결과.** 작업본 HEAD `3d8fe0cf`, Node 22.16.0. O는 14,400개 이동 입력과 정지·편집 키를 검사했다. C는 TypeScript와 4문서 × 2개 기록 장치 조건에서 통과했고 물리 단위 세 개의 미등록을 보고했다. 별도로 실행한 `--require-units`는 `lx`, `cd/m^2`, `m^2` 세 항목으로 예상대로 실패했다. 이 반례는 H1에서 해소해야 한다. 문서의 제안 코드 세 블록은 구문만 검사했다. L·P·G는 설계의 수치·거부 조건을 합성 자료로 검산한다. P는 보관된 6,520,832경로의 영역·시드·표본 수를 대조했다. R은 01의 저장된 기록과 거부 사례를 재검사했다. T는 기존 시험 90개 통과, 건너뜀 0개다. 변경 중인 작업본의 HEAD만으로 실행본을 식별할 수 없으므로 03에서는 소스와 번들 지문도 함께 남긴다.

### 03에서 제품에 연결할 명령

H0부터 `packages/rendering/tests/hybrid-lighting/h0.test.ts` 형식으로 단계마다 제품을 직접 호출하는 시험을 추가한다. 다음 명령은 해당 산출물이 생긴 뒤에만 실행한다. H1 이후 단위 검사의 엄격 모드가 실패하면 미완료다. H7의 두 호스트 실행기는 [네 조합](#gates)을 하나씩 실행해 원시 행·지원 사유·실패 기록을 남긴다.

```sh
node --import tsx --test packages/rendering/tests/hybrid-lighting/h*.test.ts
node --import tsx "$f/composition.mts" --require-units
npm run check
npm run check:public-api
npm run build
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#progressive'
out=$(mktemp -d)
node_modules/.bin/vite build --config examples/rendering/spatial-scan/vite.config.ts --outDir "$out/scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$out/editor"
node --import tsx "$p/evidence/03/run.mjs" --host standalone --api webgpu --observation tower-fhd --policy A --run 1
```

**남은 근거와 중단 기준.** 이 단계에는 새 GPU 렌더링, 두 호스트의 B, 일치시킨 A 실측, 두 시드 전체 R, 표시 시각, 실제 메모리 최고점, 2초 수렴과 20% 개선의 증거가 없다. H0~H7 동작과 회귀 확인 뒤 [진행 기록](prompt.ko.md#implementation)에 미달과 미실행을 구분해 남긴다. [04 Persistent](development.ko.md#measure)는 기준 B0부터 측정한다. 모두 통과하면 종료하고, 변경안은 기각·중단·원복 포함 누적 6개까지다. 남은 미달은 미완료로 기록한다. [05 Ultra](development.ko.md#verify)에서 별도로 재현한다.
