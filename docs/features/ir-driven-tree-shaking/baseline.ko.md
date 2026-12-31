# Everlight IR-driven Tree Shaking · 01 Ultra 기준 측정

2026-12-30 · [분석과 반례](analysis.ko.md) · [CLI](#discovery) · [번들](#bundles) · [설치](#install) · [패키지별 조사](#packages) · [기린](#giraffe) · [회귀 시험](#tests) · [실패와 미검증](#checks)

**같은 판과 같은 소비자를 짝지어 비교한다.** 기획안 검산은 소스 별칭으로 실행했고, 실제 설치 파일은 별도 디렉터리에 만든 소비자에서 측정했다. 아래 수치는 01 당시 결과다. [패키지 조사표](#packages)의 마지막 열에 02 결정을 덧붙였다. [02 실험](design-evidence.ko.md)과 [통합 설계](contract.ko.md)에서 이후의 변경과 판단을 확인할 수 있다. IR 선택 배포본과 04 성능 표본은 아직 없다.

## 1. 기준 판과 복사 범위

| 표기 | 원자료 | 루트 키 | 하위 패키지 중 `.`만 / 하위 경로 포함 / 미지정 |
| --- | --- | ---: | ---: |
| B · 기획 | `383247ca3aa0f8f8b0bddb293757cdd03e591781` | 96 | 29 / 9 / 3 |
| H · 분석 시작 시 HEAD | `3d8fe0cf78ffa7783ea442376898cf6b1710d079` | 96 | 29 / 9 / 3 |
| W · 당시 작업본 | H와 당시 수정·미추적 소스를 합친 격리 사본 | 97 | 30 / 9 / 3 |
| I · 설치 | W에서 생성한 코어·CLI와 하위 패키지를 새 소비자에 설치 | 99 | [설치된 38개 매니페스트의 결과](#install) |

W에는 시작할 때부터 `git status --porcelain` 기준 수정 109행과 미추적 141행이 있었다. 미추적 디렉터리는 한 행으로 센다. `./game-rules`와 `packages/physics-rapier`, Operation·Composition·CLI·편집기 등의 작업이 포함돼 있다. 기린 예제는 B와 같았다. W를 H만으로 재구성할 수 없다. [packages.mjs](probes/packages.mjs)가 루트 구성 파일 5개, 하위 매니페스트, `packages/*/src` 파일의 경로와 내용으로 계산한 **1,920개**의 SHA-256은 `2146f88f78eed72b7972949b0bc9e32e2b6da8e4fcff890ba4d44644d4a3259f`다. 예제·도구 스크립트와 설치된 모듈까지 포함한 체크섬은 아니다. B·H·W의 `package-lock.json`은 모두 `3e705311a056671a110d2d74cfbdc66646c0088c4eb83316f5ca8378caa12bad`였다.

macOS arm64, Node 24.18.0, npm 11.16.0, tsx 4.23.15, TypeScript 7.0.2, esbuild 0.28.2, Zod 4.6.7, zlib 1.3.1-e00f703, Chrome 159.0.8154.113을 썼다. 다음 명령은 의존성이 준비된 저장소 루트의 Bash에서 순서대로 실행한다. 소스 검산은 같은 루트 `node_modules`를 연결한다. 기존 `dist`와 패키지별 설치 디렉터리는 가져오지 않는다. I는 별칭이나 이 링크에 의존하지 않는다.

```sh
root=$PWD
P="$root/docs/features/ir-driven-tree-shaking/probes"
D=$(mktemp -d)
mkdir -p "$D"/{base,head,now,packs,consumer}
git ls-files -co --exclude-standard -z | python3 -c '
import os,sys
paths = sorted(set(sys.stdin.buffer.read().split(b"\0")))
sys.stdout.buffer.write(b"".join(p+b"\0" for p in paths if p and not p.startswith(b".worktrees/") and os.path.lexists(p)))' > "$D/list"
COPYFILE_DISABLE=1 tar --null -T "$D/list" -cf - | tar -C "$D/now" -xf -
git archive 383247ca package.json package-lock.json tsconfig.json packages examples/giraffe-spin | tar -C "$D/base" -xf -
git archive 3d8fe0cf package.json package-lock.json tsconfig.json packages examples/giraffe-spin | tar -C "$D/head" -xf -
for dir in base head now; do
  ln -s "$root/node_modules" "$D/$dir/node_modules"
  (cd "$D/$dir" && shasum -a 256 package-lock.json)
done
(cd "$D/now" && node "$P/packages.mjs" > "$D/packages.json")
```

<a id="discovery"></a>

## 2. 공식 CLI와 색인

먼저 작업 디렉터리의 CLI에서 가이드와 API를 조회했다. 가이드 검색에서 이 기능의 독립적인 사용 계약을 찾지 못해 모듈별 함수 이름과 선언 위치를 확인했다. 이때 사용한 기존 `dist/core/api.json`은 159모듈·3,631함수였다. 다음 수는 모듈 응답의 `value.functions.flatMap(group => Object.keys(group.functions)).length`다. 공개 키 수나 번들에 남는 함수 수와 다르다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'tree shaking' --limit 3
node --import tsx packages/cli/src/main.ts get api
for m in everlight-engine/{operation,composition,gameplay,live,progressive} \
         @everlight/{trajectory,trajectory/predict,locomotion}; do
  node --import tsx packages/cli/src/main.ts get api --module "$m" --json
done
node --import tsx packages/cli/src/main.ts describe api '@everlight/trajectory/predict#predict' --json
node --import tsx packages/cli/src/main.ts find example --api '@everlight/trajectory/predict#predict' --json
```

| 모듈 | 이름 | 대조한 원자료 |
| --- | ---: | --- |
| `everlight-engine/operation` | 218 | [compile](../../../packages/engine/src/operation/plan.ts#L130) |
| `everlight-engine/composition` | 279 | [compileGame](../../../packages/engine/src/composition/simulation.ts#L274) |
| `everlight-engine/gameplay` | 37 | [AbilityRuntime.create](../../../packages/engine/src/gameplay/abilities/runtime.ts#L817) |
| `everlight-engine/live` | 21 | [bindLiveGame](../../../packages/engine/src/live/game.ts#L134) |
| `everlight-engine/progressive` | 6 | [모델 정의를 나중에 공급하는 시험](../../../tests/progressive-model.test.ts#L386) |
| `@everlight/trajectory` | 17 | [trajectory.predict](../../../packages/trajectory/src/index.ts) |
| `@everlight/trajectory/predict` | 1 | [predict](../../../packages/trajectory/src/predict.ts#L6) |
| `@everlight/locomotion` | 18 | [gait.stance](../../../packages/locomotion/src/index.ts#L29) |

설치한 CLI도 `@everlight/trajectory/predict#predict`와 별칭 `@everlight/trajectory#trajectory.predict`를 같은 함수로 설명했다. 프로젝트 예제 색인은 `proving-ground/facility` 한 건을 돌려줬다. [기린의 직접 참조](../../../examples/giraffe-spin/athletics.js#L1)는 실제 번들에서 확인했다. 색인 생성 시점에 따른 차이는 [기존 실패](#checks)에 기록했다.

<a id="bundles"></a>

## 3. 한 소비자가 남기는 파일

[기획 검산 두 블록](development.ko.md#probe)을 B·H·W에서 각각 실행했다. 세 판 모두 사인과 벡터의 식, 벡터 `ports=[]`, 상태 51개·전이 459개·거부 288개를 재현했다. [bundles.mjs](probes/bundles.mjs)는 같은 여섯 진입점을 유지하고 입력·기여 파일과 추가 대조군을 기록한다.

```sh
sed -n '/^node .*--input-type=module <</,/^JS$/p' "$P/../development.ko.md" > "$D/original.sh"
for dir in base head now; do (cd "$D/$dir" && bash "$D/original.sh"); done
node "$P/bundles.mjs" "$D/base" --historical
node "$P/bundles.mjs" "$D/head" --historical
node "$P/bundles.mjs" "$D/now" --browser --details > "$D/source-bundles.log"
```

esbuild 브라우저 ES2021 IIFE, `bundle/minify/treeShaking/metafile` 활성화, 외부화·소스맵 없이 출력했다. 소스판은 `examples/giraffe-spin`에서 루트 tsconfig를 적용하고, I는 소비자 루트에서 설치 파일을 해석한다. 각 칸은 **JS B / 전체 JS의 gzip 9 B · 입력 파일 수 → 기여 파일 수**다. 파일 수에서 `<stdin>`을 빼고 `bytesInOutput > 0`만 기여로 센다. 총 바이트에는 전역 진입 코드와 래퍼가 포함된다. 단일 파일 실험의 출력 import는 모두 0이다.

| 소비자와 남긴 호출 | B와 H 각각 | W | I |
| --- | ---: | ---: | ---: |
| root · `trajectory.predict` | 469,097 / 99,053 · 103→101 | 469,097 / 99,053 · 103→101 | 469,084 / 99,045 · 103→101 |
| subpath · `/predict` | 526 / 285 · 2→2 | 526 / 285 · 2→2 | 513 / 276 · 2→2 |
| gait · `gait.stance` | 1,133,323 / 265,567 · 140→129 | 1,133,323 / 265,567 · 140→129 | 1,133,372 / 265,642 · 138→128 |
| operation · 임의 문서 컴파일 | 875,587 / 212,129 · 186→175 | 878,962 / 213,393 · 189→178 | 878,992 / 213,465 · 187→177 |
| wave · `2 × sin(t)` 컴파일과 실행 | 876,927 / 212,681 · 186→176 | 880,302 / 213,942 · 189→179 | 880,334 / 214,030 · 187→178 |
| game · `compileGame(doc).create()` | 763,672 / 195,779 · 208→189 | 769,359 / 197,457 · 212→192 | 769,624 / 197,464 · 212→192 |
| time · `time.loop` | — | 870,148 / 204,658 · 130→120 | 870,181 / 204,643 · 130→120 |
| contact · `contact.lock` | — | 727,284 / 158,040 · 110→107 | 727,289 / 158,217 · 108→106 |
| clip · `clip.marker` | — | 1,217,364 / 295,220 · 195→172 | 1,217,430 / 295,407 · 193→171 |
| inspect · `inspect.dependencies` | — | 1,159,723 / 304,291 · 411→293 | 1,159,978 / 304,396 · 409→292 |
| policy · `policy.project` | — | 926,523 / 227,999 · 392→269 | 926,580 / 228,148 · 390→268 |
| vector · `length(vec2(t,4))` | — | 879,623 / 213,697 · 189→179 | 879,655 / 213,793 · 187→178 |
| canvas · 모듈 전체, **API 불일치** | — | 1,291,228 / 351,093 · 341→324 | 13,721 / 5,217 · 5→3 |
| 내부 `chrono/sampling.ts`의 `loop` | — | 470,964 / 99,633 · 101→99 | — |
| deformation 루트 `morph.target` | — | 1,059,957 / 275,128 · 550→348 | — |
| 내부 `morph.ts`의 `morph.target` | — | 1,050,107 / 271,429 · 547→345 | — |

`--browser`로 W와 I의 출력 코드를 각각 새 페이지에 넣었다. 시작 좌표 0, 초기 속도 y=4, 중력 y=−9.80665, 1초의 두 예측은 y=−0.903325였다. 접지는 주파수 1, 위상 0, 지지 비율 0.5에서 시각 0·0.5·1 순서로 `[foot], [], [foot]`다. 임의 곱셈 문서 컴파일 성공, 사인 π/2에서 2, 벡터 t=3에서 5를 대조했다. game은 시작 함수 존재, canvas는 공개 이름, 나머지는 페이지 로드 오류만 검사했다. 아래 T03은 중력을 −6으로 고정한 별도 호출이다.

추가로 네 소비자의 결과를 두 판의 Chrome에서 확인했다. `contact.lock`은 항등변환 발판에서 `[3,4,0]`을 그대로 저장했다. `clip.marker('lift', 0.5)`는 같은 이름과 시각을 돌려줬다. `inspect.dependencies`는 `start, unused, end` 중 마지막 노드가 첫 노드를 참조하면 `start, end`만 남겼다. `policy.project`는 입력 2와 범위 [0, 1]에서 제어값 1과 초과분 1을 반환했다.

### 최종 출력에 기여한 파일 표본

`--details`가 기록한 각 metafile의 `outputs[파일].inputs[경로].bytesInOutput`에서 읽었다. 아래는 같은 소비자 안의 일부 파일이다. 다른 소비자와 공유할 수 있고, 한 파일을 분리하면 인라이닝과 압축도 바뀌므로 수치를 더해 예상 절감량을 만들 수 없다.

| 소비자 | 파일 또는 연결 | W 기여 B | I 기여 B |
| --- | --- | ---: | ---: |
| subpath | trajectory의 vector / predict | 320 / 129 | 320 / 129 |
| root | trajectory의 index / curves의 index | 3,248 / 8,028 | 3,248 / 8,028 |
| gait | locomotion → contact / trajectory 루트 | 2,080 → 1,749 / 3,248 | 2,080 → 1,749 / 3,248 |
| gait | chrono의 sampling / curves / go의 zoneinfo.json | 5,584 / 8,047 / 322,582 | 5,584 / 8,047 / 322,582 |
| contact | trajectory 루트 | 3,248 | 3,248 |
| clip | motion의 transition / chrono의 zoneinfo.json | 4,696 / 322,582 | 4,696 / 322,582 |
| inspect | motion-runtime 루트 | 2,387 | 2,387 |
| policy | motion-policy의 world | 3,514 | 3,522 |
| wave | operation의 plan / kernels / vector | 3,809 / 66 / 1,711 | 3,809 / 66 / 1,711 |
| wave | composition의 record-plan / algebra | 11,758 / 7,660 | 11,758 / 7,660 |
| wave | curve-kernel / modifier-mesh | 5,237 / 4,928 | 5,237 / 4,914 |
| wave | surface-kernel / geometry-mesh | 6,128 / 1,473 | 6,132 / 1,473 |
| wave | three.module.js와 three.core.js → 코어의 spatial/math.js | 162,911 + 87,531 | 250,361 |

H에서 W로 바뀐 wave에는 `metrics/expression-data.ts` 345 B, `composition/operation-calls.ts` 2,419 B, `composition/record-gates.ts` 27 B가 새로 기여했다. 기존 파일도 달라져 이 셋만으로 총 차이를 설명할 수 없다. [기본 질의 포트](../../../packages/engine/src/operation/kernels.ts)와 표준 수치 호출의 수는 아래처럼 대조했다. 외부 사용자 포트를 넣지 않은 W에서 각각 125, 25다.

```sh
(cd "$D/now" && node --import tsx --input-type=module <<'JS'
import { kernels } from './packages/engine/src/operation/kernels.ts'
import * as composition from 'everlight-engine/composition'
console.log(Object.keys(kernels).length, composition.standardAlgebra.operations.length)
JS
)
```

<a id="controls"></a>

### 초기화와 동적 로드를 놓치는 경우

[bundles.mjs의 마지막 두 실험](probes/bundles.mjs)은 W에서만 실행한다.

- **초기화 누락**　`evaluate.ts`가 `./operators`를 읽는 한 간선에만 메모리에서 `sideEffects: false`를 적용했다. 필드 상수 2를 원점에서 평가하면 원본 2 → 누락 시 `validation / render.unknownOperator / operators.constant` → 복원 2다. 등록 모듈 기여는 7,154 → 0 → 7,154 B였다. 누락된 번들도 빌드에는 성공했다.
- **지연 로드**　`physics.load`를 공개한 단일 ESM은 2,512,894 / 848,973 B다. 분할 시 초기 462,496 / 96,753 B, 공용 249 / 194 B, 동적 2,049,230 / 750,943 B였다. 정적·동적 간선을 따라 공유 파일을 한 번만 세면 2,511,975 / 847,890 B다. gzip은 각 파일을 따로 압축해 더했다. 동적 파일을 제거량으로 계산할 수 없다. WASM 초기화·시뮬레이션은 실행하지 않았다.

<a id="install"></a>

## 4. 배포 파일과 별칭 없는 소비자

코어와 CLI는 각 배포 스크립트의 tgz를 썼다. 나머지는 W에서 패키지별로 출력한 뒤 `npm pack --ignore-scripts`로 실제 파일을 조사했다. 로컬 전용 패키지도 조사에 포함했다. 이 검사는 공개 레지스트리 배포 가능성을 판정하지 않는다. 패키징과 설치에는 로컬 npm 캐시가 필요하다. 아래의 예상 실패도 [진단 내역](#checks)과 대조한다.

```sh
(
  cd "$D/now"
  npm run package:core
  npm run build:motion
  npm run check:public-api                 # 첫 검사에서 종료 1
  for p in cinematic-production physics-rapier game-ui foundation; do
    node_modules/.bin/tsc -p "packages/$p/tsconfig.build.json"
  done
  node_modules/.bin/tsc -p packages/editor/tsconfig.panels.json
  node_modules/.bin/tsc -p packages/terrain-deformation
  npm --prefix packages/cli run build
  npm --prefix packages/compose run build  # 종료 2
  npm run check:public-api                 # 다시 종료 1
  npm run build:functions
  pack=(npm pack --ignore-scripts --offline --json --pack-destination "$D/packs")
  motion=$(node -p "require('./tsconfig.motion.json').include.map(x=>'./'+x.split('/').slice(0,2).join('/')).join(' ')")
  "${pack[@]}" $motion > "$D/motion.json"
  "${pack[@]}" ./packages/{compose,cinematic-production,physics-rapier,game-ui,foundation,editor,terrain-deformation,procedural-world,rendering,scene} > "$D/extra.json"
  "${pack[@]}" ./packages/{capability,reference} > "$D/tools.json"
  "${pack[@]}" ./packages/hosting-grpc     # version 없음
)
(
  cd "$D/consumer"
  echo '{"name":"ir-consumer","version":"0.0.0","private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund \
    ../now/artifacts/*.tgz ../now/artifacts/cli/*.tgz \
    $(find ../packs -name '*.tgz' ! -name 'everlight-compose-*' ! -name 'everlight-editor-*' \
      ! -name 'everlight-capability-*' ! -name 'everlight-reference-*') \
    zod@4.6.7 react@19.3.1 @types/node@26.6.12 @types/react@19.3.3
  cp "$P/consumer.mts" .
  node consumer.mts --list > imports.mts 2> messages
  grep -v '@everlight/cinematic-production' imports.mts > no-film.mts
  wc -l imports.mts no-film.mts
  for f in consumer.mts imports.mts no-film.mts; do
    ../now/node_modules/.bin/tsc --ignoreConfig --strict --skipLibCheck false --types node \
      --target es2023 --module NodeNext --moduleResolution NodeNext --noEmit "$f"
    echo "$f exit $?"
  done
  node node_modules/@everlight/cli/dist/everlight.mjs describe api '@everlight/trajectory/predict#predict' --json
)
node "$P/bundles.mjs" "$D/consumer" --installed --browser --details > "$D/installed-bundles.log"
```

- [consumer.mts](probes/consumer.mts)는 두 예측의 함수 동일성과 타입 대입, `p=(0,0,0), v=(0,4,0), t=1, g=(0,−6,0)`의 결과 `[0,1,0]`, 음수 시간 `trajectory.horizon`을 검사했다. 위상 1은 `gait.limb`, NaN 시각은 `gait.phase`로 거부됐다. 공개 함수 존재와 사인 실행도 확인했다. `@everlight/trajectory/dist/predict.js`, `@everlight/locomotion/gait`, `everlight-engine/dist/core/operation/kernels.js`는 모두 `ERR_PACKAGE_PATH_NOT_EXPORTED`였다.
- **38개 패키지의 코드 경로 162개**에서 매니페스트가 가리키는 파일이 있었다. Node ESM에서 **142개가 로드**됐다. 나머지 중 19개는 procedural-world 5개, rendering 13개, scene 1개의 TS 직접 노출로 `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`이다. `everlight-engine/worlds/web-worker`는 Node 주 스레드에 `self`가 없어 실패했다. 워커 타깃 자체의 실패 여부는 확인하지 않았다.
- 타입 검사의 종료 코드는 각각 **0 / 1 / 0**이었다. `imports.mts`는 로드에 성공한 142개 전체, `no-film.mts`는 이 중 cinematic-production 두 경로만 뺀 140개다. 빈 디렉터리에서 한 번에 재설치해 같은 결과와 번들 바이트를 확인했다. 여러 peer가 같이 설치됐으므로 패키지별 최소 설치의 증거는 별도로 봐야 한다.

<a id="packages"></a>

## 5. 루트와 하위 패키지 42개의 공개 단위

[조사 코드](probes/packages.mjs)의 JSON에는 각 키의 실제 조건, 별칭 비교, 초기화 검토 위치, 직접·간접·외부 참조, 역참조, 크기 또는 빌드 진단이 있다. 의존성 조사에서는 저장소 공개 이름을 원본에 연결하고 외부 라이브러리를 제외했다. 크기 측정에서는 외부화하지 않았다. 아래 **설치** 칸은 Node에서 로드된 코드 경로 수 / 설치한 코드 경로 수다. `pack`만 표기한 행은 압축 파일까지 보았고 I에는 넣지 않았다.

루트와 하위 42개 매니페스트의 172개 공개 키에서 JSON 4개와 CSS 1개를 제외한 **167개 코드 경로**를 원본에 대조했다. [tsconfig의 paths](../../../tsconfig.json)에서 같은 파일을 가리키는 고정 키가 115개, 패턴이 10개다. 41개는 대응 별칭이 없고 1개는 다른 파일을 가리킨다. 별칭이 없어도 설치본이나 자체 패키지 참조로 해석될 수 있다.

기본 비교 대상은 브라우저 ESM의 CPU 계산이다. Node, 워커, DOM, React, 그래픽 장치와 빌드 도구처럼 별도 환경이 필요한 경우는 사용처나 경로에 표시했다. 표의 크기는 모두 변경 전이다. 01에서는 새 배포 경로를 만들지 않아 변경 후 수치가 없다. 이미 같은 구현에 두 경로가 있는 궤적은 [소비자 비교](#bundles)에서 따로 측정했다.

- 루트 외 이름은 `@everlight/`를 생략했다. 링크는 각 매니페스트다. `D`는 `types`와 `import`가 각각 .d.ts와 .js, `M`은 .d.ts와 .mjs를 가리킨다. `S`는 TS·TSX 소스 직결, `J`는 JS 직결이며 둘 다 별도 types 조건은 없다. `.`은 루트, 나머지 단어는 하위 경로다. 분수는 코드 경로 중 소스 별칭 일치 수다. Node·Web·GPU는 공개 경로로 구분하며 `require` 조건은 없다.
- peer의 E는 `everlight-engine@^0.2.0`, 동료 패키지는 `^0.1.0`, zod는 `^4.6.7`, react는 `^19.0.0`이다. 물음표는 선택 peer다. 직접·추가 전이는 해당 패키지의 **모든 공개 코드 진입점이 읽는 저장소 패키지**를 esbuild 입력 그래프에서 구한 합집합이다. E는 `packages/engine`, 기타는 `packages/` 밖의 소스다. 화살표 오른쪽에는 직접 연결에 없던 패키지만 적었다. 타입 전용 간선과 외부 npm 모듈은 이 칸에서 제외했다. 실제 기여 바이트와는 별개다.
- 초기화 칸의 false는 매니페스트의 `sideEffects: false`(32개)다. 나머지는 미지정이다. ‘기본’은 해당 패키지의 공개 경로가 읽는 자체 TS·TSX에서 함수 본문 밖 호출·생성·속성 읽기·단독 import가 발견되지 않은 경우다. 참조한 다른 모듈의 초기화까지 순수하다고 보장하지 않는다.
- 크기는 소스에서 **해당 진입점의 전체 값을 ESM으로 내보낸** 독립 브라우저 번들이다. 루트가 없는 editor는 panels, game-ui는 portable을 썼다. esbuild, ES2021, minify·treeShaking, gzip 9, 외부화 없이 각자 측정했다. 특정 함수 하나를 IIFE로 노출한 검산과 입력이 다르다. 배포 계약 변경 전의 참고치이며 합산하거나 이후 절감량으로 쓰지 않는다. 01 판단은 02에서 비교할 후보를 가려낸 결과다.

**2026-12-31 · 02 결정은 마지막 열에 적었다.** 앞 열은 01의 W·I 측정 당시 값이다. 판 사이에 늘어난 경로, 설치 대조와 새 실험은 [02 근거](design-evidence.ko.md)에, 신규 단위별 함수·타입·금지 의존성은 [통합 설계](contract.ko.md#exports)에 있다. `.` 유지는 기존 루트와 하위 경로를 보존하는 결정이다.

| 패키지 | 경로·조건, 별칭 일치 | peer | 직접 → 추가 전이 | 초기화·참조 | JS / gzip B | 설치 | 01 판단과 사용처 | 02 채택 단위와 근거 |
| --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| [everlight-engine](../../../package.json) | 93 D + JSON 4 · 66/93 | – | – | 루트 전달 객체·스키마·커널, simulation은 최상위 await | 2,460,989 / 754,342 | 92/93 · 워커 | 분리 검토 · 고정 식은 등록소와 수치 검증까지 추적, 임의 문서 경로 유지 | 기존 유지 + `/time/interval`과 `/bundle` 계열 신설. 시간·빌드·선택 실행·등록을 분리한다. |
| [articulation](../../../packages/articulation/package.json) | D . · 1/1 | E | E | false · 기본 | 721,745 / 155,824 | 1/1 | 유지 · joint와 skeleton이 공간 변환 규약을 공유 | `.` 유지. 관절과 골격의 변환 규약이 같다. |
| [capability](../../../packages/capability/package.json) | 없음 | – | – | 색인 검증 스키마 | – | pack · 경로 없음 | 대상 외 · 공개 경로를 찾는 빌드 도구 | 배포 대상 외. 기존 색인에 새 공개 모듈을 싣는다. |
| [cinematic-production](../../../packages/cinematic-production/package.json) | D . node · 2/2 | E | E | false · node에서 PNG 서명 Buffer | 483,824 / 104,093 | 2/2 · 타입 오류 | 유지 · 편집과 Node 파일·코덱 경계 | `.`와 `/node` 유지. 코덱·파일 I/O 경계가 있고 설치 타입 실패는 별도다. |
| [cli](../../../packages/cli/package.json) | M . node capture audio workspace cli · 0/6 | cinematic-production? | E, capability, 기타 | 명령 스키마, 엔진 소스 상대 참조 | 3,229,408 / 963,433 | 6/6 | 대상 외 · 별도 배포와 공유 청크 검사 재사용 | 브라우저 배포 대상 외. 기존 명령 체계에서 보고서를 읽는다. |
| [cloth](../../../packages/cloth/package.json) | D . · 1/1 | E, dynamics | E, dynamics | false · 기본 | 803,469 / 184,372 | 1/1 | 유지 · 천과 연체의 공통 입자·투영 계산 | `.` 유지. 입자 투영과 동역학 제약이 함께 필요하다. |
| [compose](../../../packages/compose/package.json) | D . · 0/1 | E, zod | E | false · Zod 부품 스키마 | 1,045,917 / 286,928 | pack · 빌드 실패 | 유지 · 조립용 선언과 gameplay 세션, 상태 수명 주의 | `.` 유지. 선언 검증과 세션 결합부터 보호한다. 기존 빌드 오류를 추적한다. |
| [contact](../../../packages/contact/package.json) | D . · 1/1 | E, trajectory | E, trajectory | false · trajectory.predict 읽기 | 729,352 / 158,808 | 1/1 | 분리 검토 · 발판 잠금도 궤적 루트와 공간 수학을 경유 | `.` 유지. lock만 떼어도 공간 변환과 Three.js가 남았다. |
| [deformation](../../../packages/deformation/package.json) | D . · 1/1 | E, zod | E | false · field·bridge·sites 스키마 | 1,059,925 / 275,101 | 1/1 | 유지 · morph 단독 원본도 큰 의존성 공유 | `.` 유지. morph 원본까지 좁혀도 공유 비용이 크다. |
| [dynamics](../../../packages/dynamics/package.json) | D . · 1/1 | E | E | false · 기본 | 474,661 / 101,202 | 1/1 | 유지 · 거리 제약·충돌·메시 투영이 같은 입자 계약 사용 | `.` 유지. 제약과 충돌이 동일한 입자계를 다룬다. |
| [editor](../../../packages/editor/package.json) | panels D, cinematic project session S, project.css · 0/4 | E, zod | E, cinematic-production, cli, foundation, game-ui, rendering, 기타 → 16개 | 검증 스키마와 CSS import | 1,283,161 / 347,676 | pack · panels만 포함 | 대상 외 · 편집기 전용 자산, files에 authoring/dist만 지정 | 배포 대상 외. 기존 패널과 저작 프로젝트의 설치 방식이 다르다. |
| [face](../../../packages/face/package.json) | D . · 1/1 | E, articulation, deformation, pose | E, deformation, pose → articulation | false · 기본 | 1,009,798 / 256,911 | 1/1 | 유지 · 표정이 포즈와 변형 양쪽을 사용 | `.` 유지. 표정의 포즈·변형 연결을 보존한다. |
| [foundation](../../../packages/foundation/package.json) | . tools D+default, examples J · 3/3 | E, zod | E | 위젯과 수식, 두 하위 경로가 루트 참조 | 1,272,549 / 344,207 | 3/3 | 유지 · 비교 도구와 예제가 공통 components를 사용 | `.`·tools·examples 유지. 도구와 실행 경계가 이미 있다. |
| [game-ui](../../../packages/game-ui/package.json) | J dom react-dom canvas gpu preview portable virtual · 6/7 | E, react? | E | React 요소·GPU 버퍼 상수 | 3,448 / 1,720 | 7/7 | 유지 · 장치별 경계, canvas 별칭 불일치 확인 | 기존 8경로 유지. canvas 해석 일치와 호스트별 계약을 검사한다. |
| [hosting-grpc](../../../packages/hosting-grpc/package.json) | 없음 | – | – | server.mjs가 proto 동기 로드 | – | pack 실패 | 대상 외 · Node 학습 서비스 | 대상 외. Node 서비스의 proto 초기화는 브라우저 배포와 분리돼 있다. |
| [kinematics](../../../packages/kinematics/package.json) | D . · 1/1 | E, articulation, pose | E, articulation, pose | false · pose.reachWithReport 읽기 | 815,635 / 186,965 | 1/1 | 유지 · 관절과 포즈의 제약 풀이 | `.` 유지. 관절·포즈 제약을 함께 푼다. |
| [locomotion](../../../packages/locomotion/package.json) | D . · 1/1 | E, contact, trajectory | E, contact, trajectory | false · steer·land의 속성 읽기 | 1,133,295 / 265,561 | 1/1 | 분리 검토 · 지지 판정에 접촉·궤적·시간대 자료 잔류 | `/gait` 신설. 위상과 지지 판정에서 접촉·궤적을 분리한다. |
| [motion](../../../packages/motion/package.json) | D . · 1/1 | E, articulation, pose, trajectory | E, pose, trajectory → articulation | false · createPlayback과 속성 읽기 | 1,217,350 / 295,223 | 1/1 | 분리 검토 · 클립만 쓰는 경로와 재생 초기화 비교 필요 | `/markers` 신설. 양방향 구간 조회에 전체 재생기가 필요 없다. |
| [motion-authoring](../../../packages/motion-authoring/package.json) | D . · 1/1 | E, motion | E, motion → articulation, pose, trajectory | false · 기본 | 1,222,202 / 296,796 | 1/1 | 유지 · 키프레임 편집이 원본 클립과 곡선을 사용 | `.` 유지. 클립과 곡선이 모두 필요한 편집 기능이다. |
| [motion-capture](../../../packages/motion-capture/package.json) | D . · 1/1 | E | E | false · 기본 | 717,189 / 154,130 | 1/1 | 유지 · 캡처값 변환에 spatial 사용 | `.` 유지. 공간 변환을 실제로 사용한다. |
| [motion-exchange](../../../packages/motion-exchange/package.json) | D . · 1/1 | E, deformation, skinning | E, deformation, skinning | false · 기본 | 1,077,987 / 281,403 | 1/1 | 유지 · 스키닝·변형 교환, 별도 장치 어댑터 없음 | `.` 유지. 교환 자료의 스키닝·변형 검증이 묶인다. |
| [motion-inspect](../../../packages/motion-inspect/package.json) | D . · 1/1 | E, motion-runtime | E, motion-runtime | false · 기본 | 1,159,675 / 304,285 | 1/1 | 분리 검토 · 정적 dependencies·provenance와 런타임 검사 구별 | `/trace` 신설. 의존성과 출처는 저장한 계획만 읽는다. |
| [motion-interaction](../../../packages/motion-interaction/package.json) | D . · 1/1 | E | – | false · 기본 | 975 / 480 | 1/1 | 유지 · 예약과 확정, 자체 JS 한 파일 | `.` 유지. 예약과 확정은 같은 계약이며 외부 JS가 없다. |
| [motion-policy](../../../packages/motion-policy/package.json) | D . · 1/1 | E | E | false · worldAdapter(kernels) | 926,476 / 227,969 | 1/1 | 분리 검토 · 수치 추론과 Execution 연결 분리 가능성 | `/numeric` 신설. 수치 계산을 월드 설치 경로에서 분리한다. |
| [motion-runtime](../../../packages/motion-runtime/package.json) | D . · 1/1 | E | E | false · 기본 | 1,176,188 / 310,777 | 1/1 | 유지 · 세션 열기와 실행 계획의 상태 계약 유지 | `.` 유지. 열기·실행·복원이 같은 세션 수명을 다룬다. |
| [motion-search](../../../packages/motion-search/package.json) | D . · 1/1 | E | E | false · 검증용 WeakSet | 718,726 / 154,648 | 1/1 | 유지 · 특징 추출과 버전별 검색 검증 | `.` 유지. 특징과 색인 버전 검사가 함께 필요하다. |
| [motion-synthesis](../../../packages/motion-synthesis/package.json) | D . · 1/1 | E | – | false · 기본 | 2,431 / 1,109 | 1/1 | 유지 · 전이·보간·중재, 자체 JS 한 파일 | `.` 유지. 독립 JS에서 전이와 보간을 처리한다. |
| [physical-control](../../../packages/physical-control/package.json) | D . · 1/1 | E, dynamics | E, dynamics | false · 기본 | 737,205 / 161,784 | 1/1 | 유지 · 동역학을 쓰는 구동과 회복 계산 | `.` 유지. 제어와 회복 모두 동역학에 의존한다. |
| `physics-rapier` (W) | D . · 1/1 | E | E | false · 용량표 동결, load에서 동적 import·init | 2,512,894 / 848,974 | 1/1 | 유지 · 선택 물리 장치, 지연 로드도 도달 가능 | `.` 유지. 선택 장치의 지연 import도 배포 의존성이다. |
| [pose](../../../packages/pose/package.json) | D . · 1/1 | E, articulation | E, articulation | false · 기본 | 789,672 / 178,142 | 1/1 | 유지 · 골격과 포즈 계산이 animation·solver 공유 | `.` 유지. 골격과 포즈가 풀이기를 공유한다. |
| [procedural-motion](../../../packages/procedural-motion/package.json) | D . · 1/1 | E, articulation, pose | E, pose → articulation | false · 기본 | 818,489 / 188,083 | 1/1 | 유지 · 신호·곡선과 포즈 결합 | `.` 유지. 신호와 포즈를 함께 계산한다. |
| [procedural-world](../../../packages/procedural-world/package.json) | S . authoring terrain runtime host · 5/5 | – | E, rendering | 스키마·WeakMap, 루트가 authoring 재공개 | 1,498,347 / 423,902 | 0/5 | 유지 · 저작과 실행·장치 호스트 경계 | 기존 저작·지형·실행 경로 유지. 호스트별 구분이 있다. |
| [reference](../../../packages/reference/package.json) | 없음 | – | – | 공개 진입점 없음 | – | pack · 경로 없음 | 대상 외 · 참조 렌더링 코드 | 대상 외. 공개 배포 경로가 없는 참조용 렌더링이다. |
| [rendering](../../../packages/rendering/package.json) | S 13개 · 13/13 | – | E | 연산 등록과 feature 생성, 엔진 상대 참조 | 1,227,911 / 333,453 | 0/13 | 유지 · GPU별 경계와 offline/node 구별, 등록 부수 효과 필수 | 기존 15경로 유지. 표현과 조명, 백엔드와 등록 순서를 보존한다. |
| [retarget](../../../packages/retarget/package.json) | D . · 1/1 | E, articulation, kinematics, pose | E, articulation, kinematics, pose | false · 기본 | 819,200 / 188,139 | 1/1 | 유지 · 골격 매핑과 접촉 제약 검증 | `.` 유지. 골격 매핑과 접촉 제약이 함께 필요하다. |
| [rigging](../../../packages/rigging/package.json) | D . · 1/1 | E, articulation, kinematics, pose | E, articulation, kinematics, pose | false · transform.compose 읽기 | 829,851 / 192,131 | 1/1 | 유지 · 제어와 제약에 같은 골격·포즈 사용 | `.` 유지. 제어와 제약이 골격·포즈를 공유한다. |
| [scene](../../../packages/scene/package.json) | S . · 0/1 | – | E | 기본, 엔진 내부 상대 참조 | 1,276,282 / 326,401 | 0/1 | 유지 · 별도 WebGL·Three.js 장면 어댑터 | `.` 유지. 별도 WebGL 호스트로서 엔진 내부 참조가 남는다. |
| [secondary](../../../packages/secondary/package.json) | D . · 1/1 | E, dynamics | dynamics → E | false · dynamics.impulse 등 읽기 | 475,609 / 101,497 | 1/1 | 유지 · 입자 사슬, E는 직접 타입과 간접 실행에 필요 | `.` 유지. 동역학의 실제 전이 의존성이 있다. |
| [skinning](../../../packages/skinning/package.json) | D . · 1/1 | E | E | false · 기본 | 752,454 / 166,201 | 1/1 | 유지 · 가중치와 공간 변환 사용 | `.` 유지. 가중치와 공간 계산이 함께 필요하다. |
| [strands](../../../packages/strands/package.json) | D . · 1/1 | E | E | false · 기본 | 728,557 / 158,360 | 1/1 | 유지 · geometry 기반 가닥 계산 | `.` 유지. 가닥 생성의 기하 구현이 필수다. |
| [terrain-deformation](../../../packages/terrain-deformation/package.json) | D . webgpu · 0/2 | – | – | false · 재료표 동결 | 7,827 / 3,497 | 2/2 | 유지 · CPU 필드와 GPU 업로드 경계 | `.`·webgpu 유지. 필드 계산과 업로드가 이미 분리돼 있다. |
| [tissue](../../../packages/tissue/package.json) | D . · 1/1 | E, deformation, dynamics | E, deformation, dynamics | false · 기본 | 990,484 / 250,702 | 1/1 | 유지 · 탄성·힘·표면 변형 연계 | `.` 유지. 탄성과 변형 적용에 같은 동역학이 필요하다. |
| [trajectory](../../../packages/trajectory/package.json) | D . predict · 2/2 | E | E | false · 기본 | 469,047 / 99,017 | 2/2 | 유지 · predict는 vector만 사용, E는 해당 경로에서 타입 전용 | `.`·`/predict` 유지. 동일 예측 함수와 기여 파일 두 개를 대조한다. |

- 루트의 실행 경로 93개 중 별칭은 64개가 고정이고 UI 2개가 패턴이다. 나머지 27개에는 `/simulation`, `/hosting/server`, `/persistence/sqlite` 등이 있다. [패키징 단계](../../../scripts/core-entries.mjs)가 월드 자료 패턴 2개를 추가한다. [공개 API 수집기](../../../packages/capability/src/workspace.ts)는 TS·TSX 및 선언 파일로 연결된 경로를 수집한다. JS 직결 경로의 색인 부재로 미사용을 판단할 수 없다.
- rendering의 13개는 루트와 features, execution, material, geometry-build, host, offline, tracing, offline/node, integration, device, webgpu, webgl2다. 별도 브라우저 ESM 검사에서 cinematic-production/node, cli/node, rendering/offline/node는 Node 내장 모듈을 요구했다. editor/cinematic과 editor/session은 CSS 출력·자산 로더 설정이 필요한 경로다. editor의 추가 전이는 articulation, cloth, contact, deformation, dynamics, kinematics, locomotion, pose, retarget, rigging, scene, secondary, skinning, strands, tissue, trajectory다.
- 일반 의존성은 [배포용 코어](../../../scripts/core-package.mjs)의 @noble/hashes, zod, temporal-polyfill, jsonc-parser, yaml과 CLI의 엔진·yaml·zod, editor의 로컬 cinematic-production, hosting-grpc의 @grpc/grpc-js·@grpc/proto-loader, physics-rapier의 @dimforge/rapier3d-compat 0.12.0이다. 루트 개발본은 three와 React 등도 포함한다. scene의 three, rendering의 zod·meshoptimizer, procedural-world의 zod 등은 해당 패키지 매니페스트에 독립 설치 의존성으로 적혀 있지 않다.
- [game-ui/canvas](../../../packages/game-ui/package.json)는 [빌드 입력](../../../packages/game-ui/tsconfig.build.json)의 [canvas-v3.ts](../../../packages/game-ui/src/canvas-v3.ts)에서 `paintCanvas`와 `mountCanvas`를 내보낸다. 루트 별칭으로 `export * from '@everlight/game-ui/canvas'`를 번들하면 [canvas.ts](../../../packages/game-ui/src/canvas.ts)의 `overlay`만 나왔다. 동일한 경로 문자열로도 동작이 다를 수 있다.
- 같은 패키지의 하위 경로에서 루트 소스까지 연결된 경우는 [foundation/tools](../../../packages/foundation/src/tools.ts)와 [foundation/examples](../../../packages/foundation/src/examples.ts)였다. 두 파일이 `components`를 직접 가져온다. 위와 같은 ESM 설정에서 해당 경로를 각각 `export *`로 노출하면 루트 index.ts의 출력 기여량은 3,406 B와 3,474 B다. 반대로 procedural-world는 루트가 authoring을 다시 내보낸다. 두 공개 단위의 전체 ESM이 각각 1,498,347 B다. `/predict`처럼 루트에 의존하지 않는 경로와 구분한다.

<a id="giraffe"></a>

## 6. 기린 대회전의 네 가지 독립 검산

[기린 검산](probes/giraffe.mjs)은 Git 저장소에서 부모 판과 B의 HTML을 읽고 W의 기본 HTML과 대조한다. 동작을 바꾸는 실험은 W 아래의 임시 예제 사본에서만 한다. `build.mjs`의 기존 metafile을 출력하고 원래의 빌드 설정과 엔진을 쓴다. 기본판 시험과 브라우저 검사는 별도로 실행한다.

```sh
(
  cd "$D/now"
  node --import tsx --input-type=module - "$root" < "$P/giraffe.mjs"
  node --import tsx examples/giraffe-spin/build.mjs
  node --import tsx --test examples/giraffe-spin/*.test.mjs
  node examples/giraffe-spin/verify.mjs
  shasum -a 256 examples/giraffe-spin/{index.html,wind.generated.js}
)
```

**상태와 외부 사건.** [표 생성기](../../../examples/giraffe-spin/abilities.ts#L56)는 도달한 `mode, meals, adult`마다 아홉 사건을 보낸다. [독립 시험](../../../examples/giraffe-spin/abilities.test.mjs#L6)은 각 칸의 선행 사건을 매번 최초 상태에서 다시 실행한다. 결과와 거부 뒤 무변경까지 비교한다. 4회 설정에서는 예상 행 수 31, 먹는 횟수와 분모 4로 임시 시험의 기대값을 맞췄다. 전이 전체와 접촉·점프·성장 시험 4건이 통과했다.

| 성체까지 | 상태 × 사건 | 허용 / 거부 | 첫 한입 | 전이표 JSON B | 모델 gzip B | MODEL 기여 B | HTML B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8회 | 51 × 9 | 171 / 288 | 1/8 | 1,766 | 86,532 | 119,269 | 176,629 |
| 4회 | 31 × 9 | 107 / 172 | 1/4 | 1,082 | 86,532 | 117,820 | 175,180 |
| 8회 복원 | 51 × 9 | 171 / 288 | 1/8 | 1,766 | 86,532 | 119,269 | 176,629 |

8회 원본·재생성·복원 HTML은 바이트까지 일치했다. SHA-256은 `8cd2db75ff1881a996964d05df771d46953e6cf5ac0822ff88b314902095d274`, 4회는 `c8d16e62a35f3dffc8036bea70d55341daf1030d1622fb675acd1e5c7523bf42`다. 표는 `JSON.stringify(animal.abilities)`의 바이트로 이미 MODEL에 포함된다. 4회에는 성장 단계 수도 9→5로 바뀌므로 HTML 차이 전체를 전이표로 돌릴 수 없다.

대조군은 `increment(meals, 1)`을 `increment(meals, c.payload())`로 바꿨다. 표는 같지만 원본에 `graze` 뒤 `bite(2)`를 보내면 0.25, 표는 0.125다. `emit`을 더한 대조군은 `Unsupported ability effect: emit`으로 중단했다. [사건 값이 열려 있을 때의 해석](analysis.ko.md#giraffe)을 참고한다.

**바람.** [원본 식과 생성 JS 시험](../../../examples/giraffe-spin/wind.test.mjs)은 입력 세 가지에서 세 식을 비교했다. 첫 식의 sin만 cos로 바꾸면 `Unsupported wind expression in sway`로 거부됐다. 같은 esbuild 소비자가 `sway` 하나만 노출하면 82 B, 두 번 참조하면 86 B다. 둘 다 `Math.sin` 본문은 하나다. `windGLSL`만 내보내면 430 B와 `sway, flutter, gust` 세 함수가 남는다.

**호스트의 직접 호출.** [기본 빌드](../../../examples/giraffe-spin/build.mjs#L8)의 main.js는 169,084 B, 출력 import 0개, 가상 입력을 제외한 기여 파일 15개였다. `wind.generated.js` 561 B, trajectory의 `predict.ts` 135 B와 `vector.ts` 323 B를 확인했다. `tsconfigRaw: {}`와 `import.meta.resolve`로 얻은 하위 경로 별칭을 쓴다. I의 패키지 해석과 구별한다.

**모델.** [인코더](../../../examples/giraffe-spin/bake.ts#L184)와 [디코더](../../../examples/giraffe-spin/giraffe.js#L21)의 고정 메시 수를 사용했다. `b9b324b9` → B에서 HTML 196,326 → 176,629 B, gzip 모델 105,181 → 86,532 B, base64 140,244 → 115,376 B였다. 지그재그 부호화를 되돌린 차분 기록 694,456 B는 세 판에서 같았다. SHA-256은 `932b0f3006e23f20a429f52598a64aebefb4d851ffc3fb3bd853d6fbc1f1941d`다. 모델 문자열을 제외한 나머지는 5,171 B 늘었다.

**실행 범위.** [먹기 시험](../../../examples/giraffe-spin/feeding.test.mjs#L35)은 1.259·1.261초의 점프에서 한입 0·1회, 한 번에 4.2초와 10·30·60 Hz에서 한입 1회를 확인했다. [기존 verify](../../../examples/giraffe-spin/verify.mjs)는 8회 기본 HTML을 `file://`로 열었다. Chrome 데스크톱 1220×760과 터치 에뮬레이션 390×844, WebGL 2, 외부 요청 0건을 통과했다. 풀과 잎의 시각 0·1.26·87.5초 여섯 표본에서 CPU와 정점 셰이더의 최대 차이는 7.15580475180047×10⁻⁷ m로 기존 한도 10⁻⁴ m 미만이었다. 4회 HTML의 브라우저 실행, HTTP, 실물 모바일, 화질 판정은 하지 않았다.

<a id="tests"></a>

## 7. 함수 합성과 게임의 독립 재현

[operation.mjs](probes/operation.mjs)와 [game.mjs](probes/game.mjs)를 표준 입력으로 전달해 각 디렉터리에서 공개 이름을 해석했다. W에서는 tsx, I에서는 Node만 사용했다. 둘 다 인수·결과·실패 단계·세션 경계에 대한 단언이 통과했고 두 로그가 각각 바이트까지 같았다. [작성법과 원본 위치](analysis.ko.md#operation), [사건과 동적 제공자](analysis.ko.md#game)에 입력과 기대값을 기록했다.

```sh
for f in operation game; do
  (cd "$D/now" && node --import tsx --input-type=module < "$P/$f.mjs") > "$D/$f-source"
  (cd "$D/consumer" && node --input-type=module < "$P/$f.mjs") > "$D/$f-installed"
  cmp "$D/$f-source" "$D/$f-installed"
done
(
  cd "$D/now"
  npm run test:motion
  node --import tsx --test --test-concurrency=3 tests/operation-*.test.ts \
    tests/composition-{optimization,explanation,error,parallel-time,recovery-flow,snapshot,observation,plugins,algebra,processor,tasks,deadline,function-edits}.test.ts \
    tests/live-runtime/*.test.ts tests/progressive*.test.ts tests/multi-world-messages.test.ts
)
```

| 실행 | 통과한 범위 |
| --- | --- |
| `npm run build:motion` | 절차 모델 16건, 모션 패키지 28개 격리 설치와 호출 경로 628개. 소스와 설치본 각각 1,872사례·통합 검사 36개 |
| `npm run test:motion` | 2,033건 통과, 실패·건너뜀 0 |
| 위 Node 선택 회귀 | 387건 통과, 실패·건너뜀 0 |
| 기본 기린 Node 시험 | 26건 통과, 실패·건너뜀 0 |

서로 겹치는 입력과 반복 검산을 합산하지 않았다. 공개 이름의 존재 검사와 결과 대조도 구별한다. 전체 저장소 시험은 실행하지 않았다.

<a id="checks"></a>

## 8. 기존 실패와 재개 조건

| 경계 | 이번에 측정한 기존 상태 | 다음 비교에 미치는 영향 |
| --- | --- | --- |
| 코어와 CLI | W의 첫 `package:core` 성공. tgz 38,047,700 B, 3,318파일. 159모듈·3,609함수와 `@everlight/compose#aggregation`에서 `everlight-engine/composition` 해석 경고. CLI 빌드 성공. tsconfig의 rendering 별칭 중복 경고도 있었다. | W의 배포 색인과 원본 작업 폴더의 3,631함수를 바꿔 쓰지 않는다. 아카이브에는 API 자료와 월드 파일 등도 포함된다. |
| Compose | [prebuild](../../../scripts/prepare-engine.mjs)에서 패키지 안에 엔진을 준비한 뒤 [gameplay.ts 22행](../../../packages/compose/src/gameplay.ts#L22)의 `base`가 없을 수 있어 TS2345로 종료 2. 이후 `build:functions`는 159모듈·3,631함수 | 부분 출력은 설치 검증에서 제외했다. 재색인이 성공해도 Compose의 컴파일 오류는 남는다. |
| 공개 API 분류 | `check:public-api`는 두 번 모두 종료 1. 최초 429개 진단 행에서 aggregation 미발행 1건이 사라진 뒤 428개 미분류 행이 남았다. 이 중 57개는 진입점이다. | 인덱싱과 경로 분류를 따로 검사한다. 모두 이번 피처의 신규 진단으로 세면 안 된다. |
| 설치본 선언 | cinematic-production의 `dist/edit.d.ts:98`과 `dist/exchange.d.ts:61,75`에서 `../../../dist/core/result.js`를 해석하지 못해 TS2307 세 건 | JS 두 경로는 모두 로드됐다. 공개 타입과 런타임 통과를 따로 보고한다. |
| 로컬 패키지 | editor의 tgz는 공개 대상 중 panels만 포함했다. cinematic·project·session과 project.css가 없다. hosting-grpc는 version 부재로 npm pack 실패. capability와 reference는 pack 성공, exports 없음 | 독립 배포를 가정하지 않는다. 소스 직결 19개와 워커 1개의 실행 환경도 별도 확인해야 한다. |

다음 단계는 [02 Max 전체 통합 설계](prompt.ko.md#design)다. 재개할 때 위 판과 파일 지문, 설치 경로, 기존 실패를 먼저 대조한다. [T01~T12 근거와 공백](analysis.ko.md#cases)에서 원본 정답을 가져오고, [결정할 항목](analysis.ko.md#next)에 따라 비교 대상을 고른다. 이번 조사로 선택기의 정확성, 새 하위 경로의 절감량, 빌드·실행 시간이나 최종 인수 통과를 주장할 수 없다.
