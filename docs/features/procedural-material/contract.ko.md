# 선언형 절차적 머티리얼 · 02 Max 통합 설계

2026-12-27 · **설계 기준** · [03 Ultra 구현과 검증](progress.ko.md) · [01 분석](analysis.ko.md) · [MapSynth 실험](mapsynth.ko.md) · [제안서 원문](proposal.ko.md) · [설계 검산](development.ko.md#evidence)

**콘크리트 한 장의 박리를 고치면 색·높이·거칠기·광원 아래의 반응이 함께 달라져야 한다.** 제작자는 박리를 만든 함수를 열어 한 벽만 고치거나, 같은 함수를 녹슨 금속의 도막에 다시 쓸 수 있어야 한다. 그때 바뀌지 않은 골재의 위치, 변경된 채널, 다시 구운 영역과 실제 비용을 같은 호출에서 확인한다.

> **[03 Ultra 통합 구현 요청](prompt.ko.md#implementation)**
>
> 기존 콘크리트의 원본 호출부터 양쪽 그래픽 API의 비교 렌더링·계측·후보 교체까지 먼저 연결한다. 같은 작업에서 [P0~P4](development.ko.md#plan)의 나머지 구현과 회귀 시험을 끝까지 진행한다. 04는 통합 후의 성능·품질 개선, 05는 독립 검증이다.

| 구현할 때 찾을 규격 | 결정한 내용 |
| --- | --- |
| [함수 합성과 제작](composition.ko.md) | 호출 문서 한 벌, 이름으로 참조하는 중간값, 확장·진단·재편집, 배치·면 선택과 정적 배포 |
| [표면과 연산](surface.ko.md) | 미장 벽의 생성 규칙, 필드와 PBR 채널, 이웃·전역 연산, 물리 상태와 광학 |
| [컴파일과 실행](execution.ko.md) | 표면을 굽는 위치, 직접·베이크·혼합 경로, 자료 배치, 무효화·게시·회수 |
| [참조와 품질](quality.ko.md) | 색 보정 대조군, 생성 규칙 탐색, EMSS 계산과 반례, 10종과 미사용 스캔, 사람 평가 |
| [개발 계획과 인수 시험](development.ko.md) | 선행 조건, 변경할 위치, 반례별 기대값, 03~05 완료 조건과 재개 기준 |

## 1. 제작자가 저장하는 것

[검산용 원본](verification/wall.source.json)에서 방은 `room@1`, 재질은 `finish@1` 한 호출이다. 이 이름들은 [검산 코드](verification/contract.test.mts)에서 등록했다. 재질 안에서 `cast@1` 두 개가 만든 표면을 이름으로 받아 보정하고, 덮고, 적신다. 아래는 같은 뜻을 기존 공개 함수로 쓴 것이다. 검산에서는 두 작성법이 만든 `Material` 전체를 대조한다.

```ts
const base = concrete({ seed: 7 })
const top = concrete({ seed: 27 })
const paint = surface.with(base, {
  color: color.scale(surface.color(base), 0.9),
  roughness: field.curve(surface.roughness(base), [[0, 0], [0.88, 0.78431], [1, 1]]),
})
const skin = surface.layers(paint,
  layer(top, field.smooth(surface.relief(surface.below()), 0.45, 0.15)))
const rain = surface.wet(skin, field.input('weather.rain'))
const material = defineMaterial('concrete', rain)
```

`skin`을 그대로 내보내도 되고 다른 마감의 입력으로 넘겨도 된다. `defineMaterial`은 표시할 때 마지막에 한 번만 호출한다. 생성된 모듈에서 함수를 복원할 필요가 없다. 위 예는 01의 **동일성 대조군 W**다. 실제 스캔을 겨냥한 [후보 C](surface.ko.md#wall)는 미장층이 남은 곳과 벗겨진 곳을 명시한다.

```text
TS · JSON/YAML · 그래프 · 인스펙터 · CLI · AI
                ↓ 같은 호출에 대한 편집
rendering.source v1 → composition.library → 이름과 타입이 있는 입력·결과
                │                            ↓ 기존 생성자를 한 번씩 호출
     원본 경로와 영향 관계 ←────────────── Point · Field · Surface
                │                            ├─ 직접 → defineMaterial
                │                            ├─ 굽기 → Matter → 맵과 복원 함수
                │                            └─ 혼합 → 복원한 Surface에 동적 층 합성
                │                                        ↓
        선택·차이·비용 ←────────── 렌더 문서 → 기존 계획·장치 → 화면·판독
                ↑                                        ↓
     평가 행과 후보 변경안 ←── 고정 참조와 비교 ─────── 정적 배포 검사
```

원본·전개 결과·실행 계획·장치 자원은 각각 수명이 다르다. 원본에는 함수 이름과 판, 입력, 참조, 출력만 둔다. 전개 결과의 출처는 제작 세션이, 텍스처와 패스는 실행 세션이 소유한다. 참조 스캔은 평가기에만 연다. 월드 없이도 같은 함수로 표본을 계산하고 굽고 비교할 수 있다.

## 2. 01의 쟁점에 대한 선택

| 쟁점 | 선택과 근거 | 채택하지 않은 방법과 판별 사례 |
| --- | --- | --- |
| 편집 원본 | 기존 호출의 옵션 안에서 합성한 함수의 몸체도 `{version:1,compose}`로 표현한다. 등록 함수의 간단한 호출과 펼친 호출을 모두 허용한다. | 옵션만 공개하면 내부 기공을 교체할 수 없다. [표면 트리 JSON](analysis-material.ko.md)은 W에서 1,144,820 B이고 왕복 후 층 계산문이 1→2개였다. 노드 참조표는 계산 공유를 복원해도 원래 인수명을 복원하지 못한다. |
| 실행 표현 | 기존 재질 노드의 생성 지점에 연산 의미와 참조를 연결하고 같은 순회에서 CPU 표본·셰이더·채널 출력을 결정한다. | 모든 연산을 일반 Operation이나 공간 필드로 치환하면 [나눗셈·필터 폭·경사 분산](analysis-composition.ko.md)의 뜻이 달라진다. WGSL 문자열을 해석해 의미를 추측하지 않는다. |
| 굽는 지점 | 재질 내부의 **공간적으로 고정된 값**을 `matter_finish` 전에 저장한다. 표본 폭에 맞춰 소실 분산을 보존하고 최종 조명은 한 번 계산한다. | 완성된 표시색이나 법선만 저장하면 변위 영점과 고유 거칠기를 잃는다. 날씨까지 `once`로 구우면 [바뀐 수분이 반영되지 않는다](analysis-execution.ko.md). |
| 입력과 변경 | 제작은 원본 판, 환경은 확정 입력, 표시·선택은 게시 판을 고정한다. 직계 변경 여부를 증명한 영역만 부분 전송한다. | 계보와 버전 숫자가 같은 두 편집 결과의 덮어쓰기가 누락됐다. 후보마다 모든 자원을 복제하면 안전하나 공유 가능한 정적 영역까지 다시 만든다. |
| 분할과 장치 | 이웃 폭을 역산해 타일을 굽고, 전역·반복 연산은 별도 의존성으로 둔다. 장치별로 기존 구현 후보와 자원 제한을 검사한다. | 모든 연산을 한 셰이더에 넣으면 연결 성분, 이전 상태, 출력 한도를 처리할 수 없다. 두 API에서 같은 의미의 결과를 요구한다. |
| 모델링과 배포 | [Graphics v2 × Modeling v4 연결표](../graphics/v2/contract.ko.md)의 `finish`가 버전이 있는 재질을 찾는다. | [선택된 두 면의 역할이 달라도](analysis-authoring.ko.md) 표시 소재는 하나일 수 있다. 표시 삼각형 번호로 편집 대상을 정하면 다른 배치까지 바뀐다. |
| 품질 판정 | 참조–A–B–C를 같은 조건에서 비교한다. 생성 원인의 변화와 색 보정 효과를 구분하고 방향 오류를 먼저 검사한다. | [MapSynth 재집계](analysis-composition.ko.md#mapsynth-결과를-기존-질의로-검산)에서 평균색 거리가 82.43465에서 5.99175로 줄어도 기울기 거리는 6.4884 dB였다. 색상이나 단일 dB 값으로 종합 유사도를 판정할 수 없다. |

## 3. 제품 경계

| 소유자 | 재사용할 구현 | 03에서 추가할 책임 |
| --- | --- | --- |
| 공통 엔진 | [합성 등록부](../../../packages/engine/src/composition/library.ts), [Operation](../../../packages/engine/src/operation/index.ts), [Context](../../../packages/engine/src/context/index.ts), [Execution](../../../packages/engine/src/execution/index.ts) | 공통 타입·단위·값·후보 행·확정 시점을 그대로 사용한다. 재질명, GPU 자원, 점수식을 공통 코어에 넣지 않는다. |
| `@everlight/rendering/material`, `features` | [재질 생성자](../../../packages/rendering/src/features/material/index.ts), [공간 필드](../../../packages/rendering/src/features/field/index.ts), [원본과 컴파일](../../../packages/rendering/src/ir/source.ts) | 합성 호출의 포트와 출처, 기존 노드의 의미 기록, 표본·굽기·복원, 범용 이웃 연산과 실행 후보를 제공한다. |
| 렌더 호스트와 통합 | [입력 연결](../../../packages/rendering/src/integration/binding.ts), [그래프의 갱신](../../../packages/rendering/src/compile/schedule.ts), [장치 관측](../../../packages/rendering/src/host/inspect.ts) | 동일 입력 판의 채널 집합과 가상 페이지를 게시하고 실패·폐기·회수 및 비용을 기록한다. |
| 제작 도구 | [CLI](../../../packages/cli/src/main.ts), [에디터](../../../packages/editor/README.md), 렌더 원본 편집기 | 같은 조회·변경·검증을 호출한다. 화면 배치와 선택은 작품의 재질 선언과 분리한다. |
| 작품과 평가 | [기존 예제](../../../libraries/materials/concrete.ts), [비교 근거](verification/replay.ko.md) | 완성 재질과 변형은 [재질 라이브러리](../../../libraries/materials/README.md)에, 장면과 비교용 참조 목록은 `examples/rendering/materials/`에 둔다. 범용 비교·탐색 도구는 제작 환경에서만 읽는다. MapSynth는 독립 대조 자료로 유지한다. |

새 최상위 패키지, 별도 그래프 편집 파일, 월드 전용 재질 실행기, Rust 의존성을 만들지 않는다. 이 설계에서 고른 이름·저장 규격·성능 한도와 점수선은 **후속 구현을 위한 설계값**이다. [현재 동작과 검증 경계](analysis.ko.md#checks), [실측과 목표의 구분](development.ko.md#evidence)을 유지한다.
