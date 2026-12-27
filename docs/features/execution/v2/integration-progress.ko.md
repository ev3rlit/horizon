# Execution v2와 렌더링 v3 공동 진행 기록

[공동 05 판정](#05-ultra) · [통합 대상별 상태](#통합-대상별-상태) · [05 재현](integration-verification.ko.md) · [공동 04 판정](#04-persistent) · [측정과 재현](integration-measurements.ko.md) · [공동 프롬프트](integration-prompt.ko.md) · [공동 분석 근거](integration-evidence.ko.md) · [통합할 기능](integration-evidence.ko.md#6-함께-통합할-기능) · [실행 진행 기록](progress.ko.md) · [렌더링 진행 기록](../../rendering/v3/progress.ko.md)

## 2026-12-26 · 공동 01 Ultra

**공동 01 완료. 공동 02에서 계약을 결정할 근거를 확보했다.** 실행 예산과 저장·입력, 렌더링 품질과 장치 자료, 실행 결과가 화면에 도착하는 경로와 타 기능 통합 상태를 나누어 조사했다. [실행 근거](evidence.ko.md)와 [렌더링 근거](../../rendering/v3/evidence.ko.md)에 소유 함수와 독립 검산을, [공동 근거](integration-evidence.ko.md)에 두 피처가 함께 실패하는 조건을 남겼다. 제품 코드·게임 규칙·새 데모는 그대로 두었다.

### 기준과 담당 범위

- 기준은 로컬 `main`의 `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`다. 시작 시 `git status --short --untracked-files=all`은 기존 수정 24개와 미추적 44행이었다. `git diff --stat`은 +409/−61, `git diff --cached --stat`은 비었다. `git log -1 --oneline`으로 기준을 확인했다. AGENTS·규칙·결정 이력과 다른 기능 문서, 별도 작업 트리를 보존했다. `packages`·`examples`·`scripts`·`tests`의 추적 파일 차이는 없었다.
- Darwin 25.2.0 arm64, Apple M1 Max 32 GiB, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2, Vite 8.4.2, esbuild 0.28.2. 시각은 KST다. 새 브라우저와 실기 GPU를 실행하지 않았다. 현재 실험에는 네트워크와 신규 자산이 필요 없다.
- 실행 담당은 `execution.probe.mts`와 실행 근거·기록, 렌더링 담당은 렌더링 근거·기록을 작성했다. 공동 담당이 공용 빌드, 두 목차, 공동 기록 두 문서와 [표시·파동·환경 검사](integration.probe.mts), [모듈 해석 검사](integration-browser.probe.mjs)를 맡았다. 통합 대상 조사는 읽기 전용으로 분리했다.
- [헌법](../../../../rules/constitution/README.md)과 [결정 이력](../../../records/history.ko.md)에 따라 기존 연산과 선언의 합성을 우선했다. [새 게임 시작하기](../../../guides/start.ko.md)와 [엔진 사용법](../../../../rules/engine-usage/README.md)을 확인했다. 제안된 시험값·빌드 방법·완료 조건은 이 단계에서 확정하지 않았다.

### 현재 개정에서 직접 검증한 내용

| 검사 | 기대와 관측 | 판정 |
| --- | --- | --- |
| 실행 7개 파일, 고정 시간과 입력 | 64건 통과. 17조건에서 회복 뒤 확정 3,396건이 직접 실행 및 독립 수식과 일치했다. 예산 3에서 1초 뒤 120/60회, 예산 4에서 120/120회다. | 편중과 tick 0 복원 충돌 재현. 스케줄러 전체 복원 미지원 |
| 렌더링 9개 파일, `record`·`cells`·`mock base 1` | 107건 통과. 9×9 패치의 높이 차이 ±1.875 cm, 독립 세 주기 10초 목표 각 80회와 실제 횟수를 대조했다. | 수심 판정 뒤집힘 재현. 셀의 장치 출력은 미수집 |
| 기존 공동 예제와 장면 4개 파일 | `sample:execution`에서 헤드리스·단일·역순·24/60/144·공백·대체 경로·정지와 기존 복원 검사 통과. 카메라·메시·glTF·장면 패킹 검사 53건 통과 | 기존 예제의 보존을 확인했다. 실제 레벨은 미검증 |
| `quick.jsonl` | 시각 상한에 따른 거절·수락·재시도에서 추가 제출 0/3/0건. 정수면 수심이 고정돼도 화면 파동을 쓰면 경계가 4번 바뀌었다. 동일 장면의 두 뷰가 각각 3부분을 사용했다. | 저장본·게시·표시의 번호 구분과 수면·뷰 반례 재현 |
| `shadow.jsonl`·`long.jsonl` | 24 fps, 예산 6에서 그림자 5/6 대기. 10초 중 240프레임 모두 `reader`, 새 완성 0회. 60 fps, 예산 3에서는 하늘·그림자·구름 각 80회 | 단순 평균 예산만으로는 완료를 보장할 수 없다. 실제 GPU 비용 미측정 |
| `browser.jsonl` | 기존 장면의 Vite 묶기는 성공했다. 모듈 두 벌과 구조화된 예외의 경로 손실, 예정된 폴더명 거절을 재현했다. | 설치형·오프라인·실제 브라우저 동작은 미확인 |

**이전 04·05와 구별한 결과.** 로컬 보관본 1,989개와 176개의 체크섬을 확인하고 표본을 재집계했다. WebGPU 120/120과 WebGL 2 1/120은 [이전 측정](../measurements/verification.ko.md)의 유효 표본이다. [상세 검산](../../rendering/v3/progress.ko.md)에는 변조 자료 거절과 실제 자갈 진단점도 포함된다. 새 실기 비교, 고해상도·장치 멈춤·잔여 결측과 실제 물가의 픽셀 판정은 보류한다. [실기 제한](../../rendering/v3/prompt.ko.md#공통-지침)은 다음 단계에도 적용한다.

### 재현 명령과 원자료

저장소 루트에서 Bash 또는 Zsh로 실행한다. 공용 빌드는 한 번만 수행했다. 성공 시 83개 모듈에서 함수 1,875개가 나왔다. 두 담당의 [실행 재현](evidence.ko.md#재현)과 [렌더링 재현](../../rendering/v3/progress.ko.md#cpu와-기록-장치-재현)은 각 기록에 있다. 공동 결과의 임시 출력 위치는 `/private/tmp/everlight-joint01.ocGmwfxg`였다. 해당 폴더 없이 아래 입력으로 다시 만들 수 있다.

```sh
npm run build:core
node --import tsx packages/cli/src/main.ts get guide
node --import tsx packages/cli/src/main.ts get api
for mod in composition execution worlds field operation @everlight/rendering @everlight/rendering/features @everlight/rendering/host @everlight/rendering/integration; do
  node --import tsx packages/cli/src/main.ts get api --module "$mod"
done
node --import tsx packages/cli/src/main.ts describe guide language/execution
node --import tsx packages/cli/src/main.ts describe api compileExecution,openExecutionWorld,createExecutionScheduler,openPresentation,createDisplayGroup,createWorldBinding,checkBindings,projectPoint,boxMesh,linkRendering,compileField
node --import tsx packages/cli/src/main.ts describe api waterQuery,groundOf,createWaveField,createRenderer,createRecordingDevice,bindWorldOperation,fieldRaster,compileController,cameraValues
npm run sample:execution
node --import tsx --test packages/rendering/tests/{scene-camera,scene-meshes,scene-gltf,scene-pack}.test.ts
```

```sh
D=$(mktemp -d)
P=docs/features/execution/v2
(
  export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json
  node --import tsx "$P/integration.probe.mts" > "$D/quick.jsonl"
  node --import tsx "$P/integration.probe.mts" --shadow > "$D/shadow.jsonl"
  node --import tsx "$P/integration.probe.mts" --long > "$D/long.jsonl"
  node --import tsx "$P/integration-browser.probe.mjs" > "$D/browser.jsonl"
)
shasum -a 256 "$P"/integration*probe.* examples/rendering/execution/{battle,valley}.ts examples/rendering/sky/{stage,sunset.scene}.ts examples/rendering/tsconfig.json "$D"/*.jsonl
printf '{"extends":"%s/examples/rendering/tsconfig.json","include":["%s/docs/features/execution/v2/integration.probe.mts"]}\n' "$PWD" "$PWD" > "$D/tsconfig.json"
ln -s "$PWD/node_modules" "$D/node_modules"
node_modules/.bin/tsc -p "$D/tsconfig.json"
node_modules/.bin/prettier --check "$P"/integration*probe.*
node --import tsx --test tests/docs.test.ts
git diff --check -- docs/features/execution/v2 docs/features/rendering/v3
```

`quick`의 `snapshots` 각 행은 tick·생산자 µs·게시 판·저장본 출력 판이다. `shadow`와 `long`의 순서는 `atmosphere.sky`, `cloud.shadow`, `cloud.dome`, `lighting.environment`다. `decisions`는 프레임별 차감·진척 부분·마지막 완료 순번·사유, `stats`는 구간별 차감 합·새 완성 수·reader 수·budget 수다. `quick`·`shadow`·`long`·`browser`는 각각 두 실행의 출력이 바이트 단위로 일치했다.

공동 스크립트의 타입 검사(`.mts`)와 두 파일 포맷 검사, 문서 검사 3건을 통과했다. 두 피처 문서 17개에 있는 링크 404개와 앵커 50개, 셸 블록 20개의 문법을 확인했다. 공동 근거의 다섯 예산 조건은 두 실험의 원자료를 다시 집계해 대조했다.

| 입력 또는 출력 | SHA-256 |
| --- | --- |
| `integration.probe.mts` | `fc8ddc4330355053cf007fd7cd4f27100268d13db6e650705d460fc9901fc8ee` |
| `integration-browser.probe.mjs` | `5edd1d402f044e3d6b9725a730cb9e09a8101a34751b9ae3f5ee0a92865af3a8` |
| `battle.ts` | `c6f61f7c2e4a6514fbc9487136d4985afa050d744cf60d348cd5707c2e71c743` |
| `valley.ts` | `bba649698045595454960e27556e8ef0284e6a066bd4e19d0c84e55fb91f0625` |
| `sky/stage.ts` | `413f89f60e68837f68a69a13b3072a00c16fb28461992d4ec1ff14bdffb94141` |
| `sky/sunset.scene.ts` | `3fb6514d7bc42139437be0a044892594869e7564e05da7456d196a2744ed864e` |
| `examples/rendering/tsconfig.json` | `4208928d4e7cc4a4475f2f0ee6c87b41c1d0ea12b76e03345a98863b54a0e34c` |
| `quick.jsonl` | `f9fb2da5dec7552245a30af5c0939cd329742222c74610ca3367739bf1b524e1` |
| `shadow.jsonl` | `775f715a73b86efcbb81d9c0f63970767c47ae6fba3a311de34e792f030fd6eb` |
| `long.jsonl` | `d2b8166e8597f2e2983d8d0267e49cff8432a96380d085c15ae743365ced7ef2` |
| `browser.jsonl` | `2b142c85bd234fe795fd720feccb5a36f7fa82271067e9c60a1ad08edaa737b5` |

### 통합 상태 대조

[통합 목록](integration-evidence.ko.md#6-함께-통합할-기능)의 네 작업은 18:25~18:40 사이에도 변경됐다. 고정한 마지막 관측의 커밋은 다음 명령으로 확인한다. 미커밋 경로 수는 조회 시점에만 유효하다. 공동 05와 데모 01에서 `base`와 기능별 개정을 갱신하고, 이력이 달라졌다면 실제 반영 내용과 인수 시험을 확인한다.

```sh
base=86c6b757
git rev-parse main
git worktree list --porcelain
git worktree list --porcelain | sed -n 's/^worktree //p' | while IFS= read -r tree; do
  [ -d "$tree" ] || continue
  echo "$tree"
  git -C "$tree" log -1 --oneline
  git -C "$tree" status --short --untracked-files=all
done
for rev in 91235e0b f3e3d7e7 6625676d 0f5dac32 a8544aea 4b79d91c a6d80c61; do
  git log -1 --oneline "$rev"
  git rev-list --count "$base..$rev"
  if git merge-base --is-ancestor "$rev" "$base"; then echo merged; else echo check; fi
done
git show 0f5dac32:docs/features/interface-intent/progress.ko.md
git show a8544aea:docs/features/world-hosting/progress.ko.md
git show 4b79d91c:docs/features/benchmark/progress.ko.md
git show a6d80c61:docs/features/procedural-modeling/development.ko.md
git show --stat ee79f1a5 a6d80c61
```

### 다음 모드

`docs/features/execution/v2/integration-prompt.ko.md의 공통 지침과 공동 02를 실행해주세요. 두 피처의 계약, 접지·수심·분할 갱신 반례와 병렬 구현 경계를 확정해주세요.`

첫 결정은 입수 직후 첫 정상 표시에서 즉시 일치할 판과 더 오래 유지해도 되는 환경의 경계다. [실행의 대안](evidence.ko.md)과 [표시의 쟁점](../../rendering/v3/evidence.ko.md)을 같은 작은 입력에서 비교한다. 실제 경로·레벨과 G1~G7은 [데모 01](demo-prompt.ko.md)의 통합 확인 후 진행한다.

## 2026-12-26 · 공동 02 Max

**계약 확정 완료.** [실행](contract.ko.md)·[표시](../../rendering/v3/contract.ko.md)·[공동 계약](integration-contract.ko.md)에서 원시 입력부터 확정·게시·뷰 수락·장치 완료까지 소유자를 정했다. 입수 시 바퀴와 물보라, 근접 지면·수면·젖음과 카메라의 판을 맞춘다. 분할 중인 먼 환경은 시작한 판으로 끝낸다. **다음 단계는 공동 03의 엔진 구현과 연결 시험이다.** 실제 주행 G1~G7은 [통합 대상](integration-evidence.ko.md#6-함께-통합할-기능)의 완료와 `main` 반영 확인까지 대기한다.

### 02 기준과 변경 범위

- `git log -1 --oneline`의 `main` `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`. 작업 전 `git status --short --untracked-files=all` 79행(추적 변경 26, 미추적 53), `git diff --stat` +413/−61, `git diff --cached --stat` 비어 있음. 기존 01 문서·프로브와 작업 중이던 규칙·결정 이력·다른 피처 문서를 보존했다. 엔진·렌더링·예제·설정·새 게임·브랜치·인덱스에 변경이 없다.
- Apple M1 Max 32 GiB, Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2. 01의 빌드와 가이드·API 목록을 재사용했다. CLI `get guide`, `get api`, `get api --module`로 composition, execution, worlds, field, operation과 렌더링·features·host·integration을 확인했다. `describe guide language/execution`과 `describe api`로 두 피처의 공개 예를 대조했다.
- 공동 담당 파일은 이 기록, `integration-contract.ko.md`, [입력](integration-input.json), [기대값](integration-expected.json), [검산기](integration-contract.check.mjs), [기존 예제 대조](integration-sky.probe.mts), 양쪽 목차와 `integration.ko.md` 연결이다. 개별 계약과 추가 실험은 [실행 진행 기록](progress.ko.md)·[렌더링 진행 기록](../../rendering/v3/progress.ko.md)에 남겼다. 공통 운영 계층은 추가하지 않는다.

### 02에서 검증한 것

| 자료 | 기대와 관측 | 판정 경계 |
| --- | --- | --- |
| 01 원자료 | `execution.probe.mts --trace`, `quick`·`shadow`·`long`·`browser` 재실행 해시 모두 01과 일치. 두 격자와 독립 주기도 재현 | 기존 120/60 편중과 24/6 그림자 정지, 모듈 두 경로에서의 진단 손실은 여전하다. `browser`는 메모리 번들 검사다. |
| 독립 계산 | 초기 포함 125행, 출력 200개, 수락 7·중복 1, 사건 tick 23·26·120·124, 표시 15행, 저장·오류 7행 | 직접 적은 기준점·기한 경계·수심 표와 일치한다. 새 실행 어댑터의 실제 출력은 03에서 비교한다. |
| 기존 `valley` 기록 장치 | 정순·역순 각각 15요청과 같은 순번 반복. 각 순서에서 제출 43건, 반복 추가 0건, 잔존 객체 0개. 3·4번은 두 뷰만, 하늘 다음 부분 2 유지. 6·10·14번에 완성 | `display`의 9열 중 실제 관찰 가능한 8열 비교. 원본 tick 열과 새로운 지형·젖음·물보라 본문, 실패 시 실제 복원은 03 대상이다. |
| 검산기 음성 대조 | 높이 판, 수심, 이동 때의 젖음 판, 표시 젖음 판, 채집 중복, 이탈 누락, 예산, 하늘 원본, 복원 후 피드백, 재시도 범위, 불명 재시도 등 11개 변조를 모두 거절 | 비교기의 검출력만 확인했다. 제품 거절 이력과 구분한다. |
| 기존 `sunset` 기록 장치 | 9조건 중 24 fps·예산 6에서 그림자 0회, 예산 12도 0회. 4·6 Hz에서도 0회. 30 fps·예산 5의 그림자는 8/6/4 Hz 순서로 40/0/40회 | [독립 산술](../../rendering/v3/budget-reference.mjs)은 고정 시각 세 조건에서 각 1380부분을 배정했다. 실제 구현에서 읽기·쓰기 안전성과 지연을 검증해야 한다. |
| 회귀 | 실행 7개 파일·렌더링 5개 파일의 테스트 134개, 문서 검사 3개 통과. 두 신규 `.mts` 타입 검사, 네 신규 스크립트 포맷 검사 통과 | 독립 `tsc --ignoreConfig`로 예제 별칭과 확장자 해석이 누락됐다. 예제 tsconfig를 확장한 임시 설정으로 해결했다. 실기·픽셀·GPU 시간·데모 검증은 수행하지 않았다. |

### 02 재현

루트에서 실행한다. 기존 01의 `--trace`와 `quick/shadow/long/browser`는 위 01 절의 명령을 쓴다. 실행 시 원자료는 `/private/tmp/everlight-joint02.fcwwHXvl`에 분리했으며 아래 명령은 새 폴더로 재생성한다.

```sh
P=docs/features/execution/v2
V=docs/features/rendering/v3
D=$(mktemp -d)
node "$P/integration-contract.check.mjs"
for k in commits frames branches; do
  node "$P/integration-contract.check.mjs" --"$k" > "$D/$k.jsonl"
  node "$P/integration-contract.check.mjs" --"$k" "$D/$k.jsonl"
done
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$P/integration-sky.probe.mts" > "$D/sky02.jsonl"
shasum -a 256 "$P"/integration-{input.json,expected.json,contract.check.mjs,sky.probe.mts} "$D"/{commits,frames,branches,sky02}.jsonl
printf '{"extends":"%s/examples/rendering/tsconfig.json","include":["%s/docs/features/execution/v2/integration-sky.probe.mts","%s/docs/features/rendering/v3/budget.probe.mts"]}\n' "$PWD" "$PWD" "$PWD" > "$D/tsconfig.json"
ln -s "$PWD/node_modules" "$D/node_modules"
node_modules/.bin/tsc --noEmit -p "$D/tsconfig.json"
node_modules/.bin/prettier --check "$P"/integration-{contract.check.mjs,sky.probe.mts} "$V"/{budget-reference.mjs,budget.probe.mts}
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,multi-world-clock,multi-world-snapshot,composition-frequency}.test.ts packages/rendering/tests/{group,integration,terrain,water,schedule}.test.ts
node --import tsx --test tests/docs.test.ts
git diff --check -- "$P" "$V"
```

다음 대조는 위에서 만든 임시 파일의 복사본만 바꾼다. 각 사례에서 비교기가 값 불일치로 실패해야 한다.

```sh
node --input-type=module - "$D" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const dir=process.argv[2], checker='docs/features/execution/v2/integration-contract.check.mjs'
const changes=[
 ['commits',x=>x[23].ground[0]=3], ['commits',x=>x[23].wheels[0][4]=119],
 ['commits',x=>x[24].before=2], ['commits',x=>x[24].weather[0]=1],
 ['commits',x=>x[120].events.push([120,'collected','A'])], ['commits',x=>x.splice(26,1)],
 ['frames',x=>x[3][4]=1], ['frames',x=>x[6][7]=24],
 ['branches',x=>x[1].feedbackPending=[23]], ['branches',x=>x[4].retry=['S','A','B']],
 ['branches',x=>x[6].retry=['B']]
]
for(const [kind,change] of changes) {
 const rows=readFileSync(dir+'/'+kind+'.jsonl','utf8').trim().split('\n').map(JSON.parse)
 change(rows)
 const file=dir+'/bad-'+kind+'.jsonl'
 writeFileSync(file,rows.map(x=>JSON.stringify(x)).join('\n')+'\n')
 const child=spawnSync(process.execPath,[checker,'--'+kind,file],{encoding:'utf8'})
 assert.equal(child.status,1)
 assert.match(child.stderr,/ERR_ASSERTION/)
}
console.log(changes.length)
JS
```

| 파일 | SHA-256 |
| --- | --- |
| `integration-input.json` | `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a` |
| `integration-expected.json` | `84f430c3150edb2cd374c37c957f71cffdf06f0e35d44cf87bb9e29e6e66df93` |
| `integration-contract.check.mjs` | `111857183dbcb373406fd66d48af85f3d48c0f3f34ebb8872304974dd0b9ba9a` |
| `integration-sky.probe.mts` | `6257833a015f40ef1b41c04eb1b822bfc34628e353cad2ce22b6304ee3fb6a57` |
| `commits.jsonl` | `a26e2db25f821f466bc0100d26ba3a225b4944d2f077c3ae7a75c1af855ead30` |
| `frames.jsonl` | `11de3b9a0c66f52057e84f6f60ec982bf760da3844792fcbbf9200c14ac7d18f` |
| `branches.jsonl` | `dbbe28b922a5f2682073f0c43a286108275bd50b2ed44228a08e97d5adfb68a9` |
| `sky02.jsonl` | `ba468f78bff801f410c8ce0e417591c39f0344cbeabc5d98f37573356c68bde2` |

### 두 뷰의 접점 투영

위 `D`의 독립 기대 확정본을 써서 기존 [카메라 계산](../../../../packages/rendering/src/scene/camera.ts)과 [공동 투영식](integration-contract.ko.md#화면-입력의-대응)을 비교했다. 15요청×두 뷰×네 바퀴 모두 범위 안이고 UV·깊이 최대 오차는 1.11×10⁻¹⁶이다. 23턴 FL의 u는 A 0.288305, B 0.275988이고 v 0.711695, 깊이 0.022222는 같다. 안정 행렬만 검사하도록 이전 행렬과 시간 차를 제거했다. 실제 가림과 물보라 픽셀은 미확인이다.

```sh
node --import tsx --input-type=module - "$D" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cameraValues, projectPoint } from './packages/rendering/src/scene/camera.ts'
const read = name => readFileSync(process.argv[2]+'/'+name+'.jsonl','utf8').trim().split('\n').map(JSON.parse)
const commits=read('commits')
let count=0, maximum=0
for (const [frame,n] of read('frames')) for (const eye of [0,0.064]) {
  const c=commits[n], cx = c.wheels.reduce((s,w)=>s+w[1],0)/4000+eye
  const camera={position:[cx,1.2,6],rotation:[0,0,0,1],near:0.1,fov:Math.PI/3}
  const {values}=cameraValues(camera,{frame,render:[16,16],output:[16,16],time:c.at/1e6,delta:0,jitter:false,previous:null})
  for (const [id,x,z,h] of c.wheels) {
    const p=projectPoint(values,[x/1000,h/1000,z/1000],'stableViewProjection')
    const d=6-z/1000, k=Math.sqrt(3)/(2*d)
    const ref=[0.5+(x/1000-cx)*k,0.5+(1.2-h/1000)*k,0.1/d]
    assert.ok(p.w>0 && p.uv.every(a=>a>=0 && a<=1))
    for(const [i,v] of [...p.uv,p.depth].entries()) maximum=Math.max(maximum,Math.abs(v-ref[i]))
    if(n===23 && id==='FL')console.log(eye,p)
    count++
  }
}
assert.equal(count,120)
assert.ok(maximum<=1e-9)
console.log(count,maximum)
JS
```

### 공동 03 시작 문장

`docs/features/execution/v2/integration-prompt.ko.md의 공통 지침과 공동 03을 실행해주세요. 두 피처의 P0·P1을 병렬 구현하고 고정 입력으로 연결과 회귀를 검증해주세요. 새 데모는 만들지 마세요.`

## 03 Ultra

2026-12-26 KST. **[실행 03](progress.ko.md#03-ultra)과 [렌더링 03](../../rendering/v3/progress.ko.md#03-ultra)의 CPU·기록 장치 인수 조건을 통과했다.** 한 번의 실제 실행 기록을 추출·게시해 A와 B에 전달했다. 독립 기대값을 입력으로 한 표시 경로도 따로 검증했다. 고정 입력·기대값·검산기는 변경하지 않았다. 새 데모·장면·게임 규칙은 만들지 않았다. G1~G7은 [전체 통합 이후](integration.ko.md#데모-착수-조건)로 남긴다.

### 기준과 병렬 작업

- `main` `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`. 시작 시 `git status --short --untracked-files=all` 89행, 추적 27파일 +421/−63, 미추적 62파일, 스테이징 0건이다. 기존 규칙·타 피처 문서와 01·02 결과를 보존했다. 스테이징·커밋·푸시는 하지 않았다.
- macOS arm64, Darwin 25.2.0, Apple M1 Max 32 GiB, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2. 공용 빌드와 예제 실행은 직렬로 수행했다. 실행 순회·입력·복원, 지형·주기·국소 비교, 계측·격리·셀 수식, 두 피처의 연결·진단을 파일별로 나눴다.
- [실행 시험](../../../../tests/fixtures/ford-execution.ts) → [표시 시험](../../../../tests/fixtures/ford-display.ts) → [교차 검증](../../../../tests/execution-ford.test.ts) 순서다. `linkRendering`, `bindWorldOperation`, `openPresentation`과 기존 장치 기록기를 사용했다. [게시 판](../../../../packages/rendering/src/integration/presentation.ts)의 `inputStamp`와 [그룹](../../../../packages/rendering/src/integration/group.ts)의 `submissions`에 생산자와 수락한 제출 번호를 남긴다. 공유 작업은 `view=null`이다. 제출 실패 때도 당시 수락 목록을 복사해 재시도로 바뀌지 않게 했다.
- [예제 전용 경로](../../../../examples/rendering/tsconfig.joint.json)를 `sample:execution`, `bench:execution`과 계측 번들에 적용했다. 전역 별칭과 패키지를 추가하지 않았다. [예전 경로의 음성 대조](integration-browser.probe.mjs)는 별칭 누락 네 건, 중복된 `result`·`execution/plan`, `engine.failed`와 빈 경로를 재현했다. 재빌드 뒤 대조군의 `dist/core` 입력 수만 178→182로 바뀌었다. [새 경로](../../../../examples/rendering/execution/engine-paths.test.mjs)는 esbuild와 Vite에서 배포본 입력 0, 두 모듈 각각 한 벌, `render.outOfRange / validation / uploadBudget`을 확인했다. 브라우저용 번들은 메모리에서 검사했다.

### 원시 입력부터 두 뷰까지

| 관찰 지점 | 기대와 실제 |
| --- | --- |
| 원시 조작 | 장치 원점 4000000 µs, 시드 17. 8행 중 7건 수락, 원시 7번은 중복. 1·3·2·4·5번은 23~27턴, 6번은 120턴, 8번은 124턴에 각각 한 번 소비했다. |
| 실제 실행 | 120·60·10 Hz. `virtual`과 `realtime`의 15회 호출을 대조했다. 출처 외의 공급·시도·통지·읽기·출력 차이 0건. 3번 표시 직전 8334 µs를 공급하고 실행 예산 0에서 22턴에 머물렀다. 추가 시간 없이 한 턴을 허용하자 191667 µs에 23턴이 확정됐다. |
| 저장과 확정 | 초기 포함 125행, 124개 턴, 출력 200개. 독립 계산한 각 출력의 경로·순서·판까지 일치했다. 23턴 pose 35·contact 36, 26턴 contact 42, 120턴 pose 190·state 191·collected 192·wet 193이다. |
| 입수와 판정 | 23턴 게시 24에서 FL (1.25,0.1,1.5) m, 수심 100 mm, 물보라 (1.25,0.2,1.5) m. 두 뷰 수락 뒤 표시 소비 1건, 24턴 판정 소비 1건. 24턴 수심 120 mm와 젖음 0.8은 즉시 표시한다. 수역 밖·수심 0·접촉·깊은 물을 제출 값에서 구분했다. |
| 환경과 카메라 | 표시 0은 0턴으로 즉시 완성한다. 1~6번은 15턴, 7~10번은 30턴, 11~14번은 119턴을 포착했다. 3·4번은 환경 예산 0이라 2부분에서 멈췄다. 6번에 15턴 풍속 2를 완성하며 10번에 풍속 4가 보인다. 16×16 두 카메라 간격 0.064 m, 네 접점의 안정 투영 오차는 성분별 ≤10⁻⁹이다. |
| 그룹 수락 | 표시 15회, 공유 13회와 뷰 30회로 제출 43회다. 순방향·역방향 뷰와 컴퓨트·대체 경로에서 같은 값을 읽었다. 동일 요청을 반복하면 통지·추가 제출·추가 소비 0건이다. 같은 순번의 뷰 순서 변경은 `render.frameIdentity`다. 기록 장치 수락은 `recorded-only`로 남겼다. |

### 실패 주입과 수정

| 독립 분기 | 관측 |
| --- | --- |
| `restoreBefore / restoreAfter` | 23턴 표시 전후의 미소비 사건은 [23] / []다. 8세대에서 복원 첫 출력은 비고 게시 1·표시 0·delta 0부터 시작한다. 첫 하늘은 23턴 판이다. 물보라 신규 전달 1 / 0, 24턴 판정은 양쪽 모두 한 번이다. |
| `height` | 지형 판 3을 주면 22턴 게시 23을 유지한다. 제출과 소비 0건. 판 4로 다시 추출하면 실행을 반복하지 않고 게시 24다. 동일 본문 재게시 판 유지, 본문 충돌은 `render.inputConflict`, 상한 183333 µs는 `render.staleInput`으로 거절했다. |
| `dropB` | 3번에서 A 수락 후 B 제출 전 거절. 24턴이 게시된 뒤에도 23턴에 고정한 B만 재시도했다. |
| `dropSharedB / dropSharedA` | 5번에서 공유·A 수락 후에는 B만, 공유만 수락했으면 A와 B만 재시도했다. 부분과 차감은 각각 한 번이다. |
| `unknownB` | A 수락 후 B 결과 불명 1건, `retry=false`, 추가 제출·소비 0건이다. 미결과 부분 수락 중 저장을 거절했다. |

교차 검토 중 표시 미소비 목록을 시험에서 직접 비우던 문제와 독립 입력의 사건 판이 상시 출력 뒤로 밀리던 문제를 수정했다. 현재는 같은 수락 경로가 호스트의 미소비 사건도 처리한다. [새 프로세스](../../../../tests/fixtures/ford-restore.mjs)에서 23턴 표시 전후와 119·120턴 채집 경계를 JSON으로 복원했다. 23~25턴을 표시하지 않은 경우 26턴에서 입수와 이탈을 최초 위치로 한 번씩 전달했다. 같은 턴을 새 순번으로 표시할 때도 재발행은 없다.

### 재현과 원자료

저장소 루트에서 실행한다. 원자료는 로컬 `artifacts/execution-v2-03/`에 두었다. Git에서 제외되는 경로이므로 아래처럼 빈 폴더에 다시 만들 수 있다. `requests`에는 실제 마감과 읽기, `submissions`에는 뷰별 제출·입력값·사건, `attempts`에는 분기별 수락·거절·불명과 소비 위치가 있다. 검산기는 `commits`, `frames`, `branches`의 행 순서와 값 전체를 비교한다.

```sh
E=docs/features/execution/v2
D=$(mktemp -d)
node "$E/integration-contract.check.mjs"
npm run build:core
npm run sample:execution
npm run check
EVERLIGHT_FORD_TRACE="$D" node --import tsx --test tests/execution-ford.test.ts
for k in commits frames branches; do
  node "$E/integration-contract.check.mjs" --"$k" "$D/$k.jsonl" || exit 1
done
shasum -a 256 "$E"/integration-{input,expected}.json "$D"/*.jsonl
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx --test examples/rendering/execution/engine-paths.test.mjs examples/rendering/execution/measure/*.test.ts
export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json
node --import tsx "$E/integration.probe.mts"
node --import tsx "$E/integration.probe.mts" --long
node --import tsx "$E/integration-sky.probe.mts"
node --import tsx "$E/integration-browser.probe.mjs"
```

| 파일 | 행 | SHA-256 |
| --- | ---: | --- |
| `integration-input.json` | — | `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a` |
| `integration-expected.json` | — | `84f430c3150edb2cd374c37c957f71cffdf06f0e35d44cf87bb9e29e6e66df93` |
| `commands.jsonl` | 8 | `21687590d90f5ebd42c2c2ea1739a811e79627eeae441cc2c39e02b20b88748b` |
| `requests.jsonl` | 15 | `3d26be72731687a2437a6ae4662aa324e140a7e109f2108ed1271a3802504f1a` |
| `realtime-requests.jsonl` | 15 | `6fed7f5b6555ba2027cc6d13fab8632b726cf37c475755d770ea024ee2996cac` |
| `commits.jsonl` | 125 | `f3b023f8608369094cec63adc389c8e05399e4d6592765fdff1d4c12974671e1` |
| `frames.jsonl` | 15 | `11de3b9a0c66f52057e84f6f60ec982bf760da3844792fcbbf9200c14ac7d18f` |
| `submissions.jsonl` | 15 | `1042d0a4b678a8702c9cd413cb7fdc1b8478b5d2ba9ef5848e2d17d5ea5135a0` |
| `branches.jsonl` | 7 | `dbbe28b922a5f2682073f0c43a286108275bd50b2ed44228a08e97d5adfb68a9` |
| `attempts.jsonl` | 7 | `bc951f599316f82fe3d6dc532aa0b5c8d14375492f2f534e69ed243add471635` |

`source.sha256`은 이 개정의 실행·렌더링·예제·시험·루트 설정 65파일을 경로순으로 검산한 목록이다. 목록의 SHA-256은 `a1767a7a909d382f8c30465ee82664461b34342aad283fff6af93ee55f629116`이다. 기존 대조의 출력 해시는 빠른 검사 `f9fb2da5…`, 10초 다섯 조건 `d2b8166e…`, 두 뷰 하늘 `ba468f78…`, 재빌드 뒤 모듈 대조 `8ecf601f…`다.

공용 빌드에서 83모듈 1876함수를 생성했다. CLI에서 `restoreExecutionScheduler`, `SavedExecutionScheduler`, `TerrainFilter`, `TimingObservation`, `DisplaySubmission`과 기존 진입점을 조회했다. 루트·렌더링·예제 두 설정 타입 검사, 실행 81건, 렌더링 460건, 연결 9건, 예제·계측 21건, 문서 3건과 기존 예제의 11개 출력이 통과했다. 렌더링 집중 167건은 460건에 포함된다. 새 절의 SHA-256 19개를 원자료와 대조하고 셸 구문·링크·Prettier·`git diff --check`를 검증했다. 지형 삼각형·셰이더 소스·기록 장치 검증 범위까지다. 실기 픽셀·장치 유효율·프레임 비용·실제 주행은 판정하지 않았다.

### 공동 04 시작 문장

`docs/features/execution/v2/integration-prompt.ko.md의 공통 지침과 공동 04를 실행해주세요. 같은 입력 기록과 기존 장면으로 두 피처의 비용과 품질을 차례로 측정하고 한도 안에서 개선해주세요.`

## 04 Persistent

[공동 측정과 재현 명령](integration-measurements.ko.md) · [Execution v2](measurements.ko.md) · [렌더링 v3](../../rendering/v3/measurements.ko.md) · [측정표와 수치 검사](integration-measurements.test.mjs)

**실행 개선 채택. 렌더링 기준 측정 완료, 장치 시간과 개선은 일부 미완료.** 허용한 후보를 각 세 개씩 사용했다. 기존 장면에 한정한 결과다. 이 단계에서는 새 데모를 만들지 않았고 `main` 반영 여부의 최종 판정도 하지 않았다.

- 출발점은 2026-12-26 UTC `main` `86c6b757` 위 변경 154행이다. 03의 소스 목록 65개가 모두 일치했다. 측정 도중 다른 작업의 `8368ed77`, `7a650d61`과 미커밋 변경이 추가됐다. [복원기](../../../../examples/rendering/execution/measure/prepare-v2.mjs)로 각 비교의 빌드와 입력을 분리했다. Apple M1 Max 10코어·32 GiB, Darwin 25.2.0, Node 24.18.0, TypeScript 7.0.2와 Chromium 159.0.8154.113에서 확인했다.
- 실행부터 측정했다. 같은 03의 대조와 세 후보 각각 네 경로를 8쌍씩 실행했다. [선택과 통지를 동결하는 비용](../../../../packages/engine/src/execution/lane.ts)을 줄인 C3가 두 월드의 예산 3에서 8쌍 모두 개선됐다. p50 개선율 중앙값 12.20%, p95 한도 초과 0쌍이다. 통합과 예산 1의 초과는 각 1쌍이다. 다음 시각 조회는 2.35% 느려졌다. 통합 전체가 12.20% 빨라졌다는 의미는 아니다.
- 원래 03에서 렌더링을 따로 측정했다. 고정 입력은 시드 17, 첫 입력 10,000 µs와 바람 변경 250,000 µs다. 허용한 낮 장면의 32회 본 측정, 32회 정상 재생, 48건의 화면 대조를 마쳤다. WebGL 2 장치 시간은 후속 11/1,920개만 벽시계 범위 안이었다. 장치 간 순위는 보류했다. 반사 너비 64는 지연과 벽시계 기준을 만족했지만 유효 표본 기준을 충족하지 못했다. 30 Hz는 p50이 늘었다. 구조체 전달 변경은 두 API의 차이를 좁혔지만 원래 WebGL 2의 화면과 속도 기준은 통과하지 못했다. [실험별 기각과 재개 조건](../../rendering/v3/measurements.ko.md#판정과-재개-조건)을 남겼다.
- 최종 조합은 C3와 03 렌더러다. 입력 해시 `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a`와 독립 기대값을 사용했다. [공동 검사](../../../../tests/execution-ford.test.ts) 9건과 [검산기](integration-contract.check.mjs) 세 모드에서 접지·수심·채집·저장·표시·분할 이력 8종 207행이 03과 바이트 단위로 일치했다. 원본과 회귀 기록은 로컬 `artifacts/execution-v2-04/{ex,rd,verified}`에 있다. 기록 장치의 두 뷰를 실제 주행 검증으로 해석하지 않는다.

### 공동 05 시작 문장

`docs/features/execution/v2/integration-prompt.ko.md의 공통 지침과 공동 05를 실행해주세요. 두 피처와 연결 검사를 독립 검증하고 회귀를 수정한 뒤 main 반영 가능 여부와 남은 통합 작업을 기록해주세요.`

## 05 Ultra

**[로컬 main 반영 결과와 다음 통합 작업](#main-반영-후-확인)**은 아래 12시 검증 이후의 기록이다.

[연결 반례·재현 명령](integration-verification.ko.md) · [실행 판정](verification-05.ko.md) · [장치 시간](../../rendering/v3/timing-05.ko.md) · [화면과 주기](../../rendering/v3/pixels-05.ko.md) · [렌더링 판정](../../rendering/v3/progress.ko.md#05-ultra)

**고정 입력의 두 피처와 연결부는 수정 후 기능 인계가 가능하다. 기술 데모는 보류한다.** 완료한 기능을 `main`에 담는 작업과 모든 피처를 합친 뒤의 검사는 남아 있다. WebGL 2의 시간 신뢰도, 이전 화면과 비용을 동시에 보존하는 렌더링 개선, 실제 지형의 주행 품질은 미완료다.

2026-12-27 KST, 로컬 `main` `7a650d618a7c61f4c368bba6d62d66829743a2e5` 위의 미커밋 통합본이다. 공동 시작 시 `git status --short --branch --untracked-files=all` 598행 중 브랜치 1행, 추적 102개(+3,343/−1,229), 미추적 495개, 스테이징 0개였다. 동시 작업으로 파일과 다른 트리의 HEAD가 바뀌므로 아래 확인 시점을 구분한다. `artifacts/execution-v2-05/before`에 출발 상태를 저장했다. macOS 26.2, Darwin 25.2.0 arm64, Apple M1 Max, Node 24.18.0, TypeScript 7.0.2를 사용했다.

### 검사별 판정

| 범위와 기준 개정 | 재현 | 관측과 인계 |
| --- | --- | --- |
| EX-01~05. 04의 C3와 현재 실행·월드 코드 | [실행 독립 검산](verification-05.ko.md#재현)과 [집중 시험](integration-verification.ko.md#재현) | 82건 통과. 확정 3,396건·저장 경계 60개 일치. 변조 8건 검출. 예산 3은 90/90회. 고정 입력·복원 인계 가능 |
| EX 비용. `86c6b757` + 03 위에서 측정한 대조·후보 3개 | `node docs/features/execution/v2/verification-05.cost.mjs artifacts/execution-v2-04/ex` | 256개 원본 재집계. C3 배분 p50 개선 12.20%, 8/8쌍 승리. 전체 연결 +0.33%, 다음 기한 단독 −2.35%. 적용 범위 유지 |
| RD-00·06. 05 의존 순서 및 새 시험 | [기록 장치 대조](integration-verification.ko.md#04와-05를-구분하는-방법) | 30 fps·예산 5의 혼합 판 발생 21→0회. 고정·가변 주기 회귀와 24·30·60 fps의 원본 나이 및 완료 수 통과. 선택 정책만 인계 가능 |
| RD-01~05. 04의 03 렌더러 실기 원본과 05 모의 검사 | [타이머 검산](../../rendering/v3/timing-05.ko.md#재현)과 [픽셀 검산](../../rendering/v3/pixels-05.ko.md) | 823회 방문과 64쌍의 화면 대조. 첫 장을 제외한 유효 수는 WebGPU 1,920/1,920, WebGL 2 11/1,920. 진단표 중복 15건 분리. API 간 속도와 후보 채택 보류 |
| RD-01·02·05. 05의 소형 실기 | [격리본과 병행 변경본](../../rendering/v3/pixels-05.ko.md#공동-담당의-실기-분리-검증) | 이번 수정만 적용한 두 API의 정지 16장에 색·이력 차이 0. 병행 변경본의 WebGPU 최대 26단계 차이는 통합 후 재확인. 해당 복제본의 WebGL 2는 셀 진입 전 경합으로 중단. 전체 화면과 속도 판정 보류 |
| 두 피처의 연결. 02 고정 입력, 04 채택 C3와 05 수정본 | [실행·게시·표시·제출](integration-verification.ko.md#어떻게-교차-검증했나) | 12건과 독립 검산 8건 통과. 8파일 207행은 04와 바이트 동일. 표시 시험에서 사건 누락을 게시 전에 차단했다. 다른 월드와 세대·시각·중복 제출·불명 재시도·분할 원본·타이머 오귀속 검출. 기록 장치 범위 인계 가능 |

입력 해시 `8904de7103a5b614683a3d4cd0e6ea666037483e0e860711ade58d652fddae9a`, 기대값 `84f430c3150edb2cd374c37c957f71cffdf06f0e35d44cf87bb9e29e6e66df93`이다. [04 복원](integration-verification.ko.md#04와-05를-구분하는-방법)의 원래 매니페스트는 그대로다. 05에서 복원에 필요한 9개 파일을 따로 고정했다. `artifacts/execution-v2-05/{start,stable,final,recording,ex,timing,pixels}`에 로컬 관측 결과를 저장했다.

[전체 테스트](integration-verification.ko.md#전체-테스트의-고정-범위)는 공유 소스를 고정하고 문서 색인과 병행 작업의 모션 시험 입력을 반영한 사본에서 4,099/4,099건 통과했다. 렌더링 패키지 502건, 예제·계측 51건, WGSL 85개, `npm run sample:execution` 11항목, 루트·패키지·두 예제 설정의 타입 검사를 확인했다. 중복 시험이 있어 합산하지 않는다. 단일 엔진 경로에서 오류가 `render.outOfRange`와 `uploadBudget`으로 보존됐다. 두 경로를 섞는 대조군은 `engine.failed`로 달라져 기존 공동 별칭을 유지한다.

최종 기록 장치 11조건, Field·셀, 기본 예산 9조건은 기존 결과를 유지했다. 의존 순서 1,257행 중 30 fps·예산 5에서만 314행이 달라졌다. 첫 차이는 283행의 17번 요청이다. 수정 후 두 번의 재생이 바이트 단위로 일치했다. SHA-256은 `d49ce1c003de84714d9c5c85387bfd86f4a464fad479a84b5887bbc21f861034`다.

### 통합 대상별 상태

[공동 01 목록](integration-evidence.ko.md#6-함께-통합할-기능)을 2026-12-27 12:05 KST에 조사하고 12:25 KST에 갱신한 로컬 `main`에 대조했다. 별도 트리 수치는 `git rev-list --count main..HEAD`와 `git status --short --untracked-files=all` 행 수다. 다른 기능의 시험 수는 해당 트리의 기록이다. 공동 05에서 다른 브랜치를 병합하거나 그 기능들의 인수를 대신하지 않았다.

| 기능 | 완료 근거와 당시 개정 | 로컬 main 및 남은 검사 |
| --- | --- | --- |
| 기존 Execution·렌더링, 멀티 월드 실험실, Collections v3 | `71f643f1`·`e9396513`·`685629c4`·`9e90ed13`·`17ddd9e2`·`4e507291`·`4aeff4cb`와 기존 05 `91235e0b`, `6625676d`, `f3e3d7e7` | 조상 확인. 기존 공동 예제 11항목 재검증. 실험실·Collections 전체의 독립 재인수는 이번 범위 밖 |
| Execution v2·렌더링 v3와 공동 검사 | 위 05 검증, C3와 환경광 수정, 두 뷰의 43개 제출 | 미커밋. 반영 뒤 동일한 단일 엔진 경로, 시계·복원·게시·장치 키를 재확인 |
| Interface & Intent | `28c9478e`(107/128). `273a3a0a`의 5개 입력 경로·복구 예측 70건 검사가 추가됐다. `interface-intent/progress.ko.md`의 P0~P5 29조건과 04 입력 7개 통과. W2의 32건은 별도 실행 개정 | 미반영. 05와 현행 EX에서 판 변화 없는 tick·목표 발견·HUD 복원 재검사. 중복 `interface-intent-03`은 `f3e3d7e7`(0/118)로 미커밋분 별도 대조 |
| 월드 호스팅과 멀티 월드 연결 | `9b70cf05`(133/36). `multi-world-runtime/simulation-03.ko.md`에 P0~P5의 2D 아레나와 워커 검증이 추가됐다. `world-hosting/05-verification.ko.md` `1ea037ea`는 `d4370c81`까지 H0~H5와 수동 결투·Python gRPC 검증. H3 복구 시간 미달, H6 전체 미확인 | 미반영. EX 없는 분리본의 건너뜀 19건, 접수·확정·재전송·복원 재검사. 01 당시 제안이던 상주 풀 `9b72e331`·Python 정책 `2d339d6b`·아레나가 새로 구현돼 통합 대상에 포함 |
| 지속 평가 벤치마크 | `d81254a7`(40/0). `benchmark/cross-validation.ko.md`의 P0.1·P0.2·P1.1 모의 도구 05와 P1.2 02 계약 | 미반영. 실제 모델 기준선 미확보. 해시·예약·중단·원본 귀속을 재검사 |
| 절차적 모델링 | `fdf8ff24`(165/13). `procedural-modeling/progress.ko.md`의 03 24항목·856건, 04 `0e7cc19d`의 P3 120쌍·P4 6회 | 미반영. 통합 05와 월드 밖 author 시계, 삼각형 출처·단위·면 선택·가림을 재확인. 자동차 v3의 바퀴·조향·서스펜션 구현이 추가돼 접지 시험과의 단위·좌표 대조가 필요하다 |
| Graphics v1 | `1db817a0`(76/0). `graphics/v1/final.ko.md` 05에서 두 기록 장치 합성과 04 WebGPU 선택 3/8 재현. `76c0e058` 지형 경계·`62cf65c7` 시간 귀속 수정 | 미반영. 두 API 공통 성능 목표와 수정본의 실기 확인이 남았다. 렌더링 v3와 경계·시간·의존 순서 재검증 필요 |
| API Document v2 | 현재 트리 `api-document/v2/review.ko.md` 05에서 P0~P2 범위 채택, 04A 20회 | 미커밋. 에이전트의 합성 개선과 T1 설명 의미 검증 미완료. 공개 연산과 예제 근거를 같은 빌드에서 다시 조회 |
| 모션·리깅·형상 변형 | 현재 트리 `motion-deformation/progress.ko.md` 03. 60 Hz 180틱·45틱 복원과 양 API의 단일 분할 기록 | 미커밋. 전체 월드·접촉·다중 틱 분할과 공용 렌더링 경로의 인수 확인. 캐릭터 설계 문서를 별도 구현으로 중복 계산하지 않음 |

`650648b0`·`26f783ef`·`69cd6a62`도 조상이다. Studio 계열 지형 `70b060ed`(44/0)는 연결 근거가 없다. Collections v4 후속안과 Semantic & Spatial Interface는 당시 계획으로 분리했다. 위 개정은 확인 시각을 고정한 목록이다. 새로 구현되거나 반영된 기능은 다음 통합 확인에서 갱신한다.

```sh
base=$(git rev-parse main)
git worktree list --porcelain
for rev in 91235e0b 6625676d f3e3d7e7 28c9478e 9b70cf05 d81254a7 fdf8ff24 1db817a0; do
  git merge-base --is-ancestor "$rev" "$base"
  printf '%s %s\n' "$rev" "$?"
done
```

0은 조상, 1은 미반영이다. 커밋을 찾을 수 없거나 이력이 바뀌면 실제 파일과 인수 시험을 대조한다. [데모 착수 조건](integration.ko.md#데모-착수-조건)에 따라 모든 대상의 완료 근거와 반영을 확인하기 전에는 새 레벨을 만들지 않는다. 그 뒤 첫 명령은 `git rev-parse main`이며 [데모 01](demo-prompt.ko.md#데모-01--ultra--통합본-확인)에서 통합본을 재검증한다.

### main 반영 후 확인

2026-12-27 16:13 KST에 로컬 `main`을 다시 확인했다. 모션 통합 `87589135`에 이미 들어간 시간 계측·제출·공동 별칭 등 17개 파일은 유지했다. 그 위에 Execution `2ad38ee1`, 렌더링 `bba575c2`, 두 뷰의 고정 입력 재생 `d275eadc`를 반영했다. 모션은 [04 측정 미완료](../../motion-deformation/performance.ko.md) 상태다.

다른 미커밋 작업을 제외한 사본에서 코어 빌드, 루트·렌더링 타입 검사, 실행 82건, 렌더링 510건, 연결 12건과 독립 검산 8건, 예제·계측 72건, `npm run sample:execution` 11항목이 통과했다. [연결 검사](integration-verification.ko.md#재현)의 8파일 207행은 05와 같았다. 모션의 격자 입력이 요구하는 패키지를 기본 예제 설정에서도 찾도록 보완한 뒤 예제 타입 검사 두 종류와 브라우저 번들 대조를 통과했다. [04 원본의 복원](integration-verification.ko.md#04와-05를-구분하는-방법)도 다시 확인했다. 이 개정에서 실기 성능을 재측정하지 않았다.

`node --import tsx --test tests/docs.test.ts`는 독립 사본에서 링크와 색인 2건이 실패했다. `87589135`의 누락 목록과 일치했다. 절차적 모델링·인터페이스 등의 연결 대상 문서와 월드 호스팅·멀티 월드의 색인을 해당 기능과 함께 반영한 뒤 다시 확인한다. 위 4,099건을 통과한 사본에는 다른 피처의 미커밋 자료도 있었다.

**16:13 KST 당시의 미반영 목록.** 아래 다섯 개정은 `git merge-base --is-ancestor`에서 모두 1을 반환했다. 각 경로도 `git cat-file -e main:<경로>`로 확인했을 때 없었다. API Document v2의 `docs/features/api-document/v2/review.json`도 작업 폴더에만 있었다.

| 확인한 대상 | main에 없는 대표 경로 |
| --- | --- |
| Graphics v1 `0305f213` | `packages/rendering/src/compile/periodic.ts` |
| Interface & Intent `87c1e14c` | `packages/cli/src/interface.ts` |
| 절차적 모델링 `4de11978` | `packages/engine/src/modeling/artifact.ts` |
| 월드 호스팅·시뮬레이션 `3c01b4c5` | `packages/engine/src/hosting/claim.ts` |
| 지속 평가 벤치마크 `d81254a7` | `evals/capability/benchmark.ts` |

### Execution v2와 렌더링 v3 통합 확인

2026-12-27 로컬 `main`의 `6e0304d6`에서 구현과 고정 입력 재생 세 커밋에 이어 측정·교차 검증 기록 `c5222171`까지 네 커밋을 모두 확인했다. `87589135..c5222171`에서 바뀐 145개 파일에 미커밋 변경이 없어 추가 병합 없이 통합을 마쳤다.

Interface & Intent와 월드 호스팅이 합쳐진 뒤 실행 스케줄러가 바뀌었다. 다른 작업의 미커밋 변경을 제외한 사본에서 코어를 빌드하고 [실행 83건, 연결 12건과 독립 검산 8건](integration-verification.ko.md#재현), 렌더링 42건(`frequency-order`, `schedule`, `terrain`), 공동 예제 11항목을 통과했다. 고정 입력 재생 결과 8파일 207행은 05 원본과 바이트 단위로 일치했다. 문서 검사에서는 절차적 모델링과 벤치마크의 링크 대상 누락으로 한 항목이 실패했다.

[이번 작업 범위](../../../records/history.ko.md#execution-v2와-렌더링-v3)에 따라 Graphics v1의 통합은 별도 작업에서 맡는다. 나머지 대상의 완료와 반영도 확인되면 [데모 01](demo-prompt.ko.md)에서 통합본을 검증한다.
