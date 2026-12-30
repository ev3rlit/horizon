# 04 측정 자료와 재현 방법

[결과와 판정](results.ko.md) · [고정한 기준](../verification.ko.md#measure) · [사용 한도](../experiments.ko.md#decision) · [통합 구현](../development.ko.md#phase03)

## 기록을 그대로 검산하기

저장소 루트에서 Node 24로 실행한다. 첫 두 명령에는 엔진 빌드나 브라우저가 필요 없다. 수집기의 결과 객체와 별개로 [검산기](verify.mjs)가 등록된 조건을 구성한다. 테스트는 시료 누락, 잘못된 순서, 부호가 다른 0, 세대·요청 번호 바꿔치기와 잔여 자원을 주입한다.

```sh
d=docs/features/multicore-execution/04
node --test "$d/check.test.mjs"
node "$d/check.mjs"
(cd "$d" && shasum -a 256 -c tables/observations.sha256)
python3 "$d/crosscheck.py"
```

마지막 명령은 추가 산술 검산이다. [Python 표준 라이브러리 검산기](crosscheck.py)가 압축한 JSON의 마이크로초를 십진수로 읽는다. 정렬한 시료에서 상위 5%와 1%를 각각 제외한 뒤 남은 최댓값으로 p95와 p99를 구한다. 원래 시료 수는 100 또는 500이므로 두 경우 모두 순위가 정수다. 쌍별 총시간·비율·분포와 사용 횟수를 표의 유효숫자 아홉 자리까지 확인한다.

[집계기](check.mjs)는 진행 중일 때 `--progress`로 확인한다. 모든 조건을 모은 뒤 `--write`로 표를 한 번 만든다. 기본 실행은 다시 계산한 표와 저장본의 해시가 다르면 실패한다. 집계의 성공 여부와 표의 성능 판정을 구분한다.

| 확인할 내용 | 파일 |
| --- | --- |
| 빌드와 대상 조건, 변경 이유 | [실험 목록](campaigns.json) · [조건 생성](conditions.mjs) |
| 조건별 기준·후보 p95, 비율 범위, 개선 횟수, 단일 워커 대비, 측정 분해능 | [summary.tsv](tables/summary.tsv) |
| 쌍별 UTC 시작·종료, 실행 순서, 부하, p95·p99, 각 총시간과 처리량 | [pairs.tsv](tables/pairs.tsv) |
| 100틱 평균, 지도·두 마을 화면, 공동 실행에서 소유자별 완료 지연 | [details.tsv](tables/details.tsv) |
| 설치·분기·첫 응답·전환·종료, 메모리 표본, 화면 지연 | [resources.tsv](tables/resources.tsv) |
| 서비스·슬롯·단계별 건수, 작업 수, 전송 바이트, 처리·왕복 지연 | [workers.tsv](tables/workers.tsv) |
| 정기 체크포인트가 들어간 라운드와 지연 순위 | [checkpoints.tsv](tables/checkpoints.tsv) |
| 최초 판정, 각 변경안의 판정, 유지한 근거와 조건별 사용 횟수 | [decisions.tsv](tables/decisions.tsv) |
| 원자료와 체크섬 | [data](data) · [observations.sha256](tables/observations.sha256) |

## 기준과 빌드

P0는 [03 보존본](../03/baseline.json)의 커밋에서 복원한다. A는 03을 통합한 직후의 빌드다. B1~B3은 변경 원인별 빌드다. **빌드 이름과 한 쌍 안의 A·B를 구별한다.** 쌍 안에서 A는 해당 조건의 대조군이고 B는 후보다. 시료는 항상 같은 쌍 안에서 비교한다.

검증된 의존성이 설치된 워크트리에서 [복원기](build.mjs)를 실행한다. `--restore`는 없는 보존본만 만든다. 이미 있는 코어나 실험용 소스의 해시가 다르면 중단한다. `--rebuild`는 별도 임시 폴더에서 P0와 각 빌드를 소스부터 재생성해 JavaScript 경로와 내용의 SHA-256을 대조한다. A를 복원할 때는 제품에 남은 변경을 복사본에서 역순으로 제거한다. 각 B는 [등록한 기준](campaigns.json)에 해당 패치를 한 번만 적용한다. [입력 해시](identity.mjs)에는 코어 이외에 렌더링 소스와 마을 예제, 빌드 설정도 넣었다. A 원자료는 코어와 두 번들의 해시로 연결했고, B부터 수집 시점의 입력 해시도 기록했다. 제품 소스는 건드리지 않는다.

```sh
node "$d/build.mjs" --restore
node "$d/build.mjs" --rebuild
node tests/multicore/oracle.mjs --baseline
node tests/multicore/oracle.mjs
node "$d/verify-bundles.mjs"
node --test "$d/changes/B2-bounds.test.mjs"
```

`--verify-bundle`은 선택한 제품과 입력을 다시 묶어 원자료의 메인·워커 해시를 확인한다. 재측정은 하지 않는다. 식별자가 맞아야 하는 범위는 저장된 노드·크롬 버전과 CPU·OS, 패키지 잠금 파일, 코어와 시험 번들이다. 두 쌍의 측정 시간대가 겹치거나 쌍 안에서 전원이 바뀌면 검산에 실패한다.

## 수집 절차

[실행기](run.mjs)는 한 번에 한 빌드·실험군·환경을 연다. 각 조건에서 새 세션으로 AB, BA, AB, BA, AB 순서를 지킨다. Node는 실험군별 새 프로세스, Chrome은 실험군별 새 브라우저와 조건별 새 페이지를 사용한다. Chrome은 로컬 보안 컨텍스트에서 COOP와 COEP를 적용한다. 실제 Chrome 경로는 `CHROMIUM_PATH`로 지정할 수 있다.

아래는 A의 실험군과 B의 재측정 범위다. 등록한 환경·실험군 안에서도 [대상 목록](campaigns.json)에 든 입력만 처리한다. 완료한 파일을 다시 실행하면 같은 빌드인지 확인하고 건너뛴다. 쌍 시작 전에 `pending`을 기록하고 끝나면 결과를 원자적으로 교체한다. 중단 기록이 있으면 그대로 멈춘다. 수집 전 점검은 `--pilot`으로 2회 예열·3회 호출만 수행해 `dist/multicore-04/pilots`에 격리한다. 실측 한도는 [등록부](campaign.mjs)와 집계기에서 확인한다.

```sh
for stage in A B1 B2 B3
do
  node "$d/trials.mjs" "$stage" || exit 1
done
for job in 'meter node' 'meter web' 'execution node' 'execution web' 'world node' 'world web' 'screen web' 'joint node' 'joint web'
do
  node --expose-gc "$d/run.mjs" A "${job% *}" "${job#* }" || exit 1
done
node --expose-gc "$d/run.mjs" B1 execution node
node --expose-gc "$d/run.mjs" B1 execution web
node --expose-gc "$d/run.mjs" B2 world node
node --expose-gc "$d/run.mjs" B3 meter node
node --expose-gc "$d/run.mjs" B3 meter web
node --expose-gc "$d/run.mjs" B3 world node
```

전체 실험을 의도하지 않을 때는 앞 절의 검산과 번들 확인만으로 충분하다. 원자료를 지우거나 새 쌍을 덧붙이지 않는다. 조건별로 같은 빌드의 5쌍을 유지한다. A에서 처음에 통과했거나 보고로만 남긴 항목은 다른 빌드의 통과로 옮겨 쓰지 않는다.

| 실험군 | A와 B가 비교하는 일 |
| --- | --- |
| [meter](meter.mjs) | `stock`은 P0와 통합본 기본값, `batch`는 같은 빌드의 명시적 일괄 처리 끔·켬이다. `fallback`은 기록·대상 지정·행 의존·복수 효과·나눗셈에서 두 설정 모두 직렬로 실행한다. 덧셈 수 0은 E3의 이동·연료 두 시스템과 모든 점수 읽기다. |
| [execution](execution.mjs) | 네 세션을 분배하거나 한 세션의 두 필드를 함께 준비한다. `prior`는 P0의 닫힌 실행 그래프와 새 직렬 배치, `auto`는 명시적 직렬과 근거 없는 자동 선택을 비교한다. `executionProfile`은 시험용 배포 증거가 모두 일치하는 경우다. |
| [world](world.mjs) | 같은 86틱에서 복제한다. `sync`는 P0와 현재 동기 런타임, `resident`와 `skew`는 같은 비동기 호스트의 직렬과 상주 경로를 비교한다. `worldProfile`과 `worldAuto`는 증거 일치와 네 가지 불일치 경로다. |
| [screen](../01/display.mjs) | 4 Hz로 지도 100개와 선택한 두 마을을 10틱마다 교대한다. 같은 틱의 자료가 들어왔는지 검사하고 다음 프레임의 그리기 호출이 반환된 시점까지 기록한다. |
| [joint](joint.mjs) | 네 자리를 한 소유자씩 차례로 사용한 독립 구간의 합과 두 자리씩 나눠 동시에 실행한 시간을 비교한다. 소유자 전환 비용은 따로 기록한다. 양쪽의 결과가 공개된 시점도 분리한다. |

정확성 실행은 시간 측정에서 분리한다. [필드 대조](fields.mjs)는 각 생산자의 Float32Array를 Uint32Array로 읽어 P0의 같은 시드와 전 원소를 비교한다. 월드는 매 라운드 상태와 결정 이력을 P0에 대조한다. [Trials](trials.mjs)는 1·8·32·128건에서 원본과 현재 결과, 선택과 구간을 비교한다. 별도 [방송 검산](audit-meter.mjs)은 Node에서 매 틱 공개값과 원인, 저장 상태를 대조한다. [CPU 표본](sample.mjs)은 별도 호출의 함수별 표본 수만 남기고 성능 판정에 더하지 않는다.

[유지한 변경의 차등 시험](audit-changes.mjs)은 P0와 현재 유지본의 서로 다른 모듈을 직접 불러온다. 필드 자료와 펼친 단계, 직렬 전송마다 반환한 결과·구독 알림·검사값·저장본을 비교한다. `rejected`는 두 빌드에서 똑같이 거절한 입력 수다.

아래 명령은 성능 측정과 동시에 실행하지 않는다. 틱별 대조 결과는 저장한 해시와 일치해야 한다. 시험 시간은 성능 시료에 포함하지 않는다. B2를 되돌린 뒤에도 해당 경계 시험은 보존된 B2 코어를 불러온다.

```sh
node "$d/audit-meter.mjs" A
node "$d/audit-meter.mjs" B3
node --import tsx "$d/audit-changes.mjs"
node --import tsx --test packages/rendering/tests/field*.test.ts tests/composition-scalar-assignment.test.ts
node --import tsx --test tests/execution-{batch,boundary}.test.mjs tests/multicore/{cpu,wire,widths}.test.ts
node tests/multicore/browser.mjs
```

[CPU 표본 파일](diagnostics/A-samples.json.gz)은 함수 자체에 머문 표본과 호출한 함수까지 포함한 표본을 나눠 담았다. CPU 표본의 개수와 시험 로그의 소요 시간은 실행마다 달라진다. 저장한 파일은 검산용으로 유지한다. 표본을 다시 수집하지 않고 원자료를 읽으려면 다음 명령을 사용한다.

```sh
gzip -dc "$d/diagnostics/A-samples.json.gz" | node --input-type=module -e '
  import {readFileSync} from "node:fs"
  for (const r of JSON.parse(readFileSync(0)).results)
    console.log(r.cfg, r.samples, r.self.slice(0, 10), r.inclusive.slice(0, 10))
'
```

## 유지한 제품의 회귀 시험

[03 재현 명령](../development.ko.md#phase03)의 통합 시험에 `tests/composition-scalar-assignment.test.ts`와 `packages/rendering/tests/field-program.test.ts`를 추가했다. 순서 교란, 마을 실험실과 새 프로젝트 설치까지 같은 순서로 실행했다. 아래 두 검사는 04 성능 검산과 별개이며, [기존에 남아 있는 차이](results.ko.md#검증과-재개-조건) 때문에 종료 코드가 1이다.

```sh
node --import tsx --test --test-concurrency=2 tests/composition-*.test.ts
npm run --silent check:public-api
```

## 원자료 읽기

`data/빌드/환경/조건.json.gz`의 JSON에는 `meta`, `cfg`, `pairs`가 있다. 각 쌍의 A와 B에 `elapsed`와 선택 결과를 보존했다. 시간은 마이크로초, 크기는 바이트다. `audit`은 시간 판정에 사용하지 않은 검산 실행의 워커 구간이다. `timing`은 본 측정 구간이고, `startup` 또는 `init`은 준비 구간이다. 본 측정에 들어온 주기적 체크포인트는 그대로 포함한다.

[전송 계측](transport.mjs)의 패킷 한 줄은 다음 순서다.

| 위치 | 의미 |
| --- | --- |
| 0~4 | 소유자 종류(월드 0, Execution 1), 물리 슬롯, 소유 세대, 예약 번호, 요청 번호 |
| 5~9 | 작업 단계, 처리 항목 수, 요청·응답의 규약상 크기, 소유권을 이전한 버퍼 크기 |
| 10~15 | 발송 시작·완료, 워커 처리 시작·종료, 첫 수신·처리 완료를 라운드 시작 기준으로 정렬한 값 |
| 16 | 수신 콜백에 든 누적 시간 |

워커 시각은 각 환경의 `performance.timeOrigin`을 더해 정렬한다. [범위와 중첩 검사](traces.mjs)는 실제 작업을 맡은 서로 다른 슬롯의 처리 구간을 대조한다. 호스트 구간은 첫 발송 전, 마지막 회신까지, 마지막 회신 뒤 확정으로 나눈다. `host`는 라운드 벽시계 시간에서 발송 후 회신을 기다리던 유휴 구간을 빼고 수신 처리를 포함한 추정치다. 운영체제 CPU 카운터나 디스플레이의 실제 표시 시각은 측정하지 않는다.

[집계 규칙](metrics.mjs)은 각 실행의 오름차순 `ceil(p × N)`번째 값을 사용한다. 지연은 B/A, 처리량은 두 총시간의 A/B다. 쌍별 비율 다섯 개의 중앙값과 범위를 기록한다. 100틱 평균 표에서 p95는 평균값 다섯 개 중 가장 큰 값이다. 단일 틱 p95가 타이머 한 단위 이하이거나 중앙값이 0인 쌍이 있으면 그 조건은 미확인이다. 100틱 평균으로 이를 통과시키지 않는다.

슬롯의 바이트 최댓값은 송신과 라운드 경계에서 조회한 관리량이다. 버퍼를 생성하거나 반환하는 도중의 순간 최댓값과 구분한다. 메모리 표본은 Node의 프로세스 RSS와 Chrome이 제공한 JS 힙 추정치다. 표본 사이의 최고 사용량은 알 수 없다. 워커 루트의 바이트 상한과 예약·회수·미결 요청·실제 워커의 종료 잔액은 별도로 확인한다. 다른 작업의 간섭을 알아볼 수 있도록 쌍 앞뒤의 시스템 부하를 함께 남겼다.
