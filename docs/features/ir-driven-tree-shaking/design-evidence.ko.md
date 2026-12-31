# Everlight IR-driven Tree Shaking · 02 설계 근거

2026-12-31 · [계약과 선택 근거](contract.ko.md#choice) · [01 기준 측정](baseline.ko.md) · [패키지별 결정](baseline.ko.md#packages)

**두 경계를 모두 끊어야 큰 구현이 빠졌다.** 사인 문서에서 기본 커널 등록만 비웠을 때 41 B, 저작용 재공개까지 격리한 조건에서 등록을 비웠을 때 328,514 B 줄었다. 아래의 진입점 실험은 원인을 분리하는 검산이다. 03 구현 전이므로 실제 배포의 IR 선택 효과와 04의 시간 목표 달성 여부는 아직 측정할 수 없다.

## 1. 판과 달라진 전제

- W2는 `79bac62070966f5eb81d6e6a0bcd041315edf6fd` 위에서 시작 당시 작업본을 복사한 격리 사본이다. `git status --porcelain`은 335행이었다. [조사 도구](probes/packages.mjs)가 읽은 루트 설정 5개, 매니페스트와 소스 1,994개의 SHA-256은 `d5e633a7dc2cfe5e4e2a0944c8219c5f48258af153c8844a60b205775c5d13ea`다. 예제·미추적 자료·설치 파일 전부의 해시는 아니다. W2 전체를 HEAD만으로 복원할 수 없다. I2는 W2의 코어와 이번 경계에 관련된 하위 패키지 11개를 설치한 소비자다.
- macOS arm64, Node 24.18.0, TypeScript 7.0.2, esbuild 0.28.2, Zod 4.6.7, Chrome 159.0.8154.113을 사용했다. 01의 W·I, 기획 시점의 B와 구분한다. 기준선 A는 03이 변경 직전에 다시 고정한다.
- 소스 매니페스트 43개, exports 키 179개 중 코드 174개다. 별칭은 정확 일치 121·패턴 12·없음 41·불일치 0이다. 루트는 97→101개로 `/input`·`/device`·`/pattern`·`/feedback`이 추가됐다. 추가된 입력 관련 경로는 현황만 기록한다. game-ui는 `/keyboard`를 포함한 8경로이며 `/canvas`의 소스와 설치본 모두 `mountCanvas, overlay, paintCanvas`가 보였다. rendering은 `/representation`·`/lighting` 포함 15개다.
- 공식 CLI의 `find guide 'tree shaking'` 직접 검색은 적합한 설계 문서를 주지 않았다. `get api`의 operation·composition·live·progressive와 궤적 및 보행 경로, `describe api`로 기존 표면을 대조했다. `/predict` 조회와 예제의 실제 import 추적은 별도 근거다. [색인 수집](../../../packages/capability/src/workspace.ts)이 `tsconfig.api.json`을 사용하는 현재 사본에서 `check:public-api`는 186개 진입점을 두 번 통과했다. 01의 실패를 현재 실패로 이월하지 않는다. 코어 패키징은 공개 함수 3,816개·165개 모듈과 tar 파일 3,422개를 보고했다. 루트 tsconfig의 중복 렌더링 키 경고도 있었다.

<a id="factor"></a>

## 2. 같은 문서에서 한 조건씩 바꾼 실험

[boundaries.mjs](probes/boundaries.mjs)는 **신뢰된 W2 소스에 한정한 검산**이다. `operation.compile`로 만든 동일 JSON, `z.number()`, 같은 `execute` 본문과 결과 소비자를 사용했다. 출력 파일을 저장하지 않고 esbuild의 메모리 입력만 바꿨다. 표준 대수는 그대로 뒀다. `barrel`은 operation/index, `plan`은 내부 plan과 같은 실행 함수다. `all`은 기본 등록 7개 묶음, `pick`은 사인에 빈 커널, 벡터에 vectorPorts만 사람이 지정한 조건이다. 분석기·공개 패키지 신설·자동 선택을 구현한 결과로 해석하지 않는다.

| 문서와 진입점 | all · JS / gzip 9 B | pick · JS / gzip 9 B | 양수 기여 파일 수 | pick에서 표면·곡선·메시·Three.js |
| --- | ---: | ---: | ---: | --- |
| 사인 · barrel | 879,334 / 213,530 | 879,293 / 213,488 | 179 → 179 | 남음 |
| 사인 · plan | 878,465 / 212,888 | 549,951 / 126,837 | 174 → 144 | 빠짐 |
| 벡터 · barrel | 879,324 / 213,524 | 879,288 / 213,508 | 179 → 179 | 남음 |
| 벡터 · plan | 878,455 / 212,879 | 553,154 / 127,947 | 174 → 147 | 빠짐 |

ES2021 브라우저 IIFE를 최소화하고 메타파일과 파일별 gzip 9를 읽었다. 번들은 Node VM에서 실행했다. 검산을 다시 실행해 출력 로그가 바이트까지 같은지 확인했다. 8개 모두 외부 import 0개, t=0·π/2·3에서 각각 `2 × Math.sin(t)` 또는 `Math.hypot(t,4)`, 잘못된 문자열은 `validation/schema.invalid`의 `inputs.t`였다. 이 표에서는 `surface-kernel`·`curve-kernel`·`modifier-mesh`·`geometry-mesh`·`three.module`의 기여 여부를 봤다. 03은 실제 설치 그래프에서 같은 계열을 재검증한다.

### 작은 공개 단위의 검산

아래는 원래 함수 본문과 필요한 주변 정의만 메모리에서 연결한 경우다. W2의 루트 완성품과 절감률을 계산하지 않는다. 마커는 생성과 왕복 조회를 함께, trace와 project는 각각 함수 하나를 노출했다. 이 작은 번들이 각 제안 경로 전체의 설치 비용을 보장하지 않는다.

| 노출한 호출 | JS / gzip 9 B | 독립 확인과 판단 |
| --- | ---: | --- |
| 보행 stance와 원래 시간·오류 | 457,712 / 94,510 | 소스 함수만 떼어도 공용 오류 의존성이 컸다. |
| 위와 동일, result와 identifier의 Zod 가져오기만 변경 | 99,924 / 29,259 | `import { z }`를 `import * as z`로 바꿨다. 두 판 모두 t=0·0.5·1·−0.25·−1의 발 수 1·0·1·0·1, NaN에서 gait.phase, 큰 유한 수 곱에서 EngineFault의 runtime/time.range를 확인했다. |
| time.loop와 같은 Zod 변경 | 99,703 / 29,173 | −0은 +0, 주기 0은 time.period다. 임의로 검증을 제거하지 않는다. |
| marker와 event, 같은 Zod 변경 | 100,716 / 29,541 | 정방향 (0,1]과 역방향 [0,1)에서 각각 b·a다. |
| inspect.dependencies | 335 / 245 | start·unused·end에서 실제 결과 start·end만 남는다. |
| policy.project | 310 / 243 | [2]를 [0,1]로 제한하면 controls와 loss가 각각 [1]이다. |
| contact.lock | 714,042 / 153,062 | 항등변환에서 로컬 [3,4,0]이 맞지만 Three.js가 남는다. W2 루트 727,363 / 158,078 B와 가까워 분리하지 않는다. |

<a id="install"></a>

## 3. 실제 설치와 회귀

[소비자](probes/consumer.mts)의 필수 동작·함수 동일성·비공개 경로 거부를 확인했다. I2에서 Node가 117개 코드 경로 중 116개를 불러왔다. `everlight-engine/worlds/web-worker`는 Node에서 `self is not defined`였다. 같은 설치 파일을 브라우저 ESM으로 묶어 Chrome의 실제 모듈 Worker에 로드하자 메시지 처리기가 등록됐다. 출력을 외부화하지 않았다. 이 검사는 워커 시작까지만 확인한다. 전체 월드 작업 스케줄과 계산 결과까지 검증한 것은 아니다.

| 동일한 [브라우저 검산](probes/bundles.mjs) · JS / gzip 9 B | W2 소스 | I2 설치 |
| --- | ---: | ---: |
| trajectory 루트 | 469,097 / 99,053 | 469,084 / 99,045 |
| trajectory/predict | 526 / 285 | 513 / 276 |
| gait.stance | 1,133,402 / 265,609 | 1,133,451 / 265,682 |
| 임의 Operation 로더 | 879,041 / 213,436 | 879,071 / 213,505 |
| 저작식 포함 사인 | 880,381 / 213,979 | 880,413 / 214,064 |
| 저작식 포함 벡터 | 879,702 / 213,736 | 879,734 / 213,831 |
| 게임 컴파일·생성 | 769,438 / 197,510 | 769,703 / 197,509 |
| time.loop | 870,227 / 204,694 | 870,260 / 204,683 |
| contact.lock | 727,363 / 158,078 | 727,368 / 158,255 |
| clip.marker | 1,217,443 / 295,254 | 1,217,509 / 295,442 |
| inspect.dependencies | 1,160,534 / 304,557 | 1,160,789 / 304,692 |
| policy.project | 927,334 / 228,244 | 927,391 / 228,417 |

- [계산](probes/operation.mjs)과 [독립 게임](probes/game.mjs)은 W2와 I2의 로그가 각각 바이트까지 일치했다. 검산은 빈 읽기 목록, 잘못된 비선택 가지의 링크 거부, 세션 개별 입력, 명시적 사건 재전달, 저장·복원, Live 교체·되돌리기와 아직 매칭된 행이 없는 시스템을 포함한다.
- NodeNext·Bundler의 엄격 타입 검사는 두 방식 모두 필수 소비자 통과, Node import 116개 전체에서 `@everlight/cinematic-production`의 `edit.d.ts:98`·`exchange.d.ts:61,75`가 `../../../dist/core/result.js`를 찾지 못해 TS2307 세 건으로 실패했다. 이 패키지 두 경로를 제외한 114개는 둘 다 통과했다. Worker 경로까지 넣은 117개 전체에서도 같은 오류 세 건만 났고, 앞의 두 경로를 제외한 115개는 두 방식 모두 통과했다. 제외 시험은 원인 분리용이다. 별도 `npm --prefix packages/compose run build`도 [gameplay.ts](../../../packages/compose/src/gameplay.ts#L22)의 선택적 base에서 TS2345로 실패했다. 01에서 시험한 38개 설치본 전체를 이번에 재시험하지 않았다.
- W2에서 모션 빌드 후 절차 모델 16건, 28개 격리 설치·628개 호출 경로, 소스와 설치 각각 1,872사례·통합 검사 36개를 확인했다. [설계의 엔진 회귀 묶음](contract.ko.md#tests)은 299건 전부 통과했다. 기린 시험 26건과 기존 HTML의 데스크톱·터치·WebGL 2·외부 요청 0건을 확인했다. 잎 끝 6개 표본의 최대 오차는 7.15580475180047×10⁻⁷ m였다.
- 별도 `npm run test:motion` 2,033건과 `npm run test:live` 56건도 통과했다. Live는 위 299건과 겹쳐 합산하지 않는다. 기린을 다시 빌드한 HTML은 176,629 B, SHA-256 `8cd2db75ff1881a996964d05df771d46953e6cf5ac0822ff88b314902095d274`로 검사 전 파일과 일치했다.

## 4. 재현 순서

같은 의존성과 브라우저가 준비된 Git 루트의 Bash에서 실행한다. 각 명령의 종료 상태를 따로 기록한다. [01 복사 절차](baseline.ko.md)를 따라 다른 작업의 변경을 포함한 사본을 만든다. 오프라인 설치에는 해당 npm 캐시가 필요하다. `boundaries.mjs`의 원본 함수 절단 위치는 W2 전용이다. 리팩터링 뒤에는 보존한 P0를 읽거나 실제 새 진입점으로 대조한다.

```sh
root=$PWD
export D=$(mktemp -d)
F=docs/features/ir-driven-tree-shaking
mkdir -p "$D"/{w,i,packs}
git ls-files -co --exclude-standard -z | python3 -c '
import os,sys
paths = sorted(set(sys.stdin.buffer.read().split(b"\0")))
sys.stdout.buffer.write(b"".join(p+b"\0" for p in paths if p and not p.startswith(b".worktrees/") and os.path.lexists(p)))' > "$D/list"
COPYFILE_DISABLE=1 tar --null -T "$D/list" -cf - | tar -C "$D/w" -xf -
ln -s "$root/node_modules" "$D/w/node_modules"
cd "$D/w"
P="$PWD/$F/probes"
node --import tsx packages/cli/src/main.ts find guide 'tree shaking' --limit 3
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/operation --json
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/operation#compile,everlight-engine/composition#compileGame' --json
node "$P/packages.mjs" > "$D/packages.json"
node --import tsx "$P/boundaries.mjs"
node "$P/bundles.mjs" . --browser --details > "$D/bundles.log"
npm run package:core
npm run check:public-api
node_modules/.bin/tsc -p tsconfig.motion.json && node scripts/motion-packages.mjs
node_modules/.bin/tsc -p packages/cinematic-production/tsconfig.build.json
node_modules/.bin/tsc -p packages/game-ui/tsconfig.build.json
npm --prefix packages/compose run build
npm run check:public-api
npm pack --ignore-scripts --offline --pack-destination "$D/packs" \
  ./packages/{cinematic-production,game-ui,trajectory,locomotion,contact,articulation,pose,motion,motion-inspect,motion-runtime,motion-policy}
cp "$P/consumer.mts" "$D/i/"
(
  cd "$D/i"
  printf '%s\n' '{"name":"design-consumer","private":true,"version":"0.0.0","type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund ../w/artifacts/*.tgz ../packs/*.tgz \
    zod@4.6.7 react@19.3.1 @types/node@26.6.12 @types/react@19.3.3
  node consumer.mts --list > imports.mts 2> messages
  grep -v '@everlight/cinematic-production' imports.mts > no-film.mts
  cat imports.mts > all-hosts.mts
  echo "import 'everlight-engine/worlds/web-worker'" >> all-hosts.mts
  grep -v '@everlight/cinematic-production' all-hosts.mts > all-required.mts
  for f in consumer.mts imports.mts no-film.mts all-hosts.mts all-required.mts; do
    for m in NodeNext Bundler; do
      module=ESNext
      test "$m" = NodeNext && module=NodeNext
      ../w/node_modules/.bin/tsc --ignoreConfig --strict --skipLibCheck false --types node \
        --target es2023 --module "$module" --moduleResolution "$m" --noEmit "$f"
      echo "$m $f exit $?"
    done
  done
)
node "$P/bundles.mjs" "$D/i" --installed --browser > "$D/ib.log"
for sample in operation game; do
  node --import tsx --input-type=module < "$P/$sample.mjs" > "$D/$sample.check"
  (cd "$D/i" && node --input-type=module < "$P/$sample.mjs") > "$D/$sample.inst"
  cmp "$D/$sample.check" "$D/$sample.inst"
done
npm run test:motion
npm run test:live
```

엔진과 기린의 시험 명령은 [인수 시험 아래 회귀 묶음](contract.ko.md#tests)에 있다. Worker의 기동 검사는 위 사본 `$D/w`에서 이어서 실행한다. Playwright가 빈 로컬 문서 요청에 직접 응답한다.

```sh
node --input-type=module <<'JS'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const dir = process.env.D + '/i'
const out = await build({
  absWorkingDir: dir,
  stdin: {
    resolveDir: dir,
    contents: "import 'everlight-engine/worlds/web-worker'; self.postMessage(typeof self.onmessage)",
  },
  platform: 'browser',
  format: 'esm',
  target: 'es2021',
  bundle: true,
  write: false,
  metafile: true,
  minify: true,
})
const [entry] = Object.values(out.metafile.outputs)
assert.equal(entry.imports.length, 0)
assert.ok(Object.keys(entry.inputs).some((f) => f.endsWith('dist/core/worlds/web-worker.js')))
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  await page.route('http://127.0.0.1/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('http://127.0.0.1/')
  page.on('pageerror', (e) => console.error(e.message))
  const ready = await page.evaluate(
    (source) =>
      new Promise((resolve, reject) => {
        const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
        const worker = new Worker(url, { type: 'module', name: 'worlds-1' })
        const timer = setTimeout(() => {
          close()
          reject(new Error('timeout'))
        }, 15000)
        function close() {
          clearTimeout(timer)
          worker.terminate()
          URL.revokeObjectURL(url)
        }
        worker.onerror = (e) => {
          close()
          reject(new Error(e.message))
        }
        worker.onmessage = (e) => {
          close()
          resolve(e.data)
        }
      }),
    out.outputFiles[0].text,
  )
  assert.equal(ready, 'function')
  console.log('Chrome', browser.version(), 'onmessage', ready, out.outputFiles[0].contents.length)
} finally {
  await browser.close()
}
JS
```
