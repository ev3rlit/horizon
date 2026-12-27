# Everlight 결정 이력

사용자가 이미 설명하거나 결정한 내용을 모은 문서입니다. **작업 전에 읽고, 여기에 있는 결정은 다시 묻지 않습니다.** 새 결정이 나오면 해당 항목을 고치고 날짜를 남깁니다. 결정이 바뀌면 이전 내용과 바뀐 이유도 함께 적습니다.

- **결정**은 사용자가 직접 말한 내용이며 그대로 따릅니다.
- **제안**은 AI가 분석하면서 낸 의견입니다. 사용자가 확정하지 않았으므로 근거로만 씁니다.

[설계 헌법](../../rules/constitution/README.md) · [개발 기록](README.md)

## 한눈에 보는 결정

| 주제 | 결정 | 날짜 |
| --- | --- | --- |
| [선언형 절차적 모델링](#선언형-절차적-모델링) | [기존 P0~P4](../features/procedural-modeling/prompt.ko.md)는 05 교차 검증을 남겼다. 자동차 v3는 [통합 설계](../features/procedural-modeling/architecture-v3.ko.md)에 따라 [03 Ultra 한 번](../features/procedural-modeling/prompt-v3.ko.md#03-ultra-통합-구현)으로 V0~V4를 구현하고 04 측정·개선과 05 독립 검증을 진행한다. | 2026-12-27 |
| 지속 평가 벤치마크 | 제안서 원문을 보존하고 기존 평가 도구를 최대한 활용해 설계안과 단계별 개발 계획을 작성한다. | 2026-12-26 |
| 렌더링 제안서 | 새 렌더링의 큰 그림이다. 엔진의 핵심이 될 수 있다. | 2026-12-25 |
| 렌더링 개발 범위 | 제안서의 P0부터 P4까지 끝까지 구현한다. 모호한 부분은 묻지 않고 언리얼, 유니티, 후디니, 엔비디아처럼 잘 알려진 방식을 찾아 따른다. | 2026-12-25 |
| 렌더링 개발 재개 | 기존 중단 범위에서 Execution E0~E4와 함께 렌더링 v2 0~D만 재개한다. | 2026-12-26 |
| 실행의 독립성과 합성 | 헌법에 세 원칙을 추가한다. Execution과 렌더링 v2에 각각 구현 제안을 작성한다. | 2026-12-26 |
| [Execution v2와 렌더링 v3](#execution-v2와-렌더링-v3) | 완료한 작업을 먼저 `main`에 반영한다. 개발 중인 기능이 모두 합쳐진 뒤 별도 제목 없이 3D 기술 데모를 구현한다. | 2026-12-26 |
| 완성된 재질과 결과물 | 엔진은 후디니처럼 만드는 수단을 제공한다. 완성된 재질은 `examples/`에 둔다. | 2026-12-25 |
| 기존 실시간 렌더러와 `REALTIME.md` | 엔진의 정체성을 정하기 전에 만든 렌더링 기술 데모다. | 2026-12-25 |
| Studio | 예전 작업을 보관하는 레거시다. | 2026-12-25 |
| Studio 프로젝트 | 새 렌더링이 어느 정도 완성되면 하나씩 `examples/`로 옮긴다. | 2026-12-25 |
| Studio 호환성 | 하위 호환과 동작 호환을 모두 무시해도 된다. | 2026-12-25 |
| 렌더링 백엔드 | WebGPU와 WebGL 2를 모두 지원한다. 나중에 다른 렌더링도 지원한다. | 2026-12-25 |
| 폴더 구조 | 엔진을 이루는 코드는 `packages/`, 엔진으로 만든 작품은 `examples/`에 둔다. `src/`는 최종적으로 없앤다. | 2026-12-25 |
| Studio 폴더 | 데모 전체를 `examples/studio/`로 먼저 옮겨 보관한다. | 2026-12-25 |
| 엔진 사용법 조회 | CLI에서 메서드, 타입과 가이드까지 조회한다. 캐시와 에디터 연동은 넣지 않는다. | 2026-12-25 |
| 연산과 실행 계획 | 선언·계획·실행을 나누고 `rows`를 범용 `collection`으로 발전시킨다. 문서를 그대로 옮기기보다 기존 엔진의 단순성을 우선한다. | 2026-12-26 |
| [작업 방식](#작업-방식) | 저장소 공통 작업 규칙은 `rules/` 아래에 주제별 폴더로 관리한다. | 2026-12-26 |
| [Git 작업](../../rules/git/README.md) | `main`에서 커밋한다. 요청 없이 브랜치를 만들거나 바꾸지 않는다. | 2026-12-25 |
| [개발 모드 선택](../../rules/development-mode/README.md) | 피처 전체를 설계한 뒤 한 번의 Ultra 요청으로 모든 페이즈를 구현한다. 통합 후 Persistent 개선과 Ultra 최종 검증을 진행한다. | 2026-12-26 |

## 선언형 절차적 모델링

**설계 요청(2026-12-26).** [제안서 원문](../features/procedural-modeling/proposal.ko.md)을 보존한다. [01 Ultra 분석](../features/procedural-modeling/analysis.ko.md)을 반영해 기존 엔진의 기능을 최대한 활용하는 방향으로 모델링 핵심 아키텍처를 결정하고 [02 Max 제안서 v2](../features/procedural-modeling/proposal-v2.ko.md)를 작성한다.

**v2의 설계 선택.** 전개한 장면에는 원래 인수 이름이 사라지고 표시용 삼각형만으로는 면의 연결 관계를 복원할 수 없다. 생성 호출을 별도 원본으로 보존하고 기존 모델·연산·실행·렌더링 경로에 연결한다. 편집용 형상에서는 요소와 출처를 함께 전달한다. [장갑판 사례와 검증 결과](../features/procedural-modeling/verification-v2.ko.md)를 남긴다. 구체적인 형식과 API는 이번 설계안에 속한다.

**개발 계획 요청(2026-12-26).** 제안서 v2를 바탕으로 [P0~P4 단계별 개발 계획](../features/procedural-modeling/development.ko.md)과 [모드별 개발 프롬프트](../features/procedural-modeling/prompt.ko.md)를 작성한다. 장갑판 조회와 편집을 첫 구현 회차에 연결하는 순서와 단계별 실험 규모는 개발 계획에서 제안한 값이다.

**첫 구현 요청(2026-12-26).** 별도 워크트리에서 03 Ultra로 P0과 P1을 구현하고 작업 단위별로 커밋한다.

**기준 측정 요청(2026-12-26).** 기존 모델링 워크트리에서 04 Persistent로 [P0-04 실기 측정](../features/procedural-modeling/prompt.ko.md#p0-04-persistent)과 [P1-04 오프라인 대조](../features/procedural-modeling/prompt.ko.md#p1-04-persistent)를 차례로 진행하고 작업 단위별로 커밋한다.

**교차 검증 요청(2026-12-26).** 같은 워크트리에서 [P0-05](../features/procedural-modeling/prompt.ko.md#p0-05-ultra)와 [P1-05](../features/procedural-modeling/prompt.ko.md#p1-05-ultra)를 차례로 진행하고, 작업물의 실제 스크린샷을 채팅에 표시한다.

**P2 분석 요청(2026-12-26).** 기존 모델링 워크트리에서 [P2-01 Ultra](../features/procedural-modeling/prompt.ko.md#p2-01-ultra)를 진행한다. 기존 엔진의 기능을 최대한 활용할 수 있도록 [재사용 경로와 반례](../features/procedural-modeling/p2-analysis.ko.md)를 분석하고 작업 단위마다 커밋한다.

**이전 순서(2026-12-26, 12월 27일 대체).** 각 기능마다 01~05를 반복하던 계획을 [P2-01 이후 8회차](../features/procedural-modeling/development.ko.md#기존-근거)로 묶는다. 이미 검증한 기반을 재사용하고 모드 전환을 줄이기 위해 Max는 P2와 공통 계약, P4 고급 형상을 결정할 때 사용한다. Ultra는 P2 구현과 P3 기반, P3 구현과 P4 사전 분석, P4 구현과 통합, 최종 교차 검증을 맡는다. Persistent는 P2 실기와 전체 성능·품질 검증을 맡는다. 기존 모델링 워크트리에서 계획과 프롬프트를 수정하고 작업 단위마다 커밋한다.

**1회차 설계 요청(2026-12-26).** 기존 모델링 워크트리에서 [1회차 Max](../features/procedural-modeling/prompt.ko.md#1회차-max)로 기존 엔진의 기능을 최대한 활용해 P2 핵심 설계와 P3·P4 공통 계약을 결정하고 작업 단위마다 커밋한다. 구체적인 [원본·배치·게시 규칙과 시험별 기대값](../features/procedural-modeling/development.ko.md#1회차-결정)은 이번 설계에서 선택했다. 이때 P4 고유의 형상·변형 방식은 후속 설계로 남겼다.

**2회차 구현 요청(2026-12-26).** [2회차 Ultra](../features/procedural-modeling/progress.ko.md#2회차-ultra)는 기존 모델링 워크트리에서 엔진의 기존 기능을 최대한 활용해 P2와 P3 비교 기반을 구현하고 작업 단위마다 커밋한다. [B03 재생 자료](../features/procedural-modeling/p2-replay.ko.md)는 3회차 실기 검증에, [전체 계산 비교기](../features/procedural-modeling/p3-replay.ko.md)는 4회차 부분 계산과 도구 통합에 사용한다.

**3회차 실기 요청(2026-12-26).** 기존 모델링 워크트리에서 [3회차 Persistent](../features/procedural-modeling/prompt.ko.md#3회차-persistent)로 P2의 실기 검증과 최적화를 진행하고 작업 단위마다 커밋한다. 중간에도 작업 이미지를 채팅에 공유하고 마지막에 실기 화면을 보여 준다.

**진행 방식 변경(2026-12-27).** 반복 분석과 모드 전환으로 구현이 지연돼 남은 기술 결정을 [통합 아키텍처](../features/procedural-modeling/architecture.ko.md)에 함께 문서화한다. 기존 1~3회차의 구현·검증·사용량은 보존한다. [03 Ultra 한 번](../features/procedural-modeling/prompt.ko.md#03-ultra-통합-구현)으로 P2 독립 검산부터 P3·P4 구현과 통합까지 잇고 [04 Persistent](../features/procedural-modeling/prompt.ko.md#04-persistent-측정과-개선)에서 측정과 개선을 진행한다. [개발 모드 규칙](../../rules/development-mode/README.md)에 따라 05 Ultra로 피처 전체를 교차 검증한다.

**통합 구현과 장치 사용(2026-12-27).** 사용자가 기존 모델링 워크트리에서 P4까지 작업 단위로 커밋하고 중간 결과를 화면으로 확인하도록 요청했다. 그래픽 작업과 잠금이 겹쳐 중단한 뒤 사용자 지시에 따라 기존 소유자의 정상 반납과 단독 실행 가능 여부를 확인하고 재개했다. [03 결과와 검증 자료](../features/procedural-modeling/progress.ko.md#03-ultra-통합-구현)를 유지하며 04에 할당한 실기·CPU 성능 측정은 별도로 진행한다.

**통합 측정과 인계(2026-12-27).** [04 기록](../features/procedural-modeling/progress.ko.md#04-persistent-통합-측정)의 변경 전 기준에서 불필요한 생성·쓰기 여섯 지표가 모두 0이어서 구현과 기본 경로를 유지했다. 빌드 `4f1d6415`에서 P3 실기 8회와 P4 CPU 6회를 마쳤다. 05에서는 [저장한 장부](../features/procedural-modeling/p34-replay.ko.md#04-원자료-검산)로 비용과 오차를 독립 판정하고 별도 기능 확인은 측정 횟수와 구분한다.

**모델링 예제 평가(2026-12-27).** 사용자가 다양한 모델을 먼저 나열하고 직접 만들어 평가하도록 요청했다. [여섯 가지 모델링 실험](../features/procedural-modeling/gallery.ko.md)에서 매개변수 편집, 조립 관계, 형상 재사용과 정적 배포 결과를 비교했다. 04의 비용 측정 자료와 05의 교차 검증 기준은 유지했다.

**모델링 예제 확장(2026-12-27).** 사용자가 자동차, 로봇, 건축물 내부, 나무와 동물을 기존 엔진으로 만들어 평가하도록 요청했다. [두 번째 갤러리](../features/procedural-modeling/gallery-02.ko.md)는 첫 갤러리의 주전자와 원본·배포 절차를 재사용하고, 고정 배치에서의 조각과 새 배치 추가를 나누어 평가한다.

**모델링 시스템 v3 제안 요청(2026-12-27).** 사용자는 두 번째 갤러리의 전반적인 결과가 프로덕션 품질에 미치지 못한다고 평가했다. AAA급 자동차 모델링을 목표로 기존 모델링 워크트리에서 01 Ultra로 [기존 엔진을 분석](../features/procedural-modeling/analysis-v3.ko.md)하고 기존 기능을 최대한 활용하는 [v3 기술 제안서](../features/procedural-modeling/proposal-v3.ko.md)를 작성해 작업 단위별로 커밋한다. 제안한 차종·곡면 표현·검사 수치와 배포 범위는 통합 설계에서 검토할 후보로 남긴다.

**모델링 v3 통합 설계(2026-12-27).** 01 제안의 다음 단계로 [제작 기준](../features/procedural-modeling/reference-v3.ko.md), [원본·곡면·편집](../features/procedural-modeling/architecture-v3.ko.md), [조립·재질·배포](../features/procedural-modeling/appearance-v3.ko.md)를 정리했다. 기존 모델 원본 v1을 유지하고 공유 패치망과 가중 변위만 새 표준 정의로 선택한다. 차량과 미술 자료는 예제에 둔다. 차체 치수와 시안·허용 오차·장치·실험 상한은 이번 설계에서 정한 검증 기준이다. [개발 계획](../features/procedural-modeling/development-v3.ko.md)과 [모드별 프롬프트](../features/procedural-modeling/prompt-v3.ko.md)는 피처 전체에 적용한다. 기존 P0~P4의 측정 사용량과 판정은 유지한다.

**설계 선택.** [P4 추출 방식과 자원 한도](../features/procedural-modeling/p4-volume.ko.md), [조각·변형의 세부 입력](../features/procedural-modeling/p4-deform.ko.md), [04의 변경안 한도와 채택 기준](../features/procedural-modeling/development.ko.md#04a-기준과-04b-개선)은 다음 구현과 검증에 사용할 기술 설계에서 정한 값이다.

**모델링 v3 구현 요청(2026-12-27).** 사용자가 통합 설계에 이어 구현 진행을 요청했다. 기존 모델링 워크트리에서 작업 단위별로 커밋하고 [03의 구현 결과와 미달 항목](../features/procedural-modeling/implementation-v3.ko.md)을 함께 보존한다. 실기 잠금 충돌 이후에는 다른 작업의 정상 반납과 단독 실행 가능 여부를 확인하고 재개한다. 화면 품질과 04 측정 승인은 별도로 남아 있다.

**모델링 v3 실기 재개와 검수 기준(2026-12-27).** 사용자는 GPU 잠금 반납과 단독 실행 가능 여부를 확인한 뒤 03 Ultra에서 도면 윤곽과 곡면을 개선하고 실기 검증까지 진행하도록 요청했다. 윤곽·곡면의 연결·접촉은 형상과 법선에서 확인한다. 반사·투과·미세한 질감은 재질과 셰이더 항목으로 분리한다. 원인이 겹치면 같은 카메라에서 형상과 광학 조건을 나누어 확인하고 미확정 항목은 [실기 검증 기록](../features/procedural-modeling/rally-verification-v3.ko.md)에 남긴다.

## 지속 평가 벤치마크

**결정(2026-12-26).** 엔진을 지속적으로 평가하기 위해 [벤치마크 제안서 원문](../features/benchmark/proposal.ko.md)을 보존하고 기존 평가 도구를 최대한 활용한 [설계안](../features/benchmark/design.ko.md)과 [단계별 개발 계획](../features/benchmark/development.ko.md)을 작성한다.

**개발 프롬프트(2026-12-26).** 변경된 [개발 모드 선택 기준](../../rules/development-mode/README.md)을 적용해 [벤치마크 개발 프롬프트](../features/benchmark/prompt.ko.md)를 단계별로 나눈다.

**제안.** [Spellimals의 규칙 변경](../features/benchmark/spellimals.ko.md)을 첫 실험으로 삼는다. 과제, 지표의 판정 방식, 비용 한도와 시행 주기는 검토 대상이다.

## 폴더 구조

**결정.** 엔진을 이루는 제품 코드는 `packages/`에, 엔진으로 만든 작품은 `examples/`에 둔다. `src/`는 아래 순서로 비운 뒤 없앤다. 패키지끼리는 최종적으로 상대 경로 대신 패키지 이름으로 가져다 쓴다.

```text
packages/        엔진을 이루는 제품 코드
├─ engine/       ← src/engine
├─ rendering/    새 렌더링
├─ scene/        선언한 장면의 WebGL 렌더러
├─ game-ui/      ← src/game-ui
├─ reference/    ← src/reference
└─ cli/  editor/  compose/  capability/  terrain-deformation/
examples/        엔진으로 만든 작품
├─ foxglove/ …
└─ studio/       레거시 보관소
```

| 순서 | 할 일 | 상태 |
| --- | --- | --- |
| 1 | 에디터, CLI, Foxglove가 Studio에서 빌려 쓰던 코드를 분리한다. | 완료 |
| 2 | Studio, Player, Walk, Meridian, Polar Relay, 지형 변형 실험실과 월드·에셋을 `examples/studio/`로 옮긴다. | 완료 |
| 3 | 데모 전용 스크립트와 테스트, `package.json` 명령을 나눈다. | 완료 |
| 4 | `REALTIME.md`, `GUIDE.md`, 최초 명세는 `examples/studio/docs/`로, `TODO.md`는 `docs/roadmap/`으로 옮기고 링크를 고친다. | 완료 |
| 5 | `src/engine`과 남은 폴더를 `packages/`로 옮긴다. | 완료 |

기존 렌더러 `src/three`와 월드 생성 워커 `src/host/worker.ts`는 에디터의 3D 화면이 새 렌더러를 쓸 때까지 남긴다.

1단계에서는 에디터가 파일 읽기·내려받기와 편집 이력 코드를 직접 갖게 했다. [경계 검사](../../packages/editor/tests/boundary.mjs)가 에디터 없이도 나머지 저장소가 빌드되는지 확인하므로, Studio가 에디터의 코드를 가져다 쓰지 않는다.

2단계에서 정한 내용은 다음과 같다.

- `works/`에는 엔진 기능의 견본과 게임 데이터가 남고, 월드 11개의 원본(`00-rime.ts`–`10-brimvik.ts`)만 [`examples/studio/works/`](../../examples/studio/README.md#구성)로 옮겼다. 데모에 있던 순수 선언 셋은 CLI와 견본이 함께 쓰므로 [`works/polar-walk.ts`](../../works/polar-walk.ts), [`works/meridian.ts`](../../works/meridian.ts), [`works/footsteps.ts`](../../works/footsteps.ts)로 꺼냈다.
- 배포 패키지 안의 위치는 그대로다. 견본 월드는 계속 `everlight-engine/worlds/*.json`으로 불러온다.
- CLI의 `--world 01-boreal`은 프로젝트의 `worlds/`에서 찾는다. 저장소에서는 `--project examples/studio`를 함께 쓴다.
- `src/three`는 `examples/studio/assets/`의 자료를 읽고, 에디터의 기본 문서는 `examples/studio/worlds/01-boreal.json`이다. 이 두 의존은 에디터가 새 렌더러를 쓸 때 함께 없앤다.

3단계에서는 데모의 화면, `src/three`, 특정 월드 하나나 데모 스크립트를 다루는 테스트와 스크립트를 `examples/studio/tests/`와 `examples/studio/scripts/`로 옮겼다.

- 엔진을 다루는 테스트는 데모의 월드를 표본으로 읽더라도 루트의 `tests/`에 남는다.
- 루트의 `npm test`는 엔진만, `npm --prefix examples/studio test`는 데모와 기존 렌더러를 검사한다. 둘 다 저장소 루트를 작업 폴더로 삼는다. 데모 명령은 `npm --prefix examples/studio run <명령>`으로 실행한다.
- 데스크톱 앱은 에디터도 실행하므로 `desktop/`과 `dev`, `start`, `player`, `package` 명령은 루트에 남긴다.

4단계에서 `TODO.md`는 내용에 맞춰 [`docs/roadmap/reference.ko.md`](../roadmap/reference.ko.md)로 이름을 바꿨다. `docs/guides/`의 월드와 렌더링 실험 문서는 엔진 문서의 목차에 연결돼 있어 옮기지 않았다.

루트에는 `README.md`와 `AGENTS.md`만 문서로 남는다. 루트의 `npm run build`는 엔진의 타입 검사와 코어만 다루며, Studio와 Player 앱은 `npm --prefix examples/studio run build`로 만든다.

5단계에서 정한 내용은 다음과 같다.

- 소스는 다른 패키지처럼 `src/` 아래에 둔다. `src/engine`은 [`packages/engine/src`](../../packages/engine/README.md), `src/game-ui`는 [`packages/game-ui/src`](../../packages/game-ui/README.md), `src/reference`는 [`packages/reference/src`](../../packages/reference/README.md)가 됐다.
- 배포 이름 `everlight-engine`과 공개 경로는 루트의 `package.json`에 남는다. npm 워크스페이스를 쓰지 않으므로, 이름을 `packages/engine`으로 옮기면 저장소 안에서 `everlight-engine`을 불러오는 코드가 엔진을 찾지 못한다. 패키지끼리는 아직 상대 경로로 가져다 쓰며, 이름으로 바꾸는 일은 남아 있다.
- 엔진 제품이 아니라 견본인 코드는 패키지에 넣지 않았다. `src/plugins/impact.ts`와 견본 HUD 둘은 [`works/`](../../works/impact.ts)로, Player만 쓰는 HUD 연결 코드는 [`examples/studio/player/`](../../examples/studio/player/game-hud.tsx)로 옮겼다.
- 기준 렌더러의 [기록 도구](../../scripts/reference/record.ts)에서 Polar Relay 코드를 떼어 냈다. Polar Relay는 `npm run reference -- --scene=polar-relay` 대신 `npm --prefix examples/studio run reference:polar:path`로 추적한다.
- `src/`에는 `src/three`와 `src/host`만 남는다. 새 렌더러가 에디터의 3D 화면을 맡으면 `src/`를 없앤다.

## 실행의 독립성과 합성

**결정(2026-12-26).** [헌법 제14.2절](../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution)에 다음 세 원칙을 추가한다.

> 실행은 월드에 종속되지 않는다.
>
> 모든 실행 단위는 독립적인 시간축, 실행 조건, 의존성 및 생명주기를 가질 수 있다.
>
> 복합 실행 구조는 원시 실행 단위의 합성으로 구성한다.

[Execution](../features/execution/README.md)과 [렌더링 v2](../features/rendering/v2/execution.ko.md)에 각각 구현 방안을 문서화했다. 03에서 [공동 개발 순서](../features/execution/development.ko.md)에 따라 두 피처를 함께 구현한다.

### Execution v2와 렌더링 v3

**결정(2026-12-26).** 후속 과제를 [Execution v2](../features/execution/v2/README.md)와 [렌더링 v3](../features/rendering/v3/README.md)에 각각 우선순위별로 정리한다. 두 피처를 병렬로 개발한 뒤 실제 게임에서 함께 검증할 수 있도록 [모드별 공동 프롬프트](../features/execution/v2/integration-prompt.ko.md)를 작성한다. 기존 소금등대는 2D 게임이어서 3D 렌더링을 검증하기에 모호하다. 실시간 통합 검증용으로 완전히 새로운 3D 게임 레벨을 만든다.

**결정(2026-12-26).** 멀티레이트 렌더링의 궁극적인 목표는 사용자가 공유한 [BLACK SAND](https://www.youtube.com/watch?v=VH3x7Suqvrs)와 같은 검은 모래 지형의 실시간 표현이다. 새 레벨에서 앞서 제안한 드론 전투는 제외한다.

**결정(2026-12-26).** [통합 검증용 3D 레벨](../features/execution/v2/integration.ko.md)은 엔진 기능을 보여 주는 기술 예제다. 앞서 제안한 작품명과 부제는 쓰지 않는다. 별도 제목 화면 없이 바로 지형을 보여 준다.

**진행 순서 변경(2026-12-26).** 완료한 작업을 먼저 `main`에 반영한다. 기존에는 두 피처의 공동 구현과 함께 데모를 만들 계획이었다. 통합된 엔진이 낼 수 있는 최고의 품질과 설계 방향을 평가하기 위해 지금 개발 중인 기능이 모두 합쳐진 뒤 [기술 데모를 구현한다](../features/execution/v2/demo-prompt.ko.md).

**제안.** 지상 탐사차와 표본 채집, [장면별 목표와 주기 실험](../features/rendering/v3/black-sand.ko.md)의 수치는 데모 02에서 검토한다. 이전 05의 결과는 기존 예제에 대한 기록으로 보존한다.

## 렌더링

**문서 구분 결정(2026-12-26).** [v1](../features/rendering/v1/README.md)에 기존 제안서와 설계, 개발 중단 시점의 기록을 보존한다. [v2](../features/rendering/v2/README.md)에는 기존 엔진의 연산과 합성 체계를 활용해 선언 편집, 의미 검증, Field 공유를 개선하는 방안을 설계한다. 기술 선택은 검토할 제안이며 구현 재개는 이번 결정에 포함하지 않는다.

### 제안서를 읽는 방법

**결정.** 사용자가 2026-12-25에 공유한 「AAA Real-Time Rendering Architecture Proposal」은 현재 프로젝트의 상태를 아는 상태에서 쓴 **전체 아키텍처의 큰 그림**이다. 렌더러를 처음부터 새로 만드는 계획으로 읽지 않는다. 이미 구현된 기능이 제안서에 있다는 점을 결함으로 보지 않는다.

원문은 [렌더링 피처 폴더](../features/rendering/v1/proposal.ko.md)에 있다. 핵심은 다음과 같다.

- **목표** — 특정 효과를 구현하는 데 그치지 않고, 그 효과를 가능하게 한 원리를 재사용 가능한 엔진의 역량으로 만든다. Death Stranding은 시각적 목표, BLACK SAND는 적은 연산으로 높은 품질을 내는 기술적 참고 사례다.
- **네 가지 기반** — Render Feature Contract, Render Graph와 자원 모델, 공간 해상도와 갱신 주기를 독립적으로 정하는 스케줄링, 관측 가능한 렌더링.
- **P0–P4** — 일정이 아니라 기술 사이의 의존 관계와 우선순위다. 한 단계를 모두 끝내야 다음으로 가는 것은 아니다.

| 단계 | 범위 |
| --- | --- |
| P0 | Render Graph, GPU 자원, 셰이더 합성, 관측, 갱신 주기와 해상도 정책 |
| P1 | PBR, HDR, IBL, 그림자, GPU 컬링, LOD |
| P2 | 환경 Field, 지형, 대기, 구름, 안개, 물, 시간축 렌더링 |
| P3 | 날씨, 파티클, 식생과 지형의 상호작용, GI, 반사, 체적 광원 |
| P4 | 월드 분할, 스트리밍, Virtual Texture, Virtual Geometry, 적응형 품질 |

제안서의 `P0`–`P4`, `M01`–`M31`은 [REALTIME.md](../../examples/studio/docs/REALTIME.md)의 `P0`–`P8`, 재질 항목 `M01`–`M31`과 뜻이 다르다. 번호를 인용할 때 어느 문서인지 밝힌다.

### 개발 범위와 진행 방법

**결정.** 목표는 제안서의 P0부터 P4까지 모두 구현하는 것이다. 진행하면서 사용자에게 따로 묻지 않는다. 모호한 부분은 언리얼 엔진, 유니티, 후디니, 엔비디아처럼 잘 알려진 3D 렌더링 기술을 찾아 그 방식으로 정한다. 선택과 출처는 [렌더링 피처 폴더](../features/rendering/README.md)에 남긴다.

다른 세션과 겹치지 않도록 별도 워크트리에서 작업한다.

**중단(2026-12-26).** 사용자가 개발을 멈추고 그때까지의 결과를 `main`에 합치도록 했다. P0와 P1, P2 일부까지 구현했다. 상태와 남은 일은 [진행 상황](../features/rendering/v1/progress.ko.md)에 있다. 사용자가 다시 요청하기 전에는 이어서 하지 않는다.

**공동 개발 재개(2026-12-26).** 사용자가 [03 Ultra](../features/execution/prompt.ko.md#ultra-implementation)를 요청했다. 실행 시점과 입력 판을 연결하기 위해 Execution E0~E4와 렌더링 v2 0~D의 개발을 재개한다. 독립 작업을 병렬로 구현하고 공동 예제와 회귀 검사까지 진행한다. v1 P3·P4 전체와 Studio 이관은 별도 작업으로 유지한다.

### 엔진과 예제의 경계

**결정.** 엔진은 완성된 재질을 제공하지 않는다. 후디니처럼 재질을 만들 수 있는 기반을 제공하고, 완성된 재질은 예제에 둔다.

지형, 하늘, 물, 파티클의 완성된 결과물에도 같은 기준을 적용한다. 자세한 구분은 [렌더링 설계](../features/rendering/v1/design.ko.md#엔진과-예제의-경계)에 있다.

### 기존 실시간 렌더러

**결정.** [REALTIME.md](../../examples/studio/docs/REALTIME.md)와 기존 실시간 렌더러는 엔진의 정체성을 확립하기 전에 어떤 표현이 가능한지 보려고 만든 렌더링 기술 데모다. 그래서 여러 기술이 어느 정도 구현돼 있다. 엔진의 설계 기준이나 개발 순서로 삼지 않는다. 알고리즘, 실패 기록과 측정 방법을 참고한다.

### WebGPU, WebGL 2와 이후의 렌더링

**결정.** 새 렌더링은 WebGPU와 WebGL 2를 모두 지원한다. 나중에 다른 렌더링도 지원할 것이므로 유연한 구조는 당연한 전제다. 구조를 단순하게 만들려고 한쪽 지원을 빼자고 제안하지 않는다.

**제안.** 이 전제를 만족하는 구조로 다음을 제시했다.

- 월드의 의미, 기능 계약, 구현, 백엔드를 나눈다. 기능 하나에 구현을 여러 개 두고 장치의 역량에 맞는 것을 고른다. [구름 Optical Depth](../../src/three/cloud-shadow.ts)는 컴퓨트를 쓸 수 있으면 컴퓨트로, 없으면 화면 사각형으로 같은 값을 만든다.
- 계약에는 컴퓨트나 래스터 패스처럼 특정 방식의 개념을 넣지 않는다. 선택한 구현과 지원하지 못하는 기능을 CLI와 에디터에서 조회한다.
- 셰이더도 엔진의 데이터로 선언한다. 처음에는 Three.js의 TSL로 변환해 WGSL과 GLSL을 만들고, 필요하면 생성기를 교체한다.
- 같은 선언을 [CPU 패스 트레이서](../../packages/reference/src/render.ts)도 읽을 수 있는지 따져 계약의 독립성을 확인한다.

## 연산과 실행 계획

**후속 기록 요청(2026-12-26).** Collections v3 M8.4까지 병합한 뒤 남은 개선 과제를 [Collections v4 후속 개선 사항](../features/composable-operation/v4/README.md)에 모은다. 우선순위와 검증 방법은 검토안이다.

**병합 결정(2026-12-26).** Collections v3의 M0부터 M8.4까지를 `main`에 병합하고 원격에 푸시한 뒤 전용 워크트리를 정리한다. [최초 실행 측정](../features/composable-operation/v3/m8-results.ko.md)에서 일부 변경의 p95가 허용선을 넘은 결과는 그대로 기록한다.

**구현 결정(2026-12-26).** 기존 Collections v3 워크트리에서 [최초 실행 최적화 M8.0–M8.4](../features/composable-operation/v3/initial-open.ko.md)를 순서대로 구현한다. 완료 단위마다 커밋하고 변경 전후의 성능을 비교한다.

**설계 요청(2026-12-26).** Collections v3의 후속 단계로 [최초 실행 비용 최적화](../features/composable-operation/v3/initial-open.ko.md)를 설계한다. M8의 구체적인 최적화 방법과 성능 기준은 검토할 제안이다.

**구현 결정(2026-12-26).** [Collections v3 계획](../features/composable-operation/v3/development.ko.md)의 M0부터 M7까지 별도 워크트리에서 순서대로 구현하고 완료 단위마다 커밋한다.

**설계 요청(2026-12-26).** Collections의 출발점인 Lodash의 함수 합성과 MongoDB의 집계 파이프라인을 살려 [v3 제안과 구현 계획](../features/composable-operation/v3/README.md)을 작성한다. 분할·묶음·위치 대응·키 조회·집합 연산과 `some`·`every`의 조건 체계를 우선 검토하고 기존 프로젝션 사용법을 구분한다. 구체적인 API와 동작은 검토안이다.

**구현 결정(2026-12-26).** 기존 공개 API를 유지하고 내부 코어를 강화한다. [v2 계획](../features/composable-operation/v2/development.ko.md)의 M0부터 M6까지 별도 워크트리에서 순차적으로 진행하고 완료 단위마다 커밋한다.

**문서 구분 결정(2026-12-26).** 기존 RFC와 구현 기록은 [v1](../features/composable-operation/v1/README.md)에 보존하고, 컬렉션 비교에 따른 기술 제안과 단계별 구현 계획은 [v2](../features/composable-operation/v2/README.md)에 둔다. 이 구분은 문서에 적용한다. v2의 기술 선택과 구현 순서는 검토할 제안이다.

**결정.** (2026-12-26) [Composable Operation RFC](../features/composable-operation/v1/proposal.ko.md)를 기반으로 리팩토링한다. 선언형 연산은 계산하지 않고 합성할 수 있는 연산을 반환하며, 한 계획을 여러 실행에서 재사용한다. 기존 IR, 컴파일러, 실행기와 증분 평가를 최대한 재사용하고 같은 의미의 체계를 두 벌 만들지 않는다. 설계 문서를 기계적으로 구현하기보다 기존 엔진의 단순성, 합성 가능성, 독립성과 분석 가능성을 우선한다.

**제안.** 이 기준에 따라 AI가 다음과 같이 구현했다. 사용자가 확정하지는 않았다.

- 별도의 노드 IR 대신 기존 레코드 식을 연산으로 쓴다. 도메인은 읽기 포트와 `algebra`로 연결한다.
- 갱신 방법은 옵션이 아니라 입력의 종류로 정한다. 전역 계획 캐시, 워커와 GPU 실행은 도입하지 않았다.
- 다르게 구현한 이유와 측정값은 [피처 문서](../features/composable-operation/v1/README.md#rfc와-다르게-구현한-부분)에 있다.

## Studio

**결정.**

- Studio는 렌더링 기술 데모 시기의 별도 명칭이며, 그 안의 작업은 레거시로 보관한다.
- Studio 전체를 [`examples/studio/`](../../examples/studio/README.md)에 옮겨 보관한다. 새 렌더링이 어느 정도 완성되면 프로젝트를 하나씩 꺼내 `examples/`의 독립된 예제로 만든다. 처음에는 렌더링이 완성될 때까지 옮기지 않기로 했으나, 엔진 코드와 섞여 헷갈리므로 보관 위치를 먼저 옮기기로 바꿨다.
- 기존 Studio와의 하위 호환과 동작 호환은 무시한다. 새 설계를 기존 월드 스키마, `render.passes`와 화면 결과에 맞추지 않는다.

**확인한 사실 (2026-12-25).**

- [`packages/editor`](../../packages/editor/README.md)는 `examples/studio/app`의 코드를 쓰지 않는다. 다만 에디터의 [3D 화면](../../packages/editor/src/host/view.ts)은 Studio와 같은 [ThreeRenderer](../../src/three/renderer.ts)를 쓴다.
- 일부 문서는 새 제작 환경도 Studio라고 부른다. 문맥에 따라 레거시 Studio와 지금의 에디터를 구분한다.

**해석.** 호환성을 무시한다는 결정은 Studio를 두고 한 말이다. 지금의 에디터와 `examples/`의 게임은 언급되지 않았으므로 계속 동작하게 유지한다.

**제안.** 월드 11개의 설정만 보고 잡은 이전 순서 초안이다. 새 렌더링에서 기능이 완성되는 순서에 따라 바꾼다.

1. Solace, Namib
2. Boreal, Rime
3. Landmannalaugar, Krossá, Stokksnes
4. Jungfrau
5. Romsdalen, Matterhorn
6. Brimvík

Meridian, Polar Relay와 지형 변형 실험실은 각자 전용 렌더러를 쓴다. 이들의 처리 방침은 정하지 않았다.

## 작업 방식

**결정(2026-12-26).** 주제별로 규칙을 찾아 수정할 수 있도록 이력에 적던 작업 규칙을 [`rules/`](../../rules/README.md) 아래의 개별 폴더로 옮긴다. 이력에는 결정 날짜와 변경 이유를 남긴다.

**추가 결정(2026-12-26).** 별도로 관리하던 [설계 헌법](../../rules/constitution/README.md)도 같은 폴더 구조에 맞춰 `rules/constitution/`으로 옮긴다. 헌법의 내용과 최상위 설계 기준으로서의 지위는 그대로 유지한다.

**추가 결정(2026-12-26).** 작업 규칙을 주제별로 한 곳에서 관리하기 위해 [엔진 사용법 찾기](../../rules/engine-usage/README.md)와 [README 작성 규칙](../../rules/readme/README.md)을 각각 분리한다. `AGENTS.md`에는 두 규칙의 링크만 남긴다.

### Git 작업

**결정(2026-12-25).** 여러 작업이 같은 폴더를 쓰므로 브랜치를 바꾸면 다른 작업도 함께 옮겨진다. 이에 따라 [Git 작업 규칙](../../rules/git/README.md)을 정했다.

### 개발 모드 선택

**결정(2026-12-26).** 개발 과제의 성격에 따라 작업을 다섯 단계로 나누고 [단계별 모드 선택 기준](../../rules/development-mode/README.md)을 정했다.

**추가 결정(2026-12-26).** 최적화와 품질 개선을 어디까지 진행할지 알 수 있도록 제안서와 모드별 작업에 검증 가능한 완료 조건을 명시한다. 특히 Persistent는 목표 달성으로 완료할 때와 목표에 미달한 채 실험을 멈출 때를 구분한다.

**추가 결정(2026-12-26).** 반복 실험에 쓸 수 있는 시간이 정해진 경우 Persistent에 ‘작업 시작 후 1시간 이내’ 또는 ‘2시간 이내’처럼 완료 기한을 지정할 수 있다. 기한은 과제에 따라 선택한다.

**적용 단위 변경(2026-12-26).** 새 세션에서 이미 설계한 피처도 페이즈마다 분석부터 다시 시작해 구현이 끊겼다. [개발 모드](../../rules/development-mode/README.md)는 한 피처 전체에 적용한다. 전체 설계를 마쳤으면 03 Ultra 한 번으로 남은 페이즈를 모두 구현·통합한다. 페이즈는 의존 순서와 시험·재개 지점으로 유지한다. 이후 04 Persistent에서 기준 측정과 필요한 개선을 함께 진행하고 05 Ultra에서 최종 검증한다. 기존 페이즈별 프롬프트의 실행 순서도 이 기준을 따른다.

## 엔진 사용법 조회

**결정.** DESK WAR를 만들 때 엔진을 어떻게 쓰는지부터 막혔다. 그래서 CLI의 조회 범위를 함수에서 사용법까지 넓힌다. 메서드와 타입을 조회하고 가이드를 검색하며, 새 게임을 시작하는 안내를 둔다. 증분 빌드와 조회 캐시, 에디터와 MCP 연동은 이번 범위에서 뺀다. 구현과 제안서에서 달라진 점은 [API Document](../features/api-document/README.md)에 있다.

**남은 결정.** `api`가 `function`의 내용을 모두 포함한다. `function` 명령을 없앨지는 정하지 않았다.

## 렌더링 분석에서 확인한 내용

2026-12-25에 제안서를 헌법과 코드에 대조한 결과다. 결정이 아니라 설계할 때 참고할 자료다.

- **렌더링 경로가 다섯 개다.** Three.js [WebGPU 렌더러](../../src/three/renderer.ts)(WebGL 2 대체 경로 포함)와 [WebGL 장면 렌더러](../../packages/scene/src/scene.ts), 직접 작성한 [Polar Relay](../../examples/studio/polar-relay/renderer.ts), [Meridian](../../examples/studio/meridian/main.ts), [지형 변형 실험실](../../examples/studio/deformation/render.ts)이다.
- **렌더 그래프는 일부 작업만 관리한다.** [그래프](../../packages/scene/src/render-graph.ts)는 의존성, 순환, 자원 재사용을 다룬다. 그림자, 하늘, 반사와 구름 계산은 그래프 밖에서 실행된다. 하늘과 반사가 같은 텍스처를 덮어써 [구름이 사라진 사례](../guides/studies/rendering/sky-views.ko.md)가 있다.
- **데모 전용 설정이 많다.** [월드 스키마](../../packages/engine/src/world.ts)의 `render.passes`에 켜고 끄는 설정이 41개 있다. 기능 계약이 필요한 근거다.
- **Field는 아직 2차원 스칼라 격자다.** [현재 Field](../../packages/engine/src/field/scalar.ts)로는 바람 벡터나 3차원 밀도를 표현하지 못한다.
- **그리기 호출을 줄여도 빨라지지 않을 수 있다.** [Romsdalen 실측](../../examples/studio/docs/REALTIME.md)에서 GPU 메시릿은 강둑의 호출을 176회에서 75회로 줄였지만 이동 시간의 중앙값은 28.65ms에서 30.25ms로 늘었다.

### 아직 정하지 않은 것

- **월드와 렌더러의 경계** — 제안서는 FFT 파도를 13.1절에서는 월드에, 13.2절에서는 렌더러에 둔다. 바다와 바람은 월드에, 그리는 방법은 렌더러에 두자고 제안했다.
- **Field의 범위** — 렌더링 전용으로 둘지, 물리·AI·게임 규칙도 함께 쓰는 개념으로 둘지 정해야 한다. 헌법에 따라 공통 개념으로 두자고 제안했다.
- **이전 프레임에 의존하는 기능의 재현** — TAA와 분할 갱신을 쓰면서도 지정한 프레임을 똑같이 촬영하는 규칙이 필요하다.
- **Three.js의 역할** — 처음에는 백엔드로 쓰자고 제안했다.
- **첫 구현** — 새 렌더링 패키지에서 구름으로 기능 계약을 시험하자고 제안했다. 데모와 화면이 같아야 한다는 조건은 두지 않는다.

### 거둔 의견

다시 제안하지 않도록 남긴다.

- 제안서가 기존 구현을 모르고 렌더러를 새로 만든다고 가정했다는 평가
- `REALTIME.md`의 172개 항목에 제안서를 맞추자는 의견
- 새 렌더러의 성공 기준을 데모와 같은 화면으로 두자는 의견
- WebGPU만 지원하자는 의견
