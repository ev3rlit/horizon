# Virtualized Radiance 04 Persistent · 남은 오류와 성능 판정

[04A와 04B 판정](progress-04.ko.md#close04) · [이동 계층의 채택 근거](improvement-04.ko.md) · [인수 조건](acceptance.ko.md) · [추가 원장 검산](../../../packages/rendering/tools/radiance-04/recheck.sh)

2027-01-02, 기존 `virtualized-radiance-03` 워크트리에서 `b8208ce1`의 실패를 먼저 재현했다. [04A](04/audit.json)와 [04B](04/audit-b.json)는 당시 판정으로 보존했다. 이번에 추가한 [대조 원장](04/recheck/)의 최상위에는 수정 전 자료를, [수정 후 폴더](04/recheck/after/)에는 오류 수정 뒤의 자료를 뒀다. 편집 비용과 호스트 p95는 두 오류를 고치기 전에 얻었다. 수정본의 속도에 관한 근거로 사용하지 않는다.

## 2/4 · 부분 편집의 세대 일관성

행이나 위치 좌표를 읽는 동안 같은 계층에 새 편집이 들어오면 이미 확정된 값을 외부 편집이 뒤늦게 덮어썼다. 기존 전체 교체는 준비 전후에 판을 확인했으나 부분 편집은 실제 쓰기 직전 검사가 빠져 있었다. [입력 어댑터](../../../packages/rendering/src/radiance/hierarchy.ts)는 측광과 방사량 모두 행을 읽기 전에 기준 판을 확보한다. [공통 저장소](../../../packages/rendering/src/radiance/hierarchy-store.ts)는 모든 행과 좌표를 임시 저장한 다음, 실제 원본에 첫 행을 쓰기 직전에 다시 대조한다. 판이 바뀌면 `hierarchy/stale`로 묶음 전체를 거부한다. 새 편집으로 이미 게시된 행과 상주 버전은 그대로 둔다.

| 같은 입력을 독립 3회 실행 | 수정 전 덮어쓰기 | 수정 후 덮어쓰기 |
| --- | ---: | ---: |
| [방사량 행과 좌표, 내부 부분 갱신·교체](04/recheck/generation.json) | 12/12 | [0/12](04/recheck/after/generation.json) |
| 전체 교체 대조군 | 0/6 | 0/6 |
| [기존 측광 행과 좌표](04/photometry.jsonl) | 6/6 | [0/6](04/recheck/after/photometry.jsonl) |

[두 행 회귀 시험](../../../packages/rendering/tests/radiance/edit-generation.test.ts) 6건은 수정 전 모두 실패했고 `9fef9530`에서 모두 통과했다. 면적 1 m²인 12개 원천에서 내부 편집이 0번을 44로 바꾸면 +Z 기준 55 W/sr다. 외부 편집은 앞서 8번을 11로 준비한 뒤 0번을 17로 바꾸려 한다. 수정 전 2판의 38과 다음 정상 편집의 26이 관측됐다. 수정 후에는 1판의 55를 보존하고 0번을 5로 바꿨을 때 16을 얻었다. 전수·집계·다시 준비한 뷰가 일치하고 이전 뷰는 거부됐다. 측광의 세 채널은 각각 cd로 검사했다. 두 물리량을 환산하지 않았다.

## 3/4 · WebGL 2 화면 소유권

[두 창 뷰어](../../../examples/rendering/radiance-band/viewer.ts)와 [FHD 시험 화면](../../../packages/rendering/tests/gpu/radiance-screen.entry.ts)은 캔버스를 직접 만든다. 캔버스를 제공받은 장치는 다른 사용자가 재사용할 수 있도록 컨텍스트를 유지한다. 종전에는 장치 종료와 DOM 제거 뒤에도 소유자가 이 컨텍스트를 해제하지 않았다. 두 화면의 영구 종료와 초기화 실패 처리에서만 [소유한 컨텍스트를 정리](../../../examples/rendering/radiance-band/canvas.ts)한다. 중복 종료를 허용하고, 빌린 캔버스의 장치 종료와 같은 캔버스에서의 복구에는 이 처리를 적용하지 않는다. `WEBGL_lose_context` 확장이 없는 환경의 즉시 회수는 보장할 수 없다.

[수정 전](04/recheck/owners.json)과 [수정 후](04/recheck/after/owners.json)에 각각 실제 Chromium 159.0.8154.113 브라우저를 9번 열었다. 조건마다 새 브라우저 3개에서 FHD 캔버스를 40회씩 사용했다. 매번 다섯 관측값, 종료 전후의 컨텍스트와 옆 화면의 녹색 픽셀을 검사했다. 닫은 캔버스를 계속 참조해도 결과가 유지됐다.

| 정책 | 이웃 손실 세션 전 → 후 | 컨텍스트 부족 경고 전 → 후 | 종료 직후 해제된 대상 컨텍스트 전 → 후 | 종료 시간 중앙 ms 전 → 후 |
| --- | ---: | ---: | ---: | ---: |
| 소유 화면 닫기 | 3/3 → 0/3 | 61 → 0 | 0 → 120 | 0.190 → 0.990 |
| 닫은 노드 참조 유지 | 3/3 → 0/3 | 75 → 0 | 0 → 120 | 0.190 → 0.958 |
| 빌린 캔버스 재사용 | 0/3 → 0/3 | 0 → 0 | 0 → 0 | 0.1425 → 0.145 |

기존에는 여섯 세션 모두 16번째에 이웃 화면이 사라졌고 참조를 유지한 3개 세션에 각각 컨텍스트 16개가 남았다. 수정 후에는 소유한 240개만 종료됐으며 이웃 화면과 빌린 캔버스에는 손실이 없었다. 종료 시간은 세션별 중앙값 3개의 중앙값이다. 명시적으로 해제한 두 조건에서 소유 화면을 닫는 비용이 약 0.8 ms 늘었다. 화면 수명 오류가 사라져 채택했다. 프레임 시간 개선으로 환산하지 않았다.

별도의 [FHD 재개방 대조](04/recheck/after/retention.json)는 WebGL 2만 새 브라우저 3개에서 각각 80회 열고 닫았다. [이전 04B](04/retention-b.json)의 경고 4·4·0건이 0·0·0건으로 바뀌었다. 회당 12번 그렸고 첫 전송 526,776 B 뒤 나머지 11회는 추가 전송이 없었다. 40→80회 구간의 정리 후 JS 힙 증가량 중앙값은 212,536 B였고 코드 분류의 변화량 중앙값은 184,828 B였다. 별도 버퍼·DOM 노드·수신기 수의 변화량 중앙값은 모두 0이었다. 컨텍스트 소진 해결과 장기 힙 안정성은 따로 판정한다.

## 수정본 회귀 결과

[실행 목록](04/recheck/after/tests.json) · [TAP 원문](04/recheck/after/tests.json.gz) · [시험 목록 대조](../../../packages/rendering/tools/radiance-04/recheck-tests.ts)

- CPU **328/328**. 04B의 322개 이름을 모두 대조했고 새 T09 시험 6건을 추가했다. 기존 배광 파일 지문을 확인했고 생략은 0건이다. Radiance, Virtualized Field, Representation, GI의 기존 시험과 두 월드의 독립성, 상주 페이지의 무효화를 포함한다. GI v1의 종료 판정은 유지했다.
- GPU 관련 집중 시험 **12/12**. 기존 11건과 [소유권 회귀 시험](../../../packages/rendering/tests/gpu/radiance-ownership.test.ts) 1건이다. 소유권 시험은 일반 종료, 이중 종료, 첫 화면 출력 실패, 빌린 화면의 후속 관측, FHD 시험 캔버스를 함께 확인한다. 수정 전에는 일반·실패·FHD 종료 뒤 모두 컨텍스트가 남았고 수정 후에는 모두 해제됐다.
- WebGPU와 WebGL 2 모두 두 창의 다섯 관측량에서 CPU 대비 최대 절대 차이는 7.763×10⁻⁸ 이내였다. 각 API의 FHD 6개 상태에서 상태별 3,600점의 직접광·간접광·정반사·합계 중 허용 오차 초과는 0건이었다. 각 API에서 두 번 장치를 잃고 복구한 뒤 전 픽셀의 복구·복전 최대 차이 0, 소등 중 0이 아닌 채널 0건을 확인했다.
- 독립 실행과 에디터의 Vite 빌드에서 뷰어·장면·캔버스 모듈을 모두 확인했다. 수정 후 실제 브라우저에서 뷰어 자체는 새로 검증했다. Vite 두 진입점의 편집·원복 각 20회 재실행은 공유 GPU 점유로 시작하지 못했다. [기존 호스트 원장](04/controls-b.json)은 변경 전의 근거로만 유지한다.
- 렌더링 타입 검사, 변경된 TypeScript의 서식 검사, 기존 원장 38세트와 추가 원장의 검산이 통과했다. 부분 원장을 전체 행렬로 읽으면 두 검산기 모두 거부한다. 저장소 문서 시험은 2/3이다. 14개 문서의 기존 링크 오류 38건은 수정 전 목록과 같고 이번 피처의 변경 문서에서 깨진 링크는 없었다.

## 고정 기하의 110% 조건

[04B 고정 예산](04/paired-b.json)의 71건 충족·1건 미달을 유지한다. 기존에 미달한 10만 원천 규모만 같은 4 GiB 준비 한도로 [3회 다시 측정](04/recheck/fixed.json)했다. 12개 조건의 중앙값은 모두 110% 이내였다.

| 10만 중 1셀 소등 | 부분 갱신 ms | 교체 ms | 자동 ms | 자동 ÷ 고정 최저 | 실행별 비율 범위 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 기존 04B | 0.149125 | 41.738959 | 0.165542 | 111.01% | 91.62~111.57% |
| 동일 코드 재측정 | 0.168500 | 41.986666 | 0.171084 | 101.53% | 98.90~108.24% |

자동 경로의 절대 시간도 늘었다. 분모인 부분 갱신 시간이 더 크게 늘면서 비율만 낮아졌다. 재측정으로 원래의 실패를 지우거나 최적화 이득으로 집계하지 않았다.

[순서 교차 원장](04/edits-b.json)은 39건 충족·11건 미달·22건 미판정이다. 미달 11건 중 10건은 매번 더 빠른 고정 경로와 같은 방법을 선택했다. 1천 중 100셀 소등에서만 한 차례 더 비싼 방법을 골랐다. 세 실행 모두 110%를 초과한 다섯 조건은 1만 중 1셀·100셀 소등, 10만 중 1천 셀 복전, 11만 중 1셀 소등·복전이다. 이 중 11만 중 1셀 소등의 자동 시간은 바로 앞에 교체가 있었을 때 회차별 중앙값이 0.457·0.487·0.483 ms, 부분 갱신 뒤에는 0.320·0.311·0.347 ms였다. 앞선 작업과 시간의 연관성만 확인했다. 원인과 보편적인 손익분기점은 미판정이다.

## 독립 실행 호스트의 시간 변동

[04A 재현 지점](04/recheck/fed96abc.json)과 [04B 재현 지점](04/recheck/b8208ce1.json)을 같은 기기에서 번갈아 실행한 뒤 모든 쌍의 순서를 바꿔 [04A](04/recheck/reverse/fed96abc.json)와 [04B](04/recheck/reverse/b8208ce1.json)를 다시 측정했다. Apple M1 Max, Chromium 159.0.8154.113, 시드 703, 60 Hz, 1920×1080, 720틱의 독립 실행 동작만 대상이다. 24개 새 세션, 제출 17,280건이다. 에디터와 정지 구간은 이번 대조에서 제외했다.

| 세션별 p95의 중앙값 ms | 첫 3쌍 A → B | 역순 3쌍 A → B | 6쌍 전체 A → B | B가 더 느린 쌍 |
| --- | ---: | ---: | ---: | ---: |
| WebGPU CPU | 1.730 → 0.735 | 0.950 → 1.525 | 1.340 → 1.130 | 2/6 |
| WebGPU GPU | 5.218 → 5.242 | 5.291 → 5.350 | 5.269 → 5.244 | 4/6 |
| WebGL 2 CPU | 1.640 → 2.015 | 1.795 → 1.770 | 1.7175 → 1.805 | 2/6 |
| WebGL 2 GPU | 5.266 → 5.786 | 5.452 → 5.462 | 5.358 → 5.624 | 4/6 |

두 CPU 중앙값의 증감 방향이 순서를 바꾸자 뒤집혔다. WebGL 2 GPU 중앙값 차이는 0.520 ms에서 0.011 ms로 줄었다. [호스트 측정기](../../../packages/rendering/tools/radiance-04/hosts.ts)의 이 경로에는 이동 계층을 실행하는 동작 코스를 지정하지 않았다. 직접 원인과 성능 회귀 판정은 열어 둔다. [표시 판정기](../../../packages/rendering/tools/radiance-continuous-check.ts)가 요구하는 제출별 물리 표시 ID와 시각은 [트레이스](04/trace-b.json)와 새 세션에 없다. 고유 60 fps, 간격 p95 16.67 ms 이하, 반복·누락 0건, 입력→표시 p95 두 프레임 이내는 모두 **미판정**이다.

수정 전 대조군은 `67c805b7`, 수정 후 원장과 검산기는 `350f0de5`에 보관했다. 마감 시점의 실기 근거는 독립 브라우저별 소유권 9세션, FHD 재개방 3세션, 집중 회귀 한 묶음이다. GPU의 이전 112개 시험을 전부 새로 실행한 것으로 합산하지 않는다.

## 재현과 인계

저장소 루트에서 실행한다. 압축 원장은 원본 텍스트와 해시를 함께 저장한다. `replay.sh`는 03과 04A·04B의 당시 결과를 검산한다. `recheck.sh`는 추가 대조군과 수정 후 결과만 검산한다. 검산기의 기본 입력은 전체 행렬이다. 독립 동작 6세션이나 WebGL 2 재개방 3세션은 명시적으로 해당 부분집합을 지정해야 한다.

```sh
S=packages/rendering/tools/radiance-04
F=docs/features/virtualized-radiance
bash "$S/replay.sh"
bash "$S/recheck.sh"
node_modules/.bin/tsc --noEmit --pretty false -p packages/rendering
node --import tsx --test tests/docs.test.ts
```

Vite 두 진입점의 빌드 확인에는 다음 명령을 쓴다. 브라우저 입력 시험은 GPU를 확보한 뒤 별도로 실행한다.

```sh
node --input-type=module - <<'NODE'
import { build } from 'vite'
import assert from 'node:assert/strict'
for (const configFile of ['examples/rendering/demos/vite.config.ts', 'packages/editor/vite.config.ts']) {
  const output = await build({ configFile, logLevel: 'error', build: { write: false } })
  const files = [output].flat().flatMap(x => x.output)
  const modules = files.filter(x => x.type === 'chunk').flatMap(x => x.moduleIds)
  for (const name of ['viewer', 'canvas', 'scene']) {
    assert(modules.some(id => id.endsWith('/examples/rendering/radiance-band/' + name + '.ts')))
  }
}
NODE
```

새 실기 자료와 회귀 결과는 빈 임시 폴더에 생성한다. 기존 IES의 SHA-256은 `904c25a329a1dd38d00c1c5985ec56aae9cbf43cc45a00e2d48a77de98941925`다. CPU 일반 회귀는 같은 IES를 지정해 한 번 실행한다. GPU 시험은 공용 잠금이 있는 브라우저를 순차 실행한다. 추가 대조군의 시간으로 성능 판정을 갱신하지 않는다.

```sh
D=$(mktemp -d)
bash "$S/run.sh" generation "$D"
node --import tsx "$S/generation-replay.ts" "$D"
bash "$S/photometry.sh" | cmp - "$F/04/recheck/after/photometry.jsonl"
bash "$S/owners.sh" "$D"
node --import tsx "$S/owners-replay.ts" "$D"
for i in 1 2 3; do
  node --import tsx "$S/retention.ts" webgl2 "$i" reopen > "$D/retention-webgl2-$i-reopen.json"
done
node --import tsx "$S/retention-replay.ts" "$D" '' webgl2-reopen
export EVERLIGHT_RADIANCE_IES=/path/to/BEGA-84659K4.ies
node --import tsx --test --test-reporter=tap --test-concurrency=2 \
  packages/rendering/tests/radiance/*.test.ts tests/virtualized-field/*.test.ts \
  packages/rendering/tests/{virtualized-field,virtualized-gi}/*.test.ts \
  packages/rendering/tests/representation-*.test.ts > "$D/cpu.tap"
node --import tsx --test --test-reporter=tap --test-concurrency=1 \
  packages/rendering/tests/gpu/radiance-{ownership,band,recovery,screen}.test.ts > "$D/gpu.tap"
node --import tsx "$S/recheck-tests.ts" "$D"
node --import tsx packages/rendering/tools/radiance-band-hosts.ts
```

성능 대조군을 다시 생성할 경우 `fed96abc`와 `b8208ce1`에서 각각 `package.json`, `package-lock.json`, `tsconfig.json`, `scripts`, `packages`, `examples`를 별도 폴더로 추출하고 같은 의존성과 장치를 쓴다. 두 판에서 `node --import tsx packages/rendering/tools/radiance-04/hosts.ts "$api" "$i" standalone motion`을 호출한다. 회차 1·2·3 순으로 매번 WebGL 2를 먼저 실행한다. 첫 묶음의 WebGL 2 순서는 AB·BA·AB, WebGPU는 BA·AB·BA다. 둘째 묶음은 각 쌍의 순서를 뒤집는다. 각 판과 묶음별로 `hosts-$api-$i-standalone-motion.json`을 모아 현재 검산기의 `screen-replay.ts hosts "$dir" '' standalone-motion`으로 확인한다. 고정 기하는 `b8208ce1`에서 회차별로 다음 명령을 실행했다.

```sh
RADIANCE_STAGING_BYTES=4294967296 node --expose-gc --max-old-space-size=8192 \
  --import tsx packages/rendering/tools/radiance-04/edits.ts "$i" 100000 paired
```

### 남은 판정

- **미완료**. 고정 기하의 110% 초과, 사전 메모리 제한으로 실행 횟수가 부족한 조건, 04B에서 보정비를 포함한 WebGPU 에디터 구역 정전 1회차의 111.14% 초과를 유지한다. 11만 이동 계층의 전체 소등·복전 개선과 구분한다.
- **미판정**. 호스트 시간 변동의 원인, 실제 물리 표시, 장시간의 드라이버 메모리와 누수 여부, 변경 목록을 외부에서 발견하는 시간까지 포함한 효과는 추가 근거가 필요하다. 24세션에서 누락된 GPU 타이머 75건에 임의 시간을 채우지 않았다.
- **05에서 독립 확인할 범위**. 마지막 수정본으로 두 재진입 경로와 두 종류 소유 화면을 검증하고, 고정 기하 미달 11건과 보정 비용, 화면 표시 ID 대응을 따로 판정한다. 05를 시작하지 않았다. 서울 야경의 제작과 시각 인수는 계속 보류한다.

### 시간과 변경안

`main`의 `e7e0b8eb`에 있는 개발 모드 규칙을 직접 참조했다. 04의 기존 경과 약 9시간 16분과 이번 07:58:24~08:27 KST의 약 29분을 합쳐 누적 약 9시간 45분이다. 공유 GPU를 기다린 두 구간은 각각 약 4분 45초와 4분 53초다. 대기 중 CPU 회귀와 문서·원장 대조를 진행해 그 시간을 이중 합산하지 않았다. 빈 대기 파일과 장치 예약 실패는 측정에서 제외했다. 완료한 브라우저 결과는 재실행하지 않았다. 연속 실행에서도 매번 기존 장치 잠금과 새 브라우저를 사용했다.

기존 이동 계층 선택 1건, 세대 검사 `9fef9530`과 소유 화면 종료 `bde0ae98`를 각각 1건으로 보수적으로 계산해 누적 **3/4**다. 두 오류 수정은 정확성에 근거해 채택했다. 새로운 속도 최적화는 시도하지 않았다. 전체 측정 행렬을 다시 돌리지 않았고 04는 미완료로 남긴다.
