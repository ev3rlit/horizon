# Collections v3 M8 · 초기 집계 실행 기록

[설계와 채택 기준](initial-open.ko.md) · [기존 비용 분해](initial-open-baseline.ko.md) · [단계별 구현 계획](development.ko.md)

## M8.0 · 대조군과 관측 계약

[측정 도구](../../../../tests/operation-open-bench.mjs)는 실제 `c1d4d038` 빌드를 `base`로, 작업 중인 빌드를 `current`로 실행한다. 두 빌드는 같은 의존성을 사용한다. `multi: false`는 여러 집계의 통합 자체를 끄기 때문에 M8의 기준으로 사용하지 않는다. [관측 검사](../../../../tests/operation-opening.test.ts)는 실제 측정과 분리했다. 통과 2행·탈락 1행인 표에서 연결 2회, 초기 목록 2개, 검증·투영 3건, 기여분·키 직렬화·구성원 트리 쓰기 각각 2건을 확인했다. 첫 읽기 전 변경, 초기 오류 우선순위 및 연결 해제도 검사한다.

Apple M1 Max와 Node 24.18.0에서 계측을 추가하기 전 빌드와 각 4회 교차 실행했다. 기준 빌드의 첫 `open` 중앙값은 2만 행 67.38ms, 10만 행 226.0ms였다. V8 할당 추정량은 각각 106.27·476.79MiB, 세션 개설로 늘어난 유지 힙은 13.58·50.53MiB였다. 이 소표본은 측정 경로 점검용이다. 최종 판정에는 같은 실험에서 교차 측정한 대조군을 쓴다.

### 재현 준비

저장소 루트에서 Node 24로 실행한다. 아래 명령은 별도 임시 폴더에 과거 코어 소스만 풀어 빌드한다. 같은 `node_modules`를 사용하므로 두 빌드가 같은 스키마 타입을 읽는다.

```bash
set -e
control=$(mktemp -d)
git archive c1d4d038 package.json tsconfig.json tsconfig.core.json packages/engine/src | tar -x -C "$control"
ln -s "$PWD/node_modules" "$control/node_modules"
(cd "$control" && node_modules/.bin/tsc -p tsconfig.core.json)
node_modules/.bin/tsc -p tsconfig.core.json
node tests/operation-open-bench.mjs --baseline "$control/dist/core" --rows 20000 --mode cold --rounds 4
```

- `cold`는 표본마다 프로세스를 시작한다. `compile`, `rows.track`, `open`, 첫 `read`, 첫 변경의 확정·통지·읽기, 정상 상태의 변경, 세션 `dispose` 시간을 각각 ms로 측정한다. `ready`는 `open` 시작부터 첫 결과 조회까지다. `steady`는 20회 예열 뒤 128건을 묶어서 잰 건당 평균이다. `peakKiB`는 표 생성 등도 포함한 프로세스 최대 RSS다.
- `warm`은 같은 계획과 같은 표에 새 세션을 열고 매회 해제한다. 프로세스마다 예열 20회 후 60개 표본을 수집한다. 어느 모드에서도 기본값으로 개설 전에 `explain()`을 호출하지 않는다. `--explain`을 붙인 대조는 분리한다.
- `heap`은 강제 GC를 거친 개설 전후 V8 힙 차이를, `alloc`은 수집된 객체도 포함하는 V8 할당 표본의 추정 바이트 수를 기록한다. 두 모드는 시간과 별도 프로세스에서 실행한다. 프로세스 최고 메모리, 살아 있는 세션의 힙 증가량, 누적 할당은 서로 다른 지표다.
- 첫 행의 체력은 12, 나머지는 4다. `--unique`에서는 각 행의 값이 다르다. 첫 행의 체력을 0으로 내렸다가 원복한다. 결과·통지 횟수·재투영 수를 검사하고 해제 후 알림이 추가되지 않아야 한다.

## M8.1 · 전체 집계의 구성원 순위

[구성원 순위 갱신](../../../../packages/engine/src/composition/materialized.ts)은 그룹 결과를 첫 생존 행 순으로 나열할 때만 필요하다. 최초 입력과 편집에 같은 조건을 적용했다. 최댓값 동점 삭제·전체 삭제·재삽입을 거치는 검사에서 기존 8회였던 구성원 트리 쓰기가 0회가 됐다. 최솟값·최댓값과 `distinct`의 순서, 변경 통지, 통계는 일치했다. 그룹 집계는 키가 상수여도 트리를 유지한다. 빈 키 목록은 컴파일 단계에서 거부된다.

M8.0 대조 경로와 각 6회 교차한 예비 중앙값이다. 2만 행과 10만 행 순서로 첫 개설은 64.57 → 56.38ms, 241.0 → 194.8ms였다. 할당 추정량은 108.0 → 87.2MiB, 479.8 → 367.3MiB였다. 소표본에서 긴 지연도 관측되어 최종 p95 판정과 분리한다.
