# 04 측정 재현과 검산

[결과와 권고](results.ko.md) · [측정 규칙](../verification.ko.md#measure) · [고정 입력](../02/matrix.json) · [04B 사전 기록](B1/target.json)

## 1. 기존 기록을 다시 계산하기

저장소 루트에서 Node 24와 Python 3.10 이상을 사용한다. 여기까지는 npm 설치나 워커 실행, 새 표본 생성이 필요 없다. Python은 표준 라이브러리만 사용한다. `assert`를 끄는 `-O` 옵션을 사용하지 않는다.

```sh
b=docs/features/execution-policy/04
for phase in A B1; do
  node "$b/report.mjs" "$phase" check
  python3 -B "$b/crosscheck.py" "$phase" | cmp - "$b/$phase/verified.json"
done
```

[집계기](report.mjs)는 gzip 원본에서 표와 감사 기록을 다시 만들고 기존 파일과 바이트 단위로 대조한다. [Python 검산기](crosscheck.py)는 제품과 집계기를 가져오지 않는다. 고정표에서 입력·순서·범위를 조립하고 가용 폭, 배치, 슬롯 세대, 워커 ID와 요청·응답, 점수, 공개 순번, 수명, 시간과 통계를 별도로 계산한다. 정수 계산은 아핀 변환의 합성으로 확인한다. 페어 비교는 동일한 입력의 양쪽이 모두 있을 때만 가능하다. `--partial`은 실행 중 점검용이다.

### 파일 읽는 법

| 경로                                                                                                         | 내용                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [A](A/manifest.json) · [B1](B1/manifest.json)                                                                | 실행 직전 고정한 장치와 런타임, 전원, 정책 선언, 빌드 식별자, 입력·순서와 버전. B1의 `policy.adaptive`는 공통 03 규칙이며 B쪽에 추가한 조건은 같은 파일의 `target.change`에 있다.                 |
| [A 입력](A/inputs-v03.json) · [B1 입력](B1/inputs-B1.json)                                                   | 실험 소스 33개, 번들에 쓰인 설치 의존 파일 837개와 환경별 메인·워커 식별자. B1의 A쪽은 [같은 v03 설치본](B1/inputs-v03.json)이다.                                                                 |
| `ledger/<key>.json` · [A 목록](A/ledger/) · [B1 목록](B1/ledger/)                                            | 시작하기 전 차감한 누적 번호와 시각·전원·부하, 배정표 해시. 1~168은 A, 169~176은 B1이다.                                                                                                          |
| `data/<key>-<side>.json.gz` · [A 해시](A/record.sha256) · [B1 해시](B1/record.sha256)                        | 실행별 원자료. `context`에 시계와 환경, `decisions`에 세션 진단과 전후 장부, `events`에 반올림 전 시각과 패킷·계산·공개, `life`에 생성·종료, `samples`에 관측 메모리, `audit`에 검산 근거가 있다. |
| [A 감사](A/audit.jsonl) · [B1 감사](B1/audit.jsonl)                                                          | 결과 다이제스트, 작업 수, 마지막 공개 번호, 워커 생성·종료, 종료 장부. 실패가 있었다면 해당 원자료의 `error`와 집계기 종료 상태에서 확인한다.                                                     |
| [실행](A/arms.tsv) · [세션](A/sessions.tsv) · [슬롯](A/slots.tsv) · [쌍](A/pairs.tsv) · [집계](A/groups.tsv) | B1에도 같은 이름으로 저장했다. 기준은 `key`와 `side`다. 열기 순번 `n`은 1부터, 원자료 `loop`는 0부터 센다. E6의 두 실행과 E8의 중간 복원은 각기 한 타임라인에 속한다.                             |
| [A 적응형](A/adaptive.tsv) · [B1 적응형](B1/adaptive.tsv) · [B1 변화](B1/impact.tsv)                         | D의 E3·E4 열기별 점수·비용, B1의 4워커 첫 재사용 순번과 비용, 후속 시간과 가장 느린 13라운드의 분포다. T의 전체 이력은 `sessions.tsv`와 원자료에 있다.                                            |

원본은 한 실행의 결정과 라운드를 함께 압축한다. [분리 도구](expand.mjs)가 `decisions.jsonl`과 `rounds.jsonl`로 풀어 준다. 각 라운드 파일에서 `op=metadata`인 행은 해당 실행의 원자료 중 결정과 이벤트를 제외한 부분이다. 그 다음 행들이 시간 순서대로 이어진다. `history`는 실험에서 같은 호스트·플랜·역할을 식별하기 위한 묶음이다. 호스트 내부의 비공개 키를 읽지 않는다.

```sh
node "$b/expand.mjs" A dist/policy-04/sample A-021
node "$b/expand.mjs" B1 dist/policy-04/change B1-003
```

마지막 쌍 번호를 생략하면 해당 단계 전체를 푼다. 기존 파일은 덮어쓰지 않는다. 전체를 풀면 약 198 MiB다. 파생표와 그림을 다시 만들 때만 `node "$b/report.mjs" A write`와 `python3 -B "$b/diagnostics.py" A`를 쓰고 B1에도 적용한 뒤 `python3 -B "$b/plots.py"`를 실행한다. 검산만 할 때는 첫 명령 블록을 사용한다.

## 2. 측정한 구간과 수치

- 메인 번들 로드 후 [입력과 플랜 준비](cases.mjs) 비용을 `compile`로 따로 기록한다. [실행기](main.mjs)의 `wall`은 호스트 생성 직전부터 종료 완료까지다. E6의 반납 후 재진입 확인 시간만 뺀다. `outer`에 이 확인까지 포함한 원래 시간, `probe`에 차감분을 남긴다. `check`는 종료 후 별도 대조 시간이다.
- `first`는 첫 업무 라운드가 공개될 때까지다. 월드의 준비 86회와 분기를 포함한다. `work`는 라운드 구간의 합, `elapsed`는 첫 라운드부터 마지막 라운드까지 연속 경과다. 둘은 의미가 다르다. E5와 E8의 60번째 라운드에는 중간 저장이 한 번 들어간다. E8이 중간에 닫고 다시 여는 시간은 전 수명과 60→61 공백에 들어간다. `periodicMs`는 명령 안에서 주기 저장이 일어난 라운드 전체의 합이다.
- 세션 `span`은 호출 구간의 합이다. `cumulative`와 `adaptiveMinusOther`는 각 열기까지의 누적과 D − 대조군이다. B1에서는 변경판 − 직전판이다. `firstCross`는 처음 0 이하가 된 순번이고 `sustainedFrom`은 마지막까지 그 상태를 유지한 첫 순번이다. `-`는 해당 없음 또는 미관측이다. 호스트 생성·종료와 호출 사이의 간격은 `span`에 더하지 않는다.
- `rate`는 전체 라운드 수 / 전 수명 초, `speed`는 쌍별 A 시간 / B 시간, `aggregate`는 네 쌍의 A 시간 합 / B 시간 합이다. 지연 비율은 p95 B/A다. p95·p99는 오름차순 `ceil(p × N)` 순위로 뽑는다. 표의 시간은 ms, 점수는 µs, 메모리와 본문은 바이트다. 소수점 여섯 자리까지 출력해도 시계의 실제 분해능이 높아지지는 않는다.
- [계측기](trace.mjs)는 제품의 시계 판독값을 기록하며 네이티브 시계로 외부 구간을 별도로 잰다. [워커](worker.mjs)의 원점을 메인 기준으로 옮긴 뒤 서로 다른 슬롯의 교집합이 메인 시계 최소 간격의 두 배를 넘는 경우를 `overlap`에 센다. Node 간격은 0.041 µs, Chrome은 100 µs였다. 월드는 실제 행을 처리한 핸들러, 배치는 어댑터 계산 구간을 쓴다. 같은 시각축에서 관측한 중첩이며 코어별 OS 스케줄 추적은 수행하지 않았다.
- `bytes`는 프로토콜 본문이며 헤더와 계측용 덧붙임을 제외한다. `usedBytes`는 이벤트 및 전송 시점에 관측한 최대 장부 바이트다. `processPeak`는 [환경별 표본](../../multicore-execution/04/common.mjs) 최고치다. Chrome JS 힙에는 모든 워커의 물리 메모리가 포함된다고 가정할 수 없다.
- [결과 대조](oracle.mjs)는 별도 마을 계산, 원래 지형 계산, 직렬 실행과 정수 참조식을 사용한다. 격자 전체는 실행 시 직접 대조하고 압축본에는 대표 출력과 다이제스트를 남긴다. 월드는 저장 이미지의 슬롯 배치가 다를 수 있어 공개 결과와 상태를 비교한다. E8에서는 60번째 저장본과 최종 관측이 모든 비교에서 일치하는지도 별도로 확인한다.

## 3. 빌드와 원본 보존

측정 시 체크아웃은 `87a588d9305cb05602a318563b597f793d7adacb`에 기존 변경이 있었다. 따라서 Git 커밋 하나로 소스를 식별할 수 없다. Node 24.18.0, npm 11.16.0, macOS 26.2에서 기존 [03 패키지](../03/results/identity.txt)와 [변경판](B1/identity.txt)을 각각 별도 소비자에 설치했다. npm의 설치 스크립트는 비활성화했다. [빌드](build.mjs)는 실험용 입력을 먼저 묶고 엔진 가져오기를 설치 모듈로 해석한다. 실행 묶음에 작업 폴더의 엔진 소스가 없는지 검사한다.

| 항목                          | A 또는 직전판                                      | 개선판                                            |
| ----------------------------- | -------------------------------------------------- | ------------------------------------------------- |
| 로컬 패키지                   | `dist/policy-03/everlight-engine-0.2.0.tgz`        | `dist/policy-04/B1/everlight-engine-0.2.0.tgz`    |
| 설치 모듈 경로                | `dist/policy-04/v03/node_modules/everlight-engine` | `dist/policy-04/B1/node_modules/everlight-engine` |
| 엔진 소스 SHA-256 앞 16자리   | `7fe0c6ef322e5c15`                                 | `192abb84c90c3a46`                                |
| 전체 패키지 SHA-256 앞 16자리 | `9c3b93dce2e93a33`                                 | `d7b6d9521ba8ba61`                                |

두 설치본의 엔진 소스와 실행 의존성에서 달라진 파일은 각각 `cpu/internal`, `execution/policy-host`, `execution/policy-history`, `execution/policy-session` 네 개다. 두 버전에서 입력 소스 집합은 `03c9e65302039c85…`로 같았다. 기존 `artifacts/everlight-engine-0.2.0.tgz`는 작업 시작 때의 `a2a0ba7d1a997ee1…`로 복원했다. 로컬 패키지와 설치 경로는 용량과 중복을 줄이기 위해 `dist`에 두었다. 그 디렉터리가 없어도 1절의 검산은 된다.

아래 명령은 설치된 B1 소스의 **임시 복사본**에만 [변경분](B1/change.patch)을 거꾸로 적용한다. 이 방법으로 얻은 결과가 설치된 v03과 파일 단위로 일치했다.

```sh
b=docs/features/execution-policy/04
d=dist/policy-04
a="$d/v03/node_modules/everlight-engine"
v="$d/B1/node_modules/everlight-engine"
scratch=$(mktemp -d)
mkdir -p "$scratch/packages/engine"
cp -R "$v/packages/engine/src" "$scratch/packages/engine/src"
patch -R -d "$scratch" -p1 < "$b/B1/change.patch"
diff -qr "$scratch/packages/engine/src" "$a/packages/engine/src"
for dir in "$scratch" "$v"; do
  (cd "$dir" && find packages/engine/src -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256)
done
```

측정이 끝난 뒤 같은 작업 폴더에 다른 기능이 병합됐다. `bab1c4674102451fb0e531b0609680bed72613a2`의 모델링·스키마 소스 6개와 `tsconfig.json`이 측정 당시와 달라졌다. 이번 정책 소스 네 개는 B1과 같았다. 새 설정을 예전 배정표에 섞지 않았다. 실제 패키지 성능은 위 설치본을 식별자로 삼고, 현재 폴더에서 재확인한 범위는 [검사 기록](B1/regression.json)에 나눠 적었다.

## 4. 당시의 명령과 실행 한도

[측정 실행기](run.mjs)의 단계는 `preflight`, `freeze`, `measure` 순이다. 아래는 이번에 쓴 명령의 순서다. **이번 04 실행은 종료했다.** 원자료 검산에는 이 명령을 다시 실행하지 않는다. 실제 기록 시 `POLICY04_OUT`은 이 피처의 04 폴더였다. 미지정 시 실행기는 `dist/policy-04/replay`를 쓴다. 중간에 중단된 실행은 같은 폴더와 배정표에서만 이어 가며 먼저 기록된 실패도 누적 횟수에 포함한다.

```sh
p=docs/features/execution-policy
b=$p/04
d=dist/policy-04
export POLICY04_OUT="$PWD/$b"
node "$b/build.mjs"
node "$b/run.mjs" preflight A
node "$b/run.mjs" freeze A
node "$b/run.mjs" measure A node
node "$b/run.mjs" measure A chrome
node "$b/report.mjs" A write
python3 -B "$b/diagnostics.py" A
python3 -B "$b/crosscheck.py" A

# A 검산 후 B1/target.json을 먼저 확정했다.
# 제품을 수정하고 npm run package:core의 결과를 아래 경로에 따로 보관했다.
node "$b/build.mjs" B1 "$d/B1/everlight-engine-0.2.0.tgz"
node "$b/run.mjs" preflight B1
node "$b/run.mjs" freeze B1
node "$b/run.mjs" measure B1 node
node "$b/run.mjs" measure B1 chrome
node "$b/report.mjs" B1 write
python3 -B "$b/diagnostics.py" B1
python3 -B "$b/crosscheck.py" B1
python3 -B "$b/plots.py"
```

사전 검사는 설치본마다 18개 조건을 두 환경에서 한 번씩 실행한다. 보통 2라운드, 중간 저장이 있는 조건은 61라운드다. 각 측정은 새 Node 프로세스 또는 별도 전경 페이지에서 실행한다. Chrome은 Playwright로 로컬 127.0.0.1의 임시 포트에 연결했다. 일반 Chrome에서 탭이 숨겨지거나 격리 상태가 달라지면 실패로 기록한다. Node와 Chrome 성능 비교는 동시에 실행하지 않았다.

## 5. 패키지와 오류 복구 검사

[03 재현 명령](../implementation.ko.md)에서 설치 인수를 B1 패키지로 지정했다. 별도 작업 디렉터리에서 03의 설치 위치 기록과 예제 산출물을 분리했다. [Node 결과](B1/node-check.json)와 [일반 및 격리 Chrome 결과](B1/chrome-check.json)가 모두 03의 대응 파일과 일치했다. 공통 회귀 명령은 아래와 같다.

```sh
p=docs/features/execution-policy
node --test "$p/reference/model.test.mjs" "$p/02/design.test.mjs"
node --import tsx --test --test-concurrency=3 tests/policy-*.test.* tests/multicore/*.test.ts tests/execution-batch.test.mjs tests/execution-boundary.test.mjs tests/multi-world-resident*.test.ts tests/multi-world-declaration*.test.ts tests/execution-clock.test.ts
node_modules/.bin/tsc -p tsconfig.json --noEmit
node_modules/.bin/tsc -p tsconfig.core.json --noEmit
node_modules/.bin/tsc -p examples/multi-world-runtime/tsconfig.json --noEmit
GOCACHE=/private/tmp/ep03-gocache node --import tsx tests/schema-contracts.mjs
node --import tsx "$p/03/api.mjs"
shasum -a 256 -c "$p/03/baseline/01.sha256"
node --import tsx "$p/03/baseline.mjs" | cmp - "$p/03/baseline/serial.json"
```

전체 공개 API 검사는 `node --import tsx scripts/check-public-api.mjs`다. 종료 코드는 1이고 [기존 목록](../03/results/public-api.txt)과 비교했다. 피처 전용 검사와 따로 해석한다.

아래는 [E5 저장 후 복원](restore.mjs) 기능 검사다. 저장본의 원본 바이트를 새 표본으로 측정하지 않는다. 기록된 경계 해시에 일치하는 저장본을 1세대로 다시 만들고 2세대로 재개한다. 실제 워커, 직렬 결과, 정수 참조식, 04A의 공개값을 대조한다.

```sh
b=docs/features/execution-policy/04
d=dist/policy-04
for v in v03 B1; do
  node_modules/.bin/esbuild "$b/restore.mjs" --bundle --platform=node --format=esm --target=node24 --packages=external --define:WEB=false --tsconfig="$d/$v/tsconfig.json" --outfile="$d/$v/restore.mjs"
  node "$d/$v/restore.mjs" "$b/A" | cmp - "$b/B1/e5-check.json"
done
```
