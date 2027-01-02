# 재질 04의 측정과 재현

[결과와 한계](../improvement.ko.md) · [판정 규칙](../quality.ko.md) · [제품 사용법](../progress.ko.md)

워크트리 루트에서 실행한다. 2026-12-28~29의 환경은 Node.js 24.18.0, 저장소에 설치한 tsx·esbuild·Playwright, Chrome 159.0.8154.113, macOS 26.2와 Apple M1 Max다. 원본 해독에는 curl, ffmpeg, Blender 5.2.4, 표시용 WebP 작성에는 cwebp도 사용했다. 재생에는 원본과 Blender가 필요 없다.

이번 실행의 `artifacts/catalog/04`는 원본 캐시, 검토용 그림과 중복 계산 자료까지 약 24 GiB였다. 최종 배포물의 크기는 [별도 집계](archives.json)했다. 다운로드 없이 원장과 수치를 검산할 수 있다.

## 첫 04B를 재검산할 때

2026-12-29 병합에서 관측기 빌드에 포함되는 엔진 소스와 카탈로그가 달라졌다. 아래 본문은 첫 04B 당시의 작업 절차다. 현재 기본 카탈로그로 과거의 2K 지문을 대조하거나 새 관측기 해시로 과거 기록을 덮어쓰지 않는다. 현재 버전의 [후보 검산](../microstructure/reproduction.ko.md)은 별도로 진행한다.

과거 성적표만 재검산하려면 빈 폴더에 피처 커밋을 풀고 해당 커밋의 Node.js 의존성을 준비한다. 아래는 저장소 루트에서 별도 복사본을 만드는 예다. 병합 시에는 같은 버전으로 설치돼 있던 피처 워크트리의 `node_modules`를 복사해 확인했다.

```sh
set -eu
old=$(mktemp -d)
git archive 7380e5e0fad031066011d8a69342e4cf7873c72f | tar -xf - -C "$old"
(
  cd "$old"
  npm ci --ignore-scripts
  d=docs/features/procedural-material/catalog
  node "$d/make-catalog.mjs" --previous > examples/rendering/materials/catalog/data.ts
  node --import tsx "$d/improvement/verify.mjs"
)
```

이 조합에서 원본 878개와 추가 재료 25개, 설치 항목 972개에 대한 첫 04B 검산이 통과했다. 출력의 1K 통과 39개는 첫 판의 기록이며 `independentAcceptance`는 `incomplete`다. 새 미세 구조 후보와 섞지 않는다.

## 1. 우선 원장과 구현을 대조한다

아래 첫 블록은 외부 다운로드와 GPU 없이 실행한다. [검산기](verify.mjs)는 발행 파일, 두 판의 그래프, 네이티브 관측, 성능 표본과 평가 계획을 ID로 결합한다. 항목을 다른 원본의 값으로 대체하거나, 미측정을 통과로 바꾸거나, 그래프 판을 바꾼 결과를 거부한다. 통과했다는 출력은 증거의 내부 일관성을 의미한다. 최종 독립 판정은 별도다. 전체 검산은 [실행용 관측기 생성](observer-program.mjs)을 다시 수행해 기록된 두 관측기의 지문을 확인한다.

```sh
set -eu
d=docs/features/procedural-material/catalog
q=$d/improvement
c=libraries/materials/catalog
a=artifacts/catalog/04
mkdir -p "$a"
node_modules/.bin/tsc --noEmit -p "$q/tsconfig.evidence.json"
node --import tsx "$q/verify.mjs"
node "$q/rank.mjs" --verify
node --import tsx "$q/optical-controls.mts" verify
node "$q/exceptions.mjs" --check
node "$d/make-catalog.mjs" | cmp - "$c/data.ts"
node --import tsx "$q/acceptance.mjs" plan | cmp - "$q/gates.json"
node --import tsx "$q/planning.mts" --verify
node --import tsx --test "$d/../verification/contract.test.mts"
node --import tsx --test --test-concurrency=3 \
  packages/rendering/tests/material*.test.ts packages/rendering/tests/procedural*.test.ts \
  packages/rendering/tests/shader-link.test.ts packages/editor/tests/material*.test.ts \
  packages/editor/tests/procedural-domain-model.test.ts packages/cli/tests/material*.test.ts \
  examples/rendering/materials/*.test.ts examples/rendering/materials/courtyard/*.test.ts \
  libraries/materials/catalog/*.test.ts examples/rendering/materials/catalog/*.test.ts examples/rendering/materials/sphere/*.test.ts \
  "$d/contract.test.mjs" "$q"/*.test.mjs
```

원장별 검산만 할 때는 `node "$q/grid-report.mjs" offline`, `node "$q/cpu-controls.mjs" offline`, `node "$q/negative.mjs" offline`, `node "$q/impact.mjs" offline`, `node "$q/bands-report.mjs" offline`, `node "$q/large-report.mjs" offline`, `node "$q/timing-bounds.mjs" offline`으로 각 집계 파일의 바이트를 재검산한다. `verify.mjs --base`는 이 일곱 집계와 재기동, 2K 극값, 구체 화면 및 장치 소실 결과 검사를 생략한다. 전체 검산은 `displayRecovered`와 `initialReplayDelta`에 실패와 불일치도 표시한다. 오프라인 검산은 이전에 저장한 관측을 집계한다. 새 장치에서 실제 픽셀을 재생하는 방법은 4절에 있다.

## 2. 제작 묶음만 설치하고 다시 연다

[발행기](../../../../../libraries/materials/catalog/publish.mts)는 새 폴더가 필요하다. 아래의 `out`에는 물리 크기가 확정된 재질 묶음, 재생에 필요한 실행 코드, 실행 결과만 둔다. 제품 데이터에는 측정 이미지, 원본 위치별 계수, 테스트용 정답, 검토표가 없다.

```sh
out=$(mktemp -d)
out=$(cd -P "$out" && pwd -P)
node --import tsx "$c/publish.mts" "$out/library"
node_modules/.bin/esbuild "$c/replay.mts" --main-fields=module,main \
  --bundle --platform=node --format=cjs --outfile="$out/replay.cjs"
node --permission --allow-fs-read="$out" "$out/replay.cjs" "$out/library" > "$out/replay.jsonl"
cmp "$out/replay.jsonl" "$d/replay.jsonl"
node "$q/restart.mjs" "$out/library" --verify
node --import tsx "$q/verify-bundles.mts" "$out/library"
node --import tsx "$q/bytes.mts" "$out/library"
```

[재기동 시험](restart.mjs)은 새 임시 폴더 안에서 세 개의 Node 프로세스를 차례로 실행한다. 제품 측 카탈로그 의존성은 [설치 판독기](../../../../../libraries/materials/catalog/installed.ts) 하나인지 확인한다. 외부 모듈을 제한하고 각 실행의 파일 읽기·쓰기 경로를 분리한다. 하위 프로세스 권한을 주지 않고 fetch 호출은 거부한다. 네트워크를 포함한 OS 전역 감사는 별도다.

1. 설치 경로에서 972개를 열고 시드 31을 저장한다. 시드 −1인 초안은 보존할 수 있어도 발행되면 실패다.
2. 두 번째 프로세스에는 설치 경로 읽기를 허용하지 않는다. 초안만 열었을 때 실행 계획이 없는지 검사한다. 마지막 정상본을 먼저 연 뒤 초안을 읽으면 정상 계획의 판을 확인할 수 있다. 되돌린 뒤 개인 패키지로 다시 내보낸다.
3. 세 번째 프로세스가 개인 패키지와 원본의 네 평면을 각각 12²에서 검증한다. 원본의 지문은 처음과 같아야 하고, 편집본의 지문은 저장한 개인 판과 같아야 한다. [관측](restart-observations.jsonl)에서 `before`와 `after`는 픽셀 지문, `digest`와 `derived`는 패키지 판이다. 이는 엔진 파일 단위의 재개다. 브라우저의 미저장 이력을 프로세스 충돌 후 자동 복구하는 시험은 포함하지 않는다.

처음 열기와 캐시 재개는 [startup.mts](startup.mts)로 측정한다. 이 시험에는 원본과 기본 설치 전체를 읽는 재생기를 연결하지 않는다.

```sh
node_modules/.bin/esbuild "$q/startup.mts" --main-fields=module,main --bundle --platform=node \
  --format=esm --banner:js="import{createRequire}from'node:module';const require=createRequire(import.meta.url)" \
  --outfile="$out/startup.mjs" --metafile="$out/startup-meta.json"
rev=$(node -p "require('$out/library/index.json').revision")
for run in 1 2 3
do
  node --permission --allow-fs-read="$out" "$out/startup.mjs" "$out/library" "$rev"
done > "$out/startup.jsonl"
```

<a id="archive"></a>
### 설치용과 미리보기용 압축본을 검증한다

이전 설치본과 섞이지 않는 경로를 사용한다. 이번 워크트리는 `artifacts/catalog/04/delivery`에 압축본을 만들었다. 아래는 2절에서 생성한 설치본을 복제하고 시편을 새로 계산한다. 3절과 4절을 먼저 완료했다면 `profiles.mts` 명령에만 `PROFILE_CACHE="$fresh"`를 붙여 지문을 확인한 원시 평면을 읽을 수 있다. 압축본 자체에는 원시 평면과 조명 대조 사진을 넣지 않는다.

```sh
r=$(mktemp -d "$a/delivery.XXXXXX")
cp -R "$out/library" "$r/library"
node --import tsx examples/rendering/materials/sphere/offline.mts "$r/preview"
node --import tsx "$d/profiles.mts" 0 1 "$r/preview" > "$r/profiles.jsonl"
node --import tsx "$d/proof-sheet.mts" "$r/preview"
python3 "$q/archive.py" "$r"
python3 "$q/archive.py" "$r" --verify
python3 -m zipfile -e "$r/preview.zip" "$r/unpacked"
python3 -m zipfile -e "$r/library.zip" "$r/unpacked"
diff -qr "$r/unpacked/preview" "$r/preview"
diff -qr "$r/unpacked/library" "$r/library"
```

[압축 검사](archive.py)는 인덱스와 설치 지문, 고정 재생 목록, 903개 미리보기와 구체 연결, 풀어낸 모든 파일을 확인한다. [현재 지문](archives.json)에서 압축 크기는 도구 판에 따라 달라질 수 있다. 6절의 편집기 프로덕션 빌드를 준비한 뒤 `PRODUCTION=1 SPHERE_OFFLINE=1 SPHERE_FOLDER="$r/unpacked/preview" node packages/editor/tests/material-sphere.mjs`로 압축 해제본만 열 수 있다.

## 3. 두 판의 그래프와 전체 평면을 다시 만든다

새 경로에서 실행한다. [복원기](baseline.mjs)는 작업 중인 엔진을 되돌리지 않는다. [델타](baseline.recipe.jsonl)로 지정된 파일만 별도 폴더에 복원하고 생성기와 373개 파일의 지문을 확인한다. 이전 판의 석벽은 공급 메타데이터의 0폭으로는 실행할 수 없었다. 두 판을 대조할 때만 같은 2 m × 2 m를 넣는다. 광학 정의의 판과 기재의 표본 지문은 구별한다.

```sh
fresh=$(mktemp -d "$a/rebuilt.XXXXXX")
node "$q/baseline.mjs" "$fresh" restore
node "$q/baseline.mjs" "$fresh" verify
node "$q/baseline.mjs" "$fresh" capture 0 1
node --import tsx "$q/capture.mts" "$fresh/final" 0 1
node "$q/regenerate.mjs" "$fresh" verify
```

[기준 목록](frozen-graphs.jsonl)의 997개씩 두 판을 확인한다. 추가 재질 25개는 기본 이름과 이름 붙은 기본 상태의 기재가 일치한다. 878개, 색 변형 7개, 명시한 추가 상태 87개를 발행하며 중복별칭 25개는 설치 수에 넣지 않는다. 128²와 24²에서 실제 단위로 구운 네 평면 및 제출한 정의와 원본의 지문을 [검산 결과](reproduction.json)와 대조한다. 명령의 `0 1`은 1분할의 0번째다. 분할하려면 같은 분할 수의 0부터 마지막 번호까지 실행하고 다음 단계로 넘어간다. 검증할 때 `freeze`를 쓰지 않는다.


## 4. 원본과 새 격자를 실제로 다시 대조한다

3절의 `fresh`를 사용한다. 이 단계부터는 평가 도구가 갱신하는 원장과 검토 이미지가 있다. 이미 저장한 결과와 비교하려면 격리한 프로젝트 사본에서 수행한다. 이전 판의 지문과 다른 자료가 들어오면 중단하고 출처를 확인한다. 원본을 받아 둔 현재 워크트리는 `artifacts/catalog/04/reference`에 원본을 보관한다. 저장소에 넣은 파일은 측정치와 검토 도구다.

### 출처 확인과 해독

```sh
node "$q/link-selected.mjs" "$fresh"
for mode in --fetch --height --normal --mask
do
  node "$q/acquire.mjs" "$fresh/reference" "$mode"
done
node "$q/decode.mjs" "$fresh"
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
  --disable-autoexec --python-exit-code 1 --python "$q/inspect-blend.py" -- "$fresh"
node "$q/heights.mjs" "$fresh" 0 1
node --import tsx "$q/appraise.mts" "$fresh" 0 1 A
mkdir -p "$fresh/derived/before"
node "$q/collect.mjs" "$fresh" "$fresh/derived"
for key in source parameters before/bands
do
  cmp "$fresh/derived/$key.jsonl" "$q/$key.jsonl"
done
node "$q/registration.mjs" "$fresh"
node "$q/native-source.mjs" "$fresh" 0 1
node --import tsx "$q/originals.mjs" "$fresh" "$fresh/originals.jsonl"
node "$q/native-inputs.mjs" "$fresh"
```

- [원본 명세](source.jsonl)는 고정한 878개의 파일 판·해시·물리 속성을 제공한다. [검증 입력](originals.json)은 참조에 실제로 쓰는 파일을 별도로 센다. 최초 다운로드에는 네트워크가 필요하다. API의 현재 판이 바뀌면 승인된 이전 판 캐시를 사용한다.
- [선택한 판 연결](link-selected.mjs)은 새로 재생한 `final`의 997개 파일 쌍을 선언과 표본 지문으로 확인하고 선택한 단계 아래에만 하드링크를 만든다. 채택 전 중간 실험은 여기서 복원되지 않는다. 중간값 비교는 5절을 따른다.
- [Blender 검사](inspect-blend.py)는 시작 파일과 자동 실행 스크립트를 사용하지 않는다. 색 공간과 변위 크기, 실제 연결 상태와 UV를 확인한다. [높이 해독](heights.mjs)은 16비트 자료를 유지한다. [행 간격 정합](native-reference.mjs)은 열을 섞지 않고 한 줄 차이를 보정한다.
- [광학 자료](optical-sources.json)는 각 항목의 `blob`이 가리키는 바이트를 `$fresh/spectra/<key>.yml`로 보관한다. `node "$q/spectra.mjs" "$fresh/spectra" | cmp - "$c/spectra.ts"`로 비교한다. 재생에는 이미 포함한 수치 선언을 사용한다.

### CPU 표본과 두 장치의 대조

```sh
node "$q/cpu-controls.mjs" ids > "$fresh/controls.txt"
xargs node "$q/native-tiles.mjs" "$fresh" before < "$fresh/controls.txt"
xargs node "$q/native-tiles.mjs" "$fresh" after < "$fresh/controls.txt"
node --import tsx "$q/native-card.mts" "$fresh"
node --import tsx "$q/openings.mts" "$fresh"
xargs node --import tsx "$q/grid.mts" "$fresh" controls < "$fresh/controls.txt"
node --import tsx "$q/optics.mts" "$fresh"
node --import tsx "$q/optical-controls.mts" collect
node --import tsx "$q/native-gpu.mts" "$fresh" webgpu,webgl2
node "$q/native-report.mjs" "$fresh"
GRID_WORKERS=4 node --import tsx "$q/grid.mts" "$fresh" compare
node "$q/grid-report.mjs" "$fresh"
node "$q/cpu-controls.mjs" "$fresh"
node --import tsx "$q/remove-layout.mts" "$fresh" 0 1
node "$q/negative.mjs" "$fresh"
node "$q/impact.mjs" collect
GRID_WORKERS=3 node --import tsx "$q/grid.mts" "$fresh" bands
node "$q/bands-report.mjs" "$fresh"
node --import tsx "$q/seed-footprint.mts" --verify
```

대조군은 처음 고른 네 예, 개구부 다섯 예, 미리보기의 법선 기울기 오차 증가가 가장 컸던 열다섯 예다. 뒤의 열다섯은 결과를 본 뒤 고른 대조군이다. 고정한 [측정표](native-slope.tsv)와 [개구부](openings.json)로 ID를 먼저 확정한다.

[첫 대조](native-gpu.mts)는 압축 미리보기의 기울기만 비교한다. [두 번째 대조](grid.mts)는 장치의 네 평면을 32비트 부동소수점으로 읽는다. 로컬 브라우저와 일회용 요청을 검증한 뒤 [평가 프로세스](grid-worker.mts)에 넘긴다. GPU 데이터를 모두 디스크에 쌓지 않는다. 보관하는 것은 입력 지문, 관측값, 실수 맵의 지문과 표시용 WebP다. 나중에 원시 평면이 필요하면 재생해야 한다. 검토 이미지로 점수를 다시 계산하지 않는다.

`GRID_WORKERS`는 CPU 평가 프로세스 수이며 1~6개를 허용한다. 다른 GPU 작업이 있으면 실행 가드가 적용된다. 32개마다 장치를 돌려주며 임의로 잠금 파일을 삭제하지 않는다. 중단 후 같은 명령을 사용한다. 전송 검증이나 선언 지문이 맞지 않는 파일은 재사용하지 않는다. `node "$q/grid-report.mjs" "$fresh" --partial`은 완료한 ID만 읽고 전체 원장을 쓰지 않는다. 불완전한 전송은 경위를 확인하고 해당 ID의 중간 파일을 별도로 격리한 뒤 재실행한다.

첫 시험에서 부분 피복의 GPU 색이 알파와 곱해진 채 비교되는 문제를 찾았다. [복원](grid-color.mjs)은 채점 전에 한 번만 알파를 제거한다. CPU 출력은 이미 복원돼 있다. 수정 전 GPU 기록은 최종 원장에 넣지 않았다. WebP 압축 중 입출력 파이프가 멈춘 시험도 제외했다. 현재는 파일을 통해 표시용 이미지를 압축하고 형식과 지문을 확인한 뒤 교체한다.

### 작은 무늬가 부족한지 확인하기

`bands` 모드는 [원래 계산](grid-client.mjs)을 WebGPU에서 두 번 실행해 변경 전후의 네 평면을 다시 받는다. [관측기](bands-worker.mts)가 원본 지문과 규격을 확인하고 [기존 점수 자료](grid-observations.jsonl)와 같은 버퍼인지 확인한 다음 부동소수점 색의 피복을 한 번 복원한다. [엔진 계산식](../../../../../packages/rendering/src/features/material/research-metrics.ts)의 `energy`와 `tangent`를 그대로 사용한다. [검산기](bands-report.mjs)에서 밝기와 법선의 대역별 에너지로 총변동거리를 재계산한다. 원래 값과 차이가 0.0000001 이상이면 해당 관측을 거절한다. 음의 Z로 원래 평가에서 탈락한 법선에는 값을 채워 넣지 않는다.

[표](bands.tsv)의 `Source`, `Before`, `After`는 관측한 전체 에너지 가운데 2×2와 4×4 영역의 비율이다. `Delta`는 변경 후에서 원본을 뺀 값이다. `MissingPx`와 `ExcessPx`는 정규화한 비율의 부족과 초과가 가장 큰 블록의 한 변 길이다. `mm4x`와 `mm4y`는 네 픽셀에 해당하는 실제 길이다. `Rms`는 관측된 대역의 에너지 합의 제곱근이다. 공간 위치, 모든 저주파, 광물의 실제 입경을 구한 값은 아니다. [대조 시험](bands-report.test.mjs)에서 균일면, 전체 대비만 변경한 경우, 반대 방향과 잘못 연결한 표본을 구별한다.

### 눈으로 검사하기

```sh
node --import tsx "$q/inspection.mts" "$fresh" 0 1
node --import tsx "$q/inspection.mts" "$fresh" verify
node --import tsx "$q/inspection.mts" "$fresh" portable
node --import tsx "$q/inspection.browser.mts" "$fresh"
node --import tsx "$q/detail.browser.mts" "$fresh" --scales
node --import tsx "$q/detail.browser.mts" "$fresh" --portable
```

전체 WebGPU 검토표의 **미세 무늬 비중**은 4절에서 계산한 대역 자료가 있어야 표시된다. 이 항목을 펼치면 밝기와 법선의 분포를 실제 길이로 비교할 수 있다. CPU 화면에서 WebGPU 수치를 숨긴다.

[전체 검토표](inspection.html)의 데이터는 실행 시 `inspection/index.html`에 포함된다. PNG, WebP와 폴더를 함께 둔다. `inspection/comparison.html`은 네 CPU 시편과 그림을 포함한 단일 파일이다. 별도 웹 서비스가 필요 없다. 브라우저 시험은 오프라인으로 열어 필터·화면 너비·조명 전환·동기 확대·원본 픽셀 표시를 확인한다.

## 5. 중간 단계를 재생하려면

이 절에서만 생성기를 여러 번 실행해 `data.ts`와 평가 원장을 교체한다. 편집기나 개발 서버가 사용하지 않는 **프로젝트 사본**에서 수행한다. 원본 프로젝트의 파일을 하드링크한 사본은 사용할 수 없다. 3절과 4절을 수행한 사본의 `fresh`에서 원본·해독 결과·변경 전 그래프만 읽는다. 최종 파일에 연결한 경로에 중간 시편을 써서는 안 된다.

```sh
t=$(mktemp -d "$a/stages.XXXXXX")
for folder in reference grid authoring A
do
  ln -s "$(cd "$fresh/$folder" && pwd -P)" "$t/$folder"
done
node --import tsx "$q/appraise.mts" "$t" 0 1 A
node "$q/collect.mjs" "$t" "$q"

generate_catalog_stage() {
  node "$d/make-catalog.mjs" "$@" > "$t/data.ts"
  cp "$t/data.ts" "$c/data.ts"
}
evaluate_catalog_stage() {
  local stage="$1"
  shift
  node --import tsx "$q/capture.mts" "$t/$stage" 0 1 "$@"
  node --import tsx "$q/appraise.mts" "$t" 0 1 "$stage" "$@"
}

generate_catalog_stage --structure
evaluate_catalog_stage structure
node --import tsx "$q/solve.mts" "$t" 0 1
node "$q/assemble.mjs" "$t" "$q"
generate_catalog_stage --c1
evaluate_catalog_stage C1
node "$q/response.mjs" "$t" derive
generate_catalog_stage --response
node -e 'const fs=require("node:fs")
for (const line of fs.readFileSync(process.argv[1],"utf8").trim().split("\n"))
  console.log(JSON.parse(line).id)' "$q/response.jsonl" > "$t/respond.txt"
test "$(wc -l < "$t/respond.txt")" -eq 91
xargs node --import tsx "$q/capture.mts" "$t/D" 0 1 < "$t/respond.txt"
xargs node --import tsx "$q/appraise.mts" "$t" 0 1 D < "$t/respond.txt"
node "$q/response.mjs" "$t" decide
generate_catalog_stage
evaluate_catalog_stage retained stained_pine
node --input-type=module -e 'const {extras}=await import("./"+process.argv[1]+"/design.mjs")
for (const row of extras) console.log(row[1])' "$d" > "$t/extra.txt"
test "$(wc -l < "$t/extra.txt")" -eq 25
xargs node --import tsx "$q/capture.mts" "$t/optics" 0 1 < "$t/extra.txt"
xargs node --import tsx "$q/appraise.mts" "$t" 0 1 optics < "$t/extra.txt"
node --import tsx "$q/seeds.mts" "$t" 0 1
node "$q/report.mjs" "$t" --seeds
node --import tsx "$q/optics.mts" "$t"
node "$q/rank.mjs" --verify
```

이 순서는 변경안 개발을 재개하지 않고 고정한 선언과 관측을 재생한다. `A`와 `structure`에서 [관측기](appraise.mts)가 같은 수치 보정을 양쪽에 적용해 B와 C₀의 기여를 계산한다. [높이 풀이](solve.mts)와 [조립](assemble.mjs) 뒤에 C₁을 다시 생성한다. [거칠기 반응](response.mjs)은 기존 탈락 항목만 다루고 새 실패가 생기면 채택하지 않는다. `retained`는 [광택 조절 회귀](retained.jsonl)의 복구다. 최종 지문은 다시 3절의 `regenerate.mjs`로 대조한다.

- `node --import tsx "$d/characterize.mts"`는 24² 개발용 관측을 표준 출력에 기록한다. [기존 원장](../development-observations.jsonl)을 읽는 [검색 대조](rank.mjs)는 현재 고정한 원본 색·거칠기를 양쪽 판에 사용한다. 소수 여섯 자리로 반올림한 관측 벡터의 오차는 길이 0.000001 이하이므로 두 거리 차이가 0.000002 이내이면 모호로 둔다. 128²의 구조 및 1K의 종합 점수와 섞지 않는다.
- [추가 시드](seeds.mts)는 23, 37, 43, 59, 71이다. 검증용 시드와 분리한다. [무늬 제거](remove-layout.mts)는 재적합을 수행하지 않는다. 제거한 호출과 변경 전 128²의 네 평면 지문, 선언 지문이 일치하는지 확인하고 수정본을 메모리에서만 실행한다.
- 프로젝트 사본의 `verify.mjs`로 재계산 전에 보관한 자료와 결과를 대조한다. 첫 비교에서 차이가 나면 그 지점의 정의·자료·도구 판을 조사한다. 새 결과로 예상 지문을 대체하지 않는다.


### 중간 단계에서 달라진 한 건을 보존하는 방법

[재생 원장](stage-replay.json)은 현 워크트리와 다른 폴더에서 5절을 실행한 결과다. `A`는 3절에서 별도로 계산한 격자를 사용했다. 나머지 단계도 다시 계산한 뒤 [검산기](stage-integrity.mjs)가 양쪽의 파일과 지문을 읽었다. 3,195쌍의 원시 격자와 878개의 계수 계산이 모두 일치했다. 두 중간 판 `structure`와 `C1`에서는 각 47개의 선언 지문이 달랐다. 이 지문은 모두 최종 광학 판과 일치했다. 3,704개 비교 자료 중 22개에서 같은 이유로 정의 지문만 달랐다. 최종 발행용 선언은 같았다.

5개 시드의 4,390건에서 1건에 차이가 있었다. `patio_tiles` 시드 23의 낮은 영역은 349픽셀과 354픽셀이었다. 5~95백분위 높이 차이는 0.77682 mm와 0.787343 mm, 낮은 영역과 나머지의 거칠기 차이는 0.0111405와 0.01052826이다. 단차 오차 비율은 0.1108751에서 0.02206868로 달라졌다. 어느 쪽도 단차의 부호를 확인하지 못했다. 종합 88.53223점과 일곱 항목, 미달 사유는 모두 같았다.

처음 실행한 결과를 보관하고 다른 폴더에서 단독 실행 세 번, 앞의 원본 열 개를 먼저 계산하는 실행 두 번, 같은 18개를 같은 순서로 계산하는 실행 한 번, Node의 `--no-opt` 실행 한 번을 추가했다. 일곱 번 모두 처음 워크트리의 파일 지문과 일치했다. 재실행마다 차이가 생기지 않아 원인은 확정하지 못했다. 첫 독립 실행에서 14개 원장 중 `seeds.jsonl` 하나가 달랐다. 별도 사본에서 이 시편만 다시 계산한 결과로 합치면 14개가 모두 같았다. [검산기](verify.mjs)는 첫 차이를 `initialReplayDelta`에 그대로 출력한다.

다음 검사는 `q`를 포함한 원래 워크트리에서 실행한다. `original`은 기존 중간 산출물 경로, `t`는 재생한 원시 산출물 경로다. `initial`과 `repeat`는 각각 재검사 전후에 별도로 보관한 프로젝트 사본의 `improvement` 폴더다. 마지막 인자는 `seeds`가 든 재실행별 루트를 관찰 순서대로 준다. 같은 파일을 가리키는 두 경로로는 원시 격자를 대조할 수 없다.

```sh
node "$q/stage-integrity.mjs" "$original" "$t" "$initial" "$repeat" "$retry1" "$retry2" > "$a/stage-check.json"
```

## 6. 장치와 실제 편집기를 측정한다

같은 프로세스에서 다른 GPU 시험을 동시에 실행하지 않는다. 드라이버와 Chrome 버전, OS 빌드, 전원, 화면 크기, 시험 코드·생성 코드의 지문을 확인한다. [GPU 보호 장치](../../../../../packages/rendering/tools/gpu-guard.ts)가 대기 중일 때 다른 실행을 종료하지 않는다. 단독 실행이 가능한 시점에 재개한다. 파일 경로가 정해진 측정은 복사한 프로젝트에서 실시한다. 받은 원장을 덮지 않고, 새 측정과 보관된 측정을 분리한다.

```sh
node "$q/devices.mjs" --current "$a/device-final"
node "$d/check-release.mjs"
node --import tsx --test --test-concurrency=1 \
  packages/rendering/tests/gpu/material.test.ts \
  packages/rendering/tests/gpu/material-surfaces.test.ts \
  packages/rendering/tests/gpu/procedural-material.test.ts \
  packages/rendering/tests/gpu/procedural-runtime.test.ts
node --import tsx --test --test-concurrency=1 \
  packages/rendering/tests/gpu/catalog-material.test.ts \
  examples/rendering/materials/catalog/extra-transfer.gpu.ts
node --import tsx "$q/preview.mts" > "$a/preview.jsonl"
node --import tsx "$q/windows.mts" verify
node --import tsx "$q/windows.mts" pages > "$a/window-pages.jsonl"
cmp "$a/window-pages.jsonl" "$q/window-pages.jsonl"
node --import tsx "$q/large.mts" "$a" "$out/library" --inputs
node --import tsx "$q/large.mts" "$a" "$out/library" --probe
node --import tsx "$q/large.mts" "$a" "$out/library"
node "$q/large-report.mjs" "$a"
node --import tsx "$q/extremes.mts" "$out/library"
node --import tsx "$q/loss.mts" > "$a/recovery.jsonl"
node --import tsx examples/rendering/materials/sphere/offline.mts
npm --prefix packages/editor run build
PRODUCTION=1 node packages/editor/tests/material-sphere.mjs
GL=1 PRODUCTION=1 node packages/editor/tests/material-sphere.mjs
SPHERE_OFFLINE=1 PRODUCTION=1 node packages/editor/tests/material-sphere.mjs
PRODUCTION=1 node packages/editor/tests/material-catalog.mjs
PRODUCTION=1 node packages/editor/tests/material-detail.mjs
GL=1 PRODUCTION=1 node packages/editor/tests/material-detail.mjs
PRODUCTION=1 node --import tsx packages/editor/tests/material-walk-coats.mjs
PRODUCTION=1 node --import tsx packages/editor/tests/material-recovery.mjs
GL=1 PRODUCTION=1 node --import tsx packages/editor/tests/material-recovery.mjs
PRODUCTION=1 node packages/editor/tests/material-latency.mjs
GL=1 PRODUCTION=1 node packages/editor/tests/material-latency.mjs
```

[확대 확인](windows.mts)은 구체 미리보기의 관찰 폭과 같은 CPU 격자를 사용한다. `verify`는 972개 상태의 작은 창과 보간 결과를 재계산한다. `pages`는 고정한 7개 시편을 512×512 창 두 개에서 각각 다시 계산한다. 이 시험은 수십 분 걸릴 수 있다. [개별 표](windows.tsv)의 높이 오차는 같은 지점을 서로 다른 8비트 범위에 넣고 다시 미터로 복원했을 때 두 값의 차이다.

#### 구체를 실제로 그리는 장치의 소실

[계산 워커 시험](../../../../../packages/editor/tests/material-recovery.mjs)은 편집한 2K 맵을 재계산하고 지문을 비교한다. [화면 소실 시험](../../../../../packages/editor/tests/material-display-loss.mjs)은 별도 Chrome 프로필에서 구체를 그리는 장치만 종료한다. 화면 시험은 **실제 미복구 시 실패 코드를 반환**한다. 아래 두 명령은 하나가 실패하더라도 다른 쪽의 자료를 수집하도록 따로 실행한다.

```sh
PRODUCTION=1 node --import tsx packages/editor/tests/material-display-loss.mjs
```

```sh
GL=1 PRODUCTION=1 node --import tsx packages/editor/tests/material-display-loss.mjs
```

소실 전 조명의 방위각을 바꿔 반응을 확인한다. 소실 뒤 5초가 지난 시점에 다시 같은 조작을 한다. 구체 중앙부에서 RGB 중 한 채널이라도 4단계 넘게 변한 픽셀의 비율을 비교한다. 같은 조명에서는 차이 0.1% 미만, 조명을 바꾸면 15% 초과 조건을 쓴다. `display-loss.json`의 `post`는 소실 뒤의 조명 반응이다. `handoff`는 기존 캔버스에서 동일한 합성 선언과 카탈로그를 복원하고 미리보기 픽셀에 명암 차이가 있었음을 기록한다. 이 동작을 기존 화면의 자동 복구로 처리하지 않는다. WebGPU의 명시적 장치 파기와 WebGL 2의 확장을 통한 소실은 자연적인 드라이버 장애와 발생 원인이 다르다. WebGL 2는 소실 이벤트의 콜백을 완전히 벗어난 뒤 복원을 요청하고 실제 복원 이벤트가 없으면 정식 대조를 중단한다.

#### 전체 설치본의 2K 계산

[전체 설치본 2K](large.mts)는 2절의 `out/library`에서 실제 패키지를 읽고, 선택한 재질의 구체 예제와 같은 물리 범위와 입력 판인지 확인한다. [시편 계산](large-client.mjs)은 브라우저에서 WebGPU와 WebGL 2 장치를 각각 유지한다. 27개 단위로 브라우저를 다시 열어 첫 항목과 나머지를 분리하며 두 API의 계산 순서를 하나씩 바꾼다. 정상 종료한 묶음만 재개할 수 있다. `--probe`의 여섯 시편은 본 집계에서 제외한다. `node "$q/large-report.mjs" "$a" --partial`은 저장된 묶음만 임시로 집계한다. 972개 설치 상태별로 한 번씩 계산하므로 재질별 응답 시간 p95를 구할 수 없다.

[극값 재생](extremes.mts)은 `large-observations.jsonl`에서 선택한 상태를 설치본으로 재생하고, 채널별 지문과 처음 관측한 지문이 같은 경우에만 [위치별 대조](extremes.json)를 쓴다. 한 픽셀이라도 다른 채널과 법선 각도는 구분해 기록한다. 법선 각도는 두 색 맵에서 피복 바이트가 모두 양수인 경우만 센다. `verify.mjs`는 3×3 부분 영역에서 같은 위치의 CPU 결과를 다시 계산한다.

[주파수 원인](impact.mjs)은 기존 점수에 들어간 밝기와 법선의 대역별 오차를 분리한다. `collect`는 1K 전체 원장과 주 무늬 제거 결과가 모두 필요하다. `node "$q/impact.mjs" "$a"`는 진행 중인 격자만 보고하고 파일을 쓰지 않는다. 주파수 항목의 상한은 수학적 제약이다. 적합을 위한 새 파라미터로 쓰지 않는다.

[구체 응답 시간](../../../../../packages/editor/tests/material-latency.mjs)은 `Artifacts` 뒤의 시험별 폴더 안 `latency.json`에 쌓인다. `concrete_wall_005`의 거칠기를 30회씩 세 번 변경하고, 변경 뒤 처음 그린 결과와 다음 2048² 전체 출력을 구별한다. `GL` 환경 변수는 지정하지 않은 상태가 WebGPU다. 측정 전에 프로덕션 빌드를 준비한다. 새 측정용 사본에서 `improvement/sphere-webgpu.json`과 `improvement/sphere-webgl2.json`에 대응하는 파일을 사용한다. 이전 판의 두 결과는 `improvement/before`에 있다. 엔진만 되돌리는 3절은 구형 편집기 전체를 복원하지 않는다.

장면 측정은 `artifacts/catalog/04`를 사용한다. `baseline/work`에는 3절에서 복원한 변경 전 엔진이 필요하다. 기존 `timing/before`, `timing/after`, `timing/shortfall`과 `motion/before`, `motion/after`는 다른 경로에 보관한 뒤 **빈 측정 경로**로 실행한다. 이미 완료한 회차는 지문과 표본 수가 일치할 때만 재개한다. 새로 측정할 때 오래된 파일을 재사용하지 않는다.

```sh
node "$q/baseline.mjs" "$a" restore
node --import tsx "$q/frames.mts" before
node --import tsx "$q/frames.mts" after
node --import tsx "$q/motion.mts" before --full
node --import tsx "$q/motion.mts" after --full
node "$q/motion.mjs"
```

[결측 처리](retry.mjs)는 한 회차라도 유효한 GPU 표본이 570개 미만인 묶음만 한 번 보관하고 묶음 전체를 다시 측정한다. 유효하지만 느린 결과에는 이 규칙을 쓰지 않는다. 아래는 이번 측정에서 실제 결측이 있었던 장면이다. 새 측정에서는 해당 장면·API만 지정한다. 결측이 없으면 두 `frames.mts` 호출을 생략한다. 재측정 후에도 부족한 세 묶음에는 GPU 통과 판정을 내리지 않았다.

```sh
node "$q/retry.mjs" --archive
node --import tsx "$q/frames.mts" after legacy --full webgpu,webgl2
node --import tsx "$q/frames.mts" after wear --full webgl2
node "$q/retry.mjs"
node "$q/timing.mjs"
node "$q/timing-bounds.mjs" collect
```

[원시 프레임](timing/after/)에서 120프레임 예열 뒤 남은 600개로 회차별 p95를 낸다. 같은 API의 세 회차를 합치지 않는다. 저장한 지문은 측정 때의 빌드를 나타낸다. 이후 광택 조절을 복구한 `stained_pine`은 여섯 장면의 입력에 없다. 고정 장면 기록과 마지막 판의 전수 장치 시험은 판정 범위가 다르다. 변경된 전체 빌드를 별도 장치에서 같은 조건으로 확인해야 한다.

## 7. 독립 검증과 사람 평가

[계획 작성](acceptance.mjs)은 설치 원장, 원본 관측, 배정표와 광학 출처에 후보 식별자를 부여한다. 실행 빌드의 지문은 `implementation`으로 따로 제출한다. 새 후보를 보려면 서로 다른 경로를 사용한다. 계획 자체는 입력 관측을 만들지 않는다.

```sh
plans=$(mktemp -d)
node --import tsx "$q/acceptance.mjs" plan "$plans" > "$plans/status.json"
cmp "$plans/status.json" "$q/gates.json"
```

[평가 역할](splits.mjs)에 따라 `individual`, `validation`, `representative`, `holdout` 폴더를 분리한다. 각 폴더에는 아래 세 파일과 세 파일이 참조하는 로컬 자료가 들어간다.

|파일|제출자가 준비할 내용|
|---|---|
|`seal.json`|계획과 빌드 지문, 후보 고정 시각, 저자·조정 참여자·평가자, 제외할 출처와 지문 목록. 평가자는 저자와 조정 참여자에서 제외한다|
|`references.jsonl`|시편 ID와 역할, 출처·자산·물리 단위·판·파일 지문·확인 시각을 포함한 참조 목록. 개별 원본 재현은 지정된 원본 지문을 확인하고, 별도 시편은 사용 이력이 겹치면 거부한다|
|`measurements.jsonl`|시편·조건 ID와 장치, 실행판·측정 시각, 추출기 판, 증거 파일명·SHA-256, 순서가 고정된 일곱 항목. 실제 측정 누락은 0점과 구분한다|

[실수 맵 해독](raw-score.mjs)은 `everlight-emss-f32le/1` 형식의 대조군과 생성 측을 구분한다. 같은 원본·표면 조건과 물리 영역을 확인한 뒤 실제 선형 맵과 조명 결과로 점수를 다시 계산한다. 단순히 숫자 일곱 개만 제출할 수 없다. 지문과 판을 확인해도 장치가 주장대로 동작했거나 촬영이 독립이었다는 사실까지 보장할 수 없다. 시험 기관의 원자료와 실행 기록이 필요하다.

아래에서 `input`은 검증자가 제출한 네 폴더의 상위 경로다. 각 명령을 개별 실행해 실패와 미완료도 저장한다. 사람 평가에서 `panel`은 동의받은 평가자와 실제 자극물의 경로다.

```sh
node --import tsx "$q/splits.mjs" "$input"
node --import tsx "$q/acceptance.mjs" individual "$input/individual"
node --import tsx "$q/acceptance.mjs" validation "$input/validation"
node --import tsx "$q/acceptance.mjs" representative "$input/representative"
node --import tsx "$q/acceptance.mjs" holdout "$input/holdout"
node --import tsx "$q/blind.mjs" export "$panel"
node --import tsx "$q/blind.mjs" grade "$panel"
```

- [사람 평가](blind.mjs)의 `blind.json`에는 후보와 무작위 배정 시드, 참여자와 제외 이력, 재질군별 원본·생성 영상의 파일과 지문을 넣는다. 양쪽 장치의 정지·이동 영상을 모두 본 평가자만 유효하다. `export`가 `packets` 아래에 익명 HTML과 검토 자료를 만든다. [검토 화면](blind-review.html)에서 내려받은 응답을 `votes.jsonl`에 모은 뒤 `grade`를 실행한다. 중복 응답과 제외된 참여자는 집계에 들어갈 수 없다.
- `node --import tsx "$q/blind.browser.mts"`는 가상 입력으로 응답 UI만 확인한다. 실제 표로 합산하지 않는다. 이 워크트리에는 독립 촬영 자료나 사람 표가 없다. 따라서 [계획](gates.json)의 수신 건수는 여전히 0이다.
