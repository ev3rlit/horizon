# 공동 04 · 고정 입력의 비용과 화면

[실행 측정과 채택 근거](measurements.ko.md) · [렌더링 측정과 판정](../../rendering/v3/measurements.ko.md) · [03 계약](integration-contract.ko.md) · [진행 기록](integration-progress.ko.md)

## 이번 판정

**Execution v2는 개선안을 채택했다. 렌더링 v3는 허용한 낮 장면의 기준 측정은 완료했고, WebGL 2 장치 시간과 개선은 미완료다.** 두 피처 모두 세 후보를 사용했다. 최종 조합은 실행 후보 3과 03 렌더러다. 새 장면이나 기술 데모를 추가하지 않았다.

| 대상 | 판단에 쓴 결과 | 반영 |
| --- | --- | --- |
| [두 월드 배분](measurements.ko.md#후보-판정) | 예산 3, 60회 배분의 p50 중앙값 2.9916 → 2.6015 ms. 쌍별 개선율 중앙값 12.20%, 8/8 승리, p95 초과 0쌍 | 새 실행 기록만 동결한다. 읽기와 복원 시의 유효성 검사, 외부 입력 복제는 유지한다. |
| [낮 작업장](../../rendering/v3/measurements.ko.md#순서별-비용과-국소-오차) | 반사 너비 64는 p50이 12.995~20.435% 줄었으나 WebGL 2의 유효한 장치 시간은 회차별 0/120이었다. 30 Hz와 GLSL 변경은 속도 기준도 미달했다. | 제품 설정과 셰이더 출력기는 03을 유지한다. 03의 8 Hz·4분할은 지연 반례로 남는다. |
| [장치 간 화면 차이](../../rendering/v3/measurements/r3-api.json) | 320×180의 60 Hz·1분할에서 반환 방식 변경 후 API 간 RGB 평균 차이 3.59237 → 0.06981. 기존 WebGL 2와 비교하면 정지·이동 평균 2.95523·0.70489로 화면 유지 한도 0.25를 초과했다. | 정확도 조사용 패치로 보존한다. 두 API의 화면이 가까워져도 기존 화면과 속도의 판정은 별개다. |
| [고정 입력과 실제 연결](#최종-조합-검증) | 8종 207행을 03 원본과 대조했다. 125개 확정본과 15개 표시 요청, 저장·실패 분기 7개가 유지됐다. | 접지·수심·분할 중 사용하는 판과 실패 후 재개는 유지됐다. 새 지형 주행 성능은 미확인이다. |

## 무엇을 고정했나

- 2026-12-26 UTC에 `main`의 `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`에서 시작했다. 당시 `git status --short --untracked-files=all` 154행, 추적 변경 61개(+1,908/−444), 미추적 93개, 스테이징 0개다. 실행·렌더링 03 외 다른 작업도 섞여 있었다. 당시 로그와 차이는 로컬 `artifacts/execution-v2-04/before/{log,status,changes,staged}`에 두었다.
- 미커밋 03을 포함해 [03의 소스 대조표](integration-progress.ko.md#03-ultra) 65/65개가 일치했다. 03의 대조표 SHA-256은 `a1767a7a909d382f8c30465ee82664461b34342aad283fff6af93ee55f629116`이다. 측정에 필요한 988개 파일을 `artifacts/execution-v2-04/03`에 별도로 보존했다. `before/snapshot.sha256`의 해시는 `319bc3c6ebf8b44cf4d3871577194a57b018e78e8a08ed6a4819ca070d37490e`이다. 측정 도구를 추가한 각 복제본의 해시는 별도로 기록했다.
- Apple M1 Max 10코어·32 GiB, Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2다. 03의 코어 빌드와 공동 예제의 `tsconfig.joint.json`을 사용했다. 실행 측정을 모두 마친 뒤 원래 03을 복사한 `rd/03`에서 렌더링을 시작했다. 실행 측 채택안이 렌더링 실험의 기준을 바꾸지 않도록 했다.
- 도중에 다른 작업으로 `8368ed77`과 `7a650d61`이 추가됐다. 엔진·렌더링 소스, 관련 예제, 빌드 설정, 두 피처 문서와 실행 검사 경로의 차이가 없음을 대조했다. 현재 작업에서 브랜치를 바꾸거나 변경을 스테이징·커밋·푸시하지 않았다.

## 입력과 검산 기준

[기존 예제](../../../../examples/rendering/execution/battle.ts)의 시드 17, 10,000 µs 입력, 250,000 µs 바람, 500,000 µs 종료를 통합 CPU와 장면에서 공유한다. 통합 CPU는 기존 여섯 표시 시각, 낮 장면은 `round(i × 10⁶ / 60)`의 31시각이다. 별도의 실행 배분 부하는 두 월드의 1초 60개 요청이다. 서로 길이가 다른 시간의 합이나 비율을 전체 게임 속도로 해석하지 않는다.

[연결 검사 입력](integration-input.json)의 SHA-256은 `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a`, [기대값](integration-expected.json)은 `84f430c3150edb2cd374c37c957f71cffdf06f0e35d44cf87bb9e29e6e66df93`이다. 접지와 수심은 같은 확정본에서 읽는다. 23·24·25턴에서 각각 100·120·100 mm이고 세 턴 모두 물에 닿는다. 입수 사건은 23턴 한 번이고 110 mm를 넘는 깊은 물 판정은 24턴뿐이다. 7번 중복 입력은 제외되고 채집은 120턴에 한 번 소비된다. 입력과 표시 간격의 변형 및 저장 뒤 재개를 포함해 03의 207행을 기준으로 삼았다.

```sh
E=docs/features/execution/v2
Q=$(mktemp -d)
O=artifacts/execution-v2-03
EVERLIGHT_FORD_TRACE="$Q" node --import tsx --test tests/execution-ford.test.ts
for f in commits frames branches; do
  node "$E/integration-contract.check.mjs" "--$f" "$Q/$f.jsonl" || exit 1
done
for f in commands requests realtime-requests commits frames submissions attempts branches; do
  cmp "$Q/$f.jsonl" "$O/$f.jsonl" || exit 1
done
shasum -a 256 "$Q"/*.jsonl
```

로컬의 03 파일이 없는 경우 [03의 해시](integration-progress.ko.md#03-ultra)와 대조한다. 실제 원본은 `artifacts/execution-v2-04/verified/` 아래 `execution`(실행 채택 직후)과 `final`(실행 채택안과 03 렌더러 확인 뒤)에 분리한다.

## 측정 순서와 원본

| 순서 | 비교 단위 | 결과와 근거 |
| --- | --- | --- |
| 1. 실행 | 03끼리와 후보 3개, 각각 네 경로에서 8쌍 | [원본 해시·쌍별 수치](measurements.ko.md). 제어군과 후보 합계 256개 별도 프로세스. 시간 측정과 V8 표본 조사를 분리했다. |
| 2. 렌더링 | WebGPU 종료 후 WebGL 2, 각각 네 크기와 두 설정 | [장치별 기록](../../rendering/v3/measurements.ko.md). 소형·한 장·연속 7장 10회, 본 측정 32회, 정상 재생 32회. 각 본 측정은 31 + 4×31 + 31장이다. |
| 3. 화면 검산 | 같은 API·조건 반복, 같은 크기의 API 간, 기존 참조와 주기 조합 | [48건의 분포](../../rendering/v3/measurements/screens.json). 참조의 하상·돌 경계와 두 고정 구역을 검사했다. 마스크 전용 31장과 자갈 수치·장치 쿼리의 별도 읽기는 비용에서 제외했다. |
| 4. 후보별 비교 | 반사 너비, 주기, GLSL 반환을 각각 두 API에서 AB·BA로 비교 | [후보별 비용과 화면](../../rendering/v3/measurements.ko.md#순서별-비용과-국소-오차). 후보 측정은 24회, 장치 진입 및 짧은 재생은 18회였다. |

실행 기준은 `artifacts/execution-v2-04/ex`, 실기 기준은 `artifacts/execution-v2-04/rd/measured`다. 시작 전 잠금 충돌은 두 번 있었다. [첫 차단과 재개](../../rendering/v3/measurements.ko.md#장치-격리-기록)와 [방문별 기록](../../rendering/v3/measurements/baseline.json)에 브라우저를 열기 전의 거절과 닫힌 방문을 구별했다. 결측 시간은 0으로 처리하지 않는다. 첫 프레임 4개와 후속 120개의 분위수·유효 수, 재생 간격 30개의 분포는 각각의 회차에 귀속한다.

9개 방문 기록을 시간순으로 대조했다. 2026-12-26 16:45:33~21:29:16 UTC에 정상 종료한 823회는 기준 74회, 쿼리 진단 1회, 작은 셀 2회, 자갈 672회, 구조체 전달 단계 24회, 세 후보 42회, 후보의 별도 수치 관측 8회다. 같은 실행·세션 ID나 방문 시간 겹침이 없었다. 각 종료 시 보고된 버퍼와 텍스처는 모두 0개였다. 장치 전체의 상주 메모리는 측정하지 않았다. 로컬 `verified/replay/closed-visits.json`에 방문 기록별 해시와 시간을 남겼다.

### 다른 작업이 있는 체크아웃에서 복원

측정 중 엔진·렌더링·예제와 공용 설정에 다른 변경이 들어왔다. [측정 개정과 차이](measurements/changes.json)에는 출발 커밋의 경로, 03의 미커밋 파일 해시와 필요한 패치, 실행 후보별 차이와 실기 관측용 차이가 있다. 복원 자료의 SHA-256은 `70f4641130ad812ccece3e09fc8dae7ffa7bead1ad3f5114949b5f642b63952a`다. [복원기](../../../../examples/rendering/execution/measure/prepare-v2.mjs)가 해당 커밋에서 `git archive`로 필요한 경로만 꺼낸다. 복원 위치는 시스템의 새 임시 폴더다. 원래 작업 트리와 브랜치는 유지한다. 05 이후 달라진 파일은 [03 원본 복원용 패치](measurements/restore-03.json)로 먼저 되돌린 임시 복제본에서 같은 해시와 측정 트리 전체를 검사한다.

```sh
M=examples/rendering/execution/measure
pair=$(node "$M/prepare-v2.mjs" candidate3 --rendering)
for side in A B; do
  (
    cd "$pair/$side" &&
    node_modules/.bin/tsc -p examples/rendering/tsconfig.json &&
    node_modules/.bin/tsc -p examples/rendering/tsconfig.joint.json
  ) || exit 1
done
```

A는 03에 실기 관측 도구를 더한 상태, B는 A에 실행 후보 3을 반영한 상태다. 실제 측정 당시 사용한 코어와 계측 파일을 검산했다. 대조군과 세 후보 모두 복원 후 빌드했으며, 렌더링 복원본도 사전 검사에서 사용한 9개 파일이 모두 일치했다. `--rendering` 복원 시에는 고정 입력과 연결 검사, 오프라인 검산 도구와 렌더링 단위 검사도 포함한다. 실행 속도를 재측정할 때는 [실행 전용 명령](measurements.ko.md#재현)처럼 `--rendering`을 생략한다. 로컬 원자료에는 모든 프레임과 셰이더·PNG·투영과 깊이가 포함되며, 문서에는 해당 해시, 검산 결과와 최소 재현 입력을 남긴다.

## 최종 조합 검증

[실행 레인](../../../../packages/engine/src/execution/lane.ts)의 SHA-256은 `de1466051df6473556df74292d7fe0bb14300d4811129c62c1e159511833bda9`로 측정한 후보 3과 같다. 제품 렌더링은 03을 유지했다. 다른 작업에서 추가한 기능과 `page.ts`의 별도 관측 경로는 보존했다. 복원본의 비용 수치를 현재 병합 중인 소스 전체의 수치로 해석하지 않는다.

| 확인 항목 | 측정 개정 복원본 | 현재 작업 트리 |
| --- | --- | --- |
| 고정 입력·반례 | A와 B 각각 9건 통과. 기대값 검산 3종, 이력 8개 일치 | 최종 9건 통과, 같은 207행 일치 |
| 실행·월드 | 후보 3 채택 전후의 확정·소비·저장·공정성 확인 | 9파일 82건, `execution.probe.mts --trace` 29행과 03의 해시 일치 |
| 렌더링 | B의 패키지 검사 460건 및 두 예제 타입 설정 통과 | 패키지 484건, 루트·렌더링·예제 두 설정의 타입 검사 통과 |
| 기존 예제 | B에서 11항목 통과, 단색·하늘·셀 기록이 03과 일치 | `npm run sample:execution` 11항목 통과 |
| 종합 검산 | A와 B의 분할 갱신 이력 및 기록 장치 입력·결과 일치 | 번들·예제·계측·측정표 검사 42건과 문서 검사 3건 통과 |

로컬 `verified/replay/A`와 `B`는 각각 복원본의 연결 이력이다. 명령 8행, 표시 요청 15행, 실시간 요청 15행, 확정 125행, 화면 15행, 제출 15행, 시도 7행, 분기 7행이다. 검사할 때 원본·기대값을 새 출력으로 갱신하지 않았다.

### 저장한 자료만으로 검산하기

저장소 루트에서 실행한다. [측정표 검사](integration-measurements.test.mjs) 6건은 외부 장치나 `artifacts` 디렉터리 없이 실행할 수 있다. 실행의 8쌍별 분위수와 승리·회귀, 렌더링 회차·장치 유효 수와 후보별 판정, 장치 간 색 차이, 345개 지면 표본과 원본 PNG의 픽셀을 대조한다. 로컬의 개별 CPU 표본과 전체 PNG를 다시 읽는 검사는 [실행](measurements.ko.md#재현)과 [렌더링](../../rendering/v3/measurements.ko.md#재현-명령)에서 별도로 설명한다.

```sh
E=docs/features/execution/v2
M=examples/rendering/execution/measure
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json \
  node --import tsx --test examples/rendering/execution/engine-paths.test.mjs \
  "$M"/*.test.ts "$M"/*.test.mjs "$E/integration-measurements.test.mjs"
node --import tsx --test tests/docs.test.ts
npm run check
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
npm run sample:execution
git diff --check
```

로컬 원본으로 실행 측정 256개를 다시 계산한 네 결과가 모두 일치했다. 실제 장치의 기준 74회, 자갈 672회와 각 후보의 원본을 읽어 비교표를 다시 생성하고 대조했다. 32개 기준 캡처와 깊이 마스크에서 재계산한 화면 48건은 [보존본](../../rendering/v3/measurements/screens.json)과 바이트 단위로 같았다. SHA-256은 `d6273aec40af38d102d1f95d5e8a65efbed50263fa53e55bb9e8c232714f1d80`이다.

### 03과 채택안의 기록 장치 비교

앞에서 만든 `pair`의 B에서 아래를 실행한다. A의 결과는 실기 사전 검사 때의 03이다. B에서 1,257행의 주기 이력이 일치했고, [11조건](measurements/recording.json) 모두 예열 1회와 본 기록 1회씩 31장, 총 682장의 결과가 같았다. [검산기](integration-recording.check.mjs)는 중복 실행 ID와 세대를 먼저 검사한다. 준비·제출 등 벽시계와 무작위 ID는 해시에서 제외하고 명령 수·위치·입력 판·원본 나이·갱신 결정·활성 패스·메모리 추정·업로드·제출 번호·결측을 포함한다. 실제 명령의 바이트열이나 픽셀을 기록 장치가 검증한다는 의미는 아니다.

```sh
ROOT=$PWD
V=$(mktemp -d)
(
  cd "$pair/B" || exit 1
  export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json
  node --import tsx "$M/dependencies.ts" --trace > "$V/dependencies.jsonl" || exit 1
  npm run bench:execution -- record "$V/record.json" || exit 1
  npm run bench:execution -- cells "$V/cells.json" || exit 1
  for name in base half reference stereo base720 reference720 whole30_720 base1080 reference1080 whole30_1080; do
    npm run bench:execution -- mock "$V/$name.json" "$name" 1 compute || exit 1
  done
  npm run bench:execution -- mock "$V/fallback.json" base 1 fallback || exit 1
) && node "$ROOT/$E/integration-recording.check.mjs" "$V"
shasum -a 256 "$V/dependencies.jsonl" "$V/record.json" "$V/cells.json"
```

세 해시는 [렌더링 사전 검사](../../rendering/v3/measurements.ko.md#03-기준과-장치-진입-조건)와 같다. 기록 장치의 검산에서는 벽시계와 실행 ID만 일괄 변경한 경우를 허용했고 카메라·게시 판·같은 회차 안의 ID 혼용·명령 수를 각각 바꾸면 거절했다. 실행 변경을 포함한 B에서 새로운 GPU 성능을 주장하지 않는다. 03 렌더러와 연결 시 기대 이력의 보존을 검증했다.

## 남은 범위

- 장치 시간은 WebGL 2의 쿼리 범위를 먼저 규명해야 한다. 범위를 벗어난 값을 다른 제출에 돌리거나 0으로 취급하지 않는다. 정확도 문제는 [셰이더 전달 방식과 지면 너비](../../rendering/v3/measurements.ko.md#별도-수치-확인)에서 재현한다.
- 실행 측의 다음 시각 조회 성능, 통합 p95가 늘어난 한 쌍, 실제 주행의 지면 접촉과 동적 물길은 남은 위험이다. [공동 05](integration-prompt.ko.md#공동-05--ultra--교차-검증과-인계)에서는 서로 다른 개정의 기록을 구분해 검증하고 인계 가능 여부를 판단한다. 이번 04에서 추가 후보나 새 데모를 시작하지 않는다.
