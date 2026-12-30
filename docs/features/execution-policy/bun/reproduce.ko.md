# Bun과 Node 비교 재현

[비교 결과](results.ko.md) · [05에서 공개한 입력](../05/draw.json) · [F1 설치본](../05/freeze.json)

## 원자료로 검산하기

저장소 루트에서 Node 24와 Python 3.11 이상을 사용한다. 엔진을 실행하거나 새 표본을 추가하지 않는다.

```sh
p=docs/features/execution-policy
u=$p/bun
node "$u/report.mjs" check
python3 -B "$u/verify.py"
(cd "$u" && shasum -a 256 -c record.sha256)
```

[JS 집계기](report.mjs)는 실행 원본 64개에서 각 구간과 쌍별 배율을 다시 계산한다. [Python 검산기](verify.py)는 저장한 순서와 런타임을 확인하고 05의 결과 지문·저장본·공개 순서를 비교한다. 각 시점의 예약 폭, 실제 워커의 생성·종료, 반납 및 시간 통계도 대조한다. 이 비교에서는 패킷별 시각과 적응형 내부의 시계 판독값을 기록하지 않았다.

## 어떤 것을 측정했나

- [배정표](manifest.json)의 A는 Node, B는 Bun이다. 각 입력과 정책에서 AB·BA·BA·AB 순으로 네 쌍을 실행했다. [장부](ledger/)는 쌍을 시작하기 전에 기록했다. 서로 다른 두 프로세스를 동시에 실행하지 않았다. 입력은 이미 공개된 05 자료에서 가져왔다. 05 독립 검증의 24쌍과 분리한 후속 측정이다.
- 각 실행은 새 프로세스에서 같은 [호출부](child.mjs)와 동일한 메인·워커 번들을 사용했다. [설치 의존성](build.json)은 F1 입력 목록과 파일별로 대조했다. `everlight-engine/cpu/node`와 `node:worker_threads`를 사용했다. Bun 전용으로 엔진이나 워커 배분 규칙을 수정하지 않았다.
- `wall`은 호스트 생성 직전부터 종료 완료까지의 경과 시간이다. 메인 모듈 로드와 입력 컴파일, 사후 정합성 검사는 제외한다. 메인에서 워커를 만들고 워커가 모듈을 로드하는 시간은 포함한다. `processMs`는 새 프로세스 기동, 로드, 컴파일, 측정, 검산, JSON 출력과 종료가 모두 포함된 외부 시간이다. 두 지표를 구분한다.
- `first`는 첫 업무 라운드 공개까지의 시간이다. 월드에서는 준비 86틱과 분기를 포함한다. `open`과 `work`는 각각 세션을 여는 시간과 업무 라운드 시간의 합이다. `work`는 세션 사이의 공백과 별도 저장 호출을 제외한다. `p95`와 `p99`는 각 실행의 라운드를 정렬해 `ceil(p × N)`번째를 선택했다. `rssPeak`는 몇 개 시점에서 읽은 RSS 중 최댓값이다. OS 수준의 최고 메모리를 뜻하지 않는다.
- [실행별 표](arms.tsv)와 [쌍별 표](pairs.tsv)의 시간은 ms다. [집계표](groups.tsv)의 배율은 쌍별 Node 시간 ÷ Bun 시간의 중앙값이며 1보다 크면 Bun이 빠르다. 동일 런타임의 서로 다른 정책은 별도로 실행했으므로 중앙값만 비교한다.

## 같은 절차로 새 측정하기

기존 05의 `dist/policy-05/accept/dist/policy-03/directory`가 가리키는 설치 소비자와 메인·워커 파일이 남아 있는 경우 아래 명령을 쓴다. 기본 결과 위치는 `dist/policy-bun/replay`다. 원자료를 덮어쓰지 않도록 예시에서는 새 경로를 지정한다.

```sh
node --version
bun --revision
node "$u/build.mjs"
export POLICY_BUN_OUT="$(mktemp -d)"
node "$u/run.mjs" prepare
node "$u/run.mjs" measure
node "$u/report.mjs" write
node "$u/report.mjs" check
unset POLICY_BUN_OUT
```

설치 소비자를 다시 만들려면 [05 설치 절차](../05/reproduce.ko.md)의 `tmp`를 사용한다. 이 경우 빌드 명령을 `node "$u/build.mjs" "$(cat "$tmp/dist/policy-03/directory")"`로 바꾸고 `POLICY_BUN_ACCEPT="$tmp"`를 내보낸다. [기존 F1 소스·의존성](../05/inputs-F1.json)이 다르거나 이 기기의 논리 CPU 수와 다르면 동일 조건으로 간주하지 않는다. [기능 시험](acceptance.json)은 각 실행기에서 원래의 `03/node.mjs`를 실행한 결과다. Bun의 `process.version`은 Node 호환 표기이므로 실제 값은 `process.versions.bun`과 `bun --revision`으로 확인했다.

## 기존 계측기의 호환성 확인

```sh
node "$u/port.mjs"
bun "$u/port.mjs"
```

[별도 메시지 왕복 시험](port.mjs)은 독립 워커에서 기존 계측기가 쓰던 메서드 교체를 시도하고, 성공 여부와 관계없이 정상 전송을 확인한다. 실제 성능 비교에는 [수명 관찰기](observer.mjs)와 [공통 워커](worker.mjs)를 사용했다. 양쪽 모두 `postMessage`를 변경하지 않는다.
