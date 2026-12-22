# Everlight 선언형 테스트 프레임워크

[피처 목록](../README.md) · [제안서](proposal.ko.md) · [개발 순서와 완료 기준](development.ko.md) · [구현 및 검증 기록](../../implementation/testing-framework-progress.ko.md) · [설계 헌법](../../../rule/constitution.md)

**체력 100에서 피해 30을 받으면 70이 남아야 한다.** 피해를 20으로 잘못 입력해도 재생한 결과는 매번 80이고 체력 범위도 유효하다. 0.5초의 기대값을 따로 선언하면 이 오류를 잡을 수 있다.

1~2단계는 공개 모듈 `everlight-engine/testing`과 CLI에서 사용할 수 있다. 계산식과 게임 규칙에 같은 연산을 쓰며, 기대값은 게임 명세에서 정한다. [테스트 선언](../../tests.schema.json)과 [실행 보고서](../../testReport.schema.json)의 파일 형식은 JSON과 YAML이다.

## 저장소에서 바로 실행하기

Node.js 24와 저장소의 개발 의존성이 필요하다. 저장소 루트에서 [정상 묶음](examples/health.tests.yaml)과 [결함 묶음](examples/wrong-hit.tests.yaml)을 차례로 실행한다. 두 파일은 피해 입력 하나만 다르다.

```sh
dir=docs/features/testing-framework/examples
node --import tsx packages/cli/src/main.ts run test -f "$dir/health.tests.yaml" --json
node --import tsx packages/cli/src/main.ts run test -f "$dir/wrong-hit.tests.yaml"
```

정상 실행은 종료 코드 0으로 끝난다. `hit`의 체력은 `[100, 70, 70]`, `rest`는 `[100, 100]`이다. 두 번째 명령은 의도대로 종료 코드 1을 반환한다.

```text
test.mismatch · runtime · tests.0.checks.1 · hit · Player.hp · 500000 µs · 입력 커서 1 · 기대 70 · 실제 80
  docs/features/testing-framework/examples/wrong-hit.tests.yaml:34:9 · exact · test.mismatch
  docs/features/testing-framework/examples/wrong-hit.tests.yaml:24:11 · exact · test.mismatch
```

첫 위치는 원본 조건이고 두 번째 위치는 관측 시각에 처리한 입력이다. 경로의 배열 번호는 0부터 센다. `cursor`는 처리한 입력 수다. 위 출력은 첫 입력 직후를 가리킨다. 동일한 묶음에서 실패한 ID만 재실행할 수 있다.

```sh
node --import tsx packages/cli/src/main.ts list tests -f "$dir/wrong-hit.tests.yaml"
node --import tsx packages/cli/src/main.ts validate tests -f "$dir/wrong-hit.tests.yaml"
node --import tsx packages/cli/src/main.ts run test hit -f "$dir/wrong-hit.tests.yaml" --json
```

| 명령 결과 | 종료 코드 | 읽을 위치 |
| --- | --- | --- |
| 전부 통과 | 0 | `value.cases`에 선언 순서대로 판정과 관측이 담긴다. |
| 일부 실패 또는 취소 | 1 | 첫 실패는 `error`와 `locations`, 전체 결과는 `observed.cases`에 있다. |
| 잘못된 선언·존재하지 않는 ID·한도 초과 | 1 | `error.code`와 `error.path`를 확인한다. 잘린 성공 보고서는 발행하지 않는다. |

`--json`은 표준 출력에 한 줄을 쓴다. 사람이 읽는 실패 설명은 기본 형식에서 표준 오류로 나간다. `validate tests`는 실행 전 선언과 연결을 검사하므로 결함 예제도 검증을 통과한다. 판정은 `run test`에서 확인한다. 저장한 보고서를 검증할 때는 응답에서 `value` 또는 `observed`만 추출해 `validate test-report -f report.json`으로 전달한다.

## 배포 파일로 독립 프로젝트에서 실행하기

저장소 루트에서 아래 블록을 실행한다. 현재 소스로 두 패키지를 생성하고 새 임시 프로젝트에 설치한다. 예제 파일은 CLI 패키지에 들어 있다.

```sh
npm run package:core
npm --prefix packages/cli run build
repo="$PWD"
project=$(mktemp -d)
cd "$project"
printf '%s\n' '{"private":true,"type":"module"}' > package.json
npm install --ignore-scripts --no-audit --no-fund --no-package-lock \
  "$repo/artifacts/everlight-engine-0.2.0.tgz" \
  "$repo/artifacts/cli/everlight-cli-0.1.0.tgz"
cp node_modules/@everlight/cli/examples/health.mts .
cp node_modules/@everlight/cli/examples/health.tests.yaml .
cp node_modules/@everlight/cli/examples/wrong-hit.tests.yaml .
node health.mts
./node_modules/.bin/everlight run test -f health.tests.yaml --json
./node_modules/.bin/everlight run test -f wrong-hit.tests.yaml --json
./node_modules/.bin/everlight run test hit -f wrong-hit.tests.yaml
```

[TypeScript 예제](examples/health.mts)는 공개 경로만 가져와 정상 결과 `normal`, 결함 결과 `failed`, 재실행 결과 `retry`를 출력한다. 마지막 두 CLI 명령의 예상 종료 코드는 모두 1이다. 저장소에서 `npm run test:consumer` 이후 `npm --prefix packages/cli run test:consumer`를 실행하면 설치 경로, 선언 타입, 실제 배포 파일과 이 세 결과를 자동 대조한다.

## 선언을 합성하는 방법

계산 테스트는 행마다 같은 단계를 순서대로 평가한다. 다음 코드는 설치한 프로젝트에서 `node --input-type=module`로 실행할 수 있다. `plan.run('armor.block')`은 두 번째 행만 실행한다. CLI에서는 `run test armor.block`을 쓴다.

```js
import { add, equals, maximum, multiply, ref } from 'everlight-engine/composition'
import { calculationTest, compileTests, expect, stage, suite } from 'everlight-engine/testing'

const damage = stage('damage', maximum(0, add(ref('attack'), multiply(-1, ref('defense')))))
const expected = expect(equals(ref('damage'), ref('expected')))
const armor = calculationTest('armor', [
  { id: 'hit', inputs: { attack: 100, defense: 30, expected: 70 } },
  { id: 'block', inputs: { attack: 50, defense: 50, expected: 0 } },
  { id: 'weak', inputs: { attack: 10, defense: 50, expected: 0 } },
], [damage], expected)
const plan = compileTests(suite(armor))
console.log(plan.run('armor.block'))
```

- `suite`로 선언, 선언 배열, 다른 묶음을 합친다. 원본을 바꾸지 않고 입력이나 검사만 교체해 파생 사례를 만든다. 테스트와 행 ID는 각각 자신의 범위에서 유일해야 한다.
- `expectStage('resist', ...)`는 해당 단계 직후 검사한다. 중간 계약이 없으면 최종 불일치와 단계별 값만 확정할 수 있다. [단계별 피해량 시험](../../../tests/testing-calculation.test.ts)이 150과 160을 구분한다.
- `compileTests(source, options)`는 실행 전에 전체 묶음을 검사한다. 등록한 호스트 연산이나 프로세서는 버전과 타입·의존성 계약으로 연결한다. 문서 안에서 코드를 실행하지 않는다. `compileTestsResult`와 `executeTests`는 엔진의 `Result`를 반환한다. 실행에 성공해도 `value.passed`가 거짓이면 기대 조건을 만족하지 못했다.
- `compileTests(...).replay('hit')`는 동일한 입력과 시드를 가진 독립 재생 계획을 제공한다. 직접 `create()`한 실행기는 호출자가 `dispose()`한다. `run()`이 만든 실행기는 취소·오류 때도 러너가 해제한다.

## 언제 무엇을 검사하는가

| 선언 | 관측 또는 판정 범위 |
| --- | --- |
| `expectAt(seconds(t), condition)` | 시각 t의 처리가 끝났을 때 확인한다. 시작·종료, 예약, 입력, 관측 격자에 없는 시각은 `recording.samples`로 요청한다. 관측이 없으면 `test.missing`이다. |
| `expectAfter(i, condition)` | 0부터 센 입력 i가 처리된 직후를 검사한다. 같은 틱의 두 명령을 구분한다. |
| `invariant(condition)` | 각 입력 직후와 그 외 관측 프레임에서 검사한다. 명령 내부 단계와 관측 사이의 값까지 보장하지 않는다. |
| `expectRejection(i, code, ...refs)` | 해당 입력의 미처리 거부 종류와 코드가 일치하고 모든 보호 필드의 전후 값이 같아야 한다. |
| `expectCount(event, n)` | 완료한 기록 전체에서 이름이 같은 출력 또는 지정한 대상과 종류의 효과 변경을 센다. 사건의 `frame`은 발행 묶음의 마지막 관측 번호다. |
| `withContext(test, { program, values, bindings })` | 사례별 컨텍스트를 계산해 단위가 맞는 수치 초기값으로 한 번 투영한다. 실행 도중의 반응형 연결은 제공하지 않는다. |

`recording.step`은 관측 간격이다. 실제 규칙 실행 간격은 게임의 `frequency` 또는 `every`로 정한다. [시간 시험](../../../tests/testing-time.test.ts)은 초당 네 번 수확하는 게임에서 관측을 늘려도 수확이 늘지 않는지 검사한다. 입력과 선언 시각은 초, 보고서의 `tick`은 마이크로초다.

월드 사례의 `columns`는 관측을 요청한 열 목록이다. `trace`에서 해당 열의 입력 전후 값, `events`에서 출력·효과·결정·오류를 찾을 수 있다. 저장한 보고서의 프레임·사건 수, 입력 커서, 관측 열의 일치는 SDK의 `testReportSchema`와 CLI의 `validate test-report`가 검사한다. `run({ signal, onFrame, maxReportNodes })`로 관측 경계에서 취소하거나 결과 크기를 제한한다. 기본 한도는 데이터 노드 250,000개, 최댓값은 4,000,000개다. 정리가 실패하면 `test.cleanup`을 원래 실패와 함께 보존한다.

## 설계와 후속 범위

[개발 명세](development.ko.md)는 기존 재생과 입력 관측의 차이, [제안서](proposal.ko.md)는 장기 설계를 설명한다. [개발 지시서](../../testing-framework-development-prompt.ko.md)의 13개 인수 조건은 [검증 기록](../../implementation/testing-framework-progress.ko.md)과 연결된다. 범용 시나리오, 입력 자동 생성·축소, 대규모 측정과 장애 주입, 에디터·AI 통합은 3~6단계에 남겨 두었다.
