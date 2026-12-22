# **Everlight — Reactive Context System 설계 제안**

Reactive Context System은 엔진의 실행 환경, 사용자 설정, 표현 방식 및 외부 조건을 선언형으로 정의하고, 변경에 따른 의존성 추적과 결과 갱신을 엔진이 자동으로 처리하는 범용 시스템입니다.

로컬라이징, 접근성, 테마, 그래픽 품질 등을 각각 독립적인 갱신 시스템으로 구현하지 않습니다. 하나의 공통 실행 모델 위에서 서로 다른 도메인의 기능을 구성합니다.

궁극적으로는 **개발자가 반응성을 구현하는 것이 아니라, 개발자가 선언한 데이터와 함수가 자연스럽게 반응성을 가지도록 만드는 것**이 목표입니다.

# **1. 핵심 설계 철학**

| 원칙                  | 설명                                       |
| ------------------- | ---------------------------------------- |
| Reactive by Default | 컨텍스트 의존적 표현은 기본적으로 반응형이다.                |
| Declarative First   | 갱신 방법보다 값과 관계를 선언한다.                     |
| Composable          | 컨텍스트와 기존 함수를 자유롭게 합성할 수 있다.              |
| Runtime Mutable     | 실행 중에도 컨텍스트를 변경할 수 있다.                   |
| Non-disruptive      | 변경으로 인해 불필요한 재시작이나 상태 손실이 발생하지 않는다.      |
| Scoped              | 컨텍스트는 독립적인 범위를 가질 수 있다.                  |
| Inheritable         | 상위 컨텍스트를 상속하고 재정의할 수 있다.                 |
| Incremental         | 영향을 받는 결과만 선택적으로 갱신한다.                   |
| Observable          | 값, 변경 이력, 의존성, 갱신 비용을 관측할 수 있다.          |
| Inspectable         | 엔진과 AI가 컨텍스트의 의미와 영향 범위를 분석할 수 있다.       |
| Type-safe           | 컨텍스트의 타입과 제약 조건을 검증할 수 있다.               |
| Deterministic       | 동일한 입력과 컨텍스트 스냅샷에서 순수한 계산은 동일한 결과를 생성한다. |
| Extensible          | 사용자 정의 컨텍스트도 엔진 내장 컨텍스트와 동일하게 취급한다.      |

가장 중요한 것은 로컬라이징이나 테마 같은 기능을 지원하기 위해 콘텐츠 제작자가 별도의 시스템 코드를 작성하지 않아야 한다는 것입니다.

# **2. 전체 시스템 아키텍처**

### **Reactive Context Architecture**

Engine Settings

User Settings

Environment

Platform

Game State

External Input

### **Context Core**

Context Registry

Scope Hierarchy

Context Store

Type & Constraints

Version Management

Change Transaction

### **Reactive Execution Core**

Dependency Graph

Derived Values

Invalidation

Evaluation Scheduler

Resource Resolution

Commit Boundary

Localization

Accessibility

Theme

Rendering

Audio

Input

UI Layout

Assets

Custom Domains

**Observability & Tooling**

Canvas Editor · CLI · Inspector · AI · Profiler

시스템은 크게 다음 네 가지 책임을 가집니다.

| 계층                  | 책임                            |
| ------------------- | ----------------------------- |
| Context Core        | 컨텍스트 정의, 저장, 범위, 상속           |
| Reactive Core       | 의존성 추적, 파생값 계산, 변경 전파         |
| Domain Providers    | 로컬라이징, 그래픽, 접근성 등의 도메인별 의미    |
| Runtime Integration | UI, 렌더링, 오디오, ECS, 에셋 시스템과 통합 |

로컬라이징에 관한 구체적인 문법이나 번역 정책이 Context Core에 들어가서는 안 됩니다.

# **3. 컨텍스트의 기본 데이터 모델**

## **3.1 Context Declaration**

컨텍스트는 이름과 값만 가지는 전역 변수가 아닙니다. 타입, 기본값, 변경 정책, 소유권 등을 가진 선언 데이터입니다.

```
const locale = context({
    id: "locale",
    type: string(),
    default: "ko-KR",
    mutable: true,
})
```

조금 더 복잡한 컨텍스트도 동일하게 선언합니다.

```
const graphicsQuality = context({
    id: "graphics.quality",

    type: enumOf(
        "low",
        "medium",
        "high",
        "ultra",
    ),

    default: "high",
    mutable: true,
})
```

## **3.2 컨텍스트 메타데이터**

| 속성             | 의미           |
| -------------- | ------------ |
| `id`           | 영구 식별자       |
| `type`         | 값의 타입        |
| `default`      | 기본값          |
| `constraints`  | 허용되는 값의 범위   |
| `mutable`      | 런타임 변경 가능 여부 |
| `scope`        | 기본 적용 범위     |
| `authority`    | 변경 권한을 가진 주체 |
| `persistence`  | 저장 및 복원 정책   |
| `updatePolicy` | 변경 반영 시점     |
| `description`  | 의미 및 용도      |
| `version`      | 런타임 값의 변경 버전 |

모든 속성을 개발자가 직접 선언할 필요는 없습니다. 대부분 합리적인 기본값을 제공하고, 필요한 경우에만 재정의합니다.

```
const textScale = context("accessibility.textScale", 1.0)
```

위와 같은 간단한 선언도 지원할 수 있어야 합니다.

## **3.3 컨텍스트 값의 종류**

| 종류                 | 예시           |
| ------------------ | ------------ |
| Boolean            | HDR 활성화 여부   |
| Number             | UI 배율, 음량    |
| String             | 현재 언어        |
| Enum               | 그래픽 품질       |
| Structure          | 화면 크기, 지역 설정 |
| Collection         | 활성화된 접근성 옵션  |
| Reference          | 현재 테마 에셋     |
| Derived Value      | 실제 렌더링 해상도   |
| Resource Reference | 언어별 음성 리소스   |

컨텍스트를 문자열 기반 설정 시스템으로 제한하지 않습니다.

# **4. 엔진이 기본 제공할 컨텍스트**

아래는 Everlight가 장기적으로 제공할 수 있는 내장 컨텍스트의 전체 범위입니다.

모든 컨텍스트를 초기부터 구현할 필요는 없으며, 공통 시스템을 먼저 확보한 후 도메인별로 확장하는 것이 적절합니다.

## **4.1 Localization Context**

| Context                    | 역할        |
| -------------------------- | --------- |
| `locale.language`          | 표시 언어     |
| `locale.region`            | 지역        |
| `locale.script`            | 문자 체계     |
| `locale.direction`         | LTR / RTL |
| `locale.timezone`          | 시간대       |
| `locale.calendar`          | 달력 체계     |
| `locale.currency`          | 표시 통화     |
| `locale.numberingSystem`   | 숫자 표기 체계  |
| `locale.measurementSystem` | 측정 단위 체계  |
| `locale.voiceLanguage`     | 음성 언어     |
| `locale.subtitleLanguage`  | 자막 언어     |
| `locale.fallback`          | 언어 폴백 정책  |

텍스트 언어와 음성 언어를 독립적으로 변경할 수 있어야 합니다.

```
set(locale.language, "ko-KR")
set(locale.voiceLanguage, "ja-JP")
set(locale.subtitleLanguage, "en-US")
```

## **4.2 Accessibility Context**

| Context                            | 역할         |
| ---------------------------------- | ---------- |
| `accessibility.textScale`          | 텍스트 배율     |
| `accessibility.uiScale`            | UI 배율      |
| `accessibility.highContrast`       | 고대비 표현     |
| `accessibility.colorVision`        | 색각 보정      |
| `accessibility.reduceMotion`       | 과도한 움직임 감소 |
| `accessibility.reduceFlashing`     | 점멸 효과 감소   |
| `accessibility.cameraShake`        | 카메라 흔들림 강도 |
| `accessibility.subtitleEnabled`    | 자막 활성화     |
| `accessibility.subtitleScale`      | 자막 크기      |
| `accessibility.subtitleBackground` | 자막 배경      |
| `accessibility.screenReader`       | 화면 읽기 지원   |
| `accessibility.holdDuration`       | 입력 유지 시간   |
| `accessibility.autoRepeat`         | 입력 반복 보조   |
| `accessibility.audioDescription`   | 음성 해설      |
| `accessibility.monoAudio`          | 모노 오디오     |

예를 들어 카메라 흔들림 효과를 선언하면 접근성 설정을 자동으로 반영하는 방식입니다.

```
cameraShake({
    intensity: 0.8,
    duration: seconds(0.5),
})
```

콘텐츠 제작자가 매번 접근성 설정을 확인하지 않아도, 카메라 시스템 자체가 해당 컨텍스트를 반영합니다.

## **4.3 Theme Context**

| Context            | 역할           |
| ------------------ | ------------ |
| `theme.mode`       | Light / Dark |
| `theme.palette`    | 색상 팔레트       |
| `theme.accent`     | 강조 색상        |
| `theme.typography` | 타이포그래피       |
| `theme.spacing`    | 간격 체계        |
| `theme.density`    | UI 밀도        |
| `theme.radius`     | 모서리 스타일      |
| `theme.iconSet`    | 아이콘 집합       |
| `theme.animation`  | UI 애니메이션 스타일 |
| `theme.material`   | UI 재질        |

테마를 색상 집합으로 제한하지 않고 표현 체계 전체로 확장할 수 있습니다.

## **4.4 Graphics Context**

| Context                      | 역할         |
| ---------------------------- | ---------- |
| `graphics.quality`           | 종합 품질 프리셋  |
| `graphics.resolutionScale`   | 내부 렌더링 배율  |
| `graphics.textureQuality`    | 텍스처 품질     |
| `graphics.meshQuality`       | 메시 품질      |
| `graphics.shadowQuality`     | 그림자 품질     |
| `graphics.lightingQuality`   | 조명 품질      |
| `graphics.reflectionQuality` | 반사 품질      |
| `graphics.volumetricQuality` | 볼류메트릭 품질   |
| `graphics.particleQuality`   | 파티클 품질     |
| `graphics.terrainQuality`    | 지형 품질      |
| `graphics.antiAliasing`      | 안티앨리어싱 방식  |
| `graphics.upscaling`         | 업스케일링 방식   |
| `graphics.rayTracing`        | 레이 트레이싱 설정 |
| `graphics.hdr`               | HDR 설정     |
| `graphics.postProcessing`    | 후처리 품질     |
| `graphics.viewDistance`      | 가시거리       |
| `graphics.targetFPS`         | 목표 프레임     |
| `graphics.dynamicResolution` | 동적 해상도     |
| `graphics.motionBlur`        | 모션 블러      |
| `graphics.depthOfField`      | 피사계 심도     |

WebGPU 기반 엔진이라면 컨텍스트 변경에 따라 렌더 파이프라인, 셰이더 변형, GPU 리소스를 교체할 수 있어야 합니다.

단, GPU 장치 자체의 재생성이 필요한 설정까지 무조건 즉시 변경할 수 있다고 보장해서는 안 됩니다.

## **4.5 Audio Context**

| Context               | 역할       |
| --------------------- | -------- |
| `audio.masterVolume`  | 전체 음량    |
| `audio.musicVolume`   | 음악 음량    |
| `audio.effectVolume`  | 효과음 음량   |
| `audio.voiceVolume`   | 음성 음량    |
| `audio.ambientVolume` | 환경음 음량   |
| `audio.outputDevice`  | 출력 장치    |
| `audio.spatialAudio`  | 공간 음향    |
| `audio.dynamicRange`  | 다이내믹 레인지 |
| `audio.mute`          | 음소거      |
| `audio.voiceLanguage` | 음성 언어 참조 |

`audio.voiceLanguage`와 `locale.voiceLanguage`를 독립적인 원본 상태로 관리하지 않고, 하나를 다른 하나의 참조 또는 파생값으로 구성해야 합니다.

## **4.6 Input Context**

| Context              | 역할       |
| -------------------- | -------- |
| `input.device`       | 현재 입력 장치 |
| `input.scheme`       | 입력 방식    |
| `input.bindings`     | 키 바인딩    |
| `input.sensitivity`  | 감도       |
| `input.deadzone`     | 데드존      |
| `input.invertX`      | X축 반전    |
| `input.invertY`      | Y축 반전    |
| `input.vibration`    | 진동       |
| `input.touchEnabled` | 터치 입력    |
| `input.pointerType`  | 포인터 유형   |
| `input.gamepadType`  | 게임패드 종류  |

입력 장치가 변경되면 상호작용 UI의 아이콘도 자동으로 변경될 수 있습니다.

## **4.7 Viewport & Layout Context**

| Context                | 역할          |
| ---------------------- | ----------- |
| `viewport.width`       | 화면 너비       |
| `viewport.height`      | 화면 높이       |
| `viewport.aspectRatio` | 화면 비율       |
| `viewport.pixelRatio`  | 픽셀 배율       |
| `viewport.orientation` | 화면 방향       |
| `viewport.safeArea`    | 안전 영역       |
| `viewport.breakpoint`  | 반응형 레이아웃 구간 |
| `viewport.fullscreen`  | 전체 화면       |
| `viewport.refreshRate` | 화면 주사율      |
| `viewport.display`     | 현재 디스플레이    |

별도의 화면 크기 변경 이벤트를 처리하지 않아도 UI 레이아웃이 자동으로 재계산되는 구조입니다.

## **4.8 Platform & Capability Context**

| Context                      | 역할               |
| ---------------------------- | ---------------- |
| `platform.os`                | 운영체제             |
| `platform.deviceType`        | PC, 모바일 등        |
| `platform.runtime`           | Browser / Native |
| `platform.cpuArchitecture`   | CPU 아키텍처         |
| `platform.gpuCapabilities`   | GPU 기능           |
| `platform.memoryBudget`      | 메모리 예산           |
| `platform.storageAvailable`  | 저장 공간            |
| `platform.networkType`       | 네트워크 유형          |
| `platform.powerMode`         | 전원 모드            |
| `platform.thermalState`      | 발열 상태            |
| `platform.supportedFeatures` | 지원 기능            |

이 영역은 일반적으로 엔진이나 플랫폼이 값을 제공하고, 게임 콘텐츠는 읽기만 하는 구조가 적합합니다. 웹 환경에서는 일부 정보를 정확하게 얻지 못할 수 있으므로 `unknown` 상태도 지원해야 합니다.

## **4.9 Environment Context**

| Context                   | 역할    |
| ------------------------- | ----- |
| `environment.timeOfDay`   | 시간대   |
| `environment.weather`     | 날씨    |
| `environment.season`      | 계절    |
| `environment.temperature` | 온도    |
| `environment.humidity`    | 습도    |
| `environment.wind`        | 바람    |
| `environment.gravity`     | 중력    |
| `environment.atmosphere`  | 대기 상태 |
| `environment.visibility`  | 가시성   |
| `environment.region`      | 환경 영역 |

이 영역부터는 단순 표현 설정과 게임 시뮬레이션 상태를 구분해야 합니다.

날씨에 따른 배경음 변경과 날씨에 따른 캐릭터 이동속도 변경은 서로 다른 일관성 정책을 가질 수 있습니다.

## **4.10 Gameplay Context**

| Context           | 역할          |
| ----------------- | ----------- |
| `game.difficulty` | 게임 난이도      |
| `game.mode`       | 게임 모드       |
| `game.phase`      | 현재 진행 단계    |
| `game.ruleset`    | 적용 규칙       |
| `game.world`      | 현재 월드       |
| `game.region`     | 현재 지역       |
| `game.paused`     | 일시정지 상태     |
| `game.timeScale`  | 시간 배율       |
| `game.session`    | 세션 정보       |
| `game.authority`  | 게임 상태 결정 권한 |

모든 ECS 데이터를 컨텍스트에 넣는 것은 지양해야 합니다. 여러 시스템의 실행이나 표현을 결정하는 공통 조건만 컨텍스트로 노출하는 것이 좋습니다.

## **4.11 Editor Context**

| Context                 | 역할       |
| ----------------------- | -------- |
| `editor.locale`         | 에디터 언어   |
| `editor.theme`          | 에디터 테마   |
| `editor.selection`      | 현재 선택 대상 |
| `editor.activeTool`     | 활성 도구    |
| `editor.workspace`      | 현재 작업 공간 |
| `editor.previewMode`    | 미리보기 모드  |
| `editor.previewLocale`  | 미리보기 언어  |
| `editor.previewDevice`  | 미리보기 장치  |
| `editor.previewQuality` | 미리보기 품질  |
| `editor.gridSize`       | 그리드 크기   |
| `editor.snapEnabled`    | 스냅 활성화   |
| `editor.playMode`       | 실행 모드    |
| `editor.debugMode`      | 디버그 모드   |

에디터 역시 엔진과 동일한 Reactive Context System을 활용해야 합니다. 에디터 전용 반응형 설정 시스템을 별도로 만들 이유가 없습니다.

## **4.12 Development & Debug Context**

| Context              | 역할       |
| -------------------- | -------- |
| `debug.enabled`      | 디버그 모드   |
| `debug.wireframe`    | 와이어프레임   |
| `debug.bounds`       | 바운딩 볼륨   |
| `debug.collision`    | 충돌 영역    |
| `debug.navigation`   | 내비게이션 메시 |
| `debug.physics`      | 물리 시각화   |
| `debug.lighting`     | 조명 디버깅   |
| `debug.overdraw`     | 오버드로우    |
| `debug.profiler`     | 프로파일러    |
| `debug.tracing`      | 실행 추적    |
| `debug.logLevel`     | 로그 레벨    |
| `debug.localization` | 로컬라이징 검증 |

이러한 컨텍스트도 게임 실행 중 변경할 수 있어야 합니다.

# **5. 컨텍스트 계층 및 범위**

컨텍스트는 전역 싱글턴으로만 관리하지 않습니다.

## **5.1 Scope 종류**

| Scope     | 적용 범위      |
| --------- | ---------- |
| Engine    | 엔진 전체 기본값  |
| Project   | 프로젝트 설정    |
| Runtime   | 개별 실행 인스턴스 |
| Session   | 게임 세션      |
| World     | 개별 월드      |
| Scene     | 개별 씬       |
| Region    | 특정 공간 영역   |
| Player    | 개별 플레이어    |
| Viewport  | 개별 뷰포트     |
| UI Tree   | 특정 UI 계층   |
| Entity    | 특정 엔티티     |
| Editor    | 에디터        |
| Workspace | 작업 공간      |
| Canvas    | 개별 캔버스     |
| Preview   | 독립적인 미리보기  |
| Custom    | 사용자 정의 범위  |

모든 범위가 반드시 하나의 고정된 계층을 따라야 하는 것은 아닙니다. 실제 적용 범위는 엔진의 오브젝트 관계에 따라 구성할 수 있습니다.

## **5.2 상속과 재정의**

```
scope({
    id: "game",

    context: {
        locale: "ko-KR",
        theme: "dark",
        quality: "high",
    },

    children: [
        scope({
            id: "preview",

            context: {
                locale: "ja-JP",
            },
        }),
    ],
})
```

`preview`는 상위의 `theme`과 `quality`를 상속하지만 언어는 독립적으로 사용합니다.

## **5.3 컨텍스트 해석 우선순위**

기본적으로 가장 가까운 범위에서 선언한 값이 우선합니다.

1

**Local Override**

현재 오브젝트에서 재정의

2

**Current Scope**

현재 범위의 값

3

**Parent Scope**

상위 범위에서 상속

4

**Runtime / Project**

실행 및 프로젝트 기본값

5

**Engine Default**

엔진 기본값

명시적으로 상위 값을 사용하거나 재정의를 제거하는 기능도 필요합니다.

```
override(locale, "ja-JP")
inherit(locale)
```

`inherit()`는 로컬 재정의를 제거하고 상위 컨텍스트를 다시 참조한다는 의미입니다.

# **6. 반응형 의존성 시스템**

Reactive Context System의 가장 핵심적인 부분입니다.

컨텍스트가 변경되었을 때 전체 엔진을 다시 평가하는 것은 반응형 시스템이라고 보기 어렵습니다.

엔진은 어떤 선언과 함수가 어떤 컨텍스트에 의존하는지 알아야 합니다.

```
const font = select(locale, {
    ko: fontRef("Pretendard"),
    ja: fontRef("NotoSansJP"),
    en: fontRef("Inter"),
})
```

위 선언을 통해 엔진은 다음 관계를 구성합니다.

변경 영향 범위

영향 없음

언어가 변경되면 텍스트, 폰트, 레이아웃은 갱신되지만 테마, 메시, LOD는 기존 결과를 유지합니다.

## **6.1 의존성 추적 방식**

| 방식                   | 설명                         |
| -------------------- | -------------------------- |
| Static Tracking      | 선언 구조를 분석해 의존성 확보          |
| Dynamic Tracking     | 실제 평가 과정에서 참조한 의존성 기록      |
| Transitive Tracking  | 간접적인 의존성까지 추적              |
| Conditional Tracking | 현재 활성화된 분기의 의존성 추적         |
| Scoped Tracking      | 특정 범위에 속한 컨텍스트 의존성 추적      |
| Resource Tracking    | GPU, 오디오, 에셋 등의 리소스 의존성 추적 |

Everlight는 선언형 엔진이므로 정적 추적을 우선하고, 정적으로 알 수 없는 부분만 동적으로 추적하는 혼합 구조가 적합합니다.

## **6.2 조건부 의존성**

```
const label = select(input.device, {
    keyboard: message("interaction.keyboard"),
    gamepad: message("interaction.gamepad"),
    touch: message("interaction.touch"),
})
```

현재 입력 장치가 키보드라면 활성화된 분기의 결과만 평가합니다.

입력 장치가 게임패드로 변경되면 의존성 그래프도 그에 맞게 갱신됩니다.

## **6.3 변경 전파**

변경 전파는 다음 순서로 진행합니다.

1

**Context Mutation**

새로운 값 요청

2

**Validation**

타입, 제약 조건, 권한 검증

3

**Change Detection**

실제 값이 변경되었는지 확인

4

**Invalidation**

의존하는 결과를 무효화

5

**Evaluation**

필요한 결과를 재계산

6

**Resource Preparation**

필요한 리소스를 비동기로 준비

7

**Commit**

안전한 실행 경계에서 결과 적용

8

**Observation**

변경 이력 및 갱신 비용 기록

값이 동일하다면 아무 작업도 수행하지 않는 것이 기본입니다.

# **7. 파생 컨텍스트와 함수 합성**

컨텍스트는 원본 값뿐 아니라 다른 값으로부터 계산된 파생값도 가질 수 있습니다.

```
const aspectRatio = derive(
    divide(viewport.width, viewport.height),
)
```

```
const effectiveTextScale = derive(
    multiply(
        accessibility.textScale,
        viewport.uiScale,
    ),
)
```

```
const renderResolution = derive({
    width: multiply(
        viewport.width,
        graphics.resolutionScale,
    ),

    height: multiply(
        viewport.height,
        graphics.resolutionScale,
    ),
})
```

이것은 Everlight의 함수 합성 모델과 자연스럽게 결합됩니다.

파생값을 개발자가 직접 갱신할 필요가 없습니다. 입력값이 변경되면 필요한 시점에 엔진이 재평가합니다.

### **Reactive Derived Context 시뮬레이션**

Viewport Width

1920px

Viewport Height

1080px

Resolution Scale

75%

Text Scale

100%

Derived Render Resolution

## **1440 × 810**

Derived Aspect Ratio

## **1.78 : 1**

Derived Pixel Count

## **1.17 MP**

Derived Font Size

## **16.0px**

입력 컨텍스트를 변경하면 관련 파생값이 자동으로 재계산됩니다. 해상도 계산은 개념적인 예시입니다.

## **7.1 파생값 처리 정책**

| 정책                     | 설명                   |
| ---------------------- | -------------------- |
| Lazy Evaluation        | 실제 값이 필요할 때 평가       |
| Eager Evaluation       | 의존성이 변경되면 즉시 평가      |
| Memoization            | 동일한 입력에 대한 계산 결과 재사용 |
| Batched Evaluation     | 여러 변경을 하나의 평가로 통합    |
| Topological Evaluation | 의존성 순서에 따라 평가        |
| Parallel Evaluation    | 독립적인 계산을 병렬 평가       |
| Conditional Evaluation | 활성화된 조건만 평가          |
| Incremental Evaluation | 변경된 부분만 평가           |

모든 파생값을 즉시 재계산하는 방식보다, 엔진이 비용과 사용 시점에 따라 적절한 정책을 선택할 수 있도록 설계하는 것이 좋습니다.

# **8. 변경 트랜잭션과 일관성**

여러 컨텍스트를 동시에 변경하는 경우도 고려해야 합니다.

```
batch(
    set(locale.language, "ja-JP"),
    set(locale.voiceLanguage, "ja-JP"),
    set(accessibility.textScale, 1.25),
)
```

각각 독립적으로 반영하면 중간 상태가 화면에 노출되거나 동일한 UI 레이아웃이 여러 번 계산될 수 있습니다.

따라서 하나의 변경 집합으로 처리합니다.

**개별 변경**

Locale 변경

UI 갱신

Font 변경

UI 갱신

Scale 변경

UI 갱신

최대 3회 갱신

**Batch 변경**

Locale 변경

Font 변경

Scale 변경

Dependency Evaluation

UI 갱신

통합된 1회 갱신

## **8.1 반영 시점**

| 정책             | 사용 사례          |
| -------------- | -------------- |
| Immediate      | 단순한 음량 변경      |
| Frame Boundary | UI, 테마, 렌더링 표현 |
| Tick Boundary  | 물리, 게임 규칙      |
| Resource Ready | 폰트, 텍스처, 셰이더   |
| Deferred       | 현재 작업 종료 후 적용  |
| Manual Commit  | 명시적인 일괄 적용     |

개발자가 매번 반영 시점을 지정하지 않아도 도메인별 기본 정책이 존재해야 합니다.

## **8.2 실패 처리**

컨텍스트 변경이 실패했을 때 다음 정책을 지원합니다.

| 정책        | 동작              |
| --------- | --------------- |
| Retain    | 기존 값 유지         |
| Fallback  | 대체 값 사용         |
| Rollback  | 준비 중인 변경 취소     |
| Retry     | 실패한 준비 작업 재시도   |
| Reject    | 유효하지 않은 변경 거부   |
| Supersede | 더 최신 변경 요청으로 대체 |

특히 GPU 리소스나 외부 리소스처럼 부수 효과가 발생하는 작업은 일반적인 값 변경과 구분해야 합니다.

완료된 외부 부수 효과까지 항상 롤백할 수 있다고 가정해서는 안 됩니다.

# **9. Localization by Default**

로컬라이징은 Reactive Context System 위에서 동작하는 대표적인 도메인입니다.

## **9.1 콘텐츠 제작자의 경험**

```
button({
    text: "게임 시작",
})
```

```
item({
    id: "iron_sword",
    name: "철검",
    description: "철로 만들어진 평범한 검이다.",
})
```

```
quest({
    id: "first_journey",
    title: "첫 번째 여정",
    description: "새로운 세계를 탐험하세요.",
})
```

개발자는 로컬라이징을 위한 추가 작업을 하지 않습니다.

엔진이 기본 스키마의 의미적 타입을 기반으로 번역 대상을 자동으로 등록합니다.

## **9.2 엔진 내부 책임**

| 기능       | 처리 방식                   |
| -------- | ----------------------- |
| 번역 대상 식별 | 의미적 스키마 기반 자동 식별        |
| 번역 키     | 영구 식별자 기반 자동 생성         |
| 원문 등록    | 선언 데이터에서 자동 수집          |
| 문맥 수집    | 오브젝트와 필드 관계에서 추출        |
| 번역 참조    | 엔진 내부 참조로 관리            |
| 언어 변경    | Reactive Context를 통해 반영 |
| 번역 누락    | 언어 폴백                   |
| 원문 변경    | 기존 번역 재검수 표시            |
| 변수 치환    | 메시지 템플릿                 |
| 복수형      | 언어별 문법 규칙               |
| 숫자 표현    | 지역별 포맷                  |
| 날짜 표현    | 지역별 포맷                  |
| 폰트 선택    | 폴백 체인                   |
| 텍스트 방향   | LTR / RTL / BiDi        |
| 줄바꿈      | 언어별 줄바꿈 규칙              |
| 글리프 생성   | 폰트 렌더링 시스템              |
| 레이아웃     | 텍스트 측정 후 재계산            |
| 에셋 변경    | 언어별 리소스 해석              |
| 음성 변경    | 재생 및 리소스 정책             |
| 검증       | 누락, 오버플로, 변수 불일치        |

## **9.3 의미적 데이터 타입**

일반 문자열과 번역 가능한 문자열은 내부적으로 구분되어야 합니다.

```
schema({
    id: identifier(),
    name: localizedString(),
    description: localizedString(),
    assetPath: path(),
    tags: array(tag()),
})
```

엔진 내장 스키마는 기본적으로 이러한 의미를 갖습니다.

사용자 정의 스키마를 만드는 사람만 필요한 의미를 추가하면 되고, 콘텐츠 제작자는 일반 문자열을 입력하면 됩니다.

## **9.4 동적 메시지**

다음과 같은 문자열 합성은 언어별 어순을 처리하기 어렵습니다.

```
// 지양
concat("남은 아이템: ", count, "개")
```

메시지 단위로 선언하는 것이 적합합니다.

```
message("남은 아이템: {count}개", {
    count: inventory.count,
})
```

번역 대상은 자동 등록하고, 런타임 변수는 번역문과 독립적으로 관리합니다.

이 경우에도 수동 번역 키는 필수가 아닙니다.

## **9.5 안정적인 번역 식별자**

원문을 수정하거나 파일을 이동하더라도 기존 번역과의 연결이 유지되어야 합니다.

Original

**게임 시작**

loc_0042

Modified

**새로운 게임 시작**

loc_0042

영어 번역: Start Game

재검수 필요

원문은 변경되지만 번역 식별자와 변경 이력은 유지됩니다.

텍스트 해시를 영구 식별자로 사용하지 않고, 선언 오브젝트와 필드의 정체성에 연결된 ID를 사용하는 것이 좋습니다.

# **10. Context-aware Asset System**

에셋 시스템도 컨텍스트를 인식할 수 있어야 합니다.

```
asset({
    id: "character",

    variants: {
        quality: {
            low: meshRef("character_low"),
            high: meshRef("character_high"),
        },
    },
})
```

```
asset({
    id: "game_logo",

    variants: {
        locale: {
            ko: texture("logo_ko"),
            en: texture("logo_en"),
            ja: texture("logo_ja"),
        },
    },
})
```

사용하는 측에서는 변형을 직접 선택하지 않습니다.

```
image(assetRef("game_logo"))
```

## **10.1 복합 컨텍스트 해석**

에셋은 하나 이상의 컨텍스트에 의존할 수도 있습니다.

```
asset({
    id: "intro_video",

    variants: [
        variant({
            locale: "ko-KR",
            quality: "high",
            resource: video("intro_ko_4k"),
        }),

        variant({
            locale: "ko-KR",
            quality: "low",
            resource: video("intro_ko_720p"),
        }),
    ],
})
```

이 경우 언어와 품질을 동시에 고려합니다.

| 해석 정책         | 역할             |
| ------------- | -------------- |
| Exact Match   | 모든 조건이 일치하는 변형 |
| Partial Match | 일부 조건이 일치하는 변형 |
| Priority      | 명시된 우선순위       |
| Fallback      | 대체 리소스         |
| Default       | 기본 리소스         |

여러 변형이 동일한 우선순위를 가지는 경우 엔진은 모호성을 검증해야 합니다.

## **10.2 무중단 리소스 전환**

새 리소스를 준비하는 동안 기존 리소스를 유지합니다. 안전한 전환 시점에서만 활성 리소스를 교체합니다.

GPU 리소스는 이전 프레임에서 사용 중일 수 있으므로, 교체 즉시 해제하지 않고 실제 사용 종료 시점까지 수명을 관리해야 합니다.

# **11. Accessibility by Default**

로컬라이징과 동일한 철학을 접근성에도 적용합니다.

```
text("새로운 게임")
```

텍스트 컴포넌트가 기본적으로 다음 컨텍스트를 반영합니다.

```
accessibility.textScale
accessibility.highContrast
locale.direction
theme.typography
```

```
animation({
    duration: seconds(0.5),
    effect: fadeIn(),
})
```

애니메이션 시스템은 `reduceMotion` 설정을 고려할 수 있습니다.

### **통합 Context Runtime Preview**

Locale한국어

Theme

DarkLight

Input Device

KeyboardGamepadTouch

Accessibility Text Scale

100%

High Contrast

언어, 테마, 입력 장치, 접근성 설정을 독립적으로 변경하는 개념 시연입니다. 실제 엔진의 자동 줄바꿈이나 레이아웃 구현을 재현한 것은 아닙니다.

여기서 중요한 것은 각각의 기능이 다른 기능의 존재를 직접 알 필요가 없다는 점입니다.

로컬라이징 시스템이 접근성 시스템을 호출하거나, 입력 시스템이 테마 시스템에 변경을 요청하지 않습니다. 최종 표현이 필요한 컨텍스트들을 참조하고 합성합니다.

# **12. ECS 및 게임 시뮬레이션 통합**

Reactive Context System과 ECS는 경쟁 관계가 아닙니다.

| 구분     | ECS        | Reactive Context |
| ------ | ---------- | ---------------- |
| 주요 책임  | 엔티티와 상태 관리 | 실행 조건 및 표현 환경    |
| 데이터 범위 | 개별 엔티티 중심  | 공유 또는 범위별 조건     |
| 변경 빈도  | 매 프레임 또는 틱 | 이벤트 기반 또는 주기적    |
| 처리 방식  | 시스템 및 쿼리   | 의존성 기반 평가        |
| 예시     | HP, 위치, 속도 | 언어, 테마, 난이도      |

```
entity({
    components: [
        health(100),
        position(0, 0, 0),
        velocity(0, 0, 0),
    ],
})
```

HP나 위치를 모두 컨텍스트로 관리할 필요는 없습니다.

반면 다음과 같이 공통 실행 조건을 참조할 수 있습니다.

```
const gravity = derive(
    multiply(
        environment.gravity,
        game.gravityScale,
    ),
)
```

## **12.1 표현 컨텍스트와 시뮬레이션 컨텍스트 분리**

**Presentation Context**

표현 상태

Locale

Theme

Accessibility

Graphics

Audio

로컬 변경 가능프레임 경계 적용

**Simulation Context**

게임 실행 상태

Gravity

Difficulty

Game Rules

Time Scale

Weather Physics

권한 및 동기화 필요시뮬레이션 틱 적용

멀티플레이 게임에서 클라이언트의 언어 변경이 서버 시뮬레이션에 영향을 주어서는 안 됩니다.

반대로 중력이나 게임 규칙 변경은 서버 권한과 동기화 정책을 따라야 합니다.

## **12.2 Context Authority**

| Authority | 설명              |
| --------- | --------------- |
| Engine    | 엔진 내부에서 결정      |
| Platform  | 운영체제 및 플랫폼에서 결정 |
| User      | 사용자가 변경         |
| Client    | 클라이언트가 결정       |
| Server    | 서버가 결정          |
| Session   | 세션 관리자가 결정      |
| Editor    | 에디터가 변경         |
| Read-only | 외부 변경 불가        |

## **12.3 네트워크 동기화 정책**

| 정책                   | 사용 사례        |
| -------------------- | ------------ |
| Local Only           | 언어, 테마, 음량   |
| Replicated           | 공유 환경 상태     |
| Server Authoritative | 게임 규칙, 난이도   |
| Predicted            | 예측 가능한 실행 조건 |
| Snapshot             | 리플레이 및 상태 복원 |
| Not Replicated       | 에디터, 디버그 설정  |

Context Core는 네트워크 프로토콜을 직접 구현하지 않고, 각 컨텍스트의 동기화 정책을 네트워크 시스템에 제공하는 구조가 적합합니다.

# **13. 병렬 처리 및 성능 최적화**

Reactive Context System의 의존성 그래프는 자동 병렬 처리에도 활용할 수 있습니다.

단, 함수 합성으로 표현되었다는 이유만으로 모든 계산을 안전하게 병렬화할 수 있는 것은 아닙니다.

엔진은 함수의 순수성, 읽기·쓰기 집합, 리소스 의존성을 분석해야 합니다.

## **13.1 최적화 기법**

| 기법                  | 목적             |
| ------------------- | -------------- |
| Dirty Flag          | 변경된 노드 표시      |
| Version Counter     | 변경 버전 비교       |
| Dependency Index    | 영향 범위 빠른 탐색    |
| Memoization         | 중복 계산 제거       |
| Lazy Resolution     | 미사용 값 계산 방지    |
| Structural Sharing  | 변경되지 않은 데이터 공유 |
| Topological Sort    | 올바른 평가 순서      |
| Parallel Scheduling | 독립 작업 병렬 실행    |
| Batch Invalidation  | 중복 무효화 제거      |
| Coalescing          | 연속 변경 통합       |
| Cancellation        | 오래된 비동기 작업 취소  |
| Backpressure        | 과도한 갱신 요청 제어   |
| Resource Cache      | 리소스 재사용        |
| Reference Counting  | 리소스 수명 관리      |
| Frame Budget        | 프레임당 작업량 제한    |
| Scope Isolation     | 불필요한 범위 전파 방지  |

TypeScript와 WebGPU 환경에서는 Web Worker, 비동기 작업, GPU 실행을 적절하게 구분해야 합니다. 작은 계산까지 Worker로 보내면 오히려 통신 비용이 커질 수 있습니다.

## **13.2 갱신 비용 비교**

### **선택적 갱신의 개념적 효과**

전체 선언 노드 10,000개, 변경 영향 노드 120개 가정

전체 재평가

10,000

의존성 기반 재평가

120

재평가 대상 감소

# **98.8%**

기존 결과 유지

# **9,880**

설명용 가정이며 실제 성능 벤치마크가 아닙니다. 의존성 추적 자체의 비용도 존재합니다.

# **14. 핵심 함수 API**

Everlight의 원자성과 비중복성 원칙을 고려하면 수많은 컨텍스트 전용 함수를 제공하는 것보다 기존 범용 함수를 재사용하는 것이 중요합니다.

## **14.1 Context Core API**

| API          | 역할          |
| ------------ | ----------- |
| `context()`  | 컨텍스트 정의     |
| `scope()`    | 컨텍스트 범위 정의  |
| `get()`      | 값 참조        |
| `set()`      | 값 변경        |
| `override()` | 범위 내 값 재정의  |
| `inherit()`  | 상위 값 상속 복원  |
| `derive()`   | 반응형 파생값 정의  |
| `batch()`    | 변경 일괄 처리    |
| `snapshot()` | 현재 컨텍스트 스냅샷 |

## **14.2 범용 함수 재사용**

| API          | 활용         |
| ------------ | ---------- |
| `select()`   | 컨텍스트 기반 분기 |
| `when()`     | 조건부 적용     |
| `unless()`   | 반대 조건 적용   |
| `combine()`  | 여러 컨텍스트 합성 |
| `compose()`  | 함수 합성      |
| `fallback()` | 대체 값       |
| `clamp()`    | 값 범위 제한    |
| `map()`      | 값 변환       |
| `filter()`   | 조건 필터링     |
| `all()`      | 복수 조건 평가   |
| `any()`      | 복수 조건 평가   |
| `equal()`    | 값 비교       |
| `resolve()`  | 참조 및 변형 해석 |

이 함수들은 컨텍스트 전용 함수일 필요가 없습니다.

## **14.3 Localization Domain API**

| API                 | 역할         |
| ------------------- | ---------- |
| `localizedString()` | 의미적 문자열 타입 |
| `localized()`       | 언어별 데이터 선언 |
| `message()`         | 동적 메시지 표현  |
| `catalog()`         | 번역 데이터 선언  |
| `formatNumber()`    | 숫자 포맷      |
| `formatDate()`      | 날짜 포맷      |
| `formatCurrency()`  | 통화 포맷      |
| `formatUnit()`      | 단위 포맷      |
| `formatList()`      | 목록 포맷      |

일반적인 콘텐츠 제작에서는 이러한 API 대부분을 직접 호출하지 않아도 되도록 설계합니다.

## **14.4 내부 시스템 API**

| API            | 역할          |
| -------------- | ----------- |
| `track()`      | 의존성 등록      |
| `invalidate()` | 결과 무효화      |
| `evaluate()`   | 결과 계산       |
| `schedule()`   | 평가 예약       |
| `prepare()`    | 리소스 준비      |
| `commit()`     | 결과 반영       |
| `cancel()`     | 준비 작업 취소    |
| `dispose()`    | 범위 및 리소스 해제 |
| `inspect()`    | 상태 분석       |
| `trace()`      | 변경 전파 추적    |

이러한 함수들은 엔진 내부 확장에 필요한 API이며, 일반 콘텐츠 제작자에게 노출할 필요는 없습니다.

# **15. 선언 데이터 및 직렬화**

컨텍스트 선언과 참조 관계는 TypeScript에서만 표현되는 런타임 클로저가 아니라 엔진이 분석할 수 있는 구조화된 데이터로도 표현할 수 있어야 합니다.

```
{
  "type": "context",
  "id": "locale.language",
  "valueType": "string",
  "default": "ko-KR",
  "mutable": true
}
```

```
{
  "type": "derive",
  "id": "viewport.aspectRatio",
  "expression": {
    "function": "divide",
    "arguments": [
      {
        "context": "viewport.width"
      },
      {
        "context": "viewport.height"
      }
    ]
  }
}
```

이렇게 하면 다음 기능을 동일한 데이터 모델 위에서 구현할 수 있습니다.

| 기능            | 활용              |
| ------------- | --------------- |
| Editor        | 선언 데이터 시각화 및 수정 |
| CLI           | 컨텍스트 선언 및 값 변경  |
| AI            | 관계 분석 및 선언 생성   |
| Serialization | 프로젝트 저장         |
| Snapshot      | 실행 상태 기록        |
| Diff          | 변경 내용 비교        |
| Undo / Redo   | 에디터 작업 복원       |
| Validation    | 타입 및 의존성 검증     |
| Compilation   | 실행 그래프 최적화      |

임의의 TypeScript 함수까지 자동으로 직렬화할 수 있다고 가정하지 않고, 직렬화 가능한 함수는 엔진에 등록된 식별자와 명시적인 메타데이터를 가져야 합니다.

# **16. 공간형 캔버스 에디터 통합**

Everlight의 공간형 캔버스에서는 컨텍스트 자체도 편집하고 시각화할 수 있는 오브젝트가 됩니다.

Context Inspector, 의존성 그래프, 다국어 미리보기, 변경 타임라인을 하나의 캔버스에 배치한 설계 예시입니다.

## **16.1 제공할 캔버스 오브젝트**

| 오브젝트                          | 기능              |
| ----------------------------- | --------------- |
| Context Inspector             | 현재 값 및 메타데이터 편집 |
| Context Registry              | 전체 컨텍스트 목록      |
| Context Scope Tree            | 범위 및 상속 관계      |
| Context Dependency Graph      | 의존성 시각화         |
| Context Override Editor       | 범위별 재정의         |
| Context Timeline              | 변경 이력           |
| Context Diff Viewer           | 변경 전후 비교        |
| Context Snapshot Viewer       | 특정 시점 상태        |
| Derived Value Inspector       | 파생값 및 계산식       |
| Context Performance Profiler  | 평가 비용 분석        |
| Resource Transition Inspector | 리소스 전환 상태       |
| Localization Catalog          | 번역 데이터 편집       |
| Translation Coverage          | 번역 완료율          |
| Multi-Locale Preview          | 다국어 동시 미리보기     |
| Responsive Preview            | 화면 크기별 미리보기     |
| Accessibility Preview         | 접근성 설정 미리보기     |
| Graphics Quality Preview      | 품질별 비교          |
| Input Preview                 | 입력 장치별 비교       |
| Context Validation Panel      | 잘못된 선언 및 의존성 검증 |

특히 동일한 UI를 여러 Context Scope에 연결하여 서로 다른 조건의 결과를 동시에 렌더링할 수 있다는 점이 공간형 캔버스와 잘 맞습니다.

# **17. CLI 통합**

기존에 구상했던 verb-first CLI 구조를 기준으로 구성하면 다음과 같습니다.

```
everlight get contexts
everlight get context locale.language

everlight set context locale.language ja-JP

everlight describe context locale.language
everlight describe scope player_01

everlight inspect dependencies locale.language
everlight inspect derived viewport.aspectRatio

everlight watch context graphics.quality
everlight trace context locale.language

everlight validate contexts
everlight validate localization

everlight snapshot contexts
everlight diff contexts snapshot_a snapshot_b

everlight export localization --format csv
everlight import localization translations.csv
```

실행 중인 엔진 인스턴스에 연결할 수 있다면 CLI에서도 컨텍스트를 실시간 변경할 수 있습니다.

```
everlight set context locale.language en-US \
    --runtime game_01 \
    --scope player_02
```

CLI와 에디터는 별도의 상태 관리 시스템을 사용하지 않고 동일한 Context Runtime API를 호출합니다.

# **18. AI Native 통합**

Reactive Context System은 AI가 엔진의 상태를 이해하고 조작하는 데에도 유용합니다.

단순히 현재 설정값을 알려주는 것이 아니라 해당 값의 의미와 영향 범위를 제공할 수 있기 때문입니다.

| AI 기능                | 활용             |
| -------------------- | -------------- |
| Context Discovery    | 변경 가능한 설정 탐색   |
| Semantic Inspection  | 컨텍스트의 의미 파악    |
| Impact Analysis      | 변경 영향 범위 분석    |
| Context Mutation     | 자연어 기반 설정 변경   |
| Translation          | 문맥 기반 번역       |
| Layout Validation    | 언어별 UI 오버플로 검사 |
| Accessibility Audit  | 접근성 지원 여부 검증   |
| Quality Optimization | 그래픽 품질 조정      |
| Scenario Generation  | 다양한 실행 조건 생성   |
| Regression Testing   | 컨텍스트 변경 회귀 테스트 |
| Configuration Repair | 잘못된 설정 수정 제안   |

예를 들어 AI에게 다음과 같은 작업을 요청할 수 있습니다.

> 모든 UI를 독일어로 변경하고 텍스트 배율을 150%로 설정했을 때 레이아웃이 깨지는 부분을 찾아주세요.

AI는 임의로 게임 코드를 수정하는 것이 아니라 독립적인 Preview Scope를 생성하고 해당 컨텍스트를 재정의하여 검사합니다.

```
scope({
    id: "ai_validation",

    context: {
        locale: "de-DE",
        textScale: 1.5,
    },
})
```

기존 게임 실행 상태에 영향을 주지 않고 테스트할 수 있습니다.

# **19. Observability**

Reactive Context System도 앞서 구상한 범용 관측성 시스템의 대상이 되어야 합니다.

## **19.1 Metrics**

| Metric                                | 의미        |
| ------------------------------------- | --------- |
| `context_active_total`                | 활성 컨텍스트 수 |
| `context_scope_total`                 | 활성 범위 수   |
| `context_changes_total`               | 변경 횟수     |
| `context_change_rejected_total`       | 거부된 변경    |
| `context_dependencies_total`          | 의존성 연결 수  |
| `context_invalidated_nodes_total`     | 무효화된 노드   |
| `context_evaluated_nodes_total`       | 재평가된 노드   |
| `context_evaluation_duration_seconds` | 평가 시간     |
| `context_commit_duration_seconds`     | 적용 시간     |
| `context_resource_pending`            | 준비 중인 리소스 |
| `context_cache_hits_total`            | 캐시 적중     |
| `context_cache_misses_total`          | 캐시 미스     |
| `context_cancelled_updates_total`     | 취소된 갱신    |
| `context_update_queue_depth`          | 갱신 대기열 크기 |
| `context_cycles_detected_total`       | 순환 의존성 감지 |

개별 엔티티 ID나 임의의 번역 키를 메트릭 라벨에 무제한으로 넣지 않아야 합니다. 세부 정보는 로그나 트레이싱으로 분리합니다.

## **19.2 Tracing**

언어 변경 하나가 어떤 작업으로 이어졌는지 추적할 수 있어야 합니다.

**Locale Change Trace**

예시 · 16.4 ms

가상의 실행 트레이스입니다. 실제 비용과 병렬화 효과는 구현 후 측정해야 합니다.

이러한 관측성이 있어야 반응형 시스템이 불투명한 자동화 계층이 되는 것을 방지할 수 있습니다.

# **20. 검증 및 안정성**

## **20.1 엔진이 자동으로 검증할 항목**

| 검증                     | 목적               |
| ---------------------- | ---------------- |
| Type Validation        | 잘못된 타입 방지        |
| Constraint Validation  | 허용 범위 검사         |
| Authority Validation   | 권한 없는 변경 방지      |
| Cycle Detection        | 순환 의존성 감지        |
| Missing Context        | 존재하지 않는 컨텍스트 참조  |
| Missing Fallback       | 대체 값 누락          |
| Ambiguous Variant      | 변형 선택 모호성        |
| Scope Leakage          | 잘못된 범위 참조        |
| Stale Resource         | 오래된 비동기 결과 적용 방지 |
| Disposed Scope         | 해제된 범위 접근 방지     |
| Side Effect Validation | 순수 계산과 부수 효과 구분  |
| Resource Lifetime      | 리소스 조기 해제 방지     |
| Translation Coverage   | 번역 누락 검사         |
| Placeholder Validation | 번역 변수 불일치        |
| Glyph Coverage         | 글리프 누락           |
| Layout Overflow        | 텍스트 및 UI 오버플로    |

## **20.2 반드시 방지해야 할 문제**

| 문제          | 대응                  |
| ----------- | ------------------- |
| 순환 의존성      | 그래프 구성 및 평가 시 검출    |
| 무한 재평가      | 순수 계산과 변경 작업 분리     |
| 갱신 폭풍       | Batch, Coalescing   |
| 전체 트리 재계산   | 세분화된 의존성 추적         |
| 컨텍스트 전역화    | Scope 기반 격리         |
| 메모리 누수      | Scope 및 구독 수명 관리    |
| 오래된 리소스 적용  | 변경 버전 검증            |
| 중간 상태 노출    | 일괄 Commit           |
| 렌더링 중 상태 변경 | 프레임 스냅샷             |
| 멀티플레이 불일치   | Authority 및 Tick 정책 |
| 과도한 추상화     | 도메인 책임 분리           |

# **21. 패키지 아키텍처**

Context Core와 Reactive Core를 분리하면 다른 엔진 기능에서도 반응형 실행 모델을 재사용할 수 있습니다.

```
packages/
│
├── core/
│   ├── types/
│   ├── schema/
│   ├── identity/
│   ├── expression/
│   ├── function/
│   └── serialization/
│
├── reactive/
│   ├── signal/
│   ├── dependency/
│   ├── graph/
│   ├── derived/
│   ├── evaluation/
│   ├── invalidation/
│   ├── scheduler/
│   ├── transaction/
│   └── snapshot/
│
├── context/
│   ├── declaration/
│   ├── registry/
│   ├── store/
│   ├── scope/
│   ├── inheritance/
│   ├── resolution/
│   ├── authority/
│   ├── persistence/
│   └── validation/
│
├── localization/
│   ├── locale/
│   ├── catalog/
│   ├── extraction/
│   ├── message/
│   ├── formatter/
│   ├── fallback/
│   └── validation/
│
├── text/
│   ├── unicode/
│   ├── font/
│   ├── shaping/
│   ├── bidi/
│   ├── glyph/
│   ├── linebreak/
│   └── layout/
│
├── assets/
│   ├── variants/
│   ├── resolver/
│   ├── streaming/
│   └── lifecycle/
│
├── accessibility/
├── theme/
├── input/
├── audio/
├── rendering/
├── platform/
├── ecs/
│
├── observability/
│   ├── metrics/
│   ├── tracing/
│   └── profiling/
│
├── editor/
│   ├── context/
│   ├── localization/
│   ├── dependency-graph/
│   └── preview/
│
└── cli/
    ├── context/
    ├── localization/
    └── inspection/
```

## **21.1 패키지 의존성 방향**

Editor

CLI / AI

Localization

Rendering

Accessibility

Theme

Audio

Input

**Context**

**Reactive**

**Core**

Context와 Reactive 패키지는 로컬라이징, 렌더링, 접근성 같은 구체적인 도메인을 알지 못해야 합니다.

# **22. 구현 마일스톤**

전체 기능을 동시에 구현하기보다는 핵심 실행 모델이 실제로 성립하는지를 단계적으로 증명하는 것이 중요합니다.

01

**Reactive Foundation**

Signal, Derived Value, Dependency Graph, Invalidation

값 변경 시 의존하는 계산만 갱신

02

**Context Foundation**

Registry, Scope, Inheritance, Override, Type Validation

동일한 선언을 서로 다른 컨텍스트에서 평가

03

**Runtime Consistency**

Batch, Snapshot, Scheduling, Commit, Cancellation

실행 상태를 유지하며 컨텍스트 변경

04

**Localization by Default**

Semantic Type, Catalog, Message, Fallback, Stable ID

일반 문자열이 기본적으로 번역 가능

05

**Context-aware Presentation**

Font, Text Layout, Theme, Accessibility, Input

다양한 표현 조건을 동적으로 변경

06

**Resource Integration**

Asset Variant, Async Preparation, Resource Lifecycle

리소스 무중단 교체

07

**Editor & CLI**

Inspector, Graph, Multi-context Preview, Validation

시각적 분석 및 실시간 조작

08

**Observability & Optimization**

Metrics, Tracing, Parallel Evaluation, Profiling

비용 측정 및 확장성 검증

09

**Simulation Integration**

Authority, Tick Boundary, Replication, Replay

일관성 있는 게임 실행 컨텍스트

## **첫 번째 완성 기준**

초기 마일스톤에서 가장 중요한 검증은 다음 시나리오입니다.

동일한 UI 선언을 세 개의 독립적인 Scope에서 실행하고, 각 Scope의 언어, 테마, 텍스트 배율을 변경합니다.

### **Multi-Scope Runtime**

하나의 UI 선언 · 세 개의 독립적인 컨텍스트

Scope 1

KODark100%

Scope 2

ENLight100%

Scope 3

JADark125%

Shared Declaration

inventory.ui

Shared Item Data

iron_sword

각 Scope의 설정을 변경해도 다른 Scope에는 영향을 주지 않습니다.

이 시나리오가 실제 엔진에서 정상적으로 동작한다면 Context, Scope, Reactive Evaluation, Localization, Layout의 핵심적인 통합 가능성을 검증한 것입니다.

# **23. 설계 헌법에 추가할 원칙**

Everlight의 기존 선언형 및 함수 합성 철학에 다음 원칙을 추가하는 것을 제안합니다.

### **Reactive by Default**

컨텍스트에 의존하는 선언과 계산 결과는 기본적으로 반응형이어야 한다. 개발자가 의존성 변경을 감지하고 결과를 갱신하는 코드를 반복적으로 작성하지 않아야 한다.

### **Context as a First-Class Citizen**

컨텍스트는 단순한 설정값이 아니라 선언, 합성, 상속, 재정의, 분석이 가능한 엔진의 일급 구성 요소여야 한다.

### **Non-disruptive Runtime**

실행 중 변경 가능한 컨텍스트의 변경은 불필요한 재시작, 월드 재생성, 엔티티 상태 손실을 발생시키지 않아야 한다.

### **Contextual Composition**

함수와 선언 데이터는 컨텍스트와 자연스럽게 합성할 수 있어야 한다. 개별 도메인마다 동일한 컨텍스트 해석 및 변경 전파 시스템을 중복 구현하지 않는다.

### **Capability by Default**

로컬라이징, 접근성, 관측성처럼 일반적인 개발 과정에서 기본적으로 고려되어야 하는 기능은 개발자에게 반복적인 추가 작업을 요구하지 않도록 엔진에 내재화한다.

### **Explicit Semantics, Automatic Execution**

개발자는 데이터와 함수의 의미를 선언하고, 엔진은 의존성 추적, 평가 순서, 갱신, 스케줄링 및 실행 일관성을 책임진다.

# **24. 궁극적인 엔진 모델**

지금까지 논의한 Everlight의 핵심 아키텍처를 종합하면 다음과 같습니다.

## **Everlight Engine**

Declarative · Composable · Reactive · AI Native

### **Data**

Schema · Identity · Structure

### **Function**

Atomic · Pure · Composable

### **Context**

Scope · Environment · Conditions

### **Relation**

Reference · Dependency · Graph

**Declarative Execution Model**

Composition · Evaluation · Scheduling · Reactivity

Gameplay

Rendering

Physics

UI

Audio

Animation

Localization

Accessibility

Assets

**Canvas Editor · CLI · AI · Observability**

이 구조에서 네 가지 핵심 구성 요소의 역할은 다음과 같습니다.

| 구성 요소    | 근본적인 질문          |
| -------- | ---------------- |
| Data     | 무엇이 존재하는가?       |
| Function | 무엇을 계산하거나 수행하는가? |
| Context  | 어떤 조건에서 평가되는가?   |
| Relation | 무엇과 연결되어 있는가?    |

컨텍스트가 추가됨으로써 동일한 데이터와 함수가 서로 다른 실행 환경에서 서로 다른 결과를 생성할 수 있습니다.

그리고 관계와 의존성을 엔진이 이해하고 있으므로 변경된 부분만 다시 평가할 수 있습니다.

**수천 개의 기능을 가진 엔진보다, 수천 개의 기능을 자연스럽게 만들어낼 수 있는 엔진.**

Reactive Context System은 이 철학을 실현하기 위한 핵심 기반 중 하나라고 생각합니다.

다만 이번 설계는 현재 horizon 레포의 실제 구현을 검토하지 않은 아키텍처 제안입니다. 패키지 분리, 함수 명칭, 내장 컨텍스트 목록, 실행 정책은 기존 구현과 대조하여 통합해야 합니다. 특히 Context를 모든 상태를 관리하는 거대한 시스템으로 확장하지 않고, ECS·Reactive·Context·Resource 시스템 사이의 책임 경계를 유지하는 것이 중요합니다.