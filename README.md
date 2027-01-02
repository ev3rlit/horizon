# Everlight Engine

**Declarative by Design.** **Composable by Nature.** **Data-Driven by Definition.**<br>
**Data-Oriented by Execution.** **AI-Native by Architecture.**

## Expressiveness through Composition

<img src="docs/stills/everlight-spatial.gif" width="100%" alt="Everlight의 원형 투영대에서 황록색 스캔이 퍼지며 홀로그램 지형과 세 지점의 고도가 차례로 나타난다.">

*One [signal](docs/guides/language/signals.ko.md) drives the dial, terrain scan, and elevation markers. Rendered in [Everlight](docs/guides/presentation/scene.ko.md) with WebGL 2.*

## Engine Architecture

[![Everlight 전체 아키텍처. 제작 도구에서 합성한 선언을 게임과 월드, 연산과 실행, 장면과 렌더링 계획으로 컴파일한다. 각 영역은 호스팅과 학습, 모델링과 모션, 그래픽 출력으로 이어진다.](docs/stills/everlight-architecture.svg)](docs/stills/everlight-architecture.svg)

Everlight는 [함수로 합성한 선언](docs/guides/language/composition.ko.md)을 영역별 실행 계획으로 컴파일합니다. 게임과 미리 보기, 자동 검사는 같은 계획을 공유하면서 상태와 시간을 독립적으로 관리합니다.

## Engine Philosophy

**An engine that turns imagination into game worlds.**

> We are rethinking how we express games.
>
> **Learning a few simple concepts should let us create countless worlds.**
>
> We measure the engine’s progress by the variety of worlds we can express through new combinations of those same concepts.
>
> Every feature must be expressible as a declaration.
>
> Every declaration must be composable.
>
> Every composition must be usable as a feature in its own right.
>
> Every feature must be reusable as a library.
>
> Every library must expand what the engine can express.
>
> When a feature resists declarative expression, we stay with the problem. We revisit what the feature means and discover the concepts and composition rules we need to express it.
>
> Developers and AI should be free to focus on imagination and creativity without getting lost in implementation details.
>
> Every game we build should improve the engine. As the engine evolves, we should be able to express more complex and beautiful worlds at lower cost.

## Core Paradigms

**Functional Composition + Declarative Programming + Data-Driven Design + Data-Oriented Design + ECS + Reactive Programming + Event-Driven Architecture + Effect System + Relational Modeling + Graph-Based Execution + Rule-Based Programming + Constraint-Based Programming + Schema-Driven Development + Compiler Optimization + AI-Native Architecture**

Declarative programming and functional composition guide every design decision. We draw on other paradigms as needed.

**Object-oriented programming is optional. Composition is essential.**

[문서 목차](docs/README.md)에서 가이드, 피처, 로드맵을 주제별로 찾을 수 있습니다. [Everlight 설계 헌법](rules/constitution/README.md)은 모든 구현과 개발 절차의 기준입니다. [게임 엔진 장기 로드맵](docs/roadmap/README.md)에서 단계별 목표와 영역별 기능을 확인할 수 있습니다.

## 함수 합성으로 만드는 세계

선언에서 실행 계획을 만들고, 같은 계획을 게임 플레이와 Studio, 헤드리스 검사에 사용합니다. 아래 규칙은 발걸음마다 24% 확률로 85 ms 동안 재질음을 바꿉니다.

```ts
import { boost, chance, component, entity, event, game, P, milliseconds, when } from 'everlight-engine/composition'

const footsteps = game(
  entity('Explorer',
    component('tone', 935),
    when(event('step'), chance(P(0.24), boost('tone', 115, milliseconds(85)))),
  ),
)
```

[합성 사용 가이드](docs/guides/language/composition.ko.md) · [11개 월드의 선언](works/) · [공유 날씨 규칙](works/weather.ts) · [YAML 게임 예제](works/expedition.compose.yaml) · [게임 스키마](docs/schemas/game.schema.json)

[선언형 공개 API](docs/features/declaration-api/README.md)에서는 같은 방을 60Hz와 30Hz로 실행하고 한쪽만 멈춰 10틱을 진행합니다. [JSON 프로젝트](examples/multi-world-runtime/room.runtime.json)와 [연산·변경·조회 예제](examples/multi-world-runtime/room.requests.json)를 SDK, CLI와 MCP에서 함께 사용할 수 있습니다.

`npm --prefix examples/studio run dev`에서 **I → 합성 → 최대 변화로 이동**을 선택하세요. 같은 구도에서 조명과 구름 변화를 비교하고, 시간축에 입력을 추가하거나 규칙을 편집할 수 있습니다. `npm run -s game:inspect -- --catalog`로 도구에 공개한 기능과 입력 스키마를 조회합니다.

[시간과 게임 데이터 가이드](docs/guides/language/time-and-data.ko.md)에서 `everlight-engine/time`의 달력과 배율 시계, `everlight-engine/game-data`의 카탈로그와 관계 조회를 다룹니다. 11개 작품의 [날씨 CSV](works/data/source/fronts.csv)와 [공통 효과 JSON](works/data/source/cycles.json)을 수정한 뒤 `npm --prefix examples/studio run worlds:compose`로 다시 만듭니다. 데이터 제작에는 Go 1.26.3을 사용합니다. 완성된 월드 재생에는 Go가 필요하지 않습니다.

[절차적 재질 라이브러리](libraries/materials/README.md) · [목적별 에셋 팩](packs/README.md) · [폴더 구조](rules/folder-structure/README.md)

## 풍경과 촬영

**빛으로 시간과 날씨를 느낄 수 있는 풍경을 만듭니다.** Everlight는 광활한 월드를 직접 걷고, 마음에 드는 자리에 카메라를 세워 포토리얼한 장면으로 담는 데스크톱 그래픽스 엔진입니다.

[실행](#실행) · [레퍼런스 패스 트레이서 개발 계획](docs/roadmap/reference.ko.md) · [월드와 촬영 가이드](examples/studio/docs/GUIDE.md) · [실시간 렌더링 기록](examples/studio/docs/REALTIME.md)

## 첫 목표 장면 · Polar Relay

![푸른 눈보라 속 통신 기지. 왼쪽 건물의 작업등이 눈 덮인 통로를 밝히고 오른쪽 연결교 너머로 통신탑이 희미하게 보인다.](docs/references/polar-relay.png)

*사용자 제공 레퍼런스 원본 · 1620 × 929 · 구도와 빛을 연구하기 위한 이미지입니다. 엔진으로 제작한 화면은 아래에 따로 표시했습니다.*

카메라는 눈 쌓인 통로 위에 멈춰 있습니다. 왼쪽 문 옆의 따뜻한 작업등이 철제 계단 아래와 눈 위를 비춥니다. 바람이 불 때마다 오른쪽 연결교가 안개에 잠기고, 멀리 남은 붉은 항공등으로 탑의 높이를 짐작할 수 있습니다.

첫 작품은 앰비언트 사운드 영상처럼 **한 구도를 오래 바라볼 수 있는 겨울 기지**입니다. 가까운 난간에서 들리는 바람, 건물 안쪽의 낮은 기계음, 간헐적으로 철판을 스치는 눈발이 거리감을 만듭니다. 먼저 정지 화면 한 장에서 빛과 공간을 맞추고, 그 위에 천천히 변하는 날씨와 소리를 더합니다.

![Polar Relay 설원 장면. 작업등 아래 쌓인 눈과 발자국, 왼쪽 계단과 설비, 안개 속 두 통신탑](docs/stills/polar-relay/winter.png)

*설원 장면을 Blender Cycles에서 192 spp로 렌더했습니다. 2K 원본 재질, 체적 안개, 눈발과 빛 번짐이 포함됩니다.*

### 패스 트레이싱은 어디에 쓰이나요?

| 화면 | 빛을 계산하는 방법 |
| --- | --- |
| [눈길 걷기](docs/stills/polar-relay/walk.png) | WebGL 2로 표면을 그리고 근처 작업등과 하늘빛을 실시간으로 근사합니다. 패스 트레이싱 결과나 베이크한 간접광은 사용하지 않습니다. |
| [Everlight CPU](docs/stills/polar-relay/winter-path.png) | 고정 카메라에서 눈과 설비를 지나는 광선을 픽셀당 64회 추적합니다. 직접광과 [두 번 이상 반사된 간접광](docs/stills/polar-relay/winter-indirect.png)을 나눠 검증합니다. |
| [Blender Cycles](docs/stills/polar-relay/winter.png) | 같은 기지의 금속 반사와 안개 속 빛 산란을 별도로 렌더해 비교합니다. |

작업등 옆 외벽에서 측정한 선형 휘도의 **30.5%**가 간접광입니다. 계단 아래는 17.1%, 전경의 눈은 5.3%입니다. [측정 위치와 계산 방법](docs/guides/studies/worlds/polar-relay-winter.ko.md)을 공개했습니다.

[구도 검증용 장면](docs/guides/studies/worlds/polar-relay.ko.md)은 고유 메시 8개로 원본의 54개 위치를 검사합니다. [설원 장면](docs/guides/studies/worlds/polar-relay-winter.ko.md)은 골조를 유지하면서 계단·배관·전기함 등 설비 25종을 265곳에 배치했습니다. 원래 카메라에서 WebGL에 제출하는 삼각형은 원본 모드 920,291개, 자동 모드 213,309개입니다.

## 같은 장면을 세 가지 방식으로

| 경로 | 용도 | 현재 상태 |
| --- | --- | --- |
| **Reference** | 카메라와 시간을 고정하고 광선 경로를 누적해 재질과 조명을 검증 | [통로 실험](docs/guides/studies/worlds/reference.ko.md)과 [Polar Relay](docs/guides/studies/worlds/polar-relay.ko.md)를 CPU로 촬영 가능 |
| **Realtime** | Studio에서 월드를 편집하고 Player로 걷거나 촬영 | WebGPU와 WebGL 2 기반으로 실행 가능 |
| **Cinematic** | 기준 화면에 가까운 빛을 유지하며 안정적인 영상과 공간음을 출력 | 향후 개발. 현재는 기존 실시간 경로로 시퀀스 촬영 가능 |

월드, 카메라, 시각, 광원과 재질의 의미를 세 경로가 공유하는 것이 목표입니다. Reference에서 작업등을 끈 뒤 눈 위에 남는 빛을 측정하면, 실시간 간접광이 같은 조건에서 얼마나 밝거나 어두운지 판단할 수 있습니다. [첫 구현과 합격 기준](docs/roadmap/reference.ko.md#첫-마일스톤)을 정리했습니다.

## 작업등 하나로 검증한 간접광

| 직접광만 | 다중 반사 |
| --- | --- |
| ![직접광만 켜 선반 아래가 검게 보이는 통로](docs/stills/reference/direct.png) | ![반사광으로 선반 아래가 밝아진 통로](docs/stills/reference/path.png) |

*Everlight Reference · 320 × 180 · 픽셀당 1,024표본 × 8개 시드의 선형 평균 · 동일 노출*

작업등을 가린 선반 아래에 주목하세요. 전체 경로를 추적하면 벽이 밝아집니다. 64표본 대조 실험에서 바닥만 검게 바꾸자 그 부분의 평균 휘도가 **98.8%** 줄었습니다. [간접 반사 횟수별 비교와 Cycles 검증](docs/guides/studies/worlds/reference.ko.md)에 장면 구성과 측정 방법을 기록했습니다.

## 실시간으로 탐색할 수 있는 장면

![현재 실시간 렌더러로 촬영한 롬스달렌의 여울과 암석](docs/stills/cinematic-run.jpg)

*Romsdalen · 기존 실시간 렌더링 결과 · [월드 JSON](examples/studio/worlds/08-romsdalen.json) · [촬영 조건](examples/studio/docs/GUIDE.md#다섯-기능을-함께-켠-롬스달렌)*

지금은 실제 표고 기반 지형, 스캔 암석, 식생, 강물, 대기와 시간에 따른 카메라 경로를 다룰 수 있습니다. 롬스달렌은 앞으로 젖은 바위와 물의 반사·굴절, 대규모 지형을 검증할 두 번째 장면입니다. Polar Relay는 현재 독립 Reference 장면입니다. Studio와 Player의 월드 형식은 R5에서 연결합니다.

### 압력에 반응하는 눈·진흙·모래

![같은 하중을 받은 눈과 진흙과 모래의 뒤꿈치 깊이를 비교한 WebGPU 화면](docs/stills/terrain-deformation.jpg)

[`@everlight/terrain-deformation`](packages/terrain-deformation/README.md)은 접촉 면적, 힘과 지속 시간으로 지면이 얼마나 내려앉고 가장자리가 얼마나 솟을지 계산합니다. [Meridian](docs/guides/studies/worlds/meridian.ko.md#모래와-소리)에서는 이 높이를 보행과 WebGPU 렌더링에 함께 씁니다.

Node.js 24에서 `npm ci`를 마친 뒤 `npm --prefix examples/studio run demo:deformation`을 실행하세요. WebGPU가 켜진 Chrome으로 `artifacts/terrain-deformation.html`을 열면 세 지면에 같은 힘을 가할 수 있습니다. 타이어를 선택해 드래그하고 **높이**에서 궤적의 등고선을 확인하거나 **+10초**로 복원 속도를 비교하세요.

[도구 TSV](works/data/source/brushes.tsv)에서 넓이와 접촉 시간을, [입력 YAML](works/data/source/strokes.yaml)에서 눌러 볼 지점을 바꿀 수 있습니다. `npm run data:build` 후 데모를 다시 만들면 [접촉 규칙](works/contacts.ts)이 새 값을 사용합니다. `npm run -s game:inspect -- works/deformation.compose.yaml --replay=works/deformation.replay.json --trace`로 힘과 지속 시간의 계산 과정을 확인할 수 있습니다.

- `npm run package:deformation`은 다른 프로젝트에서 설치할 수 있는 `.tgz`를 `artifacts/`에 만듭니다.
- `npm run test:deformation`은 계산식과 패키지의 오프라인 설치, 예제 실행, 타입 선언을 검사합니다.
- Chrome에서 `npm run test:deformation:gpu`는 CPU와 GPU 표본을 대조합니다. `npm --prefix examples/studio run test:deformation:demo`와 `npm --prefix examples/studio run test:deformation:meridian`은 각각 비교 화면과 실제 보행을 검사합니다.
- `npm run bench:deformation`은 격자 해상도별로 한 걸음과 바퀴 네 개의 접촉 처리 시간을 측정합니다. 이 측정에는 GPU 렌더링이 포함되지 않습니다.

## 실행

Node.js 24와 npm을 준비하고 저장소 루트에서 실행하세요. Reference는 그래픽 디스플레이나 GPU 없이 실행할 수 있습니다.

```sh
npm ci
npm run test:reference
npm run reference -- --scene=walkway --mode=direct
npm run reference -- --scene=walkway --mode=path
```

렌더가 끝나면 터미널에 출력 경로가 표시됩니다. `preview.png`로 구도를 보고, `radiance.pfm`으로 선형 광량을 측정하세요.

### Polar Relay 비교 화면

```sh
npm --prefix examples/studio run reference:polar
npm --prefix examples/studio run reference:polar:winter -- --spp=64 --jobs=5
npm --prefix examples/studio run reference:polar -- --compare-only
```

첫 명령으로 `artifacts/reference/polar-relay/index.html`을 만들면 바로 **눈길 걷기**를 열 수 있습니다. WASD나 방향키로 걷고 드래그로 시선을 돌립니다. 두 번째 명령은 설원 장면의 빛을 CPU로 추적합니다. 마지막 명령으로 화면을 갱신한 후 **간접광 비교**에서 영역별 기여도를 확인하세요. [Blender 재현과 검사 명령](docs/guides/studies/worlds/polar-relay-winter.ko.md)도 정리했습니다.

### Studio와 Player

Studio와 Player는 그래픽 디스플레이와 WebGPU 또는 WebGL 2가 필요합니다.

```sh
npm --prefix examples/studio run build
npm --prefix examples/studio run play:romsdalen -- --bookmark=stones --paused --gate
```

Player에서 **WASD**로 걷고 왼쪽 드래그로 둘러봅니다. **B**로 북마크를 옮기고 **Space**로 경로를 재생합니다. 같은 월드를 Studio에서 편집하려면 창을 닫은 뒤 다음 명령을 실행하세요.

```sh
npm run dev -- --world=08-romsdalen.json --bookmark=stones --gate
```

- [첫 촬영](examples/studio/docs/GUIDE.md#첫-촬영)과 [전체 실행 옵션](examples/studio/docs/GUIDE.md#실행)에서 PNG 저장, 독립 실행 파일, GPU 없는 Linux 환경을 안내합니다.
- [월드 제작](docs/guides/world/worlds.ko.md)과 [독립 코어](docs/guides/architecture/core.ko.md)에서 JSON과 TypeScript 사용법을 다룹니다. 단위 검사는 `npm test`, 타입 검사와 코어 빌드는 `npm run build`입니다. Studio와 기존 렌더러는 `npm --prefix examples/studio test`로 따로 검사합니다.
- [렌더링 구조](docs/guides/architecture/architecture.ko.md) · [기능별 수용 기준과 연구 자료](examples/studio/docs/REALTIME.md) · [기존 실험 기록](docs/records/terrain-verification.ko.md) · [의존성과 자산 고지](docs/guides/architecture/dependencies.ko.md)

### 이전 버전에서 옮기기

Astra Engine에서 Everlight Engine으로 이름을 변경했습니다. 저장소 경로는 `ev3rlit/horizon`을 유지합니다. 기존 월드 JSON은 그대로 사용합니다. 로컬 패키지를 다시 빌드한 뒤 import를 `everlight-engine/core`로 바꾸세요. 외부 실행 스크립트는 `EVERLIGHT_EXECUTABLE`과 [새 산출물 이름](examples/studio/docs/GUIDE.md#실행)을 사용합니다. [최초 명세](examples/studio/docs/Astra-Engine-Kickoff.ko.md)와 과거 배포·측정 자료에는 당시 이름이 남아 있습니다.
