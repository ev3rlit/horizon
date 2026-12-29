# UI 비교 계기판 · 01 Ultra 검산

[인수 시험 LC13·14](../../development.ko.md#acceptance) · [실행 코드](ui.probe.mts) · 2026-12-29 · 로컬 `main` `5b20bee7` · Node.js 24.18.0

**계기판 연결을 한 번 고치면 다음 입력부터 해당 계기만 바뀐다.** 열린 문서 안에서 원본 편집, 여러 출력 준비, 입력 갱신, 이력과 전달본 복원까지 가능하다. 처음 끊기는 곳은 외부 도구가 열린 위젯 문서를 찾아 변경을 전달하는 지점이다. 아래 실험은 그 지점에서 문서 객체를 직접 호출했다. 출력은 400×200 논리 프레임의 계기값까지 확인했다.

## 재현

저장소 루트에서 실행한다. CLI의 프로젝트 색인 `dist/core/api.json` 형식 3에서 두 함수의 정의와 호출 위치를 찾았다. `find example`은 0건을 반환해 `describe api`가 제시한 시험과 실제 소스를 대조했다.

```sh
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/ui/authoring --read-only
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/ui/authoring#editDocument,@everlight/editor/project#widgetDocument' --read-only
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/ui/authoring#editDocument' --read-only
node --import tsx docs/features/live-authoring/verification/01/ui.probe.mts
node --import tsx --test --test-concurrency=2 packages/editor/tests/widget-project.test.ts tests/v3-public-review.test.ts tests/v3-runtime.test.ts
```

기존 시험 15개가 통과했다. `v3-public-review` 3건은 [기준 시험](../../development.ko.md#baseline)에도 포함된다. 이 체크아웃의 루트에서 `@everlight/editor/project` 패키지명으로 직접 불러오면 `ERR_MODULE_NOT_FOUND`가 발생했다. [패키지 내보내기](../../../../../packages/editor/package.json)가 가리키는 [project.ts](../../../../../packages/editor/src/project.ts)를 직접 열어 실험에서 쓴 함수와 같은 객체임을 확인했다.

## LC13 · 입력을 바꿀 때 이력은 그대로다

[발행 예제](../../../../../examples/interface-v3/publish.ts)의 `paired`는 `ui.group` 안에 `ui.use` 두 개를 두고 `ui.input`으로 원본을 참조한다. 이미 발행된 `selected` 연결을 임시 문서에서 `current`로 되돌린 뒤 새 문서를 열어 이력이 없는 상태로 시작했다. [눈금 위젯](../../../../../examples/interface-v3/relay.ts)도 `ui.repeat` 안에서 `ui.compute`에 기존 `math.multiply → subtract → clampTo` 합성을 넣는다. 새 계산 문법은 필요 없었다.

| 바꾼 것 | 원본판 | 기대와 일치한 세 계기 |
| --- | ---: | --- |
| 초기 고정값 75, 현재값 10, 선택값 40 | 0 | 75, 75, 10 |
| `body.children.comparison.inputs.b`를 키로 찾아 `current → selected` | 1 | 75, 75, 40 |
| 외부 선택값만 `40 → 60` | 1 | 75, 75, 60 |
| 연결 변경 취소 | 2 | 75, 75, 10 |
| 재적용 | 3 | 75, 75, 60 |
| 저장본을 새 문서로 복원하고 같은 입력을 공급 | 0 | 75, 75, 60 |
| 복원한 문서에 선택값 37 공급 | 0 | 75, 75, 37 |

- [문서](../../../../../packages/engine/src/ui/authoring.ts)의 `editDocument`가 원본, 검증 계획, 이력과 명령 결과를 소유한다. [위젯 편집기](../../../../../packages/editor/src/panels/widget-document.ts)의 `open`은 `ui.compile → prepare → commit`으로 뷰별 실행을 만들고 [layoutFrame](../../../../../packages/game-ui/src/portable.ts)으로 표시 항목을 계산한다. [presentation](../../../../../packages/engine/src/ui/navigation.ts)의 `publish`는 기존 실행의 `update`를 거쳐 새 프레임을 만든다. 이때 문서 객체와 저장 JSON은 그대로였다.
- `save`는 `ui.pack`으로 도달 가능한 정의와 의존성을 묶는다. `restoreWidgetDocument`에서 의존 패키지 버전이 다르면 복원이 거절됐다. 정상 복원한 문서는 과거 취소 이력이나 쓰기 권한을 상속하지 않았고, 뷰를 닫으면 구독자 수가 0이 됐다. 디스크 쓰기는 시험하지 않았다.

## LC14 · 원본 확정과 출력 성공의 차이

| 주입한 조건 | 확인한 결과 |
| --- | --- |
| 허용 범위 밖의 경로, 승인 권한 없는 검토자 | 각각 `ui.denied`. 원본판 0 유지 |
| 먼저 준비된 A 뒤에서 B의 준비 함수가 예외 발생 | `engine.failed`. A 폐기 1회, 원본판 0과 기존 세 계기 보존 |
| C가 원본 확정 직후 `commit`에서 동기 예외 발생 | 원본판 1, `committed=true`, `failedViews=['C']`. 정상 뷰는 40으로 갱신 |
| D가 취소 결과를 받아 반환한 뒤 비동기 출력 실패 | 원본판 2, `failedViews=[]`. 뒤늦은 실패는 실험의 별도 Promise에서만 확인 |
| 동일 `apply` 재전송, 같은 ID로 내용 변경, 이전 판에 새 ID 사용 | 첫 경우는 같은 결과를 반환하고 재실행하지 않았다. 뒤 두 경우는 `ui.conflict` |
| 성공한 편집을 `reviewer`로 다시 제안, 마지막 취소를 같은 ID로 재시도 | 각각 `ui.conflict`와 `ui.history`. 앞의 `apply`와 재시도 동작이 다르다. |

출력 실패는 `follow`에 연결한 시험용 소비자가 일으켰다. 실제 장치 손실이나 픽셀 표시는 미실행이다. 뷰는 `sample` 모드로 열었고 외부 게임 명령 실행기를 설치하지 않았다. 실제 에이전트나 공통 세션을 통한 변경·중지·재접속은 검증 대상에 남아 있다.

## 02가 결정할 경계

1. **공통 연결.** 문서 소유자에게 변경을 전달하고 처리 상태와 결과를 읽는 경로를 모델과 공유한다. 승인과 이력은 기존 문서에 맡긴다. 전송 재시도와 사용자가 새로 요청한 취소를 어떻게 구별할지 정한다.
2. **출력 관찰.** 같은 원본판 1에서 40과 60이 모두 유효하다. 원본판만 비교하면 후자를 놓친다. 뷰별 입력 변화와 실제 출력 여부를 어떻게 관찰할지 정한다. 동기 실패 목록이 비어 있어도 기기 표시를 증명할 수 없다. 관찰 때문에 다음 작업을 멈출 필요는 없다.
3. **독립성의 범위.** Node의 `registerHooks`로 실제 해석된 모듈 URL을 세었다. 계기판 실행 중 TALUS 경로는 0개였다. `everlight-engine/ui`만 열어도 [UI 식](../../../../../packages/engine/src/ui/definition-values.ts) → [공용 연산](../../../../../packages/engine/src/operation/index.ts) → [형상 연산](../../../../../packages/engine/src/operation/modifier-faces.ts)을 거쳐 `modeling` 아래 `edits`, `geometry-contact`, `quality`, `topology` 4개가 잡힌다. 위젯 문서를 구동한 뒤에도 4개, 마지막에 에디터의 `project.ts`까지 열면 누적 27개다. 모델링 문서와 차량 없이 기능을 실행할 수 있다. 모델링 모듈이 전혀 없는 배포물까지 요구한다면 별도로 번들 의존성을 확인해야 한다.
