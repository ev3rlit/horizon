# V0 관측 재현

저장소 루트에서 같은 소스로 두 호스트를 빌드한다. 아래 명령은 독립 실행본과 에디터에 각각 새 디렉터리를 쓴다.

```sh
vgi=docs/features/virtualized-gi/v1/evidence/03
reference=docs/features/rendering/precomputed-lighting/evidence/03
out=$(mktemp -d /tmp/everlight-gi.XXXXXX)
node_modules/.bin/vite build --config examples/rendering/spatial-scan/vite.config.ts --outDir "$out/standalone"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$out/editor"
node --import tsx --test "$vgi/collect.test.mjs" packages/rendering/tests/virtualized-gi/p5.test.ts
```

## 한 관측을 확인하는 방법

실제 장치가 있는 Chrome에서 GPU 작업 한 건씩 실행한다. [기존 장치 잠금](../../../../rendering/precomputed-lighting/evidence/04/browser.mjs)을 쓰며 잠금 대기를 제외한 각 작업은 90초 이내로 제한한다. 전원 상태를 확인했다면 `EVERLIGHT_POWER`에 실제 값을 설정한다. 설정하지 않으면 미확인으로 남는다.

```sh
node --import tsx "$vgi/run.mjs" --root "$out/standalone" --host standalone --api webgpu --observation tower-fhd --policy V --run 1 --ui --pixel --out "$out/observations"
node --import tsx "$vgi/run.mjs" --root "$out/editor" --host editor --api webgl2 --observation detail --policy V --run 1 --ui --out "$out/observations"
node --import tsx "$vgi/run.mjs" --root "$out/standalone" --host standalone --api webgpu --observation tower-fhd --policy V --run 1 --frames 240 --out "$out/observations"
```

- `--ui`는 빈 캐시에서 시작해 이동, 편집, 원복, A·B·V 전환, 닫기와 다시 열기를 수행한다. 첫 화면은 직접광 A다. 실제 제품 캔버스의 원본 크기와 PNG 크기를 검산한다. `--pixel`은 V로 전환한 뒤 한 픽셀의 진단 레이어를 확인한다. `--cycles 20`을 더하면 편집과 원복을 각각 20번 실행한다. `control.inputMs`와 `changedMs`는 브라우저 입력과 첫 변경 프레임의 완료 통지 시각이다. 모니터에 실제로 나타난 시각은 별도 계측이 필요하다.
- `--frames`는 구간당 프레임 수다. 720 미만은 연결 확인용이다. 링크나 페이지 준비가 관측 구간보다 길어 V를 확인하지 못하면 실패 기록을 보존한다. 더 긴 구간을 새로 시작할 때도 모든 준비 프레임이 기록된다.
- `--layers`는 정지 7.68초의 네이티브 진단이다. 선형 RGB 4종, 표면 마스크, 지지율, 우세 행과 지분을 기록한다. V는 직접광과 전체를 독립적으로 출력하고 허용 오차를 넘긴 채널 수를 보관한다. 이 실행에는 화면 표시 성능을 매기지 않는다.

## 04의 시간 원장

```sh
for api in webgpu webgl2; do
  for shot in tower-fhd basin-fhd tower basin detail; do
    for trial in 1 2 3; do
      for policy in A B V; do
        node --import tsx "$vgi/run.mjs" --root "$out/standalone" --host standalone --api "$api" --observation "$shot" --policy "$policy" --run "$trial" --frames 720 --out "$out/timing"
      done
    done
  done
done
```

각 실행은 `cold`, `revisit`, `edit`, `undo` 순서로 같은 월드를 유지한다. `.json.gz` 안의 `raw`가 원시 이벤트이고 `timing.phases`가 구간별 원장이다. [수집기](collect.mjs)는 원본 카메라를 다시 재생해 지문과 6개 활성 크기를 대조한다. GPU 타이머는 원래의 장치 세대·제출 ID에만 연결하며 겹치는 구간은 합집합으로 센다. 에디터의 시간 측정에는 위 명령의 `--root`와 `--host`를 함께 바꾸고 별도로 집계한다.

- `timing.events`에서 최초 제출, V 계획, 실제 선택, 타일 수집, 수요, 허용, 완료, 게시와 화면에 연결된 셀을 구분한다. 선택 페이지가 준비되기 전 V 계획이 실행되면 `reason=pending-selection`, `pathUsed=null`로 남긴다. 이 행은 경과 시간에 포함하고 V 적용 수에서 제외한다. `strictPolicy=unselected-startup`은 02의 모든 행에 선택 증명이 있는 조건을 충족하지 못한다.
- 준비 이후 A로 되돌아가거나 선택 판·제출·수신면·조도 패스가 일치하지 않으면 거부한다. `display.unknown`, GPU 시간 `null`, 작업별 물리 할당이 불완전한 메모리 기록은 목표 달성을 입증하지 않는다. 실패한 시간 구간을 이어 붙이지 않는다. 재시도에는 새 출력 경로를 쓴다.

## 04의 선형 광량 비교

```sh
shot=tower
api=webgpu
for policy in A B V; do
  node --import tsx "$vgi/run.mjs" --root "$out/standalone" --host standalone --api "$api" --observation "$shot" --policy "$policy" --run 1 --layers --out "$out/layers"
done
node --import tsx "$reference/reference.mjs" --observation "$shot" --render --out "$out/reference"
mkdir -p "$out/scores/$api"
base="$out/layers/standalone-$api-$shot"
node --import tsx "$reference/score.mjs" --observation "$shot" --a "$base-A-1-layers.json" --b "$base-B-1-layers.json" --v "$base-V-1-layers.json" --reference "$out/reference/$shot/cold/still/"pair-*.json --out "$out/scores/$api/$shot.json"
```

R은 두 시드의 CPU 256 SPP 완전 표본이다. `--render`를 생략하면 계획만 출력한다. 재개로 `pair-*.json`이 여러 개라면 해당 실행에서 출력한 경로 하나를 쓴다. 같은 API의 다섯 관측을 모두 채운 뒤 `node --import tsx "$reference/score.mjs" --summary "$out/scores/$api"`로 집계한다. [비교기](../../../../rendering/precomputed-lighting/evidence/03/score.mjs)는 입력·두 시드·각 표본 수와 파일 지문을 확인하고 V의 오차를 A·B 양쪽의 상한과 비교한다. 진단 표면 마스크와 독립 중심 광선의 불일치를 별도로 센다. 정지 한 장의 지지율만으로 2초 이내 수렴, 이후 유지 또는 이동 전수의 품질을 판정하지 않는다.

<a id="receipt"></a>
## V0 보관본 검산

[03 기록](../../progress.ko.md)에 사용한 두 실행본과 아홉 개의 완료된 브라우저 작업을 같은 로컬 보관 경로에서 대조한다. 제품 원본이 없으면 위의 작업을 새 경로에서 실행한다. `receipt.mjs`는 빌드별 파일과 캡처의 지문을 확인하고 원본 버퍼의 픽셀 수 및 시간 원장의 이벤트를 다시 계산한다. `display`의 `steps`는 동작, 경로, 누적 게시, 해당 제출의 연결 행 순이다. 값이 없으면 `null`이다.

```sh
v=docs/features/virtualized-gi/v1/evidence/03
raw=artifacts/virtualized-gi/03/20261231-v0
node --import tsx "$v/receipt.mjs" "$raw" | diff -u "$v/v0.json" -
node --import tsx "$v/../01/composition.mjs" --v0 | diff -u "$v/composition.json" -
node "$v/../01/scope.mjs" . | node -e 'const s=JSON.parse(require("fs").readFileSync(0)).main; console.log(JSON.stringify({head:s.head,api:s.api,modules:s.modules,digests:s.digests},null,2))' | diff -u "$v/source.json" -
```

V0에서는 `--ui`를 독립 실행본 WebGPU `tower-fhd`, WebGL 2 `basin-fhd`, 에디터 WebGL 2 `tower-fhd`에 사용했다. 에디터 WebGPU `detail`은 `--ui --pixel`이다. 독립 실행본에서 두 API의 `tower-fhd`·`basin-fhd` 네 경우에 `--layers`를 실행하고 WebGPU `tower-fhd`에 `--frames 520`을 실행했다. 모두 `--policy V --run 1`이다. 짧은 시간 원장과 준비 중 실패는 정식 비교에 포함하지 않는다.
