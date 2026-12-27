# 렌더링 v3 진행 기록

[렌더링 05 판정](#05-ultra) · [시간 독립 검산](timing-05.ko.md) · [화면·주기 독립 검산](pixels-05.ko.md) · [렌더링 04 판정](#04-persistent) · [측정과 재현](measurements.ko.md) · [목차](README.md) · [RD-00~06 근거와 미확인](evidence.ko.md) · [모드별 지침](prompt.ko.md) · [공동 개발](../../execution/v2/integration-prompt.ko.md)

## 2026-12-26 · 01 Ultra

**분석과 재현을 완료했다.** 지면 높이와 주기 예산에서 반례를 찾았다. 장치 시간 결측과 실제 자갈 재질 차이는 이전 원자료에서 다시 확인했다. 제품과 예제, 기존 측정 자료는 그대로 두고 이 폴더의 `evidence.ko.md`와 `progress.ko.md`에 결과를 기록했다. 목차 연결은 공동 담당이 맡았다.

- `main`, `86c6b757`. 시작 시 `git status --short --untracked-files=all` 68행 중 추적 변경 24개, 미추적 44행, `git diff --stat` +409/−61, `git diff --cached --stat` 비어 있음. AGENTS·규칙·이력·다른 피처 자료와 작업 트리를 보존했다. `git diff --stat HEAD -- packages/rendering packages/engine examples/rendering`은 비었다.
- Apple M1 Max, 32 GiB, Darwin 25.2.0 arm64, Node.js 24.18.0, npm 11.16.0. 공용 `npm run build:core`는 공동 담당이 한 번 실행해 83개 모듈, 함수 1,875개를 확인했다. CLI의 `get guide`·`get api`와 `describe`로 Field·Operation·렌더링·호스트·연결부의 공개 계약을 확인했다.
- 이전 05는 `708aa0f9` 위 당시 미커밋 구현에서 측정했다. 이번에는 [이전 기록](../../execution/measurements/verification.ko.md)과 로컬 보관본을 대조했다. 새 브라우저·GPU·밤 장면·전체 GPU 묶음은 실행하지 않았다. 새 레벨을 만들지 않았다.

### CPU와 기록 장치 재현

저장소 루트, Bash 또는 Zsh, 설치된 의존성과 공용 빌드를 사용한다. 빌드가 없을 때만 먼저 `npm run build:core`를 한 번 실행한다. `D`는 실행마다 새 폴더다. 이번 임시 출력은 `/private/tmp/everlight-joint01.ocGmwfxg/rd`에 두었다. 아래 절차와 기대값은 이 폴더 없이도 사용할 수 있다.

```sh
D=$(mktemp -d)
V=docs/features/rendering/v3
awk -v d="$D" '/^```sh$/ {n++; p=1; next} /^```$/ {p=0} p {print > (d "/probe" n ".sh")}' "$V/black-sand.ko.md"
bash -eu "$D/probe1.sh" > "$D/terrain.txt"
bash -eu "$D/probe2.sh" > "$D/schedule.txt"
awk '/^```sh$/ {p=1; next} /^```$/ && p {exit} p' "$V/evidence.ko.md" > "$D/mesh.sh"
bash -eu "$D/mesh.sh" > "$D/mesh.txt"
npm run bench:execution -- record "$D/record.json"
npm run bench:execution -- cells "$D/cells.json"
npm run bench:execution -- mock "$D/mock.json" base 1
node --import tsx --test packages/rendering/tests/{device-recording,host-parts,group,integration,terrain,water,atmosphere,cloud,schedule}.test.ts
shasum -a 256 examples/rendering/execution/{battle.ts,measure/{day,cells}.ts} "$D"/{probe1.sh,probe2.sh,mesh.sh,record.json,cells.json,mock.json}
```

| 검사 | 독립 기대와 관측 | 범위 |
| --- | --- | --- |
| `probe1.sh`·`mesh.sh` | 수위 0.2 m에서 선형 수심 0.1 m, 3차 0.11875 m. 9×9에서도 높이 차 ±1.875 cm | 4×4 질의와 9×9 근접 패치 선택 통과. 보간 불일치 재현 |
| `probe2.sh` | 10초 목표 각 80회. 60 fps, 예산 1에서 50·34·29회. 60/3·30/5·24/6에서 모두 80회 | [일곱 조건](evidence.ko.md)의 소형 그래프. 실제 프레임 비용 미측정 |
| `record` | 시각 0·125000·140000·160000·175000·500000 µs. 두 경로 모두 평가 61회, 완료 1·1·1·1·5·5 | 기록 일치. 픽셀 미수집 |
| `cells` | 16점 독립 기대값 생성, 결과 `null` | 출력 미수집. 장치 통과 판정 보류 |
| `mock base 1` | 320×180, 한 뷰, 예열·측정 각 31프레임, 명령 4,716개씩. 최종 물리 60·판 61·이동 1.5 m | 두 실행 모두 최대 나이 13·풍속 반영 지연 7프레임. 장치 시간 미측정 |
| 렌더링 기존 테스트 9개 파일 | 107 통과, 실패·건너뜀 0 | CPU와 기록 장치. 패키지 전체 회귀는 03 대상 |

[기존 입력](../../../../examples/rendering/execution/battle.ts)은 시드 17, 첫 명령 10,000 µs, 풍속 변경 250,000 µs, 종료 500,000 µs다. 60 fps의 i번째 요청은 `round(i × 10⁶ / 60)` µs다. 각 요청에서 물리 2i회, 초기 판을 포함해 2i+1판, 이동량은 시각 t에 `(2t + 2 max(0, t − 250000)) / 10⁶` m다. 아래에서 이 수식과 [기존 하늘 이력](../../execution/measurements/verification.ko.md)을 고정한 채 두 실행을 대조했다.

```sh
node --input-type=module - "$D" <<'JS'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
const get=name=>JSON.parse(read(process.argv[2]+'/'+name+'.json'))
for(const p of get('record').probes){
  assert.deepEqual(p.field.map(f=>f.cpu),[0.2,0.8])
  assert.deepEqual(p.sky.frames.map(f=>f.completed),[1,1,1,1,5,5])
  assert.equal(p.sky.evaluations,61)
}
assert.equal(get('cells').data.passed,null)
const runs=get('mock').runs
assert.equal(runs.length,2)
for(const {commands,sequence} of runs){
  assert.equal(sequence.length,31)
  assert.equal(commands,4716)
  for(const [i,f] of sequence.entries()){
    const t=Math.round(i*1e6/60), pub=i<14?0:i<22?8:i<30?16:24
    assert.deepEqual([f.seq,f.through,f.tick,f.revision,f.published,f.age],
                     [i,t,2*i,2*i+1,pub,i-pub])
    assert(Math.abs(f.drift-(2*t+2*Math.max(0,t-250000))/1e6)<1e-6)
  }
  console.log(commands, Math.max(...sequence.map(f=>f.age)), sequence.find(f=>f.published>=15).seq-15)
}
JS
```

### 입력과 결과의 SHA-256

스크립트는 위 명령으로 추출한 원문 바이트다. JSON에는 환경 정보가 들어가며 `mock`은 실행 시간도 포함한다. 실행 환경과 시간에 따라 달라지는 파일은 해시 대신 위 표본을 대조한다.

| 파일 | SHA-256 |
| --- | --- |
| `battle.ts` | `c6f61f7c2e4a6514fbc9487136d4985afa050d744cf60d348cd5707c2e71c743` |
| `measure/day.ts` | `4f9d64cbbcf594a2934ae3fcf2e543a86d7e54e142e5722b01f1df3e0c56fe2b` |
| `measure/cells.ts` | `319dee16ed3f68c188b1fde149cfbe092619fec870cd0b93042ce0a8009fc021` |
| `probe1.sh` | `5d1f644a045470c8c40ffcb91e05a97975ada0df87d2cb171a91dcbd04de19b5` |
| `probe2.sh` | `24c51602bd373ddabd1904606b9f2ad168ed4199e748742f7dec7c8dda2ba401` |
| `mesh.sh` | `8b22e8140883c5dcf7d7cc608901155d91bd56e8528f226bf5e7567d5bd53cf3` |
| `record.json` | `662c8b79ca2b18c0ffbd4b2da6cf98a567d2a3d03a427762d34eefb47ecbe079` |
| `cells.json` | `1fa36882963c11e9e28a2e4c68bed8ef6b870b00a64c90d2965b19a1363e4ae0` |
| `mock.json` | `5e54f90c09a9661f586b8a941e8f80e9d4587fa3eb1f6df42f2c0eca9873271e` |

### 기존 자료 검산

`artifacts/execution-04`·`artifacts/execution-05`는 Git이 무시하는 로컬 보관본이다. 두 폴더가 있으면 같은 셸에서 다음을 실행한다. 없으면 이전 수치는 인용으로만 표시하고, 기록 장치 명령은 독립적으로 실행할 수 있다.

```sh
P=examples/rendering/execution/measure
A="$PWD/artifacts/execution-04/evidence"
B="$PWD/artifacts/execution-05"
(cd artifacts/execution-04 && shasum -a 256 -c --quiet SHA256SUMS)
(cd "$B" && shasum -a 256 -c --quiet SHA256SUMS)
cmp "$D/record.json" "$B/verified-record.json"
cmp "$D/cells.json" "$B/cells-mock.json"
node "$P/audit.mjs" "$A" "$B" > "$D/audit.json"
node "$B/independent/rejections.mjs"
```

- SHA-256 목록 1,989개·176개 모두 일치했다. 새 `record`·`cells` 결과는 이전 05와 바이트 단위로 일치했다. [독립 검사기](../../../../examples/rendering/execution/measure/audit.mjs)가 통과했고 CPU 합계·타이머 번호·게시 판·카메라·픽셀 변조 다섯 건을 모두 거절했다.
- [원시 표본 재집계](evidence.ko.md)에서 05 후속 유효 WebGPU 120/120, WebGL 2 1/120과 04 실제 자갈 재질의 두 번째 방향·거리 비 차이를 확인했다. 119개 결측의 세부 사유, 셀 최초 불일치와 장치 멈춤의 원인은 미확정이다. 고해상도와 실제 주행은 미검증이다.

### 다음 모드

`docs/features/rendering/v3/prompt.ko.md의 공통 지침과 02를 실행해주세요. 장치 실행 범위, 계측·화면·갱신 계약과 새 3D 레벨에 넘길 조건을 확정해주세요.`

공동 세션에서는 [공동 02의 시작 문장](../../execution/v2/integration-prompt.ko.md)을 사용한다. 높이·수심·표시 판과 실패 처리의 기대값을 [단계별 완료 조건](development.ko.md#단계별-완료-조건)에 맞춰 고정하는 일부터 남았다. [04의 실기 제한과 중단 조건](development.ko.md#04의-완료와-중단)은 그대로 유지한다.

## 2026-12-26 · 02 Max

**[표시 계약](contract.ko.md)을 확정했다.** 선형 접지와 정수면 수심, 근접 반응과 늦출 수 있는 환경 판, 제출 전 거절과 결과 불명, 원래 제출로의 시간 귀속, 해상도별 품질·비용 기준을 정했다. [공동 02](../../execution/v2/integration-contract.ko.md)의 고정 입력을 사용한다.

- `main` `86c6b757`, 기존 추적 변경 26개(+413/−61), 미추적 53개, 스테이징 없음. Apple M1 Max 32 GiB, Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2. CLI 확인, 집중 검사, 공통 입력과 해시는 [공동 기록](../../execution/v2/integration-progress.ko.md)에 있다.
- 담당 파일은 이 기록, `contract.ko.md`, [기록 장치 대조](budget.probe.mts), [산술 검산기](budget-reference.mjs)와 목차다. 공용 빌드·장면·제품·기존 측정 자료를 바꾸지 않았다. 01의 `probe1.sh`, `probe2.sh`, `mesh.sh`를 같은 절차로 다시 추출해 실행했다. 출력 SHA-256은 각각 `b3bc8393ad2927246b57436e1e429d34278a91fd6befb5b6cc8a1d517263562b`, `85a1152320664c028dafb7b455afa7a2fc45004447960ac8d80bf751b670a1a9`, `141e7062f03ba43863466e9f2d1dac82dd9612e19ceb01d8d30415ce251b08c6`이다.
- (1.25,1.5)에서 수심 0.10과 0.11875 m, 반대쪽 x=1.75에서 반대 부호의 지면 차이를 재현했다. 소형 독립 그래프는 60/3·30/5·24/6 모두 80·80·80이었다. 실제 삼각형과 GPU 픽셀의 판정은 남아 있다.

### 기존 장면에서 예산과 주기를 따로 바꾼 결과

`sunset`에서 1초를 제외한 10초 동안 정지 카메라와 같은 320×180 뷰를 조건마다 새로 열었다. 예산은 뷰별 상한, Hz는 하늘·그림자·구름의 공통 설정이다. 환경광은 2 Hz로 고정했다. 8 Hz에서는 원본과 다시 만든 세 선언의 동등성도 검사했다. 아래 숫자는 기록 장치가 보고한 스케줄 결과다.

| fps / 예산 / Hz | 하늘·그림자·구름·환경광 새 완성 | 총 차감 | 그림자 reader | 그림자 최장 간격 또는 마지막 경과 (프레임) |
| --- | --- | ---: | ---: | ---: |
| 60 / 3 / 8 | 80·80·80·20 | 1380 | 200 | 8 |
| 30 / 5 / 8 | 80·40·80·20 | 1140 | 180 | 11 |
| 30 / 10 / 8 | 80·40·80·20 | 1140 | 200 | 11 |
| 30 / 5 / 6 | 60·0·60·20 | 680 | 300 | 최초 이후 329 |
| 30 / 5 / 4 | 40·40·40·20 | 700 | 100 | 8 |
| 24 / 6 / 8 | 80·0·80·20 | 900 | 240 | 최초 이후 263 |
| 24 / 12 / 8 | 80·0·80·20 | 900 | 240 | 최초 이후 263 |
| 24 / 6 / 6 | 60·0·60·20 | 680 | 240 | 최초 이후 263 |
| 24 / 6 / 4 | 40·0·40·20 | 460 | 240 | 최초 이후 263 |

24 fps에서는 두 대안 모두 그림자가 멈췄다. 30 fps에서는 6 Hz가 8 Hz보다 악화됐다. `factsOf(view.plan)`의 `makes/outside`에서 그림자 → 하늘 → 구름 → 환경광 사이의 읽기를 확인하고 생산자부터 완료 자리를 확보하는 안을 택했다. 독립 산술 검산에서 24/6·30/5·60/3은 모두 1380부분, 80·80·80·20회다. 이 계산은 고정된 시작 위상과 예산에서 가능한 배분을 보인다. 03에서 실제 자원·보간·의존 순서로 같은 한도를 검증해야 한다.

```sh
V=docs/features/rendering/v3
D=$(mktemp -d)
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$V/budget.probe.mts" > "$D/budget.jsonl"
node "$V/budget-reference.mjs" > "$D/slots.jsonl"
shasum -a 256 "$V/budget.probe.mts" "$V/budget-reference.mjs" "$D/budget.jsonl" "$D/slots.jsonl"
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module <<'JS'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import sunset from './examples/rendering/sky/sunset.scene.ts'
import { factsOf } from './packages/rendering/src/compile/facts.ts'
const {world,camera,modules,document}=sunset
const device = createRecordingDevice()
const renderer = createRenderer({device,modules})
try {
  const v=await renderer.view({id:'left',world,camera,document,size:[320,180],cycleBudget:6})
  for(const [name,c] of factsOf(v.plan).cycles)
    if(['cloud.shadow','cloud.dome','atmosphere.sky','lighting.environment'].includes(name))
      console.log(name,c.makes,c.outside)
} finally { renderer.dispose() }
JS
```

| SHA-256 대상 | 값 |
| --- | --- |
| `budget.probe.mts` | `a1ab1f4280a7e394cccef7dc42dc6a307da295e48c625863f60c277a50e7a1aa` |
| `budget-reference.mjs` | `3f9d8e7b5fbeb284211e8757b1ecc40a24948cb71ca70ec1e13c18dcbd899bfe` |
| `budget.jsonl` 9행 | `14600c516bcfc8fc253a082a0e893980a851d8947034b3f2ddbdf9e49d64137c` |
| `slots.jsonl` 3행 | `6d322d9be7e7d8a8fa4fa920081416220abd70edaecca35c2ebd08b521b69b93` |

이번에 새 GPU·브라우저·밤 장면·전체 GPU 검사·실제 주행은 실행하지 않았다. WebGL 2의 이전 결측 119개, 실제 재질 차이의 최초 원인, 두 API의 대형 화면 비용은 미확인이다. 실기 제한을 유지한다.

다음 렌더링 단독 시작 문장이다.

`docs/features/rendering/v3/prompt.ko.md의 공통 지침과 03을 실행해주세요. RD-00~06을 병렬 구현하고 공동 02에서 확정한 시험 입력으로 기록 장치와 회귀 검사를 완료해주세요.`

## 03 Ultra

2026-12-26 KST. **RD-00~06의 CPU·기록 장치 검사 통과.** 실제 장치의 시간 유효율, 두 API의 첫 수치 차이, 원본 해상도별 비용과 품질 채택은 대기다. 시작 시 `main` `86c6b757`, 추적 27개 변경·미추적 62개·스테이징 0건. M1 Max 32 GiB, Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2. [공동 03](../../execution/v2/integration-progress.ko.md#03-ultra)에 전체 코드와 고정 입력의 해시를 남겼다.

### RD-00 접지와 분할 갱신

- [지면 질의](../../../../packages/rendering/src/features/terrain/query.ts)와 [지형 선언](../../../../packages/rendering/src/features/terrain/index.ts)에 같은 `filter: 'linear'`를 지정했다. 지형·그림자·지면 표본에서 같은 보간을 쓴다. 생략 시 기존 `cubic`을 유지한다. 9×9 경사면에서 오른쪽 앞바퀴의 0.4 m를 약 0.4162 m로 읽던 차이를 확인했다. x=1.25 m의 수심 0.11875 m가 0.1 m로 맞고 x=1.225 m의 0.11 m는 깊은 물에서 제외된다. 수역 밖은 `null`, 경계는 0이다. [인덱스와 정점 대조](../../../../packages/rendering/tests/terrain.test.ts)는 네 접점과 보조 표본, LOD −3~0과 세 전환 구간에서 삼각형 높이 오차 ≤1 mm를 확인했다. 이 수치는 Z 방향으로 일정한 시험 지형에 한정된다.
- [주기 순서](../../../../packages/rendering/src/compile/frequency.ts)는 뷰에서 `cycleOrder: 'dependency'`를 선택할 때 적용한다. 현재 판을 읽는 주기 사이의 관계를 사용하고 이전 판 읽기와 독립 작업의 위치를 구별한다. 분할 중인 독자가 고정한 입력을 먼저 마무리한다. 기존 정책의 9개 대조 조건은 02와 같은 해시다. 24 fps, 예산 6에서 그림자가 10초간 한 번도 새로 완성되지 않았던 반례를 보존했다.

[기존 sunset 장면](../../../../examples/rendering/execution/measure/dependencies.ts)의 10초 기록이다. 열 순서는 구름 그림자·하늘·구름·환경광이다. 시작 시 즉시 완성은 차감하지 않는다.

| fps / 프레임당 예산 | 새 완성 횟수 | 최장 완성 간격 | 가장 오래된 원본의 나이 | 총 차감 |
| --- | --- | --- | --- | ---: |
| 24 / 6 | 80·80·80·20 | 3·3·3·12 | 2·2·3·11 | 1380 |
| 30 / 5 | 80·80·80·20 | 4·4·4·15 | 4·3·4·14 | 1380 |
| 60 / 3 | 80·80·80·20 | 8·8·8·30 | 8·8·9·29 | 1380 |

### RD-01·02 장치 수락과 시간

- [격리](../../../../packages/rendering/tools/gpu-guard.ts)와 [브라우저 실행기](../../../../packages/rendering/tools/gpu-page.ts)는 시작 전 하나의 잠금과 프로세스 목록을 검사한다. 다른 소유자의 잠금과 교체된 파일을 그대로 둔다. 잠금 충돌 때 새 브라우저 0개, 중단·시간 초과·장치 손실 모의에서 후속 요청과 자동 재시도 0건이다. 파이프라인 로드 두 번째에 실패시킨 두 경로에서 잔존 객체 0개를 확인했다.
- [WebGL 2](../../../../packages/rendering/src/device/webgl2/timer.ts)의 계측 경로는 제출 전체 쿼리를 사용한다. [WebGPU](../../../../packages/rendering/src/device/webgpu/timer.ts)는 비어 있지 않은 패스의 검증된 시간 구간을 합집합으로 센다. [계측부](../../../../examples/rendering/execution/measure/timing.ts)는 실행·세션·세대·제출 번호로 원래 요청, 뷰, 제출 순서를 연결한다. 새 장치에서 같은 번호를 다시 쓰거나 32→31→32로 도착해도 중복이나 과거 응답을 새 표본으로 세지 않는다.
- [모의 시험](../../../../packages/rendering/tests/submission-timing.test.ts)과 [귀속 시험](../../../../examples/rendering/execution/measure/timing.test.ts)에서 대기 4건 뒤 포화·disjoint, 시작 0·역전, 10.350/10.351 ms 경계, 미지원·만료·장치 교체와 다중 제출을 확인했다. 유효한 공통 구간이 없으면 여러 제출의 시간은 개별 진단으로만 남긴다. 이전 실기의 WebGL 2 유효 1/120과 GPU 멈춤 원인은 아직 미해결이다.

### RD-03 재질의 첫 차이

기존 흔들림 0의 16개 점과 오차 10⁻⁵를 유지했다. [독립 CPU 식](../../../../examples/rendering/execution/measure/gravel-reference.ts)은 27개 후보를 저장해 거리와 동률 순서로 정렬한다. 크기 0.065·0.0208, 시드 300·310, 흔들림 0.85에서 세 축별 동률 6건과 각 ±1 ULP의 1·2위 ID를 검사했다. 별도 125후보 기준과 벡터·거리·기울기를 대조했다.

[진단](../../../../examples/rendering/execution/measure/gravel.ts)은 기존 낮 장면의 `geometry.draw/ground`에만 적용한다. 원본·계측 소스를 보존하고 좌표, 미분 행렬과 폭, 두 ID·벡터·거리, 경계값·기울기, 이끼와 물기·색의 스칼라 하나를 선택한다. 32비트 원문을 네 바이트로 나누어 `rgba16float`로 복원 가능하게 기록한다. 일반 표면은 결측으로 둔다. 계측 중 법선 버퍼를 바꾸므로 조명과 최종 RGB는 별도 `control`에서만 읽는다. 원본 수식이 바뀌어 삽입 위치가 맞지 않으면 중단한다.

[비교기](../../../../examples/rendering/execution/measure/gravel-diff.ts)는 동일 시드·카메라·크기·31개 기한에서 고정된 두 3×3 구역을 대조한다. 최초 차이와 그때까지의 수치 입력, 가능한 경우 CPU 값을 남긴다. 앞 단계가 빠지면 원인 판단을 멈춘다. 같은 API의 서로 다른 장치·원본 프로그램이나 중복 자료를 섞지 않는다. 실제 생성된 WGSL·GLSL 각각 83곳의 계측 소스를 만들고 Naga 29.0.0으로 WGSL 83개를 검증했다. GLSL 실기 컴파일·두 장치의 수치 읽기는 대기다.

### RD-04·05 해상도와 한 변수 비교

- [설정표](../../../../examples/rendering/execution/measure/day.ts)에 720p와 1080p의 기본 8 Hz·4부분, 참조 60 Hz·1부분, 비교 30 Hz·1부분을 분리했다. [원본 크기 검사](../../../../examples/rendering/execution/measure/resolution.ts)는 뷰포트·내부·출력·DPR과 1080p의 선행 720p 자료를 검사한다. 기록 장치에서 각 조건을 예열 후 한 번 더 재생했다. 31프레임 명령 수는 720p와 1080p에서 각각 기본 4778, 참조 4783, 30 Hz 4780이다. 320×180은 기본 4716, 대체 4275, 두 뷰 9175다. 두 뷰의 31개 프레임은 전체 구간을 입증할 수 없어 `multiple`, 나머지 조건은 `unsupported`다. 실제 장치 시간 유효 표본은 0개다.
- [품질 비교](../../../../examples/rendering/execution/measure/quality.ts)와 [관측 구역](../../../../examples/rendering/execution/measure/regions.ts)은 참조와 후보의 주기·부분·반사 크기 중 한 변수만 변경하도록 검사한다. 기존 `reference → probe64`는 주기와 반사 크기를 함께 변경하므로 단일 변수 결과에서 제외된다. 정지와 이동 오차, 프레임별 추가 나이와 바람 반응 지연, 누락 여부를 따로 판정한다.
- 보관된 04의 두 API 화면을 다시 읽었다. 320×180의 평균 3.587794, p99 54, 최대 103이며 6번 (263,140) 빨강에서 최대다. (113,148)·(263,140) 주변 최대는 각각 40·103이다. 160×90의 대응 중심 (56,74)·(131,70) 주변은 3·1이다. 옛 이미지에는 물가·바위의 원본 ID·투영·가림·깊이 근거가 31×2건 빠져 있다. 바퀴는 이 장면에 없다. `complete=false`이며 새 품질 설정은 채택하지 않았다.
- 새 화면은 캡처 파일 옆 `<파일명>.regions.json`에서 `key`, `width`, `height`와 `frames[{seq,through,targets}]`를 읽는다. `shore/rock/wheel`별 `id,firstRevision,projection[[x,y,depth,visible]]` 또는 대상 부재를 기록한다. 참조 마스크의 경계 양쪽 2픽셀을 고정하며 누락·가림 변화·첫 반응 판 차이를 보고한다. 합성 입력으로 검사를 검증했다. 실제 장면의 마스크 획득과 동결은 후속 과제다.

### RD-06과 재현

[두 뷰의 고정본·재시도 검사](../../execution/v2/integration-progress.ko.md#03-ultra)를 통과했다. 아래는 CPU 전용이다. 지시한 렌더링 13개 파일 **167/167**, 패키지 전체 **460/460**이다. 두 수는 중복된다. 예제·번들·계측 **21/21**, 패키지와 예제 두 설정의 타입 검사도 통과했다.

```sh
D=$(mktemp -d)
M=examples/rendering/execution/measure
R=docs/features/rendering/v3
node --import tsx --test packages/rendering/tests/{group,host,integration,source,source-contract,field,schedule,tools,water,terrain,atmosphere,cloud,scene-camera}.test.ts
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.joint.json
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$R/budget.probe.mts" > "$D/budget.jsonl"
export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json
node --import tsx "$M/dependencies.ts" --trace > "$D/dependencies.jsonl"
EVERLIGHT_GRAVEL_SHADERS="$D/shaders" node --import tsx --test examples/rendering/execution/engine-paths.test.mjs "$M"/*.test.ts
for file in "$D/shaders"/*.wgsl; do naga "$file" || exit 1; done
npm run bench:execution -- record "$D/record.json"
npm run bench:execution -- cells "$D/cells.json"
for name in base stereo base720 reference720 whole30_720 base1080 reference1080 whole30_1080; do
  npm run bench:execution -- mock "$D/$name.json" "$name" 1 compute
done
npm run bench:execution -- mock "$D/fallback.json" base 1 fallback
A=artifacts/execution-04/evidence
for name in base half; do
  npm run bench:execution -- quality "$D/api-$name.json" "$A/after-webgpu-$name.json" "$A/after-webgl2-$name.json" api
done
```

원자료 SHA-256이다. `record`에서 두 경로의 Field 0.2→0.8, 평가 61회, 하늘 완료 1·1·1·1·5·5를 재확인했다. `cells`의 장치 판정은 `null`이다. 소요 시간이 들어간 모의 JSON은 명령과 이력만 대조한다.

| 자료 | SHA-256 |
| --- | --- |
| `battle.ts` | `c6f61f7c2e4a6514fbc9487136d4985afa050d744cf60d348cd5707c2e71c743` |
| `measure/day.ts` | `62b05cd0d2228428cfa608d43f4358117d598978b765aac2a2aa8a79c4702de9` |
| `budget.jsonl` 기존 9조건 | `14600c516bcfc8fc253a082a0e893980a851d8947034b3f2ddbdf9e49d64137c` |
| `dependencies.jsonl` 신규 3조건 | `894b50c4365cf2f335426a21e6e2d404a12543f159c6911f28a7cefa2793fc5a` |
| `record.json` | `662c8b79ca2b18c0ffbd4b2da6cf98a567d2a3d03a427762d34eefb47ecbe079` |
| `cells.json` | `1fa36882963c11e9e28a2e4c68bed8ef6b870b00a64c90d2965b19a1363e4ae0` |

**04에서만 실행할 실기 순서.** [잠금과 중단 기준](contract.ko.md)을 먼저 확인한다. 한 명이 한 API와 한 장면만 열고 Field → 하늘 → 셀 → 낮 한 프레임·짧은 연속 → 160×90·320×180 → 720p → 같은 조건의 1080p 순으로 확인한다. 소형 25초, 장면 시작 55초, 프레임 15초다. 초과·손실·응답 중단 시 즉시 종료하고 `.partial.json`을 확인한다. 밤 장면과 전체 GPU 묶음은 제외한다.

승인된 단계에서 한 조건의 형식은 `npm run bench:execution -- gpu <출력.json> <webgpu|webgl2> day <설정> full`이다. 1080p는 `EVERLIGHT_GPU_720`에 같은 설정의 선행 720p 전체 결과 경로가 필요하다. 별도 진단은 `day <설정> full` 자리에 `gravel base 300.place.x`처럼 관측값 하나 또는 `gravel base control`을 준다. `npm run bench:execution -- gravel-diff <비교.json> <각 원자료.json...>`으로 비교한다. 진단과 측정은 분리한다. API별 두 회차 모두 후속 ≥114/120과 [품질·비용 기준](contract.ko.md)을 충족할 때만 채택한다.

`docs/features/rendering/v3/prompt.ko.md의 공통 지침과 04를 실행해주세요. 실기 제한을 지키며 두 API의 720p·1080p 비용과 화면을 측정하고 한도 안에서 개선해주세요.`

## 04 Persistent

[비용과 화면 원본·재현](measurements.ko.md) · [기준 74회](measurements/baseline.json) · [화면 48건](measurements/screens.json) · [공동 04](../../execution/v2/integration-measurements.ko.md)

**허용한 낮 장면의 기준 측정 완료. WebGL 2 장치 시간과 렌더링 개선은 미완료다.** 2026-12-26 UTC, `main` `86c6b757` 위 미커밋 공동 03을 분리했다. Apple M1 Max 32 GiB, Darwin 25.2.0 arm64, Chromium 159.0.8154.113, Node 24.18.0, TypeScript 7.0.2다. 실행 04가 끝난 뒤 기록 장치, WebGPU, WebGL 2 순서로 측정했다. 다른 측정 소유자와 충돌한 두 번은 새 브라우저를 열지 않았다. 시간 초과·장치 손실·정지 징후는 관측하지 않았다. 밤 장면과 전체 GPU 묶음은 제외했다.

- RD-00·01. 예산·분할 기록과 기존 9조건을 대조했다. 03의 패키지 검사 460건, 계측 검사와 WGSL 85개를 확인했다. `examples/rendering/execution/measure`의 `capture-v3.mjs`가 기존 잠금 안에서 한 번에 한 장면만 연다. `report-v3.mjs`, `audit-v3.mjs`, `compare-v3.mjs`와 `assess-v3.mjs`가 닫힌 결과를 검산한다. [소형 검사부터의 명령](measurements.ko.md#재현-명령)과 [원본 폴더](measurements.ko.md#순서별-비용과-국소-오차)를 남겼다.
- RD-02·04. 네 크기와 두 설정, 각 두 회차에서 후속 장치 시간은 WebGPU 1,920/1,920, WebGL 2 11/1,920이다. 첫 프레임은 각각 64/64, 0/64다. 잘못 귀속한 결과 0건이다. 원시 쿼리와 벽시계의 차이가 범위를 넘었다. 장치 간 속도 비교는 보류한다.
- RD-03. 같은 API 반복 16건의 픽셀 차이는 0이다. 지면 672회와 별도 단계별 24회의 관측에서 시드 300의 둘째 Z가 WebGL 2의 구조체 반환 전후에 달라졌다. [실험 R3](measurements.ko.md#r3--반복해서-반환하는-구조체-전달)는 320×180에서 두 API의 RGB 차이를 약 98% 줄였지만 기존 WebGL 2의 화면 보존과 비용 기준에 미달했다. [입력 너비 대조](measurements/r3-gradient.json)와 [독립 계산](../../execution/v2/integration-measurements.test.mjs)을 남겼다. 작은 입도는 둘째 ID 704개를 관측하지 못했다.
- RD-05. 반사 너비 64는 p50과 화면·지연을 통과해도 WebGL 2의 유효 수가 부족했다. 30 Hz·1분할은 추가 지연 1프레임과 p50 증가를 보였다. 후보 세 개를 소진했다. 미채택 패치는 문서에만 보존하고 제품 설정과 출력기는 유지했다. [재개 조건](measurements.ko.md#판정과-재개-조건)을 적용한다.
- RD-06. 03 렌더러와 실행 채택안을 합친 기록 장치에서 207행의 이력이 일치했다. 젖은 하상과 돌 경계에는 누락이 없었다. 장면에 바퀴와 주행 중 수면 접촉은 없다. 실제 주행 경험은 검증하지 않았다.

`docs/features/rendering/v3/prompt.ko.md의 공통 지침과 05를 실행해주세요. 시간 귀속과 픽셀·지연을 독립 검증하고 회귀 수정 후 API별 인계 판정을 남겨주세요.`

## 05 Ultra

[시간과 비용 검산](timing-05.ko.md) · [진단표 정정](timing-05.json) · [픽셀·주기 검산](pixels-05.ko.md) · [연결 검사와 재현](../../execution/v2/integration-verification.ko.md) · [공동 05](../../execution/v2/integration-progress.ko.md#05-ultra)

**기록 장치와 고정 입력의 연결을 인계한다.** 30 fps의 분할 갱신이 선행 입력을 혼합하던 회귀를 수정했다. 두 API의 속도 순위, WebGL 2의 유효 시간 목표와 04의 품질·비용 개선은 보류한다. 실제 주행 화면은 미확인이다.

2026-12-27 KST, `main` `7a650d61`과 미커밋 구현, macOS 26.2 arm64, Node 24.18.0에서 검증했다. 아래 표의 실기 비용과 전체 장면은 04의 `86c6b757` + 미커밋 03 렌더러, Apple M1 Max와 Chromium 159.0.8154.113의 자료로 고정했다. 새로운 측정 후보를 추가하지 않았다.

| 항목 | WebGPU | WebGL 2 | 판정 |
| --- | --- | --- | --- |
| RD-01 허용 범위 | 낮 장면 160×90~1920×1080, 기준 16회와 정상 재생 16회 | 같은 네 크기, 기준 16회와 정상 재생 16회 | 원본과 별도 진단 등 823회 종료, 세션 재사용·시간 중첩 0회. 과거 멈춤 원인은 미확인. 밤과 전체 GPU 묶음 제외 |
| RD-02 시간 | 기준 첫 장 64/64, 후속 1,920/1,920, 16회 모두 ≥114/120 | 첫 장 0/64, 후속 11/1,920, 16회 모두 미달 | 귀속 검사 통과. 이전 번호 469건 재사용 0건. 별도 정상 재생의 마감 후 64건은 장치 표본에서 제외 |
| RD-03 화면 | 같은 API 반복 차이 0. 별도 진단 1080p 파랑 1단계 차이 1건 | 반복 차이 0. 큰 자갈의 둘째 Z가 반환 후 1024로 관측됨 | 704개 원본 검산. R3는 API 간 오차를 줄였으나 기존 WebGL 2의 정지·이동 평균 오차가 한도 초과. 작은 입도의 미관측값 보류 |
| RD-04 비용 | 네 크기별 기준과 참조, 후보 순서별 벽시계·유효 시간 확인 | 벽시계와 재생 간격 확인. 쿼리 범위 초과 1,909건 | R1의 장치 시간 조건 미달. R2·R3 비용 미달. 세 후보 모두 기각 유지 |
| RD-05 갱신 | 8 Hz·4분할의 최대 원본 나이 13프레임, 바람 지연 7프레임 | 동일. R2 30 Hz의 바람 지연은 두 API 모두 1프레임 | 10,416프레임과 64쌍의 화면·경계 통계 재검산. 하상·돌 가림 누락 0건. 기본 정책의 지연은 남는다 |

- **RD-00.** [주기 정렬](../../../../packages/rendering/src/compile/frequency.ts)과 [기한 계산](../../../../packages/rendering/src/compile/schedule.ts)에서 기존 대기 횟수가 달라도 같은 기한이면 생산자 순서를 지킨다. 선택한 `dependency` 경로에서 30 fps의 혼합 판이 본 측정 20/20에서 0/20으로 줄었다. 24·30·60 fps 모두 10초 동안 그림자·하늘·구름·환경광을 80·80·80·20회 완성했고 1,380부분을 차감했다. [레버 전환 시험](../../../../packages/rendering/tests/frequency-order.test.ts)에는 1→8 Hz도 있다. 기본 `paced`의 9조건 해시 `14600c516bcfc8fc253a082a0e893980a851d8947034b3f2ddbdf9e49d64137c`는 유지됐다.
- **RD-06.** 같은 입력의 23턴 입수, 24턴 깊은 물과 젖음 변경, 26턴 이탈이 두 뷰에 즉시 나타났다. 환경 예산 0에서도 근접 입력은 진행했다. 15턴의 풍속 2를 고정한 먼 하늘은 표시 6번에 완성됐다. [공동 검산](../../execution/v2/integration-verification.ko.md)과 [시간 검산](timing-05.ko.md)은 실제 제출·사건 누락·구세대 시간·이전 프레임 복사와 잘못된 수위, 하늘 지연, PNG 누락을 구분한다.
- **05 소형 실기.** [두 복제본의 차이](pixels-05.ko.md#공동-담당의-실기-분리-검증)와 [방문별 결과](smoke-05.json)를 남겼다. 단독 수정본은 WebGPU와 WebGL 2의 320×180 낮 16장 모두 04 대비 색과 이력이 일치했다. 병행 변경을 포함한 복제본에서는 WebGPU 첫 장의 빨강 최대 차이가 26이었다. WebGL 2 셀은 프로세스 경합으로 시작 전에 중단했다. 모든 피처를 합친 화면은 별도로 확인해야 한다.
- **회귀 검사.** `npm --prefix packages/rendering test` 502건, 공동 예제·계측·측정표 51건, WGSL 85개, 루트·렌더링·예제 두 설정의 타입 검사 통과. [재현 명령](../../execution/v2/integration-verification.ko.md#재현)과 `artifacts/execution-v2-05/{final,timing,pixels,recording}`에 결과를 남겼다. 04의 실기 장면은 기본 주기를 사용했다. 선택 정책을 새 게임에 적용할 때에는 해당 화면에서 별도로 검증해야 한다.

다음 단계는 [통합 상태](../../execution/v2/integration-progress.ko.md#통합-대상별-상태)를 확인한 뒤 [데모 01](../../execution/v2/demo-prompt.ko.md#데모-01--ultra--통합본-확인)이다. 미통합 기능과 WebGL 2의 장치 시간·미확인 실기 범위를 분리한다.
