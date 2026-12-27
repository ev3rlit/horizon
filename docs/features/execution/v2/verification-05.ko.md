# Execution v2 · 05 독립 교차 검증

[실행 진행 기록](progress.ko.md#05-ultra) · [공동 판정](integration-progress.ko.md) · [02 계약](contract.ko.md) · [04 측정](measurements.ko.md)

**EX-01~05의 고정 입력 범위는 공동 검증에 인계할 수 있다.** 실행의 독립 검산과 집중 검사에서 계약 위반이나 불일치를 발견하지 않았다. 04에서 채택한 동결 처리 변경은 예산 3의 배분 비용 목표를 충족했다. 다음 기한만 연달아 조회하는 경로는 느려졌다. 실시간 주행과 장치 시간은 이 검사로 판단하지 않는다.

## 기준과 판정

2026-12-27 KST. `main` `7a650d61` 위의 미커밋 구현을 검사했다. 04에서 측정한 C3의 `packages/engine/src/{execution,worlds}`와 작업 트리를 폴더별로 대조해 차이가 없었다. [lane.ts](../../../../packages/engine/src/execution/lane.ts)의 SHA-256은 `de1466051df6473556df74292d7fe0bb14300d4811129c62c1e159511833bda9`다. 실행 기능을 담은 변경은 아직 기준 커밋에 없다. Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2를 사용했다.

| 범위 | 직접 검산한 결과 | 판정 |
| --- | --- | --- |
| EX-01 배분 | 60회 공급한 두 월드의 예산 0·1·2·3·4에서 각 월드의 확정 수는 각각 0·30·60·90·120건이었다. 예산 3은 등록 역순·이름 변경에도 최대 차이 1, 세 월드 예산 4는 80/80/80이다. W 우선순위 10의 60/120도 재현했다. | 통과 |
| EX-02 시간·보관 | 500 ms를 한 번 공급한 뒤 0·1·119·0턴을 관측했다. 100 ms의 가상 시간 한도에서는 2턴 뒤 22턴을 보충했다. 숨김·정지에서 118턴, 숨겨도 공급받는 배경 한도 0에서 238턴을 보충했다. 보관 한계와 재공급은 [스케줄러 시험](../../../../tests/multi-world-execution-scheduler.test.ts)에서 확인했다. | 통과 |
| EX-03 입력 | 50,000 µs와 1초에서 각각 −1·0 µs는 해당 기한, +1 µs는 다음 60 Hz 기한에 소비했다. 동시 입력 2·1·1은 1·2로 한 번씩 읽었다. [온라인 시험](../../../../tests/multi-world-execution-inputs.test.ts)은 256/128건 배압, 충돌·재전송과 사전 입력 동치를 검사했다. | 통과 |
| EX-04 복원 | 500 ms 예제의 저장 위치 1~60에서 시간·호출 순번·회전 커서·미소비와 중복 기록·기한 카운터를 검산했다. 별도 프로세스로 JSON을 넘겨 후속 통지 1,770건과 최종 상태를 비교했다. 8,000 µs 마감, 50,000 µs에 0·1·6턴 처리 뒤의 재개도 검산했다. [복원 시험](../../../../tests/multi-world-execution-restore.test.ts)에서 다른 유효 ID로 바꾼 커서와 잘못된 등록을 거부하고 기존 소유자를 보존했다. | 통과 |
| EX-05 공동 입력 | [원본 명령](integration-input.json) 8건의 시각·범위·세대·본문을 실제 수락 목록과 대조했다. 7번은 중복이고 1·3·2·4·5·6·8번을 각각 23·24·25·26·27·120·124턴에 소비했다. 초기 행을 포함한 확정 125행에서 누락·중복이 없었다. 접지·수심·제출은 [공동 검증](integration-progress.ko.md)에서 다룬다. | 통과 |

[논리 검사기](verification-05.mjs)는 Node 표준 모듈만 사용한다. 시드 17의 [실행 프로브](execution.probe.mts) 29행 중 순회 17조건의 확정 3,396건을 별도로 계산했다. n번째 기한은 `floor((25000n+1)/3)` µs다. 같은 자격의 소유자는 ID 순환열에서 예산만큼 읽는다. 새로 받은 시간을 미완료 요청에 섞지 않고 직전 구간의 마지막 기한을 처리한 다음 요청 번호를 올린다. 각 턴의 작업·출력·세대·상태를 비교하고 누적 바람 변위만 닫힌 식과의 절대 오차 `<10⁻¹²`를 허용한다.

원본을 보존하고 복사본에서 예산 3을 매번 EWE로 배분하거나 명령 3번을 지우거나 120턴에 수락된 채집의 소비를 누락시켰다. 별도로 23번째 저장 커서를 바꾸고 복원 후 첫 출력에 옛 세대를 넣었다. 다섯 건 모두 검사기가 거부했다. 구세대 출력 주입은 관측 이력에서 검출한 사례다. 스케줄러가 오래된 입력을 직접 거부하는지는 복원 시험에서 따로 확인했다.

## 비용 재집계

[비용 검사기](verification-05.cost.mjs)는 04 집계기와 벤치마크 코드를 불러오지 않는다. M1 Max 10코어에서 측정한 [대조군](measurements/control.json)과 세 후보의 실행 일지·표본 파일 해시, 입력과 소스 식별자, 부하 상한 7.5, 시작 순서, 예열과 표본 수를 검사했다. 원시 배열에서 `ceil(N × p)`번째 값을 읽고 각 조건의 AB·BA 교대 8쌍을 다시 계산했다. 256개 프로세스에서 26개 지표의 값 491,520개를 읽었다. 파생 합계와 한 표본당 후속 제출 5회가 포함되므로 독립 시행 수로 해석하지 않는다.

| 세트 | 예산 3 배분 p50 개선율 · 승리 | p95가 10% 넘게 증가한 쌍 번호 · 배분 / 통합 / 단독 예산 1 | 판정 |
| --- | --- | --- | --- |
| 03 대조군 | 0.56% · 5/8 | 3 / 1·3·5 / 없음 | 변동 확인 |
| [후보 1](measurements/candidate1.json) | 21.95% · 8/8 | 없음 / 1·3·6 / 2·4·5 | 기각 |
| [후보 2](measurements/candidate2.json) | 17.41% · 7/8 | 7 / 1·2·4 / 없음 | 기각 |
| [후보 3](measurements/candidate3.json) | 12.20% · 8/8 | 없음 / 1 / 5 | 채택 유지 |

후보 3의 통합 `onlineAndDraw` 개선율은 0.33%로 대조군 변동 범위에 있다. 단독 `budget1`은 8.50% 개선했다. 두 지표 모두 p95 허용 한도 1쌍을 소진했다. 보조 지표 `deadline4096`은 2.35% 느려졌으며 0/8승, p95 초과 1·8번이다. [사전 고정 기준](measurements/target.json)에 따라 이 지표는 채택 조건에서 제외돼 있다.

해시 검사와 별개로 통합 합계에 1 ms 추가, 최초 실행을 측정값에 추가, 주 지표 첫 쌍의 p95에 p50 기입을 각각 주입했다. 세 건 모두 거부했다. 제품 코드를 바꾸지 않았고 04의 후보 한도를 유지해 추가 계측을 하지 않았다.

## 재현

공동 담당자가 코어를 빌드한 뒤 저장소 루트에서 실행한다. `F`에는 [공동 실행 시험](../../../../tests/execution-ford.test.ts)으로 새로 만든 실제 이력을 지정한다. 이번에는 `artifacts/execution-v2-05/start`를 사용했다.

```sh
E=docs/features/execution/v2
D=$(mktemp -d)
F="$D/ford"
mkdir -p "$F"
EVERLIGHT_FORD_TRACE="$F" node --import tsx --test tests/execution-ford.test.ts
node --import tsx "$E/execution.probe.mts" --trace > "$D/trace.jsonl"
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx tests/multi-world-execution-replay.mjs write > "$D/prefixes.json"
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx tests/multi-world-execution-replay.mjs read < "$D/prefixes.json"
node "$E/verification-05.mjs" "$D/trace.jsonl" "$D/prefixes.json" "$F"
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,multi-world-clock,multi-world-snapshot,composition-frequency,multi-world-execution-inputs,multi-world-execution-restore}.test.ts
git diff --check
```

논리 검사와 별도로 아래 명령은 [04의 로컬 원본](measurements.ko.md#재현)과 후보 3의 변경 파일을 요구한다. 원본이 없으면 재집계는 미확인이다. 보고서만으로 재계산을 대체하지 않는다.

```sh
O=artifacts/execution-v2-04/ex
node docs/features/execution/v2/verification-05.cost.mjs "$O"
diff -qr "$O/C3/packages/engine/src/execution" packages/engine/src/execution
diff -qr "$O/C3/packages/engine/src/worlds" packages/engine/src/worlds
```

이번 검증의 로컬 경로는 `artifacts/execution-v2-05/ex/`다. `logic.json`과 `cost.json`에 집계, `focused-rerun`에 82건 통과를 보관했다. 공동 빌드와 전체 회귀 판정은 [공동 기록](integration-progress.ko.md)을 따른다.

| 원자료 | SHA-256 |
| --- | --- |
| `integration-input.json` | `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a` |
| `trace.jsonl` | `0d38a59628adc5333def8bf4ce3d3951c848fe37c08e7d6c396bf77a6a2fbe6a` |
| `prefixes.json` | `aebd8eb9cf414575a33b0fb992ea410317fc70bf3068b0cfc565b274e90d82d8` |
| `commands.jsonl` | `21687590d90f5ebd42c2c2ea1739a811e79627eeae441cc2c39e02b20b88748b` |
| `commits.jsonl` | `f3b023f8608369094cec63adc389c8e05399e4d6592765fdff1d4c12974671e1` |
