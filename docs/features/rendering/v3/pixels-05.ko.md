# 렌더링 v3 · 05 화면과 갱신 주기 교차 검증

[02 계약](contract.ko.md) · [04 원본과 재현 절차](measurements.ko.md) · [05 장치 시간](timing-05.ko.md) · [공동 판정](../../execution/v2/integration-progress.ko.md)

**30 fps에서 환경광이 새 하늘과 이전 구름을 함께 읽던 회귀를 수정했다.** 완료 횟수는 맞았지만 매번 한 프레임 일찍 두 입력을 조합했다. 04의 낮 장면 64쌍은 원본에서 다시 집계한 결과가 기존 표와 일치했다. WebGL 2의 자갈 표현 차이와 8 Hz 하늘 지연은 남아 있다.

2026-12-27, Darwin arm64, Node 24.18.0. 로컬 `main`의 `7a650d618a7c61f4c368bba6d62d66829743a2e5`와 미커밋 변경에서 확인했다. 공용 빌드와 실기 장치를 열지 않았다. 04의 Apple M1 Max·Chromium 159.0.8154.113 자료를 읽고, 변경한 주기 경로를 CPU와 기록 장치에서 재생했다. GPU 멈춤 이력이 있는 밤 장면과 전체 실기 묶음은 제외했다.

## RD-00 · 같은 기한의 생산자와 독자

[독립 검산기](../../../../examples/rendering/execution/measure/verify-cycles-v3.mjs)는 각 8 Hz 기한의 최초 요청 `ceil(k×fps/8)`부터 그림자 6, 하늘 4, 구름 7, 매 네 번째에 환경광 1의 자리를 순서대로 채운다. 이 표를 먼저 만든 뒤 실제 요청별 차감·진행·완성·원본 나이와 환경광의 자원 읽기를 대조한다. 처음 완성한 두 자원의 판은 2다. 이후 환경광의 k번째 갱신에는 하늘과 구름에서 각각 `2+4k`를 읽어야 한다.

- **수정 전** 30 fps·예산 5의 15번에서 구름이 직전 주기의 마지막 두 부분을 마쳤다. 0.5초 기한이 같은 다음 구름과 환경광 중 환경광에만 예산 대기 횟수가 쌓였다. 17번에 하늘·구름·환경광이 각각 2·2·1부분씩 진행해 환경광이 하늘 6·구름 5를 읽었다. 이후 15프레임마다 1회씩, 예열 1회와 본 측정 **20/20회**에 두 판이 달랐다.
- **수정** [주기 정렬](../../../../packages/rendering/src/compile/frequency.ts)은 진행 중인 독자의 고정을 유지한다. 새 작업끼리는 [현재 주기로 환산한 첫 미처리 기한](../../../../packages/rendering/src/compile/schedule.ts)을 비교하고 동률이면 생산자를 먼저 배치한다. 설정한 갱신률이 1 → 8 Hz로 바뀌는 경우도 시험했다. 이전에 밀린 독자는 더 늦은 기한의 생산자보다 먼저 실행한다.
- **수정 후** 17번에는 2·3·0부분, 18번에는 0·4·1부분을 실행해 환경광이 6·6을 읽었다. 30 fps에서 혼합 판은 예열 포함 0/21회다. 이력은 첫 요청을 포함해 1,254행, 조건별 요약 3행이다. [회귀 시험](../../../../packages/rendering/tests/frequency-order.test.ts)은 수정 전 실패한 고정·조절 주기와 갱신률 변경을 포함해 기존 주기 시험과 함께 28건 통과했다.

| 표시 fps / 예산 | 10초간 그림자·하늘·구름·환경광 완료 | 최장 완료 간격 | 최장 원본 나이 | 차감 |
| --- | --- | --- | --- | ---: |
| 24 / 6 | 80·80·80·20 | 3·3·3·12 | 2·2·3·11 | 1,380 |
| 30 / 5 | 80·80·80·20 | 4·4·4·15 | 4·3·4·14 | 1,380 |
| 60 / 3 | 80·80·80·20 | 8·8·8·30 | 8·8·9·29 | 1,380 |

수정 대상은 뷰에서 `cycleOrder: 'dependency'`를 선택한 연결된 주기다. [기록 장치 재생](../../../../examples/rendering/execution/measure/dependencies.ts)이 이 설정을 사용한다. [04 낮 장면](../../../../examples/rendering/execution/measure/day.ts)은 기본 순서이고 공동 입력의 하늘은 공유 단계다. 두 경로는 수정한 분기에 들어가지 않는다. 주기 수정 후 실기 픽셀이나 비용이 개선됐다는 결론을 내리지 않았다.

## RD-06 · 물 접촉과 먼 환경

[공동 입력](../../execution/v2/integration-input.json) SHA-256은 `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a`다. 확정 125개 중 표시 요청 15개의 높이·수위·수역 판 4·2·3, 두 뷰에 제출한 수심·젖음·물보라·이탈점과 별도로 보존한 공유 입력을 대조했다.

23턴 수심 100 mm와 입수, 24턴 120 mm와 젖음 0.8은 예산 0에서도 두 뷰에 즉시 반영됐다. 26턴에는 두 뷰 모두 이탈했다. 공유 하늘은 15턴의 젖음 0.2와 동풍 2를 끝까지 보존했다. `(표시 순번, 완성한 원본 턴)`은 (0,0)·(6,15)·(10,30)·(14,119)다. 24턴의 수위 판 2를 1로 바꾼 복사본과 6번 완성을 늦춘 복사본을 각각 거부했다. 이 검사는 기록 장치의 제출값까지 확인했다. 낮 장면에는 바퀴와 동적 수면이 없어 실제 주행 접촉의 화면 판정은 남아 있다.

## RD-04·05 · 낮 장면 원본과 지연

[독립 화면 검산기](../../../../examples/rendering/execution/measure/verify-pixels-v3.mjs)는 04의 비교기와 영역 함수를 가져오지 않는다. 56회 × 6개 재생 × 31장의 10,416프레임에서 입력 시각·게시 판·카메라·태양·예산·주기를 확인했다. 회차별로 마지막 31장만 사용해 원본 PNG 1,736장과 부호 있는 깊이 마스크 1,736개를 읽었다. 압축 PNG·해독 RGBA·마스크의 해시를 대조했다.

이미지 좌우·상하의 태그 전환 양쪽을 표시하고 한 칸 더 확장해 하상·돌의 참조 경계 띠를 만들었다. 양쪽의 같은 위치에서 가시 표본이 사라진 경우는 0건이다. 두 3×3 구역도 대조했다. 0~6번은 절대 오차, 7~30번은 부호 있는 오차의 프레임 차분 절댓값을 썼다. 양 끝을 포함한 모든 프레임의 절대 오차도 계산했다. p99는 큰 값부터 `floor(N/100)`개를 제외한 다음 값이다.

- [기준 48쌍](measurements/screens.json)과 후보 12쌍, [R3의 API 간 4쌍](measurements/r3-api.json)을 합쳐 **64쌍**의 전체·정지·이동·국소 통계와 첫 차이·최악 위치·기존 판정이 일치했다. 중복 사용한 원본을 포함한 RGB 채널 비교는 3,508,704,000개다. 같은 API·같은 설정의 독립 회차 16쌍은 차이가 0이었다.
- 두 API에서 각각 `17.png`가 없는 파일 목록과 22번 하늘을 21번 상태로 늦춘 6개 이력 복사본을 거부했다. 하늘 결정·원본 순번·나이를 함께 바꿔도 해당 기한의 작업량으로 검출했다. [별도 시험](../../../../examples/rendering/execution/measure/verify-pixels-v3.test.mjs) 5건은 PNG 결손·중복, 경계, 차분·가림, 완료와 지연, 이전 구름 판을 검사한다.

| 설정 | 하늘 완료 / 31 | 환경광 완료 / 31 | 최대 원본 나이 | 15번 바람 반영 지연 |
| --- | ---: | ---: | ---: | ---: |
| 8 Hz · 4분할 | 4 | 13 | 13 | 7 |
| 60 Hz · 1분할 | 19 | 13 | 1 | 0 |
| R2 30 Hz · 1분할 | 16 | 13 | 1 | 1 |

8 Hz와 60 Hz의 같은 프레임별 나이 차이는 최대 13이다. 8 Hz·4분할의 하늘은 8·16·24번에 시작한 작업을 14·22·30번에 완성한다. 두 변수를 바꾼 진단 결과로 품질 채택을 결정하지 않는다.

| 후보 | WebGPU 화면 | WebGL 2 화면 | 남은 문제 |
| --- | --- | --- | --- |
| [R1](measurements/r1.json) | 두 순서 통과 | 두 순서 통과 | 하상·돌 경계 최대 91 / 29, WebGL 2 유효 장치 시간 부족 |
| [R2](measurements/r2.json) | 두 순서 통과 | 두 순서 통과 | 추가 원본 나이와 바람 지연 각각 1프레임, 비용 목표 미달 |
| [R3](measurements/r3.json) | 두 순서 차이 0 | 두 순서 실패 | 정지 평균 2.95523, 이동 평균 0.70489, 전체 p99 53. 6번 (263,140) 빨강 103 |

## RD-03 · 자갈의 값이 갈라지는 위치

[별도 검산기](../../../../examples/rendering/execution/measure/verify-gravel-v3.mjs)는 원본 SHA-256과 세션 중복을 확인한 뒤 672개 재질 관측, [반환 전후 진단](measurements/gravel-stages.json) 24개와 [R3 진단](measurements/r3-stages.json) 8개를 동일한 프레임·좌표에 맞췄다. 미관측 채널은 비교에서 빼고 한 API에만 값이 있을 때의 수를 따로 대조했다.

- WebGL 2에서 `300.next.z`가 1024인 지면 표본은 160×90에서 336/336개, 320×180에서 345/345개, 720p에서 386/386개, 1080p에서 382/382개였다. 320×180은 함수 내부의 Z와 반환 후 Z가 달랐다. 이 관측으로 드라이버의 원인까지 확정할 수 없다.
- R3의 320×180 참조에서 1024는 0/345개다. 두 API의 둘째 Z는 전부 같았고 기울기 Z가 다른 135개는 [기존 폭이 다른 위치](measurements/r3-gradient.json)와 일치했다. 두 API의 전체 평균 절대 오차는 3.59237 → 0.06981이지만 기존 WebGL 2 화면 한도를 넘었다. 제품 셰이더는 유지한다.
- 별도 진단 RGB와 첫 원본 캡처의 13,392채널에서 차이는 WebGPU 1080p 11번 (681,890) 파랑 44 / 45 한 건이었다. 진단 이미지의 값으로 원본을 교체하지 않았다.

## 재현

저장소 루트에서 04 실기 원본이 있는 경로를 사용한다. 없는 경우 표만으로 원본 검사를 통과할 수 없다. `F`는 공동 05가 새로 출력한 확정·제출 JSONL 디렉터리다. 명령은 GPU 장치를 열지 않는다.

```sh
M=examples/rendering/execution/measure
O=artifacts/execution-v2-04/rd
F=artifacts/execution-v2-05/start
D=$(mktemp -d)
node --import tsx --test packages/rendering/tests/{frequency-order,schedule}.test.ts
node --test "$M/verify-pixels-v3.test.mjs"
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx "$M/dependencies.ts" --trace > "$D/dependencies.jsonl"
node "$M/verify-cycles-v3.mjs" "$O" "$D/dependencies.jsonl" "$F" > "$D/cycles.json"
node "$M/verify-pixels-v3.mjs" "$O" --faults
node "$M/verify-pixels-v3.mjs" "$O" > "$D/pairs.json"
node "$M/verify-gravel-v3.mjs" "$O" > "$D/gravel.json"
shasum -a 256 "$D"/{dependencies.jsonl,cycles.json,pairs.json,gravel.json}
git diff --check
```

| 재현 결과 | SHA-256 |
| --- | --- |
| 04 `preflight/dependencies.jsonl` | `894b50c4365cf2f335426a21e6e2d404a12543f159c6911f28a7cefa2793fc5a` |
| 05 `dependencies.jsonl` | `d49ce1c003de84714d9c5c85387bfd86f4a464fad479a84b5887bbc21f861034` |
| `cycles.json` | `d47236316218474c830bc3e4ff43ccb6b62f0bd9534c7b19ef7d5dd2cf203462` |
| `pairs.json` | `f8095737c31c35d308f9b7bc117045215630537b012b349b5e7902d1fe1c22e4` |
| `gravel.json` | `ee7ea4594605968100f3b38124d2a387c0605736a30735e515e484443345dd94` |

## 공동 담당의 실기 분리 검증

위의 보관 자료 검산을 마친 뒤 공동 담당이 별도로 수행했다. [방문별 판정과 해시](smoke-05.json)와 [실기 검산기](../../../../examples/rendering/execution/measure/verify-smoke-v3.mjs)를 함께 사용한다. Chromium 159.0.8154.113, Apple M1 Max, DPR 1이다. 첫 입력 10,000 µs, 시드 17, 기본 낮 장면의 0~6번 정지 구간이다. CPU·기록 장치 확인 뒤 [RD-01](contract.ko.md) 순서와 잠금, 소형 25초·장면 준비 55초·프레임 15초 제한을 적용했다.

| 소스 | WebGPU | WebGL 2 |
| --- | --- | --- |
| `mixed`. 병행 변경을 포함한 12시 04분 복제본 | Field·하늘·셀 일치. 320×180 한 장과 연속 7장 모두 이력 일치, 일부 픽셀 차이 | Field·하늘 일치. 셀을 열기 전 다른 프로세스가 감지돼 중단 |
| `scoped`. 04의 B에 이번 주기 수정과 시험만 적용 | 소형 세 장면의 수치 일치. 한 장과 연속 7장 모두 동일 API의 04와 RGBA 차이 0 | 소형 세 장면과 8장 모두 04와 동일. 8개 시간은 전부 `range`로 제외 |

- **병행 변경의 영향.** 한 장의 RGB 차이는 172,800채널 중 97개, 평균 0.000584, 최대 2다. 연속 7장은 1,209,600채널 중 774개, 평균 0.000971, 최대 26이다. 최악은 0번 (285, 74) 빨강 158→132이며 모든 장의 p99는 0이다. 원래 04의 한 장·연속·두 본 측정에서 0번 PNG는 같았다. 단독 수정본에서는 재현되지 않았다. 병행 변경에는 그림자와 형상 처리도 있다. 어느 변경 때문인지는 미확인이다. 통합 시 당시 소스와 그 뒤 수정된 경로를 구분해 같은 장면의 이동·가림까지 재확인한다.
- **중단과 범위.** 03:16:09 UTC, PID 11139를 공유 잠금 안의 프로세스 검사에서 발견했다. `mixed`는 정상 종료 7회로 끝냈다. 중단한 건은 브라우저·장치·제출 0건이고 부분 기록을 유지했다. 다른 프로세스는 건드리지 않았다. PID 종료, 잠금과 다른 측정의 부재를 확인한 뒤 격리된 `scoped`를 별도로 시작했다. 두 조건 합계 17회 종료, 실행·세션 ID 재사용 0건이다. 높은 시스템 부하에서 얻은 짧은 화면 검사다. 이동 구간, 720p·1080p, 정상 재생, 선택 정책의 성능 판정에는 쓰지 않았다.
- **단독 수정.** [04 복원기](../../execution/v2/integration-verification.ko.md#04와-05를-구분하는-방법)로 만든 B의 독립 사본에서 `packages/rendering/src/compile/{frequency,schedule}.ts`, `packages/rendering/tests/frequency-order.test.ts`, `tests/fixtures/ford-display.ts` 네 파일만 교체했다. 주기 회귀 3건, Field·셀 기록, 기본·대체 장치 기록의 해시를 확인했다. 새 브라우저에서 차례로 10회 방문했다. 16장의 시각·판·카메라·갱신·제출과 색이 일치했다. WebGPU 8건에 원래 제출 응답이 있었고 WebGL 2의 결측은 모두 그대로 남겼다. 비교에서 다른 세션, 직전 제출 번호, 하늘 교체, PNG 누락, 다른 픽셀, 끝나지 않은 일지를 각각 주입해 6건 모두 검출했다.

다음은 장치를 열지 않고 로컬 원본을 검산하는 명령이다. 기본 검사는 불완전한 일지와 색 차이를 거절한다. `--diagnose`는 병행 변경의 편차와 시작 전 충돌을 보고하는 경로다. 독립 사본에서 실기를 새로 확인할 때는 [04 단일 호출 절차](measurements.ko.md)를 따라 API마다 `field`·`sky`·`cells`·`day base smoke`·`day base short`까지만 순서대로 사용한다.

```sh
M=examples/rendering/execution/measure
O=artifacts/execution-v2-04/rd/measured
D=artifacts/execution-v2-05
node "$M/verify-smoke-v3.mjs" "$O" "$D/hardware" --diagnose
node "$M/verify-smoke-v3.mjs" "$O" "$D/scoped"
```
