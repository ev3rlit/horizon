# 05 독립 검증 재현

[최종 결과](../final.ko.md) · [인수 항목과 입력 규칙](../verification.ko.md) · [04 구간 정의](../04/reproduce.ko.md)

## 보관 자료 검산

이 저장소 루트에서 Node 24.18.0과 Python 3.10 이상을 사용한다. 이미 사용한 24쌍을 다시 측정하거나 입력을 다시 추첨할 필요가 없다. 아래 검산은 npm 설치, 브라우저, 로컬 패키지, `dist`가 필요 없다. 추첨 당시의 입력 소스와 테스트 도구를 그대로 사용한다. Python의 단언을 끄지 않는다.

```sh
p=docs/features/execution-policy
q=$p/05
node "$q/verify.mjs"
(cd "$q" && shasum -a 256 -c evidence.sha256)
shasum -a 256 -c "$p/03/baseline/01.sha256"
```

[통합 검사](verify.mjs)는 [JS 집계](../04/report.mjs)의 모든 표와 [Python 검산](crosscheck.py), [마을 상태 재계산](villages.mjs)의 출력을 보관한 결과와 비교한다. 각각의 차이를 찾으려면 아래 명령을 쓴다.

```sh
POLICY04_OUT="$PWD/$p" node "$p/04/report.mjs" 05 check
python3 -B "$q/crosscheck.py"
node "$q/villages.mjs" | cmp - "$q/villages.json"
(cd "$q" && shasum -a 256 -c record.sha256)
```

- [freeze.json](freeze.json)에는 패키지, 번들, 실행기, 정책 선언과 환경이 있다. [draw.json](draw.json)의 `build`는 동결 파일의 SHA-256이다. [manifest.json](manifest.json)은 두 파일의 지문과 24쌍의 순서를 포함한다. 각 [장부](ledger/)와 [실행 원본](data/)은 배정표 지문을 갖는다. `record.sha256`은 48개 압축 파일을, `evidence.sha256`은 이 디렉터리의 검증 코드와 증거를 함께 확인한다. 해시는 내용 비교용이며 외부 서명은 없다.
- [crosscheck.py](crosscheck.py)는 04의 Python 장부 판독 함수를 사용한다. 후보 목록과 시드 해석, 요청별 세대와 소유권, 이력·재사용·점수, 워커 수명, 시간과 파생표를 대조한다. 지형의 격자 통계, 정수 출력과 배치 저장본은 Python에서 다시 계산한다. [결과](verified.json)와 [JS 집계](summary.json)의 공통 건수도 일치해야 한다.
- [villages.mjs](villages.mjs)는 [마을 규칙](../../../../examples/multi-world-runtime/lab/settlement.ts)의 `initial`과 `decide`를 직접 실행한다. 86틱에 복제하고 이후 120틱의 결정·상태와 복원 다음 틱을 계산한다. 저장 이미지의 SHA-256은 04와 동일하게 바이트를 숫자 배열로 바꿔 JSON으로 직렬화한 뒤 계산한다. 압축 파일 자체의 SHA-256과 구분한다.
- [원자료](data/)의 `before`·`after`는 프로세스 또는 페이지의 바깥 시각이다. 전체 시간은 `finish − start − probeMs`이고 이 비교의 `probeMs`는 0이다. `rate`는 라운드 수를 전체 초로 나눈 값이다. 지연은 오름차순 `ceil(p × N)`을 사용한다. Node 메모리는 RSS, Chrome은 표본 시점 JS 힙으로 서로 합치지 않는다. Chrome 일반 모드 시계 간격은 100 μs였다.

## 실제 패키지와 회귀

검증판 F1은 `dist/policy-05/package/artifacts/everlight-engine-0.2.0.tgz`에 보관했다. [입력 목록](inputs-F1.json)에는 소스·구성 36개, 설치 의존성 838개, 환경별 실행·워커·복원 번들 지문이 있다. [회귀 기록](regression.json)은 시험명과 상태, 엔진 소스 식별자 및 설치본과 B1 사이의 소스 차이를 담는다. B1 대비 15개 중 9개는 이번 정책 변경이고, 나머지 6개는 기존 모델링과 스키마 변경이다. 동결 시점 HEAD는 `bc2cfd4f`이며 미커밋 변경을 포함하므로 패키지와 소스 지문을 기준으로 삼는다. 원래 `artifacts`의 패키지와 03·04의 패키지는 그대로 두었다.

```sh
node --import tsx "$p/03/baseline.mjs" | cmp - "$p/03/baseline/serial.json"
{ node --import tsx "$p/reference/current.mjs" ; node --import tsx "$p/02/baseline.mjs" ; } | cmp - "$p/03/baseline/current.txt"
node --test "$p/reference/model.test.mjs" "$p/02/design.test.mjs"
node --import tsx --test --test-concurrency=3 tests/policy-*.test.* tests/multicore/*.test.ts tests/execution-batch.test.mjs tests/execution-boundary.test.mjs tests/multi-world-resident*.test.ts tests/multi-world-declaration*.test.ts tests/execution-clock.test.ts
node_modules/.bin/tsc -p tsconfig.json --noEmit
node_modules/.bin/tsc -p tsconfig.core.json --noEmit
node_modules/.bin/tsc -p examples/multi-world-runtime/tsconfig.json --noEmit
GOCACHE=/private/tmp/ep03-gocache node --import tsx tests/schema-contracts.mjs
npm run build:core
node --import tsx "$p/03/api.mjs"
```

`current.txt`는 기기의 Node 버전과 가용 CPU 수를 포함한다. `node --import tsx scripts/check-public-api.mjs`의 전체 분류 검사는 기존 [427행](../03/results/public-api.txt)과 동일하게 실패했다. 01의 JS·Python과 04 보관 자료도 다음과 같이 재검산했다.

```sh
node "$p/01/report.mjs" | cmp - "$p/01/pairs.tsv"
python3 -B "$p/01/crosscheck.py"
for stage in A B1
do
  node "$p/04/report.mjs" "$stage" check
  python3 -B "$p/04/crosscheck.py" "$stage"
done
```

## 설치 소비자만 다시 확인하기

아래는 로컬 F1 패키지가 남은 환경에서 사용하는 기능 시험이다. 실행하면 별도 임시 소비자를 만들고 npm 캐시와 Chrome을 사용한다. 이번 실행에서는 패키지 제작도 `dist/policy-05/package`를 작업 폴더로 사용했다. 여기에 루트의 패키지 설정과 소스·스크립트·빌드 경로를 연결한 뒤 `scripts/core-package.mjs`를 실행했다. 새 패키지를 만들면 먼저 동결 지문과 대조한다.

```sh
src="$PWD"
w="$src/dist/policy-05"
archive="$w/package/artifacts/everlight-engine-0.2.0.tgz"
shasum -a 256 "$archive"
tmp=$(mktemp -d)
mkdir -p "$tmp/node_modules/.bin"
cp package.json "$tmp/"
ln -s "$src/tests" "$tmp/tests"
ln -s "$src/packages" "$tmp/packages"
ln -s "$src/node_modules/.bin/tsc" "$tmp/node_modules/.bin/tsc"
WORLD_OUTDIR="$tmp/lab" node examples/multi-world-runtime/build.mjs
(
  set -e
  cd "$tmp"
  node "$src/$p/03/install.mjs" "$archive"
  node "$src/$p/03/build.mjs"
  node "$src/$p/03/node.mjs" > node.json
  WORLD_OUTDIR="$tmp/lab" node "$src/$p/03/browser.mjs" > chrome.json
  cmp node.json "$src/$q/node.json"
  cmp chrome.json "$src/$q/chrome.json"
)
```

[Node](node.json)와 [Chrome](chrome.json)의 바이트 대조는 위 기기와 버전을 전제로 한다. 다른 기기에서는 자동 폭과 버전 필드를 별도로 확인한다. 두 환경에서 다른 기능이 함께 쓰는 03의 설치 경로를 건드리지 않도록 이번에는 `dist/policy-05/accept`를 위 임시 경로 대신 사용했다.

## 기록이 만들어진 순서

[빌드](build.mjs)는 예제와 원래 04의 계측기를 먼저 묶은 뒤 엔진 경로를 설치 모듈에서만 해석했다. 웹 결과에 Node CPU 모듈이 없었다. [실행기](run.mjs)는 `preflight`, `freeze`, `draw`, `measure node`, `measure chrome`, `restore` 순서로 실행했다. 입력은 `draw`에서만 [02 생성기](../02/plan.mjs)를 한 번 호출해 정했다. 시간 측정에는 매번 새 Node 프로세스 또는 로컬 서버에 연결한 별도의 전경 Chrome 페이지를 사용했다. 조건이 느리다는 이유로 실행을 다시 시작하지 않았다. [표 생성](../04/report.mjs)은 `POLICY04_OUT`을 피처 폴더로 두고 `05 write`로 한 번 수행했다.

[배치 복원](restore.mjs)은 E5의 60회 경계를 직렬로 재구성하고 16개 지문과 대조한 뒤 두 정책으로 새 세대에서 실행했다. [세 환경 원문](restore.json)에 양쪽 경계와 배치표가 있다. [월드 복원](worlds.mjs)은 Node 설치본에 외부 패키지로 연결하고 F1의 `node/worker.mjs`를 같은 경로에 복사해 실행했다. [두 저장 이미지](worlds/)가 각 배치의 기존 지문과 일치해야만 다음 틱 검증에 사용했다. 이 복원 시험에서 새 쌍을 집계하지 않았다.
