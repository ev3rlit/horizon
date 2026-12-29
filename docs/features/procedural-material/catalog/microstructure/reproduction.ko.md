# 줄눈과 얼룩의 미세 구조 재현

[측정 결과](../microstructure.ko.md) · [추가 한도](../development.ko.md#micro) · [이전 관측](../improvement/reproduction.ko.md)

**2026-12-29 마감.** 이번 버전은 [후보 검산과 중단 시점](checkpoint.json)까지 보존한다. 1절은 저장된 원장으로 실행할 수 있다. 4절 전수 대조가 도중에 끝났으므로 5~8절은 후속 절차다. 최종 `report.json`과 설치 검산 자료는 아직 없다. 아래 `offline` 최종 검산은 후속 관측과 발행이 끝난 뒤에만 실행한다.

## 1. 저장한 선언과 근거 확인

워크트리 루트에서 Node.js 24, 저장소의 tsx와 esbuild를 사용한다. 아래 검산은 외부 접속이나 GPU가 없어도 가능하다. 실제 표면을 다시 굽는 방법은 2절부터 설명한다.

```sh
set -eu
d=docs/features/procedural-material/catalog
q=$d/improvement
u=$d/microstructure
c=examples/rendering/materials/catalog
s=examples/rendering/materials/sphere
a=artifacts/catalog/04
b=artifacts/catalog/04b

node_modules/.bin/tsc --noEmit -p "$u/tsconfig.json"
node_modules/.bin/tsc --noEmit -p "$q/tsconfig.evidence.json"
node --test "$u"/*.test.mjs
checkpoint=$(mktemp -d)
gzip -dc "$u/submissions-at-stop.jsonl.gz" > "$checkpoint/submissions.jsonl"
gzip -dc "$u/observations-at-stop.jsonl.gz" > "$checkpoint/observations.jsonl"
node --import tsx "$u/rebuild.mts" "$checkpoint"
node "$d/make-catalog.mjs" | cmp - "$c/data.ts"
```

- [재조립](rebuild.mts)은 이전 카탈로그에서 미세 구조를 제외한 원본별 선언과 등록된 계수만으로 모든 유효 후보를 다시 만든다. 캐시된 그래프의 바이트를 입력하지 않는다. 거절한 시도는 예산에 그대로 남긴다.
- [결과 검산](report.mjs)은 압축을 푼 원장의 순서와 해시, 원본·작업 격자·관측기, 후보별 개별 기준, 선택, 최종 재측정과 배포 내역을 확인한다. [판정식](decision.mjs)은 판정 직전의 점수와 원래 판정 사유를 보존한다. 80으로 반올림된 79.99999가 통과로 뒤집히지 않는다.
- [설치 검산](installation.mts)은 발행 전 모든 기본값과 변형, 제품 파일 및 이전 판을 다시 대조한다. `--previous`는 이번 미세 구조를 적용하기 직전의 목록을 재생한다. [이전 소스 역변환](previous.recipe.jsonl)은 파일 양쪽의 SHA-256을 확인한 뒤 관측기를 빌드하는 메모리 안에서만 수행한다. [실행 경로](../improvement/grid-client.mjs)는 워크트리의 실제 렌더러를 사용한다.
- `report.mjs offline`이 검증하는 것은 기록된 관측의 일관성이다. 화면과 사람에 대한 독립 판정, 기기 간 일반화, 반복 성능 인증은 별도다.

## 2. 개발 자료와 실행 조건

[첫 04B 재현 절차](../improvement/reproduction.ko.md)의 원본 캐시와 최종 그래프, CPU와 GPU 측정값이 `$a`에 있어야 한다. 원본의 외형을 참고하는 단계는 이 캐시만 사용한다. 제작 묶음은 이 자료에 의존하지 않는다. 이번 실행에는 Chrome 159.0.8154.113, Apple M1 Max, macOS, Playwright와 표시용 WebP 인코더를 사용했다. 브라우저를 사용하는 명령은 저장소 GPU 잠금을 공유한다. 한 번에 하나씩 실행한다.

마감 시점의 후보를 검산할 때는 1절을 사용한다. 새로 측정하려면 별도 작업 복사본에서 시작하고 `$b`에는 비어 있는 새 경로를 준다. 시행 시각, 기기, 실패, 제출 순서와 중복된 시도까지 포함하는 원장은 매 실행마다 달라질 수 있다. 3절은 현재 프로그램의 실험 순서를 설명한다. 초기 실패를 흉내 내거나 이전 원장의 사용량을 초기화하지 않는다.

- GPU는 매 제출의 그래프, 물리 범위, 그래프 지문과 일회성 수신 주소만 받는다. 참조 자료와 비교는 별도 관찰 프로세스에서 수행한다. 이전 카탈로그를 열어야 하는 후보 측정과 최종 설치판을 열어야 하는 재측정 사이에 카탈로그 판이 바뀐다.
- `GRID_WORKERS=4`는 CPU 측정 프로세스의 동시 상한이다. 동일 장치에 브라우저를 네 개 띄우지 않는다. 긴 측정 도중에는 카탈로그, 그래프 구현, 비교 함수와 관측기 소스를 고정한다.
- `freeze`는 결과를 새로 확정할 때 한 번 쓴다. 파일이 있으면 일치 여부만 검사한다. 기존 데이터가 있는 상태에서 `$a`와 `$b`를 혼동하지 않는다.

## 3. 원본과 네 공통 합성안 재관찰

아래 셸 블록은 1절의 변수를 이어서 쓰는 Bash 기준이다. 이전 판 카탈로그 생성부터 `data.ts`를 쓰므로 **새 작업 복사본**에서만 실행한다. 원본 자료가 없는 복사본에서는 `a`를 기존 캐시의 절대 경로로 지정한다. `stage.mts`가 원본과 중간 자료의 읽기 경로를 연결한다.

```bash
mkdir -p "$b"
node "$d/make-catalog.mjs" --previous > "$b/previous.ts"
cp "$b/previous.ts" "$c/data.ts"
export GRID_WORKERS=4
node --import tsx "$u/stage.mts" "$a" "$b" before
node --import tsx "$u/inputs.mts" "$a" "$b/input" 0 1
node --import tsx "$u/basis.mts" "$a" "$b"
node --import tsx "$u/filters.mts" "$b" 0 1
node --import tsx "$u/footprints.mts" "$b"
node --import tsx "$u/decompose.mts" "$a" "$b" 0 1
node --import tsx "$u/scan.mts" "$a" "$b" 0 1
node --import tsx "$u/survey.mts" "$a" "$b"
```

등록은 반드시 한 프로세스만 한다. `propose.mts`는 원장에 동일한 원본 ID·함수 판·닫힌 그래프가 있는지 확인한 뒤 새 조합을 먼저 기록한다. 링크 실패나 중단의 일련번호도 유지한다. `small.mts`는 128² CPU, `trial.mts`는 원본 격자 WebGPU에서 양쪽 변경·밝기만·높이만·대조의 네 상태를 모두 검사한다. 부분집합은 준비한 ID를 직접 넘긴다.

```bash
register_materials() {
  node --import tsx "$u/propose.mts" "$a" "$b" "$1"
}

measure_materials() {
  local stage=$1 path
  local -a subjects=()
  for path in "$b/$stage/neutral/"*.json
  do
    test -f "$path" || continue
    subjects+=("$(basename "$path" .json)")
  done
  test "${#subjects[@]}" -gt 0 || return 0
  node --import tsx "$u/small.mts" "$a" "$b" "$stage" 0 1 "${subjects[@]}"
  node --import tsx "$u/trial.mts" "$a" "$b" "$stage" "${subjects[@]}"
}

for stage in p4 p5 p6
do
  register_materials "$stage"
  measure_materials "$stage"
done

register_materials s7
node --import tsx "$u/anchor.mts" "$b" coarse
node --import tsx "$u/anchor.mts" "$b" native
for stage in p7 t7
do
  register_materials "$stage"
  measure_materials "$stage"
done

node --import tsx "$u/response.mts" "$a" "$b" 0 1
for stage in n5 n4 n6
do
  register_materials "$stage"
  measure_materials "$stage"
done

node --import tsx "$u/response.mts" "$a" "$b" 0 1 --repeat
register_materials r6
measure_materials r6
register_materials j6
measure_materials j6
node --import tsx "$u/swatches.mts" "$b" screen
node --import tsx "$u/rebuild.mts" "$b"
node "$u/check-screen.mjs" "$b" check
```

등록된 해가 다른 네 상태의 대조군으로 재사용될 때는 이전 일련번호를 그대로 쓴다. `s7`은 검출한 반복 간격 또는 방향을 먼저 적용해 적합의 출발점을 측정한다. `t7`은 유효한 영역 근거가 있는 경우에만 수행한다. `n6`은 개구부를 제외한 606개의 국소 기여를 분리한다. `r6`은 두 격자에서 모두 종합 비교가 가능한 569개에 같은 수치 적합을 재적용한다. 이때 1K 실측을 보정 기준으로 삼고 128²는 네 사분면 전체를 본다. `j6`은 양쪽을 분리했을 때 조건을 충족한 계수 중 동일한 기반을 공유하는 두 쌍을 결합할 수 있는 경우에만 수행한다.

`swatches.mts screen`은 두 격자 대조로 순위를 정한 뒤, 상위 후보부터 기존 24² 표본과 같은 색·거칠기 검색을 한다. 878개 전체와 같은 재료군 중 한쪽이라도 자기 원본을 잃으면 해당 순번을 제외하고 다음 후보를 확인한다. 원래 다른 원본이 더 가까운 경우에는 앞선 원본 수가 늘거나 거리 차이가 나빠져도 제외한다. 이 과정에서는 새 인자를 만들지 않는다.

이번 원장은 파일별로 먼저 제출한 소규모 시험과 이후 다시 제출한 계수를 함께 담는다. 완전히 새 실험에서 등록 순서가 달라지면 과거 원장과 같은 시행으로 표기하지 않는다. 실험을 확정하려면 별도 복사본에서 기존 결과 파일과 경로가 겹치지 않는지 확인하고 `check-screen.mjs "$b" freeze`를 한 번 실행한다. `verify`는 이미 확정한 두 파일과 비교한다. 해당 폴더의 기존 결과를 덮어쓰지 않는다.

<a id="resume"></a>
## 4. 선택해 설치한 선언으로 전체 재측정

**병합 이후의 기준.** 기존 후보와 동일한 소스에서 계속할 때는 피처 커밋 `7380e5e0`과 당시 설치한 의존성을 사용한다. 메인 병합판에서는 렌더러와 관측기 빌드가 바뀌었다. 메인에 대해 판정하려면 같은 엔진으로 전후 두 판의 관측 조건을 새로 고정한다. [이전 판 오프라인 검산](../improvement/reproduction.ko.md)은 별도 복사본에서 실행한다.

**중단 지점에서 이어 갈 때** 기존 실험 워크트리의 `artifacts/catalog/04`와 `artifacts/catalog/04b`는 로컬 측정 캐시다. Git에는 후보 원장과 선택 내역만 보존했다. 설치판은 이미 `after`까지 준비했으므로 `make-catalog.mjs`의 기본 출력과 `data.ts`를 1절처럼 대조한 다음 `capture.mts`부터 시작한다. 새 실험으로 다시 구성하는 경우에만 아래 첫 다섯 줄로 이전 판에서 전환한다.

중단된 `final/compare` 실행은 시작과 실패가 기록됐다. 관측기는 기존 112건을 읽으면 건너뛰고 새로 처리한 원본에만 완료를 기록한다. 따라서 후속 검증에서는 기존 `inspection/gpu`를 별도의 경로에 보관하고 빈 출력 폴더에서 878건을 모두 다시 대조한다. 제출 원장과 실패 기록은 유지한다. 새 엔진에서 관측기나 그래프 지문이 달라지면 원인을 확인하고 이전 판과 섞지 않는다.

```bash
node "$u/check-screen.mjs" "$b" verify
node "$d/make-catalog.mjs" --previous | cmp - "$c/data.ts"
node "$d/make-catalog.mjs" > "$b/new.ts"
cp "$b/new.ts" "$c/data.ts"
node --import tsx "$u/stage.mts" "$a" "$b" after

node --import tsx "$q/capture.mts" "$b/final" 0 1
node --import tsx "$q/appraise.mts" "$b" 0 1 final
node --import tsx "$u/controls.mts" "$b" 0 1
node --import tsx "$u/swatches.mts" "$b" compare
node --import tsx "$q/seeds.mts" "$b" 0 1
node --import tsx "$u/installation.mts" "$b"

node --import tsx "$u/full.mts" "$b" compare
node --import tsx "$u/full.mts" "$b" bands
node --import tsx "$u/full.mts" "$b" geometry
```

`compare`는 878개를 WebGPU와 WebGL 2에서 각각 이전 판과 설치판으로 실행한다. 1K는 가로세로를 강제로 정사각형으로 맞추지 않는다. 원본에 따라 1024 × 2048이나 1024 × 1023도 그대로 쓴다. `bands`는 원본, 이전 판과 설치판에서 얻은 크기별 밝기·법선 에너지와 첫 관측의 픽셀 지문을 대조한다. 대조군 270개는 선언과 각 출력의 동일성을 검사한다. `controls.mts`는 네 조절값을 수정하고 원복한 뒤 저장과 재열기까지 수행한다.

`geometry`는 같은 원본과 전후 WebGPU 격자를 한 번 더 읽는다. 압축 전 지문이 최초 측정과 일치해야 한다. 원본의 반복 축과 횟수, 결 방향을 관측하고 선언이 반영된 뒤의 실제 반복과 방향을 비교한다. `swatches.mts compare`는 878개 색·거칠기 벡터와 선택할 때의 최종 표본까지 대조한다. `seeds.mts`는 개발 시드 23, 37, 43, 59, 71에서 다시 굽는다. 이 결과는 선택에 쓰지 않는다.

`capture.mts`, `appraise.mts`, `small.mts`, `response.mts`, `controls.mts`의 `0 1`은 전체를 한 프로세스로 처리할 때의 인덱스와 총 수다. 여러 프로세스로 나눌 경우 각자 같은 총 수에 0부터 시작하는 서로 다른 인덱스를 준다. 같은 제출 원장에 쓰는 `propose.mts`에는 이 분할을 쓰지 않는다.

## 5. 실제 설치와 2K 구체용 맵

설치 작업은 빈 경로가 필요하다. `$b/library`가 없는지 확인한다. 크기와 설치 대조 스크립트에 두 번째 인자 `$b`를 넘겨 이번 결과를 이전 판과 분리한다.

```bash
test ! -e "$b/library"
node --import tsx "$c/publish.mts" "$b/library"
node --import tsx "$c/replay.mts" "$b/library" > "$b/replay.jsonl"
node --import tsx "$q/bytes.mts" "$b/library" "$b"
node --import tsx "$q/verify-bundles.mts" "$b/library" "$b"
node --import tsx "$q/large.mts" "$b" "$b/library" --current
node --import tsx "$u/axes-run.mts" "$b"
```

- 설치 전 903개 기본 선언과 94개 변형을 모두 본다. 추가 재료의 기본 상태 25개는 이미 이름 있는 상태에 포함되므로 설치 파일 수는 972개다. `--current`는 현 판의 그래프·설치 지문을 고정한다. 2K 측정은 다른 측정과 브라우저를 종료한 뒤 단독으로 진행한다.
- `large.mts`는 설치 파일에서 복원한 선언을 에디터 예제와 같은 경로로 2048²에 굽는다. 두 API마다 한 번씩 재며 순서를 교대로 바꾼다. 기기별 단일 관측이므로 편집 지연과 실시간 프레임 시간은 따로 측정해야 한다.
- `axes-run.mts`는 구체 예제의 편집 경로에서 한 변 33 mm, 128²로 고정해 네 조절값을 바꾸고 0으로 되돌린다. 608개에 대해 두 API로 각각 7개 상태를 확인한다. 색·불투명도·법선·높이·가림·표시 거칠기·금속도를 채널별로 비교한다. 미세 요철의 축소 분산은 표시 거칠기에 영향을 줄 수 있다. 높이의 양 끝값도 비교해야 같은 8비트 코드에 가려지는 변화를 잡을 수 있다.

## 6. 결과 검산과 화면 확인

처음 결과를 확정할 때만 `node "$u/report.mjs" "$b" freeze`를 사용한다. 검산에 실패하면 해당 기록부터 확인한다. 파일을 지우거나 수치만 교체하지 않는다. 캐시와 같은 판의 결과가 저장돼 있으면 아래 명령으로 재대조한다.

```bash
node "$u/report.mjs" "$b"
node "$u/report.mjs" offline
node --import tsx "$u/installation.mts" offline
node --import tsx "$u/rebuild.mts" offline
node "$u/gallery.mjs" "$b" build
node "$u/gallery.mjs" "$b" check
node --import tsx "$u/gallery.browser.mts" "$b"
SWATCH_JOBS=3 node --import tsx "$s/swatches.mts"
SWATCH_JOBS=3 node --import tsx "$s/swatches.mts" --check
node packages/editor/tests/material-sphere.mjs
GL=1 node packages/editor/tests/material-sphere.mjs
```

`$b/inspection/index.html`을 로컬에서 열면 같은 조명 아래 원본과 두 판의 표면을 나란히 볼 수 있다. 관찰용 WebP를 포함하는 `gpu` 폴더도 같은 위치에 둔다. `#brick_wall_11`처럼 주소 끝에 원본 ID를 붙일 수 있다. 브라우저 검사는 이름 검색과 필터별 건수, 세 조명, 확대 상태에서의 동시 이동, 직사각형 표본, 근거 부족 표시와 좁은 화면을 확인하며 외부 요청이 있으면 실패한다. 주소에 원본 ID가 없을 때 첫 화면은 반복축과 횟수를 새로 맞추고 세 검사에서 모두 통과한 재질 중 1K 종합 개선 폭이 중앙에 있는 사례를 연다. 짝수일 때는 두 중앙값 중 작은 쪽이다. 조건을 만족하는 사례가 없으면 반복을 복원한 사례, 다음으로 1K가 개선된 사례에서 찾는다. 세 검사는 1K WebGPU, 1K WebGL 2와 128² CPU의 개발 판정이다. 구체 편집은 [예제](../progress.ko.md#sphere)에서 확인한다.

미리보기 목록의 구체 그림은 같은 판의 선언으로 만든다. 저장소와 같은 `cwebp` 1.6.0을 쓴다. 현재 파일만 검산할 때는 `--check`를 붙인 명령만 실행한다. 모든 GPU 작업과 에디터 브라우저 시험은 한 장치에서 순차 실행한다.

## 7. 판별 실행 계획 확인

이전 판과 이번 판을 헷갈리지 않도록 `--microstructure`를 명시한다. 이전 판의 인수 요청과 시점별 계획은 `improvement`에 유지한다. 처음에는 별도의 `microstructure` 위치에 계획을 저장하고, 이후에는 검산만 한다.

```bash
node --import tsx "$q/acceptance.mjs" plan --microstructure > "$b/gates.json"
if test ! -e "$u/gates.json"
then
  cp "$b/gates.json" "$u/gates.json"
fi
cmp "$b/gates.json" "$u/gates.json"
node --import tsx "$q/planning.mts" --microstructure
node --import tsx "$q/planning.mts" --microstructure --verify
node --import tsx "$q/planning.mts" --verify
```

`acceptance.mjs`, `splits.mjs`, `blind.mjs`를 현 판으로 실행할 때는 마지막에 `--microstructure`를 붙인다. [봉인 검증](../improvement/acceptance.mjs)은 저장한 현 판의 972개 설치 지문과 재생 결과를 읽어 후보 지문과 집합별 계획 지문을 다시 구한다. 시험 대상과 판정 기준은 두 판이 같다. 계획 파일에는 관측을 채우지 않는다.

`planning.mts`는 실제 기본 선언 903개 × 두 실행 능력 × 네 시점으로 7,224건을 산출한다. 결과는 장치 능력에 따른 메모리와 작업량 추정이다. 대표 여섯 재질의 거칠기 수정에서 재사용한 연산과 다시 계산한 연산을 구분하고, 빈 캐시로 계산한 결과와 픽셀을 비교한다. `--microstructure`를 빼고 검산하면 입력 선언에서 이번 미세 구조를 제외한 상태로 첫 04B 기록과 대조한다.


## 8. 구체를 편집한 뒤 화면에 다시 그릴 때까지

[편집 지연 검사](../../../../../packages/editor/tests/material-latency.mjs)는 프로덕션 에디터의 실제 슬라이더에 입력한다. WebGPU와 WebGL 2에서 각각 같은 해상도와 동작을 쓰고, 편집당 새 맵이 화면에 그려진 첫 프레임과 2048²가 끝난 프레임을 구별한다.

- `concrete_wall_005`에서 이전 판과 같은 거칠기 입력을 반복한다. 이전 판에도 같은 항목이 있는 경우에만 전후 성능을 비교한다.
- `brick_wall_11`, `bark_willow_02`, `overgrown_concrete_pavers`는 순서대로 줄눈만 사용한 경우, 얼룩만 사용한 경우, 두 함수를 함께 사용한 경우다. 기존에 사용하던 사례 두 개와 두 함수를 함께 쓰는 이전 선언 중 연산 수가 가장 많은 하나를 골랐다. 편집할 때마다 밝기 강도, 법선 깊이, 밝기 간격, 법선 간격 중 하나만 바뀌어야 한다.
- 각 재질과 API별로 120프레임을 예열하고 시점 이동과 확대를 포함한 600프레임, 이어서 30회 편집을 측정한다. 새로 고친 화면에서 같은 절차를 두 번 더 수행한다. 한 회차의 p95는 정렬한 30회 중 29번째, 최종 수치는 세 회차 p95의 중앙값이다. 장면 전체의 GPU 제출 시간, 카탈로그 전 재질의 편집 지연과 구별한다.

확정한 기록의 검산은 `node "$u/interaction.mjs" offline`이다. 새로 측정할 때는 6절에서 확인한 선언과 미리보기로 에디터를 빌드하고 다른 CPU·GPU 시험이 끝난 뒤 진행한다. `run`은 저장소의 GPU 잠금을 잡고 새 사례만 차례로 실행한다. `freeze`는 처음 기록을 확정하는 경우에만 쓰며 기존 기록에 덮어쓰지 않는다.

```bash
npm --prefix packages/editor run build
node --import tsx "$u/interaction.mjs" "$b" run
node "$u/interaction.mjs" "$b" freeze
node "$u/interaction.mjs" offline
```
