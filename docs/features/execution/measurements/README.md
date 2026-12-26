# 04 측정 방법

[실행 비용과 채택 근거](results.ko.md) · [화면과 지연](quality.ko.md) · [요약 수치](readings.json) · [공동 진행 기록](../progress.ko.md#persistent-04) · [GPU 멈춤 기록과 장치 실행 제한](../../rendering/v1/progress.ko.md#gpu-멈춤)

**재현을 시작할 때** 아래 [03과 04 재구성](#replay-04)부터 실행한다. 이 페이지의 앞부분은 비교 전에 정한 판정 기준이다. 조건을 추가한 순서도 남겼다. 현재 [재구성 스크립트](../../../../examples/rendering/execution/measure/prepare.mjs)는 [05의 수정](verification-changes.json)을 먼저 분리한다. 03과 05를 비교할 때는 [최종 검증 절차](verification.ko.md)를 따른다.

## 측정 전 고정한 기준

기준은 2026-12-26 `708aa0f9`의 작업 트리에 있던 03 구현이다. 이 커밋만 체크아웃하면 미커밋 구현이 빠진다. 실험 도구와 입력은 비교하는 양쪽에서 같은 파일을 사용한다. 속도와 픽셀 오차를 측정하기 전에 아래 판정 규칙을 정했다.

- [전투 입력](../../../../examples/rendering/execution/battle.ts)은 시드 17, 공격 10,000 µs, 바람 전환 250,000 µs, 종료 500,000 µs다. 무작위 입력을 추가하지 않는다. 기한을 시작점에서 반올림한 정수 µs와 대조하고, 사건 순서와 판을 빠짐없이 비교한다. 60개 확정본, 120·60·10 Hz 작업 60·30·5회, 접촉 2회, 공격 1회, 동쪽 이동량 1.5 m(오차 10⁻¹⁰ m), 표시용 연산 61회가 유지돼야 한다. 늦은 소비자나 다시 보낸 요청이 작업을 더 실행해도 기각한다.
- 첫 비교는 03의 0·125·140·160·175·500 ms, 16×16, 8 Hz, 4분할, 예산 0 이후 1이다. 첫 부분 위치와 완료 순서는 0·1·2·3·0·1, 1·1·1·1·5·5다. 밀린 목표를 한 번에 처리할 때와 한 시각씩 처리할 때를 따로 잰다. 판 보존량은 실행 저장본의 실제 이력과 마지막 요청에 담긴 참조를 구분한다.
- 단일 프로세스의 냉시작, 예열 뒤 새 뷰의 첫 프레임, 이후 프레임을 분리한다. 각 표본을 정렬해 `ceil(p × N)`번째를 쓴다. 구간 p50·p95·p99와 표본 수를 보존한다. 100개 미만의 p99는 표본 최대일 수 있다. 측정 밖 검증과 강제 GC는 구간 시간에 넣지 않는다. 프로세스 메모리, 자료 크기, 렌더러의 자원 추정치와 실제 GPU 상주량은 서로 다른 수치다.
- CPU 후보는 프로파일 후 한 변수만 바꾼다. 순서를 바꾼 독립 프로세스 비교를 5쌍 이상 실행한다. 목표 구간 p50 개선율의 중앙값이 5% 이상이고 80% 이상 승리해야 한다. p95가 반복해서 10% 넘게 나빠지거나 의미·품질이 달라지면 기각한다. 통합 뒤 처음 상태와 다시 비교한다. 잡음이 큰 p99만으로 채택하지 않는다.
- 1차 프로파일 뒤 비교 순서를 정했다. 양쪽 프로세스마다 첫 실행을 분리하고 30회 예열 뒤 160회씩 잰다. A→B와 B→A를 교대로 8쌍 실행한다. 목표 구간의 p95가 10% 넘게 악화된 쌍이 2개 이상이면 기각한다. 같은 판정으로 재시도하려면 원인과 바꾼 조건을 따로 남긴다. 목표 구간은 셰이더 선언에 `open2`, 포트 계약에 `publish60`, 기한 탐색에 `deadline4096`, 월드 상태 분리에 `batch`다.
- 기한 탐색 비교에서 `budget1`의 p95가 늘어 이 구간을 따로 확인한다. 미처리 요청 검증 비용을 바꾸는 후보의 목표는 `budget1`이다. 통합 전후의 주 지표는 6회 진행과 6회 제출의 합 `onlineAndDraw`로 둔다.
- 표시 속도는 60 fps로 고정하고 0부터 500 ms까지 31번 요청한다. 8 Hz·4분할·기본 해상도·한 뷰에서 각각 갱신 주기, 분할 수, 해상도와 뷰 수 하나만 바꾼다. 설정 실험과 코드 전후 비교를 분리한다. 요청부터 제출까지의 CPU 시간, 제출 후 동기화를 포함한 경과 시간, 장치가 보고한 GPU 시간은 별도로 기록한다. 새 프레임 번호와 일치하지 않는 타이머는 누락으로 처리한다.
- 실제 장치는 먼저 단색 Field 0.2와 0.8을 같은 위치에서 CPU와 비교한다. `r32float` 또는 `rgba32float`의 최대 절대 오차는 10⁻⁶이다. 전투의 공간 격자와 하늘 출력을 읽을 때 8비트 부호화 오차는 채널당 1단계까지 허용한다.
- 낮 장면은 [작업장 전경](../../../../examples/rendering/physical/wide.scene.ts) 하나다. 고정 구간 후 같은 위치에서 시작하는 같은 카메라 경로를 사용한다. 각 API 안에서 같은 크기의 기준 화면과 비교한다. 8비트 RGB의 정지 구간 평균 절대 오차와 이동 구간 연속 프레임 차분의 평균 절대 오차를 따로 잰다. 후자는 정상적인 카메라 이동을 제거하려고 기준 영상의 같은 두 시점 차분을 뺀다. 개별 픽셀의 큰 편차도 남긴다. 화면이 비었거나 값이 유한하지 않으면 실패다.
- 동일 설정의 코드 변경은 두 오차 **각각 0.25단계 이하**, 99백분위 절대 편차 1단계 이하, 확정·완료 이력과 갱신 지연 변화 0프레임을 요구한다. 품질 설정을 바꿀 때는 같은 API의 60 Hz·1분할을 참조한다. 두 평균 **각각 1단계 이하**이고 추가 지연 1프레임 이하일 때만 기본값 후보로 검토한다. 해상도 실험은 픽셀 수까지 같게 맞춘 별도 기준을 둔다. 두 API 사이의 차이는 원인 분석용으로 분리한다. 측정이 한 장치뿐이면 그 장치 밖의 성능을 추정하지 않는다.
- CPU·기록 장치 검사를 먼저 마치고 실제 장치는 전용 실행기 한 개로 검증한다. 한 번에 한 API와 한 장면만 연다. 타임아웃과 장치 손실은 결과에 남긴다. 멈춤 징후가 있는 실험은 중단한다. 밤 장면은 실행하지 않는다.

### 낮 장면 프로파일 뒤 정한 추가 비교

새 월드 검증용 장면 준비를 줄이는 후보는 두 뷰의 작은 하늘만으로 평가할 수 없다. 작업장 전경을 한 뷰, 320×180, 8 Hz·4분할로 열어 기록 장치에서 31프레임 예열 후 새로 연 뷰 6개의 이후 프레임 180개를 잰다. 한 번에 한 프로세스로 8쌍을 비교한다. 목표는 두 번째 이후의 제출 시간이고 승리·개선율·p95 기준은 같다. 두 API에서 실제 효과와 픽셀 오차를 다시 확인한다. 렌더러를 다시 열 때 생기는 타이머 충돌은 프레임 번호와 일치하는 표본 수로 판정한다.

### 보존량을 본 뒤 정한 추가 비교

예산 1로 진행한 60개 경계에서 이력 최대 91판, 완료 뒤 5판을 관측했다. 추가 후보의 목표는 진행 중인 저장본의 최대 이력 수와 직렬화 크기를 각각 절반 이하로 줄이는 것이다. 기존 비교와 같은 8쌍을 쓰며 `budget1`의 p50 중앙값이 5% 넘게 증가하거나 p95가 10% 넘게 악화된 쌍이 2개 이상이면 기각한다. 줄여도 되는 항목은 소비가 끝난 내부 출력 이력뿐이다. 모든 확정본, 선택한 판, 읽지 않은 사건과 미래 입력, 완료 후 저장본, 중간 저장과 재개의 결과를 대조한다.

### 화면을 읽은 뒤 정한 추가 비교

8 Hz·1분할의 전환 지연은 0이지만 경로 전체에서 기준보다 최고 7프레임 늦었다. 같은 한 부분을 30 Hz로 요청해 원래의 품질 기준을 적용했다. 두 API가 모두 통과했다. 다음 실험은 이 설정에서 반사 프로브의 지도 너비만 128에서 64로 줄인다. 같은 API의 기존 60 Hz·1분할·128 기준 영상과 비교한다. 정지·이동 오차와 지연 기준은 그대로다. 동기화까지의 경과 시간 p50이 두 API에서 각각 5% 이상 줄고, p95가 10% 넘게 늘지 않아야 한다. 독립 브라우저로 순서를 바꿔 한 번 더 확인한다. 한 장면의 설정만 선택하며 전체 엔진의 기본값을 바꾸지 않는다.

### 통합 재측정에서 발견한 변동

두 번째 통합 비교는 다른 작업이 동작하는 동안 1분 부하 평균이 13~15였고, 진행과 제출 합계 p95가 두 쌍에서 기준을 넘었다. 이 반복은 실패로 보존한다. 추가로 03의 **같은 코드끼리** 8쌍을 비교해 측정 자체의 변동을 확인한다. 10코어에서 시작 시 1분 부하 평균이 7.5 이하가 되면 같은 순서의 통합 비교를 한 번 더 진행한다. 쌍별 부하를 남기며 개별 표본을 제외하지 않는다. 주 지표와 문턱은 최초 결정대로 유지한다.

해당 반복 이름은 `control`과 `quiet`다. 마지막 비교는 시작 부하 6.75에서 실행했다. 두 실험의 각 프로세스 직전과 직후 1분·5분·15분 부하 평균은 [측정 요약](readings.json)의 `loads`에 있다. `quiet` 재현 시 새로 준비한 `R`에서 `node "$P/pairs.mjs" "$R" cpu quiet`를 실행한다.

<a id="replay-04"></a>

## 03과 04 재구성

저장소 루트에서 설치된 의존성과 Node 24.18.0을 사용했다. 아래 셸은 같은 세션에서 순서대로 실행한다. [prepare.mjs](../../../../examples/rendering/execution/measure/prepare.mjs)는 임시 디렉터리에 실행에 필요한 파일을 복제하고 `node_modules`만 링크한다. [변경별 패치와 전후 SHA-256](changes.json)으로 04의 채택분을 역적용해 `before`를 만들고, 선택한 후보를 적용해 `after`를 만든 후 둘 다 컴파일한다. 패치 대상이 달라지면 중단한다. 작업 트리와 Git 인덱스는 변경하지 않는다. 현재 예제와 장면, 의존성 등 패치 밖의 파일은 양쪽에서 공유하는 조건이다. 다른 기기·빌드에서 얻은 절대 시간을 이 표와 섞지 않는다.

```sh
set -e
node -v
npm run build:core
npm run sample:execution -- sky
npm run sample:execution
P=examples/rendering/execution/measure
R=$(node "$P/prepare.mjs" combined)
echo "$R"
(cd "$R/before" && npm run bench:execution -- record "$R/before.json")
(cd "$R/after" && npm run bench:execution -- record "$R/after.json")
cmp "$R/before.json" "$R/after.json"
for phase in before after; do
  (cd "$R/$phase" && TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json \
    node --import tsx "$P/checkpoints.ts") > "$R/checkpoint-$phase.json"
done
cmp "$R/checkpoint-before.json" "$R/checkpoint-after.json"
node "$P/pairs.mjs" "$R" cpu integrated
```

- [pairs.mjs](../../../../examples/rendering/execution/measure/pairs.mjs)는 별도 프로세스에서 홀수 쌍은 기준 먼저, 짝수 쌍은 후보 먼저 실행한다. `$R/cpu`에 16개 원시 결과, `comparison.json`, 구간별 호스트 부하 `load.json`을 쓴다. 같은 이름의 결과 디렉터리가 있으면 중단한다. 다시 측정할 때 새 `R`을 만든다. `cpu`는 30회 예열과 160회 측정이다. `budget`과 `deadline`은 120회 예열과 1,600회 측정이고 `mock`은 낮 장면의 기록 장치 실행이다.
- 단독 후보는 `combined` 자리에 `wgsl`, `ports`, `record`, `history`, `due`, `refill`, `preview`, `timing` 중 하나를 쓴다. `control`은 양쪽 모두 03이다. **요약의 `integrated`가 최종 통합본**이고 `combined`라는 초기 표본은 이력 정리 전이다. `previewFinal`은 `prepare.mjs preview`에 해당한다. `dueTail`·`dueQuiet`은 `due`와 `budget`, `dueRepeat`는 `due`와 `cpu`를 조합했다. `deadlineOnly`는 `combined`와 `deadline`이다. `speedThreshold`는 해당 구간의 수치 판정이다. 별도 지표의 악화나 의미 변화는 [채택 판정](results.ko.md)에서 추가로 다룬다.
- 원래 저장한 8쌍을 다시 집계하려면 `node "$P/pairs.mjs" artifacts/execution-04/evidence read integrated`를 실행한다. 새로 측정한 8쌍은 `node "$P/pairs.mjs" "$R/cpu" read integrated`로 읽는다. [공동 예제 검사](../../../../examples/rendering/execution/measure/cpu.ts)가 최초 확정본부터 검사하고 집계기는 입력 기록, 측정 횟수, 상태, 최종 저장본과 렌더 명령·이력을 대조한다.
- `readings.json`의 `cpu.*.pairedTarget`은 한 쌍마다 기준과 후보의 p50·p95·p99 순이다. `processes`와 `history`에서 통합본의 첫 실행과 메모리, 예산 1을 사용한 중간 저장본 60개를 읽을 수 있다. `day`의 `null`은 유효 표본이 없는 구간이다. `quality`의 해시는 프레임 순으로 읽은 픽셀에서 계산했다. `api` 비교에는 합격 문턱을 두지 않았다.

### CPU 프로파일과 모의 장치

```sh
S=$(node "$P/prepare.mjs" preview)
node "$P/pairs.mjs" "$S" mock previewFinal
for phase in before after; do
  (
    cd "$R/$phase"
    export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json
    node --expose-gc --cpu-prof --cpu-prof-interval=200 --cpu-prof-dir="$R" \
      --cpu-prof-name="cpu-$phase.cpuprofile" --import tsx "$P/run.ts" cpu "$R/cpu-$phase.json" 300
    node --expose-gc --cpu-prof --cpu-prof-interval=300 --cpu-prof-dir="$R" \
      --cpu-prof-name="mock-$phase.cpuprofile" --import tsx "$P/run.ts" mock "$R/mock-$phase.json" base 2
  )
done
npm run bench:execution -- mock "$R/compute.json" base 1
npm run bench:execution -- mock "$R/fallback.json" base 1 fallback
```

프로파일을 켠 실행의 시간은 채택 표본에서 뺐다. Chrome DevTools에서 `.cpuprofile`을 열고 `project`, `prepare`, `next` 하위 호출을 구분한다. 설정을 바꿀 때는 `base` 자리에 [장면 이름](../../../../examples/rendering/execution/measure/day.ts)을 넣고 두 경로를 확인한 뒤 실제 장치로 넘어간다.

### 실제 장치 한 건씩

[GPU 멈춤 기록](../../rendering/v1/progress.ko.md#gpu-멈춤)을 먼저 읽는다. 이 절은 GPU 담당자 한 명만 실행한다. CPU와 기록 장치 검사가 통과한 뒤, 다른 GPU 시험이나 헤드리스 브라우저가 없는 상태에서 **각 명령이 끝난 것을 확인한 다음** 다음 명령을 실행한다. [실행기](../../../../examples/rendering/execution/measure/gpu.ts)는 임시 잠금 파일과 프로세스 목록을 검사하고 Playwright로 브라우저 하나를 연다. `ps`, 로컬 접속, 하드웨어 가속 브라우저 실행이 가능한 환경이 필요하다. 프로브 25초, 장면 준비 55초, 각 프레임 15초로 제한한다. 시간 초과·장치 손실·멈춤 징후가 있으면 재시도하지 않는다. 밤 장면은 이 절에 없다.

```sh
API=webgpu
(cd "$R/before" && npm run bench:execution -- gpu "$R/$API-field-03.json" "$API" field)
(cd "$R/after" && npm run bench:execution -- gpu "$R/$API-field-04.json" "$API" field)
(cd "$R/before" && npm run bench:execution -- gpu "$R/$API-sky-03.json" "$API" sky)
(cd "$R/after" && npm run bench:execution -- gpu "$R/$API-sky-04.json" "$API" sky)
(cd "$R/before" && npm run bench:execution -- gpu "$R/$API-03.json" "$API" day base full)
(cd "$R/after" && npm run bench:execution -- gpu "$R/$API-04.json" "$API" day base full)
npm run bench:execution -- quality "$R/$API-code.json" "$R/$API-03.json" "$R/$API-04.json" code
```

`API=webgl2`로 바꿔 단색부터 같은 절차를 밟는다. 별도 경로에서 04를 먼저 실행해 순서를 뒤집는다. `full`은 31프레임씩 예열 1회, 측정 4회, 캡처 1회다. `quality`는 캡처만, `smoke`는 첫 화면만, `layers`는 중간 텍스처까지 보존한 첫 화면만 읽는다. 시간 비교에는 `full`만 쓴다.

```sh
(cd "$R/after" && npm run bench:execution -- gpu "$R/$API-reference.json" "$API" day reference full)
(cd "$R/after" && npm run bench:execution -- gpu "$R/$API-whole30.json" "$API" day whole30 full)
(cd "$R/after" && npm run bench:execution -- gpu "$R/$API-probe64.json" "$API" day probe64 full)
npm run bench:execution -- quality "$R/$API-rate30.json" "$R/$API-reference.json" "$R/$API-whole30.json" settings
npm run bench:execution -- quality "$R/$API-small.json" "$R/$API-reference.json" "$R/$API-probe64.json" settings
```

`base`·`rate`·`whole`·`stereo`도 같은 `reference`와 비교한다. `half`만 `referenceHalf`와 비교한다. `quality`는 두 JSON 옆의 `.json.frames` 디렉터리에서 PNG를 읽는다. 다른 장치·입력·뷰의 혼입은 오류로 중단한다. 비교가 끝난 설정의 판정은 종료 코드가 아니라 출력의 `summary.pass`에서 확인한다. 두 API가 모두 끝나면 아래 명령은 GPU 없이 실행할 수 있다.

```sh
npm run bench:execution -- quality "$R/api.json" "$R/webgpu-04.json" "$R/webgl2-04.json" api
```

### 버린 가설도 다시 확인하려면

`prepare.mjs diagnose`는 제출 번호 수정만 더한 03에 WebGL 2 진단 코드를 붙인다. `day base quality`로 얻은 `stats.diagnostics`에서 `ready`·`evaluate`·`publish`를 대조한다. `waterProbe`·`pixelProbe`·`coverProbe`·`gradientProbe`·`argsProbe`·`branch`·`noCurve`·`unitVector`는 04 위에 한 패치씩 적용한다. `day base layers`로 양쪽의 첫 프레임을 읽고 `node "$P/layers.mjs" "$R/webgpu-layers.json" "$R/webgl2-layers.json"`처럼 두 출력 경로를 넘긴다. `unitVector`의 최종 판정에는 `base`와 `half` 각각의 원래 영상과 후보 영상을 같은 API 안에서 `code`로 비교한다.

<a id="recovery-04"></a>

### 장치 복구 순서 반례

테스트가 한두 번 이벤트 루프를 양보한 뒤 두 뷰가 모두 준비됐다고 가정했다. [프로그램 연결](../../../../packages/rendering/src/host/program.ts)은 8 ms 이상 걸리면 여러 번 양보할 수 있다. 다시 만들 때는 **아래 임시 복사본에서만** `const slice = 8`을 `const slice = 0`으로 바꿔 각 프로그램을 연결할 때마다 양보하게 한다. 정상 조건도 비교하려면 바꾸기 전후에 같은 검사를 실행한다. 실제 GPU가 필요 없다.

```sh
T=$(node "$P/prepare.mjs" combined)
for phase in before after; do
  pkg="$T/$phase/packages/rendering"
  mkdir "$pkg/tests"
  cp packages/rendering/tests/{group.test,host.test,host-kit}.ts "$pkg/tests/"
  (cd "$T/$phase" && node --import tsx --test --test-concurrency=1 \
    --test-name-pattern='device replacement reuses|a lost device is replaced' packages/rendering/tests/{group,host}.test.ts)
done
```

두 검사 모두 `t.waitFor`에서 교체 장치가 설치되고 각 뷰의 `plan`을 읽을 수 있는지 확인한 뒤 렌더한다. 교체 후의 출력 값과 개수도 그대로 검사한다. 기존 대기 방식으로 반례를 보려면 복사본의 그룹 검사에서 이 대기를 `await new Promise<void>((resolve) => setImmediate(resolve))`로 바꾼다. `slice = 0`일 때 계획 설치 전 `render.notReady`가 재현됐다. 이는 준비 전 요청을 거부하는 동작이다.

<a id="local-04"></a>

### 보관 위치

[요약](readings.json), [패치](changes.json), [선별한 화면](quality.ko.md)과 재현 코드는 저장소 안에 있다. 이 작업 공간의 `artifacts/execution-04/`는 Git이 무시하는 로컬 보관본이다. `evidence/`에는 표본·PNG·중간 텍스처, `profiles/`에는 전후 프로파일, `logs/`에는 검사 출력이 있다. 다른 체크아웃에는 이 디렉터리가 없으므로 위 재생 명령으로 새로 만든다. 원본이 남아 있는 곳에서는 `(cd artifacts/execution-04 && shasum -a 256 -c SHA256SUMS)`로 파일을 검증할 수 있다.

측정 뒤 코드가 바뀌었을 때는 로컬 보관본의 `replay-source.tar.gz`를 별도 디렉터리에 푼다. 04 엔진·렌더링 소스, 장면·입력, 측정 도구, 패치, 컴파일 설정과 `package-lock.json`을 묶었다. 전체 저장소와 설치된 모듈은 포함하지 않았다. 아래 명령은 이 작업 공간에서 잠금 파일이 같은 설치본을 다시 쓰는 경우다. 실제로 이 경로에서 양쪽을 다시 빌드했다. 두 소스 트리는 기준·최종 소스와 각각 일치하고 두 기록 출력은 03 파일과 바이트가 같았다.

```sh
A="$PWD/artifacts/execution-04"
V=$(mktemp -d)
tar -xzf "$A/replay-source.tar.gz" -C "$V"
cmp "$V/package-lock.json" package-lock.json
ln -s "$PWD/node_modules" "$V/node_modules"
R=$(cd "$V" && node examples/rendering/execution/measure/prepare.mjs combined)
(cd "$R/before" && npm run bench:execution -- record "$R/before.json")
(cd "$R/after" && npm run bench:execution -- record "$R/after.json")
cmp "$R/before.json" "$R/after.json"
cmp "$R/before.json" "$A/evidence/record-before.json"
```

이 보관본이 있는 작업 공간에서는 다음 명령으로 실제 장치 없이 원본을 다시 읽는다. `check-images.mjs`는 41개 영상 비교의 프레임별 차이와 중간 텍스처 10세트를 대조한다. `check-rejections.mjs`는 원본 사본에 잘못된 입력을 넣어 기각 여부를 검사한다. `summarize.mjs`는 이 세션의 파일 이름별 집계기이며 다른 경로에 써서 문서의 숫자와 비교한다.

```sh
A=artifacts/execution-04
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$A/check-images.mjs"
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$A/check-rejections.mjs"
node "$A/summarize.mjs" "$R/recalculated.json"
cmp "$R/recalculated.json" docs/features/execution/measurements/readings.json
for phase in before after; do
  python3 -B "$A/profile.py" "$A/profiles/cpu-$phase.cpuprofile" \
    "measure/cpu.ts project" "worlds/execution.js prepare"
  python3 -B "$A/profile.py" "$A/profiles/mock-$phase.cpuprofile" "measure/day.ts next"
done
```

프로파일 표본은 해당 함수가 스택에 나타난 노드의 `hitCount`를 더한 수다. 각 구간 아래 첫 줄은 함수 자체, 둘째 줄은 하위 호출을 포함한 비율이다. 비율은 원인을 찾는 데 사용하고 소요 시간은 별도의 비교 실행에서 구했다.
