# 공동 05 · 입력부터 두 뷰의 제출까지

[최종 판정과 통합 상태](integration-progress.ko.md#05-ultra) · [실행 검산](verification-05.ko.md) · [시간 귀속](../../rendering/v3/timing-05.ko.md) · [픽셀과 주기](../../rendering/v3/pixels-05.ko.md) · [02 계약](integration-contract.ko.md)

고정 입력의 근접 반응은 유지됐다. 23턴 입수 사건 한 건은 두 뷰가 공유하고, 판정은 24턴에 한 번 읽는다. 23~25턴의 수심은 100·120·100 mm다. 세 턴 모두 접촉하고 24턴만 110 mm를 넘는다. 먼 환경의 작업은 15턴에 읽은 풍속 2로 끝내며 24턴의 지면 젖음은 즉시 0.8로 바뀐다.

## 어떻게 교차 검증했나

입력 SHA-256 `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a`, 기대값 `84f430c3150edb2cd374c37c957f71cffdf06f0e35d44cf87bb9e29e6e66df93`을 유지했다. [02 산술 검사](integration-contract.check.mjs)는 확정본·표시·분기 투영을 검증한다. [05 검사](integration-verification.test.mjs)는 엔진과 렌더러의 판정 함수를 가져오지 않고, 두 시계의 원시 기록·턴별 입력과 출력·제출·사건 소비를 결합한다. 원래 03의 [8개 파일 해시](integration-progress.ko.md#03-ultra)와 04의 최종 조합을 함께 비교했다.

| 관찰 | 독립 기대와 결과 |
| --- | --- |
| 입력과 기한 | 원시 8건에서 7번만 중복이다. 소비 순서 1·3·2·4·5·6·8, 턴 23·24·25·26·27·120·124. 가상·실시간 각각 15개 요청에서 출처를 제외한 시간 공급, 시도, 통지와 확정이 일치했다. 191,667 µs에서 예산 0 뒤 추가 시간 0에 한 턴만 실행했다. |
| 확정과 읽기 | 초기 포함 125행, 출력 200개, 사건 4개. 120·60·10 Hz의 경로·실행 순번과 `before` 젖음, `same` 자세·상태, 소비한 접촉의 원래 출력 번호를 재구성했다. 입수는 23→24, 이탈은 26→26이다. |
| 공간 | [독립 경사면 시험](../../../../tests/execution-ford-verification.test.ts)은 X=0~2,000 mm의 정수 2,001점에서 높이·수심·깊음 및 수역 밖의 null을 검사했다. 두 뷰의 네 바퀴에 보낸 좌표·마스크·정수면·물보라·이탈 위치는 float32로 대조했다. Z 방향으로 일정한 격자다. [삼각형과 LOD](../../../../packages/rendering/tests/terrain.test.ts)는 별도 검사다. |
| 표시와 고정 | 표시 15회, 제시한 시각과 게시 stamp의 `scope/clock/at/revision/source`를 비교했다. 두 뷰와 공유 단계의 수락 43회는 고유 번호 1~43이다. 0·6·10·14번에 보이는 하늘의 원본은 0·15·30·119턴이다. 부분을 진행할 때의 실제 풍속·젖음과 현재 지표의 판을 따로 대조했다. |
| 복원과 실패 | 복원 전후 세대 7→8, 첫 게시 1, 미소비 효과 1·0. 높이 오류는 게시 전 거절한다. B 거절은 B만, 공유 수락 후 A 거절은 A와 B만 재시도한다. B 불명은 추가 제출 0이며 효과는 미소비다. 7개 분기의 모든 시도와 소비·잔여 목록을 검사했다. |

### 실패를 먼저 재현한 항목

1. **공동 시험의 사건 누락.** [표시 연결 시험 도구](../../../../tests/fixtures/ford-display.ts)가 입수 확정에 빈 사건 배열을 받아 판을 게시했다. 새 시험이 `Missing expected exception`으로 실패했다. 새 턴을 게시하기 전에 사건 수와 확정 출력·세대·시각을 비교하도록 수정했다. 누락·중복·다른 월드 사건·시각 변경을 각각 거절할 때 이전 판, 미소비 목록, 제출 0건이 유지된다. 올바른 입력을 다시 주고 동일 요청을 두 번 재전송해도 S·A·B 각 한 번이다. 일반 엔진에 접촉 판정 규칙을 추가하지 않았다.
2. **분할 갱신의 이전 판 읽기.** [환경광 반례와 원시 이력](../../rendering/v3/pixels-05.ko.md)을 확인했다. 30 fps·예산 5에서 17번 하늘 6·구름 5를 읽던 환경광이 18번에 6·6을 읽는다. 최종 완료 수만 비교하면 통과하던 결함이다. [순서 회귀 시험](../../../../packages/rendering/tests/frequency-order.test.ts)은 고정 주기와 주기 조절, 오래 기다린 독자도 검증한다.
3. **진단표 중복.** [WebGL 2 전체 쿼리](../../rendering/v3/timing-05.ko.md#04-webgl-2-진단표-정정)의 마스크 구간에서 중복 캡처 15건을 제외했다. 고유 번호 217건에서 본문 186건을 빼면 31건이다. 원자료와 04 판정은 유지했다.

복사본에서 월드·세대·표시 시각·입수 사건·뷰 중복·분할 중 원본·불명 후 재제출을 하나씩 바꿨다. 정상 1건 통과, 변조 7건 모두 해당 이유로 검출했다. 별도 장치 검사에서 [직전 시간 복사와 잘못 귀속한 타이머](../../rendering/v3/timing-05.ko.md#rd-02--제출과-응답)를 검출했다. 기록 장치 제출은 `recorded-only`다. 장치 완료·모니터 표시·새 레벨의 픽셀은 이 자료로 판정하지 않는다.

## 재현

저장소 루트에서 Node 24.18.0으로 실행한다. 원본이 없어도 아래 시험과 [실행 논리 검산](verification-05.ko.md#재현)이 가능하다.

```sh
E=docs/features/execution/v2
R=docs/features/rendering/v3
M=examples/rendering/execution/measure
Q=$(mktemp -d)
npm run build:core
npm run check
npm run sample:execution
EVERLIGHT_FORD_TRACE="$Q" node --import tsx --test tests/execution-ford{,-verification}.test.ts
for k in commits frames branches; do
  node "$E/integration-contract.check.mjs" --"$k" "$Q/$k.jsonl" || exit 1
done
EVERLIGHT_FORD_TRACE="$Q" node --test "$E/integration-verification.test.mjs"
shasum -a 256 "$E"/integration-{input,expected}.json "$Q"/*.jsonl
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,multi-world-clock,multi-world-snapshot,composition-frequency,multi-world-execution-inputs,multi-world-execution-restore}.test.ts
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.joint.json
EVERLIGHT_GRAVEL_SHADERS="$Q/shaders" TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json \
  node --import tsx --test examples/rendering/execution/engine-paths.test.mjs \
  "$M"/*.test.ts "$M"/*.test.mjs "$E/integration-measurements.test.mjs"
for f in "$Q/shaders"/*.wgsl; do naga "$f" || exit 1; done
node --import tsx --test tests/docs.test.ts
npm test
git diff --check
```

### 04와 05를 구분하는 방법

[측정 트리 복원기](../../../../examples/rendering/execution/measure/prepare-v2.mjs)는 `86c6b757`과 미커밋 변경을 조합한다. 05 시작 때 `timing.ts`에서 `Source mismatch`를 재현했다. 스케줄과 시험까지 달라진 파일 9개를 [추가 복원 자료](measurements/restore-03.json)로 고정했다. 모션 통합 `87589135` 이후에는 예제의 `tsconfig.joint.json`과 WebGPU의 `timer.ts`도 바뀌었다. 검증한 04 사본에서 두 원본을 복원해 03 실행 트리 9개, 렌더링 보조 파일 2개를 고정했다. 패치는 임시 복제본에서만 적용하며 [기존 매니페스트](measurements/changes.json)의 파일별 해시와 전체 트리 검사는 유지했다.

A는 03, B는 C3와 03 렌더러다. `--rendering`은 두 트리에 당시 실기 관측 도구를 추가한다. 이 B에는 05의 의존 순서 수정이 없으므로 그 이후 회귀는 현행 소스에서 따로 실행해야 한다.

```sh
pair=$(node "$M/prepare-v2.mjs" candidate3 --rendering) || exit 1
export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json
mkdir -p "$Q/previous/preflight"
(cd "$pair/A" && node --import tsx "$M/dependencies.ts" --trace) > "$Q/previous/preflight/dependencies.jsonl"
node --import tsx "$M/dependencies.ts" --trace > "$Q/dependencies.jsonl"
node "$M/verify-cycles-v3.mjs" "$Q/previous" "$Q/dependencies.jsonl" "$Q"
```

[04 기록 장치 11조건](integration-measurements.ko.md#03과-채택안의-기록-장치-비교)은 현행 루트에서도 같은 명령으로 확인한다. `dependencies.jsonl`은 30 fps의 혼합 판 수정으로 해시가 달라져야 한다. 실제 04의 시간과 이미지를 검산하려면 로컬 `artifacts/execution-v2-04/{ex,rd}`가 필요하다. 원본이 없으면 [측정표 시험](integration-measurements.test.mjs)의 범위와 구분한다.

### 전체 테스트의 고정 범위

공유 작업 트리에서 시작한 `npm test`는 4,084건 중 4,081건이 통과했다. 공개 API 관찰 도중 원본이 바뀐 두 건과 `trajectory.smooth`가 인덱스까지 전달한 한 건이 있었다. 담당 작업에서 후자를 수정한 뒤 `git ls-files --cached --others --exclude-standard`로 소스를 고정하고 의존성, 코어 빌드와 API 보고서를 별도 경로로 분리했다. 이 단계에서 공개 예제 20건과 117개 모듈의 2,624개 연산을 확인했다. 실시간으로 바뀌는 트리에서 얻은 수치를 서로 합치지 않았다.

첫 복제본에서 4,097/4,099건이 통과했다. 새 시간 검산 문서의 색인 연결을 마치고, 모션 담당자가 `tests/motion-garden.test.ts`의 삼각형에 추가한 `corners: [0, 1, 2]`를 복제본에도 반영했다. 두 원인에 대한 6건과 전체 4,099건이 모두 통과했다. 건너뜀 0건이다. `artifacts/execution-v2-05/stable/after.sha256` 5,450행의 SHA-256은 `98ac2165af0b0a88d035fa24ac977b8b8ed1e6bf9b8e9d2124c85982df38e145`다. 이후의 실기 검산기와 결과 문서는 별도로 검증한다. 다른 기능에서 바뀌는 작업본의 인수는 실제 병합 시 다시 해야 한다.

같은 소스의 독립 사본 루트에서 `npm run build:core` 뒤에 실행한다. API 예제의 증거 파일은 해당 실행에서 생성한다.

```sh
Q=$(mktemp -d)
node --import tsx scripts/check-api-examples.mjs --output "$Q/api-report.json" &&
node --import tsx packages/capability/src/main.ts --checks "$Q/api-report.json" --output "$Q/api-index.json" &&
EVERLIGHT_CHECKS="$Q/api-report.json" EVERLIGHT_CHECKED_INDEX="$Q/api-index.json" npm test
```
