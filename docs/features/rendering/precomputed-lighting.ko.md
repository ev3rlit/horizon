# Everlight Precomputed Lighting & Hybrid Rendering

2026-12-30 · **기능 제안** · [렌더링 문서](README.md) · [결정 이력](../../records/history.ko.md#렌더링) · [Unified Path Tracing](offline-path-tracing.ko.md)

[H0~H7 개발 계획](precomputed-lighting/development.ko.md#phases) · [모드별 프롬프트](precomputed-lighting/prompt.ko.md) · [01 전체 분석 결과](precomputed-lighting/analysis.ko.md) · [02 통합 설계](precomputed-lighting/contract.ko.md) · [03 통합본 B0와 실기 기록](precomputed-lighting/progress.ko.md)

거대 구조물의 틈으로 들어온 흰빛이 다리 밑에서 약해진다. 푸른 고리가 지나갈 때 난간의 앞면이 먼저 밝아지고, 그 아래 벽에 짧은 푸른 반사광이 남는다. 편집 중 고리를 끄면 그 빛도 사라진다. 카메라는 계속 움직인다.

검은 사막에서는 떠 있는 물체의 윗면에 밝은 하늘이, 아랫면에 어두운 모래가 비친다. 빛을 받는 쪽을 뒤집으면 닳은 모서리와 그림자의 위치가 함께 바뀐다. 표면을 가까이서 보다가 전경으로 돌아와도 다시 준비할 일은 없다.

**장면을 열고 고치는 즉시, 그 시점에 유효한 빛으로 그린다.** 이미 계산한 빛은 다음 픽셀·시점·프레임이 재사용한다. 매 프레임 남는 시간에는 오차가 큰 곳부터 고친다. 여기서 *precomputed*는 그 빛을 **다음에 읽기 전에 계산해 둘 수 있다**는 뜻이다. 캐시를 전부 지워도 같은 프로젝트를 바로 실행할 수 있어야 한다.

[기술 선택](#direction) · [현재 엔진](#existing) · [선언과 합성](#composition) · [첫 화면과 갱신](#runtime) · [편집과 무효화](#changes) · [두 장면](#shots) · [60 fps 검증](#acceptance) · [현행 API 검산](#proof)

| 사용자가 정한 방향 | 이 제안에서 확인할 결과 |
| --- | --- |
| 수동 베이크를 없애고 컴파일 대기를 0에 가깝게 | 조명 전처리 명령, 필수 라이트맵·전용 UV·프로브 수동 배치, 시작 시 전량 계산과 로딩 뒤 숨겨 둔 예열이 모두 0건이다. |
| 네이티브 FHD 이상에서 60 fps 이상 | 거대 구조물과 검은 사막을 따로 판정한다. 빈 캐시, 이동, 편집, 재방문 중에도 원래 화면 격자를 유지한다. |
| Halo 3의 방향성 조명을 현대적으로 재해석 | 같은 위치에서 법선을 돌리면 간접광이 달라지고, 가림막을 옮기면 빛이 닿는 영역도 갱신된다. |
| 기존 선언과 함수 합성 활용 | 장면·재질·신호는 한 번만 선언한다. 기존 래스터, 이 제안의 하이브리드, 실시간·제작용 경로 추적이 같은 관측을 읽는다. |

**상태** · 아래의 새 조명 정책, 캐시, 수치 예산과 품질 기준은 검증할 제안이다. 현행 API로 확인한 범위는 [끝의 실행 예](#proof)에 한정한다. 이번 60 fps는 하이브리드 출력의 목표다. [전체 화면 경로 추적의 30 fps 실험](offline-path-tracing/measurements.ko.md#measured-b6)은 별도로 보존한다.

<a id="direction"></a>
## 1. Halo 3에서 어떤 원리를 가져올까

Bungie는 표면에 들어오는 빛의 방향별 분포를 구면조화함수(SH) 계수로 저장했다. 오프라인 분산 포톤 매핑으로 만든 데이터를 실행 중 표면의 법선에 따라 평가해 범프 맵이 환경광에도 반응하게 했다. 이 프로젝트에서 가져올 핵심은 **비싼 빛 전달 계산과 값싼 표면 평가의 분리**다. [Hao Chen·Xinguo Liu, Lighting and Material of Halo 3, SIGGRAPH 2008, pp. 6–7](https://advances.realtimerendering.com/s2008/SIGGRAPH-Lighting%20of%20Halo%203.pdf#page=6)

| 방식 | 빛을 구하는 단위와 시점 | 이번 설계에서의 선택 |
| --- | --- | --- |
| 표면 라이트맵 | 저작 단계에서 표면을 펼치고 텍셀별로 계산 | 방향을 보존하는 표현을 채택한다. 필수 UV 제작, 장면별 조명 파일과 재생성 단계는 두지 않는다. |
| 전체 화면 경로 추적 | 카메라 픽셀마다 새 경로를 추적 | 같은 선언의 고품질 기준 영상과 수치 대조에 사용한다. 실시간 조명 갱신량은 화면 픽셀 수에서 분리한다. |
| 화면 공간 이력 | 보이던 픽셀을 재투영 | 윤곽·반사의 단기 안정화에 사용한다. 화면 밖 광원과 재방문은 월드 좌표로 처리한다. |
| **실행 중 공간 조명 캐시** | 필요한 위치에서 입사광을 관측해 여러 표면이 공유 | 첫 구현으로 선택한다. 얇은 벽의 누광과 이동 중 늦게 따라오는 빛을 주요 실패로 본다. |

공간에 표본을 두고 가시성에 따라 이웃의 기여를 제한하는 방법은 [Majercik 외, Dynamic Diffuse Global Illumination](https://jcgt.org/published/0008/02/01/paper-lowres.pdf#page=12)을 참고한다. [Unreal Engine의 Lumen Surface Cache](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-technical-details-in-unreal-engine#surfacecache)에서는 조명 갱신을 여러 프레임에 분산하는 원리를 참고한다. 정적 메시의 오프라인 카드 생성은 도입하지 않는다. 두 자료의 실행 비용이나 품질이 Everlight에서도 나온다고 가정하지 않는다.

### 무엇을 매번 계산할까

- **현재 프레임**에 실루엣, 표면 법선·마모·거칠기, 직접광과 그림자, 스캔의 발광·차폐·진행 위치를 계산한다. 아주 가는 선과 날카로운 반사는 저차 SH로 표현하기 어렵다.
- **월드에 보존**할 값은 여러 방향에서 온 완만한 확산 조도, 유효한 영역과 가시성이다. 반짝이는 반사는 별도의 방향별 환경 캡처와 거칠기별 필터로 평가한다. 최종 픽셀 색과 카메라 노출은 월드 캐시에 넣지 않는다.
- **매우 빠른 변화**는 현재 시각의 근거리 조명으로 바로 반영한다. 고정된 발광면의 세기만 바뀔 때는 선형 공간에서 단위 응답을 재사용할 수 있다. 이동하는 파면을 한 장의 고정된 빛으로 근사하면 이전 위치에 빛이 남는다.

<a id="existing"></a>
## 2. 현재 엔진에서 출발할 지점

[기존 측정](offline-path-tracing/measurements.ko.md#measured-b6)에서 M1 Max의 WebGPU 이동 카메라는 별도 재확인 시 구조물 **1.56 fps**(공통 111장), 사막 전경 **8.94 fps**(288장)였다. 184번 한 프레임의 광량 계산만 각각 582.35 ms, 85.26 ms였다. 이 값은 트리 순회·교차·재질·광원 표본화의 합이다. 기준판에서 첫 적중만 래스터로 교체하면 구조물의 표시 간격 중앙값은 57.8% 늘었다. 이번 제안은 **매 픽셀의 후속 광선을 월드에서 공유하는 제한된 작업으로 옮긴다.** 과거 다른 크기의 래스터 측정값으로 60 fps 가능 여부를 추정하지 않는다.

| 현재 소스에서 확인한 동작 | 이어 쓸 부분과 부족한 점 |
| --- | --- |
| [선언과 교체](../../../packages/rendering/src/ir/compose.ts), [기능 계약](../../../packages/rendering/src/ir/feature.ts), [실행 계획](../../../packages/rendering/src/compile/plan.ts) | `render.define`, `render.compose`, `render.override`와 기존 스키마·출처 추적을 쓴다. 같은 문서와 장치 조건의 계획은 재사용할 수 있다. 값 하나를 바꿀 때 문서 전체를 다시 생성하면 재사용을 잃을 수 있다. |
| [하늘의 IBL](../../../packages/rendering/src/features/lighting/environment.ts), [SH 기저와 투영](../../../packages/rendering/src/features/lighting/sphere.ts) | 이미 0~2차 실수 SH 9항과 코사인 적분이 있다. 하늘 캡처의 기본 변경 감지는 태양 방향·조도다. 먼지와 구름 등 실제로 읽은 환경 입력까지 추적해야 한다. |
| [반사 프로브](../../../packages/rendering/src/features/lighting/probes.ts), [호스트](../../../packages/rendering/src/features/lighting/probe-host.ts) | 근처 상자를 고르고 큐브 면을 나눠 캡처한다. 조명·표면의 교체는 넓게 갱신하고 정적 차폐물 변화는 거리로 제한한다. `world.probes`를 자동으로 채우는 기능, 벽 너머 표본의 판별, 이동 물체의 갱신 규칙이 더 필요하다. |
| [조명 슬롯](../../../packages/rendering/src/features/lighting/slots.ts), [지연 조명](../../../packages/rendering/src/features/lighting/deferred.ts), [표면 평가](../../../packages/rendering/src/features/lighting/shade.ts) | `probe.irradiance`가 확산광, `environment.probes`가 반사를 공급한다. 선택 입력 `lighting.indirect`도 이미 읽는다. 같은 에너지를 두 곳에서 더하지 않도록 공급자를 하나로 정한다. |
| [갱신 주기](../../../packages/rendering/src/ir/build.ts), [분할과 게시](../../../packages/rendering/src/compile/schedule.ts), [뷰 간 공유](../../../packages/rendering/src/host/shared.ts) | `render.cycle`은 입력을 고정하고 분할 완료 후 함께 게시한다. **첫 실행에서는 모든 부분을 완료**하며 이후 예산 단위도 부분 수다. 첫 표시를 지키려면 작게 나눈 독립 작업과 실행 허용 판단이 필요하다. |
| [동일 관측](../../../packages/rendering/src/offline/frame.ts), [래스터로 전달](../../../packages/rendering/src/offline/index.ts), [추적 준비](../../../packages/rendering/src/tracing/runtime.ts) | `offline.output(frame, offline.realtime())`과 `tracing.prepare`가 같은 관측을 받을 수 있다. `tracing.rasterPrimary()`는 WebGPU 경로 추적 내부의 선택지다. 이 제안의 전체 하이브리드 출력과 구분한다. |

[기본 조명과 반사에서 발견한 문제](../../improvements/lighting-and-reflections/defaults.ko.md)도 인수 시험으로 가져온다. 프로브 상자 끝의 사각형, 시작할 때마다 다른 밝기, 이동 중 반사 잔상을 장면별 노출 보정이나 숨은 예열로 해결한 결과는 통과시키지 않는다.

<a id="composition"></a>
## 3. 장면은 한 번 선언하고, 빛을 구하는 방법을 합성한다

기본 사용자는 장면에 조명 정책 한 가지를 더한다. 수동으로 굽고 저장하고 다시 불러오는 호출을 만들지 않는다. [공간 스캔의 장면](../../../examples/rendering/spatial-scan/offline.ts)이 가진 표면, 광원, 변위, 시간 신호와 [원래 크기](../../../examples/rendering/spatial-scan/native.ts)를 유지한다.

**제안 코드** · `@everlight/rendering/lighting`과 그 아래 함수는 신규 공개 경로 후보이다. `render`, `features`, `offline`, `scan`, `native`, `policy`는 현행 경로다. 아래는 조립 경계를 보이는 예다. 출력 선택 후 장치 생성, 프레임 진행과 해제는 기존 호스트가 소유한다.

```ts
import { render } from '@everlight/rendering'
import * as features from '@everlight/rendering/features'
import * as offline from '@everlight/rendering/offline'
import * as lighting from '@everlight/rendering/lighting' // 제안
import * as scan from './examples/rendering/spatial-scan/offline.ts'
import * as native from './examples/rendering/spatial-scan/native.ts'
import * as policy from './examples/rendering/spatial-scan/trace-policy.ts'

const play = scan.scanPlayback()
const interactive = lighting.progressive()
const reference = policy.scanTracePolicy(256, 1306)

const views = [
  { shot: 0, size: native.scanSizes[0], detail: false },
  { shot: 1, size: native.scanSizes[1], detail: false },
  { shot: 1, size: native.scanSizes[2], detail: true },
] as const

for (const { shot, size, detail } of views) {
  const frame = play(shot, { size, detail, time: 7.68, travel: 0 })
  const live = lighting.project(frame, interactive)
  // live.scene과 live.modules를 래스터 호스트에 넘긴다.
  // 기준 영상은 검증할 때만 같은 frame과 reference로 tracing.prepare를 호출한다.
}
```

`lighting.project`는 기존 래스터 전달 경로의 입력 연결을 재사용한다. 같은 프레임의 `sourceKey`와 `viewKey`, 변위 규칙과 `FrameOptions.sky`를 유지하고 출력 정책과 근사 버전을 별도로 기록한다. 현재 오프라인 하늘의 수평선·천정 값과 래스터의 대기 계산이 다를 수 있다. 비교 시 동일한 하늘 함수를 양쪽에 공급하고, 지원할 수 없는 재질·가림·높이 입력을 원본 경로와 함께 보고한다. **매번 `offline.captureFrame`으로 월드를 복사하거나 `offline.output`으로 변위 메시를 다시 만들지 않는다.** 첫 연결 뒤에는 상주하는 월드에 카메라와 바뀐 입력만 넘긴다.

### 편의 함수를 펼치면

`lighting.progressive()`는 아래 구성을 합성한 공개 편의 함수다. 작가는 다른 정책에 이 결과를 다시 넣거나 한 역할만 바꿀 수 있다. 다음 수치는 비교할 초기값이다.

**02에서 조정한 첫 화면** · 아래는 최초 조합을 보존한 예다. [실제 구현할 조합](precomputed-lighting/contract.ko.md#compose)은 첫 주기에 환경 전체를 계산하는 비용을 피하기 위해 하늘을 직접 평가하고 반사 필터와 조회를 따로 연결한다.

```ts
// 제안. 이 장면의 원본 문서가 이미 가진 frame, lightingSlots,
// surfaceShading, deferredLighting, atmosphere와 표시 단계는 그대로 둔다.
const surroundings = render.compose(
  features.imageBasedLighting(),
  features.reflectionProbes({ faces: 1, irradiance: false }),
)
const diffuse = render.compose(
  lighting.volume({ spacingM: 2, levels: 3 }),
  lighting.capture({ source: 'raster' }),
  lighting.visibility({ mode: 'moments' }),
  lighting.irradiance({ order: 2 }),
)
const shared = render.define('survey.light', surroundings, diffuse,
  lighting.refresh({ targetMs: 2, maxAgeMs: 500 }),
)

// 같은 입력에서 차폐 판정 한 가지만 제거하는 검사용 대조군
const ablation = render.define('survey.distanceOnly', shared,
  render.override(lighting.visibility({ mode: 'distance' })),
)

// 표본 공급만 교체한다. 이 경로는 후속 비용 검증 대상이다.
const traced = render.define('survey.traceSamples', shared,
  render.override(lighting.capture({ source: 'sparseRays' })),
)
```

- **공통 규격** · 각 역할은 `render.defineFeature`로 만든 고유 ID의 `Feature`다. `render.compose`는 부품을 묶고 `render.define`은 문서를 만든다. `render.override`는 이미 존재하는 같은 ID 하나만 교체한다. 동일 ID를 암묵적으로 덮어쓰거나 장면 이름으로 구현을 고르지 않는다. 이미 IBL이 있는 문서는 기존 구성을 유지하거나 명시적으로 교체한다.
- **입력과 효과** · `volume`은 월드 미터 좌표와 셀 주소, `capture`는 선형 입사광과 첫 교차 거리, `visibility`는 이웃별 가중치, `irradiance`는 법선별 조도, `refresh`는 허용할 작업과 게시 시점을 담당한다. 계산 결과를 연결하는 포트에 단위·공간·시간·버전·설명과 입력 출처를 남긴다. `lighting.project`는 필요한 호스트 모듈을 반환하며 선언 시 GPU 작업이나 파일 쓰기를 하지 않는다.
- **기존 호스트 연결** · `features.probeHost()`는 반사 프로브의 캡처 순서를 정한다. 새 호스트는 유효 영역·수요·변경 범위를 제공하고, 장면에 프로브가 없으면 정적 표면의 경계와 현재 수요로 후보를 만든다. 첫 캡처 전에는 하늘이 채운다. `irradiance: false`는 기존 프로브의 확산 슬롯 공급만 끈다. 내부 반사 계산에 쓰는 SH 패스까지 절약됐다고 간주하지 않는다.
- **검증** · `probe.irradiance` 이중 공급, 가시성 입력이 없는 거리 모멘트 평가, lx와 cd/m² 직접 연결, 유한하지 않은 예산과 0 이하 간격을 컴파일 전에 거부한다. `render.serialize → render.parse` 왕복과 역할 교체·원복 뒤 원본 문서가 유지돼야 한다. 직렬화 대상에서 장치 핸들·작업 큐·캐시 내용은 제외한다.

새로운 코어 연산은 전제하지 않는다. 이미 있는 `render.slot`, `render.module`, `render.read`, `render.write`, `render.implementation`, `render.cycle`과 호스트 입력으로 먼저 구성한다. `sparseRays`에는 월드 위치·방향을 받아 장면을 조회하는 경로가 필요하다. 현재의 카메라 필름 실행기를 작은 화면으로 호출하는 방식은 제외한다. 첫 구현은 양쪽 API의 래스터 캡처로 완결하고, 선택 경로의 지원이 없으면 그 이유와 사용 가능한 정책을 반환한다.

<a id="runtime"></a>
## 4. 빈 캐시에서 시작하는 프레임

```mermaid
flowchart LR
    A["장면·재질·빛의 현재 선언"] --> B["직접광·가림·스캔"]
    A --> C["보이는 영역과 변경 범위"]
    C --> D["남은 예산 안에서 입사광 관측"]
    D --> E{"입력 판과 주소가 유효한가"}
    E -->|예| F["완료한 셀만 다음 프레임에 게시"]
    E -->|아니요| G["폐기 후 필요하면 재요청"]
    F -.-> H["유효 셀 조회 · 빈 곳은 하늘로 채움"]
    A --> H
    B --> I["원본 격자의 현재 화면"]
    H --> I
```

점선은 프레임 간 전달이다. 관측 작업이 0건인 프레임에도 현재 화면까지 연결된 두 경로가 실행된다.

| 시점 | 이번 화면에서 읽는 값 | 다음 화면을 위해 하는 일 |
| --- | --- | --- |
| 처음 열거나 카메라를 순간 이동 | 현재 기하·직접광·그림자·발광과 즉시 평가 가능한 하늘. 유효한 영역만 캐시를 섞는다. | 보이는 표면, 주변 가림, 카메라 진행 방향에서 필요한 셀을 요청한다. 준비가 끝날 때까지 화면 제출을 멈추지 않는다. |
| 렌더링 중 | 프레임 시작 시 확정한 캐시 판을 모든 소비자가 읽는다. | 허용량 안에서 위치와 방향을 골라 캡처하고 아직 공개하지 않은 저장소에 누적한다. |
| 새 표본이 완성됨 | 다음 프레임 경계에서 입력 판·의존 영역·소유권을 다시 확인한다. | 유효한 묶음만 한 번에 교체한다. 폐기한 이유와 비용도 기록한다. |
| 카메라가 멈춤 | 현재 조명과 최신 반사를 계속 보여 준다. | 오차와 남은 예산을 보고 보강한다. 충분히 안정되면 정지한 영역의 재계산을 멈춘다. |
| 장면을 다시 열거나 장치를 잃음 | 세션이 달라지면 빈 캐시에서도 동작한다. | 장치 세대를 바꾸고 이전 작업을 거절한다. 캐시 로드 실패가 실행 실패로 전파되지 않는다. |

### 첫 화면에서 전량 계산을 피하는 방법

현재 [스케줄러 시험](../../../packages/rendering/tests/schedule.test.ts)은 분할 주기의 첫 결과를 완성한 뒤 소비자에게 넘긴다. `parts: 6`만 적어서는 첫 프레임을 나눌 수 없다. 전역 스케줄러의 기존 보장은 유지한다.

1. **즉시 읽을 수 있는 초기 상태**를 둔다. 유효 표본 0개와 동일한 상수 바인딩으로 시작한다. 처음부터 전체 아틀라스·전체 IBL·모든 반사 캡처를 화면의 선행 작업으로 연결하지 않는다. 아직 없는 값은 신뢰도 0으로 처리한다.
2. **첫 실행 비용 자체가 작게** 캡처 한 면·셀 묶음·투영·필터를 각각 상한이 있는 작업으로 만든다. 출력 화면과 독립된 생산 계획에 허용된 작업만 제출한다. 한 묶음의 모든 면과 계수가 갖춰질 때까지 읽는 쪽의 주소는 그대로 둔다. 첫 전체 갱신을 백그라운드로 옮겨 GPU 큐를 가득 채우는 것도 실패다.
3. **초기 연결 비용을 분리**한다. 장면에 공통인 기본 파이프라인으로 먼저 그린다. 새 조명 파이프라인은 준비된 경계에서 교체한다. [계획 캐시](../../../packages/rendering/src/compile/plan.ts)와 [장치별 파이프라인 캐시](../../../packages/rendering/src/host/pipelines.ts)를 사용한다. 광량·노출·시간 변화는 입력 버퍼에서 처리한다. 구성이 바뀌면 새 문서를 검증해 준비하고 실패하면 기존 정상 선언과 진단을 남긴다.
4. **대기 시간을 숨기지 않는다.** 프로세스 시작, 장치 생성, 입력 준비, CPU 계획, 드라이버 컴파일, 최초 제출·표시, 첫 유효 캐시, 목표 품질 도달을 따로 잰다. 여기서 제로 타임은 조명 제작 단계와 반복 편집의 불필요한 재컴파일을 제거하는 목표다. 최초 장치·드라이버 비용은 실측한다.

### 기존 실행 규칙과 연결

`render.lifetime.persistent('world')`로 월드별 조도와 가시성 자료의 수명을 선언한다. 여기서 지속성은 GPU 자원의 수명이며 디스크 저장은 포함하지 않는다. 최초 등록 표본과 판은 장치 세션이 소유한다. 뷰별 수요·화면 이력은 별도 주기에 둔다. [공유 규칙](../../../packages/rendering/src/host/shared.ts)은 한 분할 주기가 뷰와 월드 양쪽에 쓰는 구성을 거부한다.

공개된 갱신 신호는 `render.update.onChange`로, 소비자가 있을 때만 필요한 질의는 `render.update.onDemand`로 조합한다. `lighting.refresh`는 이를 현재 실행기에 연결해 **작업을 시작하기 전** 허용량을 계산한다. `maxAgeMs`는 변화 후 다시 관측해야 하는 셀의 대기 목표다. 변하지 않은 확정 표본에 만료 시계를 걸지 않는다.

### 캐시에 저장할 값

월드 격자에 카메라 주변부터 필요한 셀만 할당한다. 예를 들어 간격 2·4·8 m의 세 단계가 있으면 각 셀의 주소는 `(단계, floor(월드 위치 / 간격))`다. 카메라가 이동할 때 겹치는 주소는 유지하고 새로 드러난 영역에 자리를 준다. 카메라 상대 좌표를 쓰는 셰이더에서는 월드 원점을 복원한다. 저장 슬롯을 재사용할 때는 셀의 절대 주소와 세대를 함께 확인한다.

| 데이터 | 의미와 규칙 |
| --- | --- |
| 방향별 확산 조도 | 셀당 선형 RGB SH 9항. 입사 휘도에 입체각을 적용해 투영하고 각 차수에 π, 2π/3, π/4를 **한 번만** 적용한다. 이미 조도로 변환한 계수에 다시 코사인 적분을 적용하지 않는다. |
| 방향별 거리 | 첫 교차 거리의 평균(m)과 제곱 평균(m²), 유효 표본 수. 하늘로 열린 방향과 미관측 방향을 구분한다. 불투명 표면 안쪽의 표본은 제외하거나 다시 배치한다. |
| 신뢰도와 출처 | 유효 방향, 차폐·법선 적합도, 분산, 마지막 관측 시점, 의존한 입력 판과 셀 세대. 가시성이나 판이 틀리면 가중치를 즉시 0으로 만든다. |
| 반사 | 기존 상자 보정 프로브와 거칠기별 필터를 사용한다. 매끈한 금속은 방향에 민감하므로 확산 조도 계수를 반사 색으로 쓰지 않는다. |
| 프레임 이력 | 뷰별 깊이·법선·이동과 이전 화면. 카메라 컷에서 끊는다. 월드 조명과 별도 수명을 갖는다. |

**값이 만들어지는 과정** · 첫 단계에서는 작은 큐브 면을 순서대로 그려 현재 광원으로 비춘 주변 표면과 깊이를 얻는다. 태양 원반과 수신점의 직접광은 제외한다. 파면의 일시적인 발광은 장기 캡처에서 제외하고 현재 신호로 구동하는 근거리 조명에만 연결한다. 고정 발광체도 별도의 단위 응답을 사용하는 경우 기본 항에서 뺀다. 첫 반사는 직접 조명을 받은 표면에서, 그다음 반사는 **직전 완료 판**의 확산광을 포함한 표면에서 구한다. 같은 단계의 쓰기를 다시 읽지 않는다. 별도의 깊이·거리 모멘트 관측이 필요하며 기존 반사 텍스처만으로 가시성을 복원했다고 보지 않는다.

**값을 읽는 과정** · 가까운 이웃의 위치 가중치에 법선 적합도와 방향별 가시성을 곱한다. 벽 반대편·무효·너무 오래된 표본은 버리고 남은 가중치로 정규화한다. 총량이 작으면 신뢰도를 낮춘다. 얇은 칸막이의 양쪽이 섞이면 더 가까운 유효 표본 또는 즉시 계산한 조명으로 돌아간다. 위치만으로 보간하는 대조군과 누광을 비교한다.

```text
Ebase  = mix(Esky, Eworld, validWorld)
Efinal = mix(Ebase, Elocal, validLocal)
Ldiff  = diffuseColor × Efinal × residualOcclusion / π
```

`Eworld`는 해당 위치의 가려진 하늘과 주변 반사광을 합한 조도(lx)다. `probe.irradiance`에는 **신뢰도를 곱하기 전**의 RGB와 신뢰도를 넘긴다. `Elocal`을 쓴다면 `lighting.indirect`가 제공하는 같은 의미의 완전한 추정값이어야 한다. 추가 반사광 한 항만으로 하늘 전체를 교체하지 않는다. 첫 버전은 `validLocal = 0`으로 시작한다. 같은 차폐를 캐시와 AO에 중복 적용하지 않도록 미세 차폐와 큰 구조의 가림을 분리한다. 기존 [표면 평가](../../../packages/rendering/src/features/lighting/shade.ts)의 `around.visible`까지 포함해 검증한다. 정반사·직접광·자체 발광은 각각 한 번만 더하고 노출·블룸·톤 매핑은 마지막에 적용한다.

### 시간과 메모리 예산

60 fps의 한 프레임은 **1,000 / 60 ms**다. 첫 실험의 GPU 작업 목표를 주 화면 12 ms, 조명 갱신 2 ms, 여유 약 2.67 ms로 둔다. CPU와 GPU는 겹칠 수 있다. 실제 합격은 [표시와 처리량 시험](#acceptance)으로 판정한다.

- 직전 여러 프레임의 완료 시각과 작업 종류별 비용 상한으로 이번 허용량을 산출한다. 화면을 먼저 제출하고, 여유가 없으면 갱신을 0건으로 줄인다. 끝나지 않은 갱신 묶음 수도 제한한다. 표본이 계속 늙으면 품질 실패로 기록한다.
- 현재 보이는 무효 셀 → 큰 조명 변화 → 이동 방향의 새 영역 → 오래 기다린 영역 → 정지 화면의 추가 표본 순으로 처리하되 대기 시간을 가중치에 넣는다. 갱신 횟수와 누락 이유를 뷰별로 남긴다.
- WebGPU는 래스터 캡처와 컴퓨트 투영, WebGL 2는 래스터 캡처와 화면 사각형·텍스처 교대 쓰기를 먼저 비교한다. 반정밀도 렌더 타깃, 텍스처 단위, 필터, 타이머 지원을 확인한다. 타이머가 없으면 지연된 완료 관측과 보수적인 고정 작업 수를 쓴다. 매 프레임 동기 회수는 금지한다.
- 초기값으로 **추가 조명 자원 최대 128 MiB**를 두고 점유 셀, 대기 중 버전, 깊이·반사 캡처, 임시 자원, 교체 중 중복까지 합산한다. 예컨대 16³셀 × 3단 × 9항 × RGBA16F 8바이트 × 2판 = 1.6875 MiB는 SH 계수만의 비용이다. 거리 제곱은 반정밀도에서 넘칠 수 있으므로 최대 거리로 정규화한 뒤 저장하고 조회 시 단위를 복원한다.
- 예산이 차면 보이지 않는 오래된 셀부터 내보내고 갱신을 늦춘다. 표시 중인 판은 독자가 해제할 때까지 보호한다. 화면 크기나 신호 선명도를 낮춰 맞추지 않는다. 장치가 필요한 형식을 지원하지 않으면 선택한 대체 경로와 미지원 사유를 공개한다.

<a id="changes"></a>
## 5. 편집할 때 어디까지 버릴까

**소유권** · 월드는 형상·재질·빛의 원본을 소유한다. 장치별 렌더 세션은 그로부터 유도한 값을 소유한다. 월드와 같은 장치를 보는 두 카메라는 조명 셀을 공유하고, 픽셀 이력과 노출은 각자 유지한다. 월드 ID가 같아도 세션·월드 세대가 다르면 분리한다. 다른 장치의 자원 핸들을 공유하지 않는다.

**키와 의존성** · `월드 세대 × 절대 셀 주소 × 표현·알고리즘 버전`으로 위치를 찾고, 읽은 기하·재질·광원·환경·이웃의 판으로 값을 검증한다. `sourceKey`와 `viewKey`는 재현용으로 기록한다. 모든 셀을 프레임 번호나 전체 월드 해시로 구분하면 작은 편집에도 전체가 사라진다. 카메라에 따라 실제 변위 형상이 바뀌는 경우는 기하 변경으로 처리한다.

| 바뀐 입력 | 즉시 반영할 것 | 유지·무효화·재계산 |
| --- | --- | --- |
| 카메라 회전·이동·컷 | 시야, 가림, 반사 방향 | 겹치는 월드 셀을 유지한다. 컷은 뷰 이력만 끊고 새로 보이는 곳을 요청한다. |
| 노출·룩·블룸 | 표시 변환 | 월드 조명 계산·재업로드 0건. 노출 이력은 해당 뷰에서만 처리한다. |
| 거칠기·법선 | 표면 평가와 반사 필터 선택 | 수신에만 쓰인 값이면 조도 유지. 다른 표면이 캡처하는 방사량까지 바뀌면 그 입력을 읽은 영역을 갱신한다. |
| 판재 이동·절단·변위·삭제 | 현재 형상, 직접 그림자, 잘못된 이력 차단 | 이전·새 경계와 그 사이 이동 범위, 광원에서 본 가림 영역, 영향을 받은 이웃까지 전파한다. 경계를 증명하지 못하면 보수적으로 범위를 넓힌다. |
| 태양 방향·하늘·구름 | 직접광·하늘을 새 입력으로 표시 | 전역 조명 세대를 올린다. 위치·거리 자료 중 기하에만 의존한 값은 유지하고, 유효하지 않은 조도를 새 빛에 섞지 않는다. |
| 고정된 틈의 발광 강도 | 자체 발광 및 근거리 직접 기여 | 형상·재질·가시성이 고정된 선형 구간에 한해 단위 응답을 재사용한다. 응답이 없으면 직접광부터 표시한다. |
| 이동하는 스캔·등고선·마스크 | 현재 `survey.front`, `survey.halo`, `survey.lines`와 깊이로 평가 | 빠른 신호의 광량은 장기 캐시에서 분리한다. 가림이나 피복 자체가 바뀌면 이전·현재 영역을 무효화한다. |

[현행 장면](../../../examples/rendering/spatial-scan/offline.ts)의 `survey.gain`은 발광과 일부 고리의 알파를 함께 바꾼다. 1에서 0으로 내릴 때 빛의 크기만 줄였다고 가정하면 가려졌던 곳이 계속 어둡다. 반면 사막의 `seam`은 고정된 틈의 세기 제어를 시험하기 좋다. 동일한 전달 조건에서 선형 광량은 `L(a) = L(0) + a × [L(1) − L(0)]`로 합성할 수 있다. 두 응답은 런타임에 필요할 때만 얻으며 첫 화면에 요구하지 않는다. 톤 매핑 이후의 색에는 이 식을 적용하지 않는다.

**진행 중 편집** · 입력을 고정해 작업을 시작하고 완료 시 의존 판과 할당 세대를 비교한다. 입력이 A → B → A로 바뀌어도 B의 늦은 완료와 이전 슬롯의 응답은 거절한다. 되돌리기로 원래 값이 남아 있고 모든 의존성이 일치하면 즉시 재사용한다. 장면 일시정지 중에는 같은 시각의 표본만 개선할 수 있다. 종료·장치 손실·예산 취소 시 미게시 작업을 버리고 마지막 독자가 해제하면 자원을 반환한다.

**저장 정책** · 기본은 세션 메모리다. 디스크 저장은 두 번째 실행을 빠르게 할 필요가 입증될 때만 선택 기능으로 검토한다. 그 경우에도 내용·형식·좌표계·단위·알고리즘 버전 검증, 용량 상한과 비동기 원자 교체가 필요하다. 손상, 버전 불일치, 저장 권한 거부, 캐시 전체 삭제 후에도 첫 실행과 결과의 의미가 같다. 편집·실행·배포 절차에 캐시 파일을 추가하지 않는다.

<a id="shots"></a>
## 6. 두 장면에서 확인할 순간

[공간 스캔 예제](../../../examples/rendering/spatial-scan/project.tsx)를 에디터와 독립 실행본에서 연다. 아래는 구현 후의 검사 순서다. 두 장면 모두 기본값에서 12초간 카메라를 움직이며 먼저 무음·정속·표시 없는 화면으로 본다. 이후 같은 시각에서 선언 하나를 바꾸고 관찰한 다음 원복한다.

| 장면 | 가장 먼저 볼 부분 | 바꿀 값과 반례 |
| --- | --- | --- |
| 거대 구조물 | 다리 위와 아래의 조도 차이, 벽의 요철, 난간이 고리와 빛을 가리는 순간 | 같은 장면에서 `visibility`만 거리 가중치로 교체해 다리 밑 누광을 비교한다. 원복한 뒤 `gain`만 1 → 0 → 1로 바꾼다. 고리가 사라졌는데 벽에 고정된 띠가 남으면 실패다. |
| 검은 사막 전경 | 스캔 선이 모래 높이를 따르고 바위 뒤에서 가려지는 순간 | `sunSide`만 +1 → −1 → +1로 바꾼다. 파면은 같은 위치에 있고 반사광과 그림자는 새 광원과 일치해야 한다. |
| 검은 사막 근접 | 부유체의 상하 명암, 마모된 모서리, 틈 주변의 따뜻한 빛 | `seam`만 6,500 → 0 → 6,500으로 바꾼다. 블룸을 제외한 선형 영상에서도 인접 면의 빛이 바뀌고, 먼 사막까지 다시 계산하지 않아야 한다. |

화면에서 표면을 선택해 조명 입력과 선언, 해당 셀의 마지막 갱신 이유까지 따라간다. 캐시를 비운 화면과 수렴한 화면, 영역·신뢰도·표본 나이·기각 이유·비용을 `render.debugView`와 호스트 계측으로 노출한다. 시간 이력 사용 여부도 별도로 보인다. 장면별 보정을 추가하지 않고 [기존 조명 시험실](../../../packages/rendering/tests/gpu/lighting-room.scene.ts)의 얇은 경계와 이동 물체에 같은 조합을 재사용한다.

<a id="acceptance"></a>
## 7. FHD 60 fps와 화질을 함께 판정한다

**실측 전 목표** · 기존 M1 Max 32 GiB를 첫 비교 장치로 제안한다. WebGPU와 WebGL 2를 모두 시험한다. 장치·브라우저·OS·전원·화면 주사율·기능 선택·소스 판·시드와 실행 순서를 남긴다. 각 API와 장면의 통과·미달·미실행을 따로 보고한다.

### 해상도와 재생

- FHD 자체의 비교 표는 **가로 1920×1080, 세로 1080×1920**으로 처음부터 선언한 별도 카메라로 만든다. 두 원본 구도는 [현재 격자](../../../examples/rendering/spatial-scan/native.ts)인 **1280×1920, 2582×1080**에서 그대로 60 fps를 검증한다. 부유체 근접 **1400×1960**도 별도 행으로 기록한다. FHD 표로 더 큰 요청의 실패를 덮지 않는다.
- [격자 검사](../../../packages/rendering/src/tracing/native.ts)를 공유해 가시성·깊이·표면·화면 조명·합성·표시의 활성 주소를 대조한다. 동적 축소·확대, 체커보드, 프레임 생성·반복 표시로 채우지 않는다. 월드 셀, 그림자 지도, 반사 캡처는 화면과 다른 단위이며 크기와 비용을 따로 공개한다.
- 12초의 동일한 시간 함수를 `t = i / 60`, `i = 0…719`로 평가한다. 기존 24 fps용 `frame / 24` 기본값 대신 `time`을 명시한다. 경로 추적 기준 스틸은 정확한 **7.68초**를 별도로 요청한다. A는 같은 장면의 현재 래스터, B는 하이브리드, R은 고표본 경로 추적이다. 이전 288장 기록은 이 시험의 A가 아니다.

### 속도와 첫 반응

1. 각 조건에서 새 세션을 3회 열고 매회 빈 캐시 재생, 같은 경로 재방문, 입력 편집과 되돌리기를 분리한다. 미리 채운 첫 화면과 예열 회차는 허용하지 않는다. 각 구간의 720개 새 화면과 미완주 원인을 보존한다. GPU 작업은 [한 번에 하나씩](v1/progress.ko.md#gpu-멈춤) 돌리고 [기존 작업당 90초 한도](offline-path-tracing/prompt.ko.md#common)를 지킨다.
2. **처리량 목표**는 각 구간에서 완료한 고유 프레임 수 / 실제 경과 시간 ≥ 60 fps, 완료 간격 p95 ≤ 1,000/60 ms다. 최초 시작 지연은 별도 측정하고, 첫 화면 이후부터는 초기 갱신 비용도 포함한다. 첫 완료부터 마지막 완료까지라면 `719 / (t719 − t0)`을 쓴다. 제출 횟수로 세지 않는다. 대기열을 제한하고 제출부터 완료까지의 p95·p99, CPU/GPU 구간과 최대 메모리를 함께 남긴다.
3. **표시 검증**은 실제 주사율과 각 표시 시각, 누락·반복·입력 지연을 따로 기록한다. 수직 동기화가 60 Hz 부근의 결과를 제한하면 별도 비동기 완료 시험과 실제 표시 시험을 병기한다. GPU 처리량만으로 화면 표시를 인증하지 않는다. 세 회의 중앙값과 범위를 보이고 각 구간·각 API의 미달 회차를 표시한다.
4. **편집 반응 목표안**은 장면 입력이 준비된 시점부터 캐시 대기 0회, 빈 캐시에서 기준 래스터 대비 첫 유효 화면 추가 지연 ≤ 1프레임이다. 첫 유효 화면은 해당 시각의 기하·재질·가림·직접광과 입력 조작이 모두 동작하는 원본 크기 화면이다. 노출·시간·광량의 값 변경에서 새 파이프라인 생성 0개, 입력 접수부터 첫 변경 표시 p95 ≤ 2프레임을 검증한다. 구조 편집의 검증·컴파일·교체 시간과 가장 긴 멈춤은 별도로 공개한다. 시작부터 첫 표시까지의 절대 시간도 남긴다.

### 품질과 오류

| 시험 | 제안하는 판정 기준 |
| --- | --- |
| 방향과 에너지 | 균일한 하늘의 휘도 L에서 가림 없는 조도는 πL이다. 선형 RGB 상대 오차 2% 이내, 같은 환경에서 법선을 돌려도 일정해야 한다. 한쪽 광원에서는 방향을 따라 변해야 한다. |
| 빛샘과 이력 | 얇은 가림판을 닫고 열어 잘못된 세대 게시 0건을 확인한다. 닫힌 쪽의 광원 켜기·끄기 차이는 열린 쪽의 5% 이하가 목표다. 물리적으로 돌아 들어오는 빛은 차단한 독립 시험실에서 잰다. |
| 수렴 | 보이는 유효 표면 중 신뢰도 0.8 이상인 픽셀 비율과 셀 나이 p95를 기록한다. 정지 후 2초 내 90% 이상 도달을 목표로 둔다. 기존 셀을 고치지 않고 무조건 높은 신뢰도를 주는 구현은 아래 기준 영상 시험에서 탈락한다. |
| 실제 두 장면 | [기존 9개 관심 영역](offline-path-tracing/fixtures/02/native.json)과 전체 화면을 같은 기하·조명·카메라·노출에서 비교한다. R은 진짜 256 SPP 원본과 복원본을 구분한다. 정지 후 각 장면의 간접광 영역 중앙 오차를 A보다 20% 이상 줄이고 기존 오차가 기준 영상의 잡음 범위인 곳은 악화시키지 않는다. |
| 이동과 편집 | 가려졌다가 드러난 표면과 스캔 선을 따로 추적한다. 직접광·발광은 새 입력이 적용된 첫 프레임에 반응해야 한다. 꺼진 신호의 이전 위치 잔상, 반사 경계 단절, 원복 후 오차를 구간별 최악 프레임과 함께 검토한다. |
| 재사용과 복구 | 두 뷰에서 같은 셀의 중복 생산, 폐기된 장치의 게시, 다른 월드로의 혼입, 편집 후 무관한 전체 재계산을 검사한다. 캐시 삭제·메모리 압박·장치 재생성 후에도 화면이 유지되거나 기본 경로로 복귀해야 한다. |

오차는 노출 전 선형 휘도에서 영역별 `Σ|Ytest − Yref| / max(Σ|Yref|, ε × 픽셀 수)`로 계산한다. 직접광과 발광을 뺀 비교 항목, 어두운 영역의 ε, 기준 영상 두 시드 간의 오차, 가림 판정과 마스크는 개선 실험 전에 고정한다. 서로 다른 적분 분류를 그대로 비교하지 않는다. 원본 기여를 분리할 수 없으면 전체 광량과 광원 하나만 바꾼 차영상을 보고하고 해당 항목은 미검증으로 남긴다.

**실패도 보존한다.** 60 fps를 지키는 동안 일부 영역이 계속 갱신되지 않거나, 안정될 때까지 입력을 막거나, 캐시를 지웠을 때만 조명과 재질이 무너지면 미달이다. [기술 데모 검토 절차](../../../rules/technical-demos/README.md)에 따라 처음 본 사람의 관찰, 표현 품질, 엔진 기여와 재사용, 동작과 성능을 각각 기록한다.

### 개발 단계와 중단 기준

[개발 모드](../../../rules/development-mode/README.md)는 피처 전체에 적용한다. [개발 계획](precomputed-lighting/development.ko.md)에서 단계별 산출물과 시험을, [프롬프트](precomputed-lighting/prompt.ko.md)에서 한 번에 진행할 범위를 확인한다. 아래 기준은 구현 후 [고정 입력과 판정표](precomputed-lighting/development.ko.md#matrix)로 검증한다.

| 모드 | 다음 단계로 넘어갈 근거 |
| --- | --- |
| 01 Ultra · 분석 | 동일 크기의 A 측정, 냉간 시작 구간, 현행 프로브와 첫 주기 비용, 9개 영역의 기준 영상과 실패 장면을 확보한다. |
| 02 Max · 설계 | 하나의 조명 역할을 양쪽 API로 실행하는 계약, 단위와 에너지 분리, 취소·무효화, 수치 기준과 실험 입력을 고정한다. |
| 03 Ultra · 구현 | 기본 화면 → 독립 갱신 → 방향·가시성 → 편집·복구 → 두 호스트 통합을 한 번의 구현 범위로 잇는다. 단계마다 회귀를 검사한다. |
| 04 Persistent · 개선 | 04A에서 기준과 변동 폭을 측정한다. 04B에서는 미달한 항목만 바꾸고 같은 입력으로 비교한다. 모든 조건을 충족하면 종료한다. **변경안 최대 6개**를 누적 검증해도 미달이면 미완료로 남기고 마지막 유효 결과와 재개 지점을 기록한다. |
| 05 Ultra · 검증 | 별도 세션의 빈 캐시에서 실기·화질·편집·원복 시험을 독립 재현하고 성능과 관객 검토를 구분해 판정한다. |

<a id="proof"></a>
## 부록 · 현행 공개 API로 확인한 조립 경계

아래는 **새 API가 필요 없는 실행 예**다. 저장소 루트에서 Node.js 22와 `node --import tsx --input-type=module`의 표준 입력으로 실행할 수 있다. [기록 장치](../../../packages/rendering/src/device/recording.ts)는 컴퓨트 지원 유무가 다른 두 조건의 계획을 검증한다. `offline.captureFrame`은 이 검사용 스냅샷을 꺼낼 때만 쓴다.

```js
import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import * as device from '@everlight/rendering/device'
import * as features from '@everlight/rendering/features'
import * as offline from '@everlight/rendering/offline'
import * as scan from './examples/rendering/spatial-scan/offline.ts'
import * as native from './examples/rendering/spatial-scan/native.ts'

const common = render.compose(
  features.imageBasedLighting(),
  features.reflectionProbes({ faces: 1, irradiance: true }),
)
for (const [shot, index] of [[0, 0], [1, 1], [1, 2]]) {
  const frame = scan.scanFrame(shot, {
    size: native.scanSizes[index], time: 7.68, travel: 0, detail: index === 2,
  })
  const { scene } = offline.captureFrame(frame)
  const source = render.serialize(scene.document)
  const base = render.define('study.base', scene.document, common)
  const next = render.define('study.next', base,
    render.override(features.reflectionProbes({ faces: 1, irradiance: false })),
  )
  for (const compute of [true, false]) {
    const recorder = device.createRecordingDevice({ compute })
    try {
      for (const doc of [base, next]) {
        const copy = render.parse(render.serialize(doc))
        const plan = render.compile(copy, recorder.capabilities)
        const slots = plan.modules.map(m => m.fills)
        assert.ok(slots.includes('environment.probes'))
        assert.equal(slots.includes('probe.irradiance'), doc === base)
        assert.equal(render.compile(doc, recorder.capabilities), plan)
        console.log(index, compute, doc.id, plan.passes.length)
      }
    } finally {
      recorder.dispose()
    }
  }
  assert.equal(render.serialize(scene.document), source)
}
```

2026-12-30 · `87a588d9` 기준의 작업 폴더에서 두 장면·세 구도 × 두 장치 조건 × 두 문서로 **12개 조합**을 확인했다. 컴퓨트를 허용한 계획은 각각 92개 패스, 제외한 계획은 57개 패스였다. 두 경우 모두 반사를 유지한 채 확산 슬롯을 비울 수 있었고 직렬화 왕복, 동일 계획 재사용, 원본 불변을 확인했다. 패스 수는 실행 비용이나 실제 캡처 횟수가 아니다. 월드에 프로브를 배치하거나 셰이더를 실행한 검사는 아니다.

```sh
node --import tsx --test packages/rendering/tests/lighting.test.ts \
  packages/rendering/tests/schedule.test.ts \
  examples/rendering/spatial-scan/trace-policy.test.ts
```

기존 시험 **33개 통과**. [분할 캡처와 조명 변경](../../../packages/rendering/tests/lighting.test.ts), [초기 완료와 예산](../../../packages/rendering/tests/schedule.test.ts), [출력 정책 원본 보존](../../../examples/rendering/spatial-scan/trace-policy.test.ts)을 확인했다. 제안한 런타임 캐시와 네이티브 60 fps는 아직 구현·측정하지 않았다.
