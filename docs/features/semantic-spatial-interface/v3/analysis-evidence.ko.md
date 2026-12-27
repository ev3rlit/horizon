# 01 Ultra · 외부 프로젝트에서 공개 기반 시험하기

[분석 요약](analysis.ko.md) · [실험 준비](analysis-probe.mjs) · [외부에서 실행한 코드](analysis-consumer.mjs) · [기존 화면과 에디터 반례](verification.ko.md)

**질문.** 엔진 소스와 에디터 없이 어디까지 만들 수 있으며, 그 결과를 저장하고 다른 팀이 열어도 무엇이 남는가?

## 재현

2026-12-27 · Node 24.18.0 · 저장소 루트에서 현재 작업 사본과 설치된 개발 의존성을 사용했다. 조사 시작 시점은 `9c1b89ac`다. v3 예제와 분석 파일은 작업 사본에 있다.

```sh
node --import tsx packages/cli/src/main.ts get api --module ui
node --import tsx packages/cli/src/main.ts describe api 'flow,linkFlow,replacePart' --module ui
node --import tsx packages/cli/src/main.ts get api --module operation
node --import tsx packages/cli/src/main.ts get api --module composition
node --import tsx packages/cli/src/main.ts find guide widget
node docs/features/semantic-spatial-interface/v3/analysis-probe.mjs
```

CLI의 프로젝트 색인 `dist/core/api.json`에서 `flow`와 `replacePart` 등을 찾았다. 이 색인의 `find guide widget` 결과는 0건이었다. 실제 사용 가능성은 다음 절차로 별도 확인했다.

1. [코어 빌드 설정](../../../../tsconfig.core.json)으로 임시 프로젝트에 JS와 타입을 새로 빌드한다. [루트 패키지의 exports](../../../../package.json)를 유지하고 [코어 배포 스크립트](../../../../scripts/core-package.mjs)의 네 의존성을 연결한다. [배포용 진입점](../../../../scripts/core-entries.mjs)이 추가하는 샘플 월드 등은 쓰지 않는다.
2. 소비자 코드만 복사해 별도 Node 프로세스에서 실행한다. 경로 별칭과 TS 로더를 쓰지 않는다. React가 해석되지 않고 엔진의 `packages` 폴더가 없으며 `everlight-engine/editor`, `everlight-engine/game-ui`, `everlight-engine/composition/overrides` 직접 접근이 거절되는지 확인한다. 별도 로컬 에디터 패키지의 범위는 [도구 분석](analysis-tools.ko.md)에 있다.
3. 웹 대조군에서만 React와 React DOM을 연결한다. [공통 부품](foundations/design/foundation.tsx), [Everlight](foundations/design/everlight.tsx), [Relay](foundations/design/relay.tsx)를 각각 빌드한다. 각 디자인 번들에 공통 부품과 자신의 소스만 들어가는지 확인한다. 결과 비교에는 서버 정적 마크업을 쓴다.
4. 어느 단언에서 실패해도 이 실행이 만든 임시 폴더를 정리한다. 이 실험은 공개 경로로 로딩하는지 검사한다. 패키지 관리자를 통한 깨끗한 설치, 별도 운영체제, 악성 코드 격리, CSS 렌더링, 브라우저 접근성 트리와 최종 게임 번들 검사는 포함하지 않는다.

## 실제 결과

| 입력 | 관측한 결과 | 아직 할 수 없는 판정 |
| --- | --- | --- |
| `operation`의 나눗셈·곱셈·뺄셈을 한 계획으로 합성해 두 기록과 최대값 입력 | `75,40,100 → [75,40,-35]`, `30,30,60 → [50,50,0]`. 최대값 0에서 계산 실패 | 앞 두 값은 백분율이고 마지막은 원래 내구도 차이다. 숫자 계산만으로 기록 판본과 게임 도메인의 단위를 검증하지 못한다. |
| 같은 비율을 [한 칸과 열 칸](analysis.ko.md#같은-계산을-양쪽에서-합성한-실행-예)에 배분 | 0%, 50%, 75%, 100%에서 두 표현의 계산을 확인했다. 75%는 7칸과 다음 칸의 절반이다. | 이 계산은 React 없이 실행됐다. 두 GPU에서 실제로 칸을 그리려면 별도 구현이 필요하다. |
| `inspection`의 기존 내구도 행을 변화량 행으로 교체하고 `authoring`으로 JSON·YAML 왕복 | 원본 `75%`, 파생본 `-35`. 추가·교체 순서, 이전 행의 출처와 새 읽기 경로가 유지된다. 변화량이 없으면 읽기에 실패한다. | 텍스트 행에 성립한다. 임의의 위젯에 대한 편집 위치와 쓰기 권한은 별도다. |
| HUD에서 현재 테마를 고정하고 상위 테마를 바꾼 후 고정 해제 | HUD는 dark, 편집기는 light. 해제 후 HUD도 light이고 공급자는 project다. | 토큰의 별칭·대체값 검사와 폰트 준비, 실제 재배치까지 자동으로 되지는 않는다. |
| `flow`를 묶고 `apply` 규칙을 `replacePart`로 바꾼 후 JSON 왕복 | 원본 규칙은 그대로다. 중복과 없는 대상은 거절한다. 역순 구간은 요청 0회, 유효한 확정은 요청 1회, 같은 키 재확정은 거절한다. | 호스트가 거절해도 `Source`가 보인다. `confirm` 성공은 흐름 처리 결과다. 성공 후에만 여는 화면은 업무 결과를 새 입력으로 연결해야 한다. |
| 게임 화면의 슬라이더와 버튼 `choose`를 누른 채 명령 교체 | 슬라이더 거부. `first → second` 해제 시 `second`, `first → second → first` 해제 시 `first`가 실행됐다. | W07의 기대값은 각각 0회다. 끝의 이름이 같은 경우도 있으므로 처음과 끝의 비교만으로는 부족하다. |
| Everlight → 표시만 Relay로 교체 → Relay 단독 → 앞서 교체한 표시를 원복 | 네 경우 모두 `role=meter`, 이름 ‘내구도’, 값 75를 유지한다. 눈금 요소 수는 `0,10,10,0`이다. | 함수가 든 원본과 교체본을 `JSON.stringify`한 문자열이 같다. 교체본에는 직렬화 후 `Meter`가 없다. 엔진의 선언 작성기는 두 형식에서 함수가 포함된 객체를 거절했다. |

### 누름을 취소하는 대조 실험

[공개된 presentation과 confirmOnce](../../../../packages/engine/src/ui/navigation.ts)를 같은 프로세스에서 따로 합성했다. 누를 때 보류한 명령에 세대 검사를 붙이고, 행동이 바뀌면 무효화했다. 놓기 신호를 두 번 보냈다. 색 변경은 최초 명령 1회, 명령 교체·원복을 거친 교체·권한 회수·종료는 각 0회였다.

여기서는 호스트가 **중간의 모든 변경을 알고** 무효화 시점을 직접 제공했다. 현행 `Screen.pointer`는 그대로다. 한 프레임 사이에 바뀌었다 돌아온 행동도 놓치지 않으려면 연결을 소유한 곳이 그 변화를 기록해야 한다. 따라서 명령의 일회 소비를 다시 개발할 이유는 적고, 행동이 무효가 되는 사건을 어디서 얻어 어떤 누름에 적용하는지가 남는다.

## 가장 작은 보강 실험

위 결과만 보면 위젯 저장을 위한 별도 엔진을 새로 만들고 싶어진다. 먼저 같은 [소비자 코드](analysis-consumer.mjs)에서 **이미 있는 작성기와 스키마에 교체 의도를 담는 것**만으로 해결되는지 시험했다. 아래는 실험용 데이터다. v3의 확정 규격으로 사용하지 않는다.

```json
{
  "base": { "id": "Everlight", "version": 1 },
  "changes": [
    { "slot": "Meter", "use": { "id": "Relay", "version": 1 } }
  ]
}
```

- JSON과 YAML 모두 변경 목록과 순서를 복원했다. 신뢰한 호스트가 제공자를 반대 순서로 등록해도 위 10칸 마크업을 그대로 얻었다. 원본 변경은 없었다. 복원본에 Everlight 표시를 한 번 더 적용하면 다시 연속 막대가 된다.
- 호스트 목록에 Relay만 둔 구성이 단독으로 렌더링됐다. 교체본에서 Relay를 제거하거나 버전 2로 바꾸거나 같은 판본을 둘 등록하면 연결을 거절했다.
- 실험의 `derive`와 `link`, `Meter` 한 자리, 제공자 목록은 **소비자가 작성한 코드**다. 일부러 단순화해 효과·권한, 임의 슬롯 호환성, 중첩 의존성, 코드 자체의 동일성 보장은 넣지 않았다. [같은 ID와 판본으로 다른 구현이 실행되는 반례](analysis-tools.ko.md#2-같은-도구-정의를-복원해도-실행-구현은-달라질-수-있다)를 함께 봐야 한다.

따라서 참조와 순서 있는 변경을 저장하는 방식은 지금도 시험할 수 있다. 각 팀이 같은 검증·편집·진단을 공유하고 외부에서 제작기까지 복구할 수 있는 범용 계약은 남아 있다. 이번 실험의 성공에는 **현재 결함을 재현한 단언**도 포함한다. W07을 구현하면 잘못된 두 명령 전송을 0건으로 고친 별도 제품 시험으로 판정을 바꿔야 한다.

## 회귀 확인

[현행 재현 문서](verification.ko.md)의 셸 블록 세 개를 다시 실행했다. 기본값·ID·폭·누름·카메라 반례가 일치했고 지정 회귀 78건과 에디터 15건이 통과했다. 다음 명령으로 두 디자인과 작업 도구의 타입 검사 및 시험 9건도 통과했다.

```sh
node_modules/.bin/tsc -p docs/features/semantic-spatial-interface/v3/foundations
TSX_TSCONFIG_PATH=docs/features/semantic-spatial-interface/v3/foundations/tsconfig.json node --import tsx --test --test-reporter=spec docs/features/semantic-spatial-interface/v3/foundations/*.test.tsx
```

[공간 분석](analysis-native.ko.md)의 CPU 실험과 기존 15건, [제작기 분석](analysis-tools.ko.md)의 편집기 27건과 주행 기록 6건은 범위가 일부 겹쳐 합산하지 않는다. 이 결과는 현행 동작을 확인한 것이다. [W01~W13](acceptance.ko.md#공통-인수표)과 v2 인수·성능 측정은 제품 구현 후 별도로 판정한다.
