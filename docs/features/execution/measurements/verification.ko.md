# 05 · Execution과 렌더링 v2 교차 검증

[공동 판정](../progress.ko.md#ultra-05) · [02 실행 계약](../contract.ko.md) · [03 인수 조건](../development.ko.md) · [04 측정 기준](README.md) · [독립 검사기](../../../../examples/rendering/execution/measure/audit.mjs)

## 검증 방법과 범위

2026-12-26, `main`의 `708aa0f9` 위에 있던 미커밋 03·04 구현을 검토했다. macOS Darwin 25.2.0 arm64, Apple M1 Max 32 GiB, Node.js 24.18.0, npm 11.16.0, Chrome 159.0.8154.113이다. 검토자는 의존 방향·공개 계약, 시간·사건·복원, 원시 표본·화면을 나누어 각각 검사했다. 통합 담당자는 프레임 재전송과 장치 복구를 검토하고 모든 변경을 합친 뒤 같은 입력을 다시 실행했다.

- [공동 예제](../../../../examples/rendering/execution/compare.ts)는 매 모드의 두 월드에서 각각 60개 확정을 확인한다. n번째 물리 시각은 `floor((25000n + 1) / 3)` µs, 판정은 `floor(n / 2)`회, AI는 `floor(n / 12)`회다. 시각 t에서 동쪽 이동량은 `(2t + 2 max(0, t − 250000)) / 10⁶` m다. 서쪽은 `−t / 10⁶` m다. 물리마다 자세, 첫 두 물리에 접촉, 짝수 물리에 판정 결과가 나온다. 발행 순서·세대·판 번호를 이 목록으로 대조한다. 구독자 오류가 경고로만 남을 수 있어 검증은 구독 밖에서 한다.
- 04 로컬 보관본의 SHA-256 목록 1,989건을 확인했다. `prepare.mjs combined`의 04와 보관본, `prepare.mjs verified`의 05와 작업 트리, 두 재구성의 03에서 엔진과 렌더링의 `src`를 각각 파일 단위로 대조했다. [05 패치](verification-changes.json)는 04 이후의 제품 코드 여섯 파일만 담는다. 기존 [04 패치](changes.json)와 원자료를 보존했다.
- 독립 검사기는 엔진, 측정 코드와 비교 함수를 불러오지 않는다. 04의 CPU 17조건 × 8쌍, 낮 장면 30조건과 화면 비교 41건을 다시 집계했다. CPU 시간 합계, 제출 번호, 하늘 게시 판, 카메라 위치, PNG 프레임을 하나씩 메모리에서 바꾼 다섯 반례를 모두 거절했다. 원본 보관본의 소형 Field·하늘은 첫 값과 오차 요약만 남아 있어 전 픽셀 검증은 실기에서 다시 수행했다.
- 측정 조건은 시드 17, 공격 10 ms, 풍속 변경 250 ms, 종료 500 ms다. 03·04·05에서 기록 장치의 출력과 [저장 지점 60개](../../../../examples/rendering/execution/measure/checkpoints.ts)의 재개 결과가 일치했다. 각 버전에서 후속 확정 1,770건, 최종 저장본과 재전송 효과 0건을 검사했다. 공통 이력 SHA-256은 `07cf5efedf4c6947dbf2bf6ccfb3be3c6a5c62bd453ce0d426405a568391f4f4`다. 낮 장면 31프레임의 명령 수는 컴퓨트 사용 시 4,716개, 대체 경로 4,275개로 유지됐다.

## 수정본의 CPU 비용

03과 05를 새 프로세스에서 AB·BA 교대로 8쌍 실행했다. 각각 30회 예열 후 160회 측정했다. 각 열은 쌍의 같은 쪽에서 얻은 분위수 8개를 다시 중앙값으로 요약한 ms다. 개선율은 쌍별 p50 감소율의 중앙값이다. 악화는 p95가 10% 넘게 증가한 쌍의 수다.

| 구간 | 03 p50 / p95 / p99 | 05 p50 / p95 / p99 | 개선율 | 승리 / 악화 | 판정 |
| --- | ---: | ---: | ---: | ---: | --- |
| 진행과 제출 6회 합계 | 4.431 / 7.721 / 19.188 | 3.535 / 5.912 / 11.710 | 21.08% | 8 / 1 | 주 목표 통과 |
| 한 번에 60개 확정 | 0.781 / 1.757 / 4.122 | 0.552 / 1.032 / 2.007 | 28.34% | 8 / 1 | 통과 |
| 예산 1로 보충 | 1.287 / 2.462 / 6.759 | 1.023 / 1.976 / 3.230 | 17.93% | 8 / 1 | 통과 |
| 60회 게시 | 0.510 / 1.123 / 2.211 | 0.229 / 0.446 / 1.256 | 55.05% | 8 / 0 | 통과 |
| 기한 4,096회 조회 | 0.330 / 0.826 / 2.022 | 0.330 / 0.693 / 1.415 | 0.04% | 4 / 2 | 개선 미달 |

진행 중 이력 최대 91 → 5판, 직렬화 최대 12,758 → 2,817바이트로 보존량 기준을 통과했다. 05 주 목표의 p95 악화는 3번째 쌍이다. 실행 전후 기록한 1분 부하 평균은 15.83~21.48이었다. 04에서 저부하 시작 기준으로 정한 7.5를 넘었으며 저부하 지연은 이번 측정에서 확인하지 못했다. 04 통합·반복·저부하 측정을 별도로 다시 계산한 결과는 16.24%·13.24%·20.23%, p95 악화 0·2·1쌍이다. 두 번째 반복의 기각 판정을 유지한다. 05 수치는 03 대비 누적 효과다. 오류 수정만의 속도 향상이나 임의 장면에서 일정한 프레임 시간을 보장하지 않는다.

## 두 그래픽 API의 결과

[GPU 멈춤 기록](../../rendering/v1/progress.ko.md#gpu-멈춤)을 따라 CPU·기록 장치 확인 뒤 한 담당자가 단색 Field → 작은 하늘 → 셀 수치 → 낮 장면 순서로 직렬 실행했다. 다른 GPU 검사, 헤드리스 브라우저와 잠금 충돌을 검사했다. 작은 검사 25초, 장면 시작 55초, 프레임당 15초 제한을 사용했다. 밤 장면과 전체 GPU 묶음은 제외했다.

- **단색과 하늘 통과**. 4×4의 0.2와 0.8에서 최대 오차 1.20×10⁻⁸ 미만이다. 두 뷰의 2×2 습도와 16×16 출력은 여섯 프레임에서 같은 판을 읽었다. 색 오차는 최대 0.501단계 미만이다. 완성 번호 1·1·1·1·5·5와 평가 61회를 두 API에서 확인했다.
- **작은 셀 수치 통과**. [수치 검사](../../../../examples/rendering/execution/measure/cells.ts)는 흔들림을 0으로 두고 중심에서 x축 거리가 가장 큰 16점을 고정했다. 두 번째 점은 x축 방향의 이웃이다. 벡터와 길이, 두 거리 차이의 절반과 그 기울기를 수학식으로 계산해 32비트 부동소수점 출력 세 개와 대조했다. 두 API의 최대 절대 오차는 첫 점 2.21×10⁻⁸, 둘째 5.79×10⁻⁸, 경계 2.51×10⁻⁸ 미만으로 허용치 10⁻⁵ 안이다.
- **같은 API에서 04 → 05 통과**. 작업장 전경 320×180, 8 Hz·4분할, 같은 카메라·조명에서 각각 31프레임의 RGB 5,356,800채널이 모두 같았다. 정지·이동 평균, p99, 최대 오차와 게시 지연 변화가 모두 0이다. 디코딩한 RGBA의 SHA-256도 04와 같았다.
- **API 사이 차이 유지**. 두 API를 직접 비교하면 평균 3.58779, p99 54, 최대 103단계다. 03부터 관측한 차이이며 이번 고정점에서는 재현되지 않았다. 실제 재질의 셀 선택과 코드 생성, 장치 중 어디에서 생기는지는 미확정이다. [04의 방향 벡터 변경](quality.ko.md)은 기존 WebGL 2 정지 화면을 2.957단계 바꿔 기각을 유지한다.
- **설정별 한계**. 04의 60 Hz·1분할과 대조한 기본 장면은 최대 13프레임, 풍속 전환은 7프레임 늦다. 두 API 모두 설정 기준을 충족한 30 Hz·1분할과 반사 너비 64 옵션은 최대 1프레임 늦다. 후자는 최대 국소 오차가 각각 91·29단계다. 05에서는 기존 설정의 보관 자료를 독립 분석했고 실기 재실행은 기본 설정에 집중했다. 기본값은 유지했다.

### 실기 시간

장면마다 31프레임 예열, 새 뷰 4개 × 31프레임 측정, 별도 31프레임 캡처다. 단위는 ms다. 제출은 CPU 요청부터 제출까지, 동기화는 같은 요청부터 장치 유휴 확인까지의 경과 시간이다.

| API | 첫 제출 / 동기화 p50 (N=4) | 후속 제출 p50 / p95 / p99 (N=120) | 후속 동기화 p50 / p95 / p99 | 유효 GPU 타이머 |
| --- | ---: | ---: | ---: | ---: |
| WebGPU | 79.845 / 123.340 | 6.235 / 6.955 / 7.165 | 28.520 / 37.720 / 39.920 | 120/120 |
| WebGL 2 | 126.530 / 153.380 | 7.195 / 10.750 / 12.855 | 36.630 / 45.420 / 46.655 | 1/120 |

WebGPU 후속 장치 시간은 20.587 / 29.932 / 31.431 ms다. 03의 4개 유효 표본은 세션 간 제출 번호가 재사용돼 실제 대응 세션을 확정할 수 없다. WebGL 2는 04 기본 설정에서 0/120이었고, 별도 진단 31건의 보고 시간이 벽시계보다 10.27~99.94 ms 길었다. 이번에는 119개가 누락돼 분포와 API 간 장치 속도 비교를 보류한다. 유효값 1개를 전체에 적용하거나 누락을 0으로 채우지 않았다. 최종 프레임 자원 추정은 각각 229,316,348·228,998,180바이트다. 드라이버 상주량과 모니터의 실제 표시 시각은 측정하지 않았다.

## 재현 명령

루트에서 Node.js 24.18.0과 설치된 의존성을 사용한다. 이 작업 공간에서 `artifacts/execution-04`와 `artifacts/execution-05`는 Git이 무시하는 로컬 원자료다. 원본이 있는 경우 아래처럼 읽기만 한다. 독립 검사기는 기록한 장치·브라우저와 표본을 고정해 검사한다. 다른 기기에서 새로 측정한 시간을 이 표와 합치지 않는다.

```sh
P=examples/rendering/execution/measure
A="$PWD/artifacts/execution-04/evidence"
B="$PWD/artifacts/execution-05"
(cd artifacts/execution-04 && shasum -a 256 -c --quiet SHA256SUMS)
node "$P/audit.mjs" "$A"
node "$P/audit.mjs" "$A" "$B"
node "$B/independent/rejections.mjs"
```

보관 자료가 없는 환경에서도 다음 명령으로 03·04·05를 재구성하고 새 결과를 얻는다. 원본의 경로를 덮어쓰지 않도록 출력 폴더를 새로 만든다. 공통 빌드와 회귀 명령은 [공동 기록](../progress.ko.md#ultra-05)에 있다.

```sh
P=examples/rendering/execution/measure
B=$(mktemp -d)
S=$(node "$P/prepare.mjs" combined)
R=$(node "$P/prepare.mjs" verified)
node "$P/pairs.mjs" "$R" cpu verified
cp -R "$R/cpu" "$B/"
for phase in before after verified; do
  src="$S/$phase"
  if [ "$phase" = verified ]; then src="$R/after"; fi
  (
    cd "$src"
    npm run bench:execution -- record "$B/$phase-record.json"
    TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$P/checkpoints.ts" > "$B/$phase-checkpoint.json"
    npm run bench:execution -- mock "$B/$phase-mock.json" base 1
    npm run bench:execution -- mock "$B/$phase-fallback.json" base 1 fallback
  )
  cmp "$B/before-record.json" "$B/$phase-record.json"
  cmp "$B/before-checkpoint.json" "$B/$phase-checkpoint.json"
done
npm run bench:execution -- cells "$B/cells-mock.json"
```

같은 여덟 검사를 두 제품 코드에 적용한다. 04에서 8건이 실패하고 05에서 8건이 통과한다. 별도 복구 검사는 [장치 복구 순서 반례](README.md#recovery-04)의 두 테스트를 사용한다. `slice` 변경과 1,250 ms 지연 주입은 임시 복사본에서만 한다.

```sh
pattern='missing frame input|restoring cannot pause|saving and restoring cannot silently|malformed registered|incomplete host|completed sequence cannot|rejected request cannot replace'
for dst in "$S/after" "$R/after"; do
  mkdir "$dst/tests"
  cp tests/{execution-clock,multi-world-execution}.test.ts "$dst/tests/"
  cp -R packages/rendering/tests "$dst/packages/rendering/"
  (
    cd "$dst"
    node --import tsx --test --test-concurrency=1 --test-name-pattern="$pattern" \
      tests/{execution-clock,multi-world-execution}.test.ts packages/rendering/tests/{source,group,integration}.test.ts
  )
done
```

복구는 각 복사본의 `packages/rendering/src/host/program.ts`에서 `const slice = 8`과 `const slice = 0`을 순서대로 쓰고, 후자에서 `tests/host.test.ts`의 `reasons.push(reason)` 직전에 `await new Promise((resolve) => setTimeout(resolve, 1250))`를 추가한 조건까지 아래 명령을 실행한다. 각 조건에서 두 검사 모두 통과해야 한다. 실기 전에 측정용 복사본을 새로 준비한다.

```sh
for dst in "$S/after" "$R/after"; do
  (cd "$dst" && node --import tsx --test --test-concurrency=1 \
    --test-name-pattern='device replacement reuses|a lost device is replaced' packages/rendering/tests/{group,host}.test.ts)
done
```

실기는 한 사람만 진행한다. 먼저 다른 GPU 검사가 없는지 확인한다. 한 건이 멈추거나 실패하면 중단한다. 04 보관본이 없으면 다음 명령으로 같은 조건의 기준 영상을 얻는다. 보관본을 쓰면 이 블록은 건너뛴다.

```sh
S=$(node "$P/prepare.mjs" combined)
A=$(mktemp -d)
(
  set -e
  cd "$S/after"
  for scene in field sky day; do
    for api in webgpu webgl2; do
      if [ "$scene" = day ]; then
        npm run bench:execution -- gpu "$A/after-$api-base.json" "$api" day base full
      else
        npm run bench:execution -- gpu "$A/after-$api-$scene.json" "$api" "$scene"
      fi
    done
  done
)
```

저장소 루트에서 수정본을 측정한다.

```sh
(
  set -e
  for scene in field sky cells day; do
    for api in webgpu webgl2; do
      if [ "$scene" = day ]; then
        npm run bench:execution -- gpu "$B/$api-base.json" "$api" day base full
      else
        npm run bench:execution -- gpu "$B/$api-$scene.json" "$api" "$scene"
      fi
    done
  done
)
for api in webgpu webgl2; do
  npm run bench:execution -- quality "$B/diff-$api.json" "$A/after-$api-base.json" "$B/$api-base.json" code
done
npm run bench:execution -- quality "$B/diff-api.json" "$B/webgpu-base.json" "$B/webgl2-base.json" api
```

`cpu/`에는 16개 원시 표본과 비교표·프로세스별 부하를, `*-base.json.frames/`에는 캡처를 둔다. `independent/combined.json`은 원본 04와 현재 05를 함께 확인한 결과다. 새로 생성한 단일 조건의 결과로는 과거의 나머지 04 실험을 감사할 수 없다. 그 경우 [04 재현 절차](README.md#replay-04)와 원본 요약을 사용한다.
