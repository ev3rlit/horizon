# Everlight Editor · 패널 시스템부터 사용자 정의 패널 제작까지

현재 Persistent 세션에서 이 문서를 실행 지시로 사용하라. 한국어로 소통하고 저장소에서 바로 구현과 검증을 시작하라. **최종 목표는 사용자가 코드 작성 없이 게임 편집 패널을 만들고, 기본 패널과 함께 캔버스에 배치하고, 다른 프로젝트에서 다시 사용하는 것**이다. P1~P7을 순서대로 진행하라. 프레임워크, 기본 패널, 예제 화면이나 첫 게임 실행까지만 만들고 멈추지 마라.

## 1. 최종 사용자 경험부터 고정한다

1. 프로젝트 A에서 기본 Gameplay Canvas를 열고 Player 엔티티를 만든다. Health 초기값을 100으로 설정하고 damage 이벤트 한 번에 20을 빼는 규칙을 시각적으로 작성한다.
2. Play를 시작하고 damage를 한 번 전달한다. Runtime Inspector에서 100 → 80을 확인한다. 원본 초기값은 100이다. 실행을 다시 시작하면 100으로 돌아온다.
3. 사용자가 **새 패널 만들기**를 열고 대상 엔티티를 입력으로 받는 ‘체력 실험실’을 만든다. 초기값 숫자 입력, 현재 체력 표시, 진행 막대, 피해 버튼과 재시작 버튼을 배치하고 속성·관측값·명령을 각각 연결한다.
4. 이 패널을 저장하면 기본 도구와 같은 목록에서 찾을 수 있다. 한 캔버스에 두 개를 놓고 Player와 Enemy에 각각 연결한다. 한쪽에서 피해 버튼을 한 번 누르면 그 대상에만 한 번 적용된다.
5. 기본 Gameplay Canvas에서 새 캔버스를 파생해 두 패널의 배치를 저장한다. 에디터를 완전히 종료하고 다시 열어 배치와 연결을 복원한다. 실행 중 체력은 게임 초기값으로 저장되지 않는다.
6. 사용자 패널과 캔버스를 내보낸다. 다른 프로필의 프로젝트 B에서 가져와 이름이 다른 엔티티에 연결한다. 사용자가 표시 항목을 더하고 새 버전으로 저장한 후 원본과 파생본을 각각 다시 연다.

이 시나리오를 첫 회차에 인수 테스트로 분해하라. 마지막에는 실제 GUI에서 처음부터 끝까지 재현하라. Player, Health, damage와 특정 경로를 패널 구현에 하드코딩하지 마라. 이름이 다른 두 번째 게임으로 일반성을 검증하라.

## 2. 작업 시작과 재개

- [AGENTS.md](../AGENTS.md)와 [설계 헌법](../rule/constitution.md) 전문을 먼저 읽어라. 특히 3.8~3.12와 제14·15장을 구현과 리뷰에 적용하라.
- [캔버스 설계](features/composable-canvas/design.ko.md), [C1~C5 작업표](features/composable-canvas/development.ko.md), [원안](features/composable-canvas/proposal.ko.md), [공간형 에디터](features/spatial-editor/README.md), [Project Explorer M1](features/project-explorer/development.ko.md)을 읽어라. 원안의 패키지 목록과 API는 설계 후보로 다룬다. C1~C5는 아래 단계에 통합해 검증하고, 중복 구현하지 마라.
- [에디터 사용법](../packages/editor/README.md), [프로젝트 인수 기록](implementation/project-explorer-progress.ko.md), [엔진 기록](implementation/engine-progress.ko.md), [CLI 기록](implementation/cli-progress.ko.md)을 현재 코드와 대조하라. 과거 개발 프롬프트의 종료 조건을 이번 작업에 적용하지 마라.
- 루트에서 `git status --short --untracked-files=all`, `git diff --stat`, `git diff --cached --stat`, `git log -1 --oneline`, `node --version`을 확인하라. Node.js 24를 기준으로 한다. 기존 변경과 미추적 코드, 다른 세션의 프로필·서버·빌드 결과를 보존하라. 공유 파일은 수정 직전에 다시 읽어라. 별도 요청 없이 커밋·푸시·배포하거나 예약 작업을 만들지 마라.
- `docs/implementation/game-authoring-panels-progress.ko.md`가 있으면 최신 재현 명령을 먼저 실행하고 첫 미통과 조건부터 이어가라. 없으면 기준선 검사 후 생성하라. 이전 단계가 실제로 통과하면 다음 단계로 즉시 진행하라.

## 3. 먼저 확인할 구현 경계

| 원자료 | 확인하고 재사용할 것 |
| --- | --- |
| [Registry](../packages/editor/src/model/registry.ts), [CLI Layout](../packages/cli/src/layout.ts), [에디터 패키지](../packages/editor/src/model/package.ts) | 현재 13종 도구가 viewport와 inspector를 기반으로 표현되는 이유, v1 문서와 전문 도구 정보의 왕복 경로 |
| [캔버스](../packages/editor/src/model/canvases.ts), [명령](../packages/editor/src/model/commands.ts), [Editor](../packages/editor/src/model/editor.ts) | 이동·복제, 선택 범위, 초안, 기준 리비전, 명령 검토와 이력 |
| [Inspector](../packages/editor/src/ui/Inspector.tsx), [규칙과 타임라인](../packages/editor/src/ui/Special.tsx), [Play](../packages/editor/src/ui/Play.tsx) | 구조물 편집과 게임 엔티티 편집의 차이, 규칙 원문 편집, 별도 실행 사본의 수명 |
| [검사 도구](inspection.ko.md), [엔진 inspection](../src/engine/inspection/), [Studio 연결](../src/studio/SourceInspector.tsx) | 읽기 항목의 선언·파생·출처 추적을 재사용한다. 쓰기는 검증된 편집 명령으로 분리한다. |
| [게임 합성](../src/engine/composition/), [엔티티 시험](../packages/cli/tests/entity-authoring.test.ts), [컴포넌트 시험](../packages/cli/tests/component-authoring.test.ts), [트리거 시험](../packages/cli/tests/triggers.test.ts) | 엔티티·초기값·계산값·이벤트·효과의 실제 의미와 검증 경로. CLI 문자열 실행 대신 브라우저에서도 호출 가능한 공통 연산을 찾는다. |
| [프로젝트 모델](../packages/editor/src/model/project.ts), [데스크톱 호스트](../desktop/), [프로젝트 시험](../packages/editor/tests/project/) | 저장 권한, 외부 변경, 충돌, 재시작을 재사용한다. 기존 월드 쓰기 경로가 패널 파일까지 지원한다고 가정하지 않는다. |

게임 도메인의 의미와 검증은 엔진에, 편집 정책은 에디터에, 파일·창 효과는 호스트에 둔다. 필요한 공통 연산이 없다면 최소 단위로 추가하고 CLI와 GUI에서 같은 입력을 검증하라. 게임 런타임에 React나 에디터 패키지 의존성을 넣지 마라.

## 4. 구현 단계

각 단계에서 관찰 가능한 실패를 먼저 재현하고, 구현 후 같은 시험과 관련 회귀를 실행하라. 다음 단계가 사용할 수 있는 작동하는 결과를 남겨라.

### P1. 패널 정의와 등록 체계

- 정의 ID와 버전, 인스턴스 ID, 허용 문서·대상, 속성 스키마, 입력·출력, 지원 명령과 기능, 기본 크기, 의존성을 선언한다. 위치와 탭 순서는 배치가 소유한다. 포커스·스크롤·초안과 구독은 인스턴스가 소유한다.
- 엔진 기본 패널과 사용자 패널이 같은 등록·조회·검증·생성 경로를 쓰게 한다. 직렬화되는 선언과 실제 렌더러를 분리한다. 기존 구현을 연결하는 어댑터를 허용하되 새 패널마다 공통 레이아웃 분기문을 수정할 필요가 없게 한다.
- 기존 Inspector와 성격이 다른 도구 하나 이상을 먼저 연결하고 13종 전체의 등록·열기·이동·복제·저장·복원을 회귀 검사한다. 이동은 ID와 초안을 보존하고 복제는 새 ID를 갖는다. 마지막 인스턴스를 닫으면 구독과 자원을 해제한다.
- 중복 등록, 버전 불일치, 없는 확장과 잘못된 속성을 진단한다. 기존 Workspace v1과 everlight.editor v1을 보존한다. 표현할 수 없는 정보를 조용히 제거하지 않는다.

### P2. 속성·선택·바인딩과 공통 편집 컨트롤

- 속성의 타입, 범위, 단위, 읽기·쓰기 가능 여부, 원본 경로를 데이터로 제공한다. 숫자·문자·토글·선택·슬라이더·버튼·값 표시·진행 막대와 그룹 배치를 공통 요소로 만든다. 도메인별 표현이 필요하면 등록으로 확장한다.
- 문서 초기값, 계산된 값, 실행 중 관측값과 명령 입력을 구분한다. 읽기 전용 값에 쓰기 연결을 거부한다. 변경 전 미리보기, 적용·취소, 오류 위치, 오래된 리비전 거부를 시험한다.
- 선택 추적과 고정, 선택 범위, 명시적 대상 입력을 지원한다. 타입·단위·시간 기준·방향이 맞는 연결만 허용한다. 변환이 필요하면 명시적 연산을 사용한다. 중복 입력과 순환, 대상 삭제, 연결 해제를 시험한다.
- 기본 속성 패널 하나를 공통 요소로 선언한다. 행 추가·삭제·교체 후 구성 출처를 추적하고 같은 방식으로 사용자가 파생할 수 있어야 한다.

### P3. 실제 게임 엔티티와 규칙 편집

- Game Hierarchy에서 `simulation.game.entities`를 탐색하고 엔티티를 생성·복제·삭제한다. 기존 `architecture.features`와 구분한다. 이름이 같아도 암묵적으로 연결하지 않는다.
- Entity Inspector와 Component Editor에서 컴포넌트를 추가·수정·삭제한다. 초기값과 파생식을 구분하고 참조 중인 항목 삭제 시 사용처와 해결 방법을 표시한다.
- Rule Editor에서 대상·이벤트·조건·효과를 선택해 규칙을 생성하고 수정한다. 선언 원문과 시각 편집은 같은 명령으로 검증한다. 실패한 변경은 원본과 이력에 남기지 않고 수정 중인 입력을 보존한다.
- 빈 게임 또는 최소 샘플에서 사용자가 Player, Health, damage 규칙을 직접 만든다. JSON과 YAML을 각각 저장하고 독립 프로세스에서 다시 읽어 엔진으로 실행한다. 편집 대상 외의 원본과 배치가 그대로인지 비교한다.

### P4. 실행 관측과 디버깅

- Runtime Inspector에서 실행 사본의 엔티티, 컴포넌트 값, 계산값과 최근 이벤트를 확인한다. 시작·정지·재시작·최신 편집본 적용의 의미를 표시한다. 편집 리비전과 실행에 사용한 리비전을 구분한다.
- Console은 등록된 게임 명령과 이벤트를 입력 스키마에 따라 실행하고 결과와 거부 이유를 표시한다. 임의 셸이나 JavaScript 실행을 노출하지 않는다. Problems에서 오류를 선택하면 원본 선언과 해당 편집 필드로 이동한다.
- 기본 UI와 헤드리스 런타임에 같은 이벤트를 전달해 100 → 80 → 재시작 100을 비교한다. 잘못된 이벤트, 두 패널의 중복 구독, 반복 실행과 닫기, 재생 중 문서 전환을 검증한다. 게임 선언과 디스크 초기값은 100을 유지한다.

### P5. 선언형 Gameplay Canvas와 시각적 연결

- 기본 World와 Gameplay Canvas를 데이터로 제공한다. Gameplay는 게임 계층, 뷰포트, 속성, 규칙, 실행 상태, Console과 Problems를 구성한다. 좁은 창에서는 탭과 분할로 접근할 수 있게 한다.
- 사용자가 기본 캔버스를 복제해 도구를 추가·제거·교체하고 자유 배치, 도킹, 탭, 분할, 포커스를 전환하도록 한다. 배치 변경이 게임 이력이나 실행 순서를 바꾸지 않아야 한다.
- Binding Editor에서 입력·출력과 연결선을 보고 연결·해제할 수 있게 한다. 설명선, 패널 선택 연결, 실제 게임 규칙 연결의 저장 위치와 효과를 구분한다. 그래프 조작과 도메인 검증을 분리한다.
- 캔버스 변환을 함수로 합성하고 결과를 다시 합성한다. [첨탑 비교](features/composable-canvas/README.md)와 Gameplay 두 사례로 기본본 보존, 독립 사본, 파생본, JSON·YAML·GUI·CLI 왕복, 중복 ID와 순환 참조 거부를 검증한다. C1~C5 증거를 기록한다.

### P6. Panel Composer로 사용자 정의 패널 제작

- 도구 목록에서 빈 패널 생성과 기존 선언형 패널 복제를 제공한다. 작업 화면에는 선택 가능한 컨트롤 목록, 배치 미리보기, 구성 트리, 속성 및 연결 편집을 제공한다. 기존 공간형 에디터의 입력·포커스·도킹 방식을 따른다.
- 포인터와 키보드로 요소 추가·제거·복제·순서 변경·그룹화·크기 조절을 지원한다. 행·열·탭을 조합하고 각 요소의 표시 이름, 범위, 단위와 대상 입력을 수정한다. 미리보기와 실제 실행을 구분해 제작 중 버튼이 게임을 변경하지 않게 한다.
- 사용자가 선언한 입력을 필드, 실행 관측값, 명령에 연결한다. 유효한 후보와 호환되지 않는 이유를 보여 준다. 연결 실패 시 초안과 마지막 유효한 미리보기를 보존한다. 제작 이력은 게임·캔버스 이력과 분리한다.
- ‘체력 실험실’을 GUI에서 빈 상태로부터 만들고 저장한다. 등록된 패널을 다시 열어 구성 일부를 교체한다. 저장한 패널을 다른 패널의 구성 요소로 사용하고 다시 저장한다. 자기 포함과 간접 순환은 거부한다.
- 새 사용자 패널을 추가할 때 소스 수정, 재빌드, 앱 재시작이 없어야 한다. 기본 패널 전용 예외 처리가 필요한 지점은 공통 요소로 추출하거나 남은 제약을 명시한다.

### P7. 공유·복원과 독립 앱 인수

- 패널 정의, 캔버스 선언, 프로젝트별 대상 연결, 개인 세션을 분리한다. 내보내기에 정의 버전·의존성·공개 입력을 포함하고 개인 경로·권한·실행값은 제외한다. 저장할 때 원본 충돌, 읽기 전용, 실패와 미저장 초안을 처리한다.
- 가져오기 전에 변경 내역, ID 충돌, 누락된 확장, 버전 호환성, 미연결 입력을 표시한다. 사용자가 대상을 다시 지정할 수 있어야 한다. 권한은 호스트가 다시 확인한다. 선언 파일의 임의 코드나 경로를 실행하지 않는다.
- 프로젝트 A와 B에서 1절 전체를 실제 브라우저와 독립 Electron 앱의 지원 범위에 맞춰 재현한다. 독립 앱은 개발 서버 없이 실행하고 프로세스를 종료한 뒤 같은 프로필로 다시 시작한다. B는 별도 프로필로 열어 A의 캐시와 절대 경로에 의존하지 않는지 확인한다.
- 게임 제작자가 따라 할 수 있도록 기본 캔버스 열기, 패널 제작, 배포용 파일 내보내기, 가져오기, 재연결과 문제 해결 방법을 예제와 함께 문서화한다.

## 5. 검증과 완료 보고

최소 기준선은 루트·에디터·CLI 타입 검사와 에디터 단위 검사다. 현재 scripts와 선행 빌드를 확인하고 최종 회귀에 다음을 포함하라. 기존 명령이 바뀌었으면 동등한 명령과 변경 근거를 기록한다.

```sh
npm run check
npm --prefix packages/editor run check
npm --prefix packages/cli run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:project
node --import tsx --test --test-concurrency=4 tests/composition*.test.ts tests/runtime.test.ts
node --import tsx --test packages/cli/tests/{entity-authoring,component-authoring,effect-authoring,entity-watch,triggers}.test.ts
npm --prefix packages/editor run build
npm --prefix packages/editor run test:tools
npm --prefix packages/editor run test:special
npm --prefix packages/editor run test:play
npm --prefix packages/editor run test:commands
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:roundtrip
PRODUCTION=1 npm --prefix packages/editor run test:browser
npm run package:desktop
npm run test:desktop
```

새 기능용 모델·CLI·브라우저·Electron 시험을 추가해 실행하라. 기존 스크립트 통과만으로 P1~P7을 완료 처리하지 마라. 같은 화면에 두 인스턴스를 놓고 대상 격리, 버튼 한 번당 이벤트 한 번, 잘못된 연결 거부, 재시작 후 복원, 타 프로젝트 재사용을 자동 검증한다. 화면 캡처와 함께 파일 재판독 값, 실행 이벤트 수, 리비전과 구독 해제 결과를 남긴다.

실행마다 격리된 임시 프로젝트·프로필·출력 폴더를 사용하고 증거는 `artifacts/editor/game-authoring-panels/<실행 ID>/`에 모은다. 단계마다 진행 기록 상단에 다음을 갱신한다.

```md
## 날짜와 시간 · P번호 · 진행 중 / 통과 / 차단
- 사용자가 지금 할 수 있는 일과 아직 실패하는 동작
- 변경한 파일, 설계 결정, 기존 작업과의 경계
- 실제 명령, 환경, 결과와 증거 경로
- 다음 세션의 첫 재현 명령과 기대하는 화면 또는 값
```

실패하면 최소 사례를 만들어 원인을 수정하고 재실행한다. 차단된 경로가 있어도 가능한 독립 작업은 계속한다. 전문 애니메이션·셰이더·물리 등 모든 도메인별 편집기 완성은 별도 후속 과제다. 이번 종료 기준은 사용자가 직접 만든 패널의 재합성과 프로젝트 간 재사용까지다.

전체 검증을 마쳤거나 진행할 수 있는 작업이 남지 않은 구체적인 차단 사유가 있을 때 종료하라. 최종 답변에는 실제 실행 방법, 예제와 증거 링크, 단계별 통과·실패·미실행, 남은 위험, 커밋·푸시 여부를 포함하라.
