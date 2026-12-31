# Virtualized GI v1 · 04 측정 재현

[실제 진행과 변경 횟수](../../measurements.ko.md) · [측정 계약](../../verification.ko.md#quality) · [03 고정 입력](../03/run.ko.md)

아래는 재현용 명령 목록이다. 실행을 마친 범위와 중단된 작업은 [05 인계](05-handoff.ko.md)에 구분했다. 특히 C6의 전체 제품 촬영·성능 행렬과 2·3회차 정지층은 실행하지 않았다. 종료할 때 저장된 자료만 다음 명령으로 다시 확인했다.

```sh
e=docs/features/virtualized-gi/v1/evidence/04
node --import tsx "$e/ledger.mjs" V0
node --import tsx "$e/overview.mjs" A01-A01 V0 C4 C5
node --import tsx "$e/storage.mjs" V0
node --import tsx "$e/contact.mjs" C5 C6
node --import tsx "$e/stages.mjs" C5 C6
for label in C2 C3 C4 C6; do node --import tsx "$e/quality.mjs" "$label"; done
node --import tsx "$e/report.mjs" V0 C2 C3 C4 C5 C6
node --import tsx "$e/version.mjs" verify C6
```

저장소 루트, Node 22.16.0과 저장소의 `tsx`, Vite, Playwright, 설치된 Chrome을 사용한다. `실행명`은 변경 원장과 동결한 실행본을 식별한다. 이미 있는 원시 파일을 덮어쓰지 않는다. 독립 재측정에는 새 출력 이름을 지정한다. 캡처·표시·GPU 시간은 서로 대체하지 않는다.

## 실행 전 검산

```sh
p=docs/features/virtualized-gi/v1
e="$p/evidence/04"
v="$p/evidence/03"
a=artifacts/virtualized-gi/03/20261231-v0
o=artifacts/virtualized-gi/04
mkdir -p "$o/preflight"
node --import tsx "$v/receipt.mjs" "$a" > "$o/preflight/v0.json"
cmp "$o/preflight/v0.json" "$v/v0.json"
node "$p/evidence/01/scope.mjs" . > "$o/preflight/source.json"
node --import tsx "$p/evidence/01/observations.mjs" artifacts/hybrid-lighting/04 > "$o/preflight/reference.json"
cmp "$o/preflight/reference.json" "$p/evidence/01/observations.json"
```

`scope.mjs`는 현재 소스를 기록한다. 수정 뒤에는 V0와 달라야 한다. `receipt.mjs`는 별도로 보존한 03 실행본을 검산한다. `observations.mjs`는 필름을 다시 추적하지 않고 저장된 타일, 시드와 표본 구간, 첫 적중을 검산한다. 비교용 원본은 `artifacts/hybrid-lighting/04`에 있어야 한다. [01 원장](../01/observations.json)에 없는 시각이나 구간은 R이 없다.

## 실행본과 기준 관측

```sh
node --import tsx "$e/build.mjs" recompilation standalone editor
bash "$e/check.sh" V0
node --import tsx "$e/matrix.mjs" V0 timing
node --import tsx "$e/matrix.mjs" V0 layers
node --import tsx "$e/product.mjs" V0
node --import tsx "$e/lab.mjs" V0 still A01 tower-fhd,basin-fhd,tower,basin,detail
node --import tsx "$e/original.mjs" A01
node --import tsx "$e/original-summary.mjs" A01
node --import tsx "$e/ledger.mjs" V0
node --import tsx "$e/intervals.mjs" V0
node --import tsx "$e/quality.mjs" V0
node --import tsx "$e/balance.mjs" V0 V0
node --import tsx "$e/report.mjs" V0
node --import tsx "$e/maps.mjs" V0
```

- `build.mjs`는 `tsconfig.json`의 패키지 경로를 통해 로컬 소스를 빌드한다. 04의 제품 실행은 `artifacts/virtualized-gi/04/<실행명>/{standalone,editor}`에 둔다. V0만 `$a`에서 읽는다. A01은 기존 대기를 포함해 별도 실행하며 A와 혼합하지 않는다.
- `matrix.mjs <실행명> timing V,A,B tower-fhd,basin-fhd,tower,basin,detail webgpu,webgl2 1,2,3 standalone <출력명>`이 기본값이다. `layers`는 1회다. `product.mjs <실행명> <관측들> <API들> standalone,editor edit <출력명>`은 각 호스트의 실제 컨트롤과 새 브라우저를 사용한다. `original.mjs <실행명> <관측들> <API들> <반복들>`는 A01이다.
- [장치 입장](device.mjs)은 [기존 보호 절차](../../../../rendering/precomputed-lighting/evidence/04/browser.mjs)를 공유한다. 입장 전에 다른 작업이 장치를 점유한 경우에만 다시 기다린다. 입장 후 90초를 넘기지 않는다. 시간 초과 시 같은 측정에 행을 덧붙이지 않는다. `series.mjs`는 같은 입장 절차를 사용하는 명령만 순차 호출한다.
- [원시 시계열](raw/)은 압축한 JSON이다. A01은 [별도 검산](original-summary.mjs)을 거친다. [구간별 시간](timing/)은 새 실행본으로 정책을 바꾸는 동안의 직접 화면을 포함한다. `valid`는 입력과 제출·완료 근거가 온전하다는 뜻이다. `strict`가 `unselected-startup`이면 전 시점에 해당 정책이 활성화되지 않았다. 표시 장치가 실제로 보여 준 시각은 `unknown`이다.
- 네이티브 선형 레이어 원본과 영수증은 `artifacts/virtualized-gi/04/<출력명>/layers/`에 있다. `quality.mjs`는 각 관측 전체의 A·B·V와 정지 R을 함께 검증한다. [오차와 임계값](quality/), [요약](reports/), [지지율과 선형 I 시각화](maps/), [실제 제품 화면](product/)을 별도로 남긴다.

## 진단과 변경 확인

고정된 실행본을 만드는 명령은 원본 소스로 돌아간 별도 검증용 사본에서 최초 한 번만 실행한다. 현재 워크트리에서 완료한 실행명에 새 빌드를 덮어쓰면 영수증이 무효다.

```sh
node --import tsx "$e/lab.mjs" V0 build
node --import tsx "$e/lab.mjs" V0 track V
node --import tsx "$e/lab.mjs" V0 split B tower webgl2
node --import tsx "$e/lab.mjs" V0diag build
node --import tsx "$e/lab.mjs" V0diag controls V
node --import tsx "$e/lab.mjs" V0diag screenOff V
node --import tsx "$e/lab.mjs" V0curve build
node --import tsx "$e/lab.mjs" V0curve curve V
node --import tsx "$e/lab.mjs" V0pairs build
for method in pairGrid pairSurface pairOrdered pairSum; do
  node --import tsx "$e/lab.mjs" V0pairs "$method" V
done
node --import tsx "$e/paired.mjs" V0pairs webgpu
node --import tsx "$e/study.mjs" V0 V0diag
node --import tsx "$e/sweep.mjs" V0 V0diag
node --import tsx "$e/ceiling.mjs"
node --import tsx "$e/room.mjs" V0 build
node --import tsx "$e/room.mjs" V0
node --import tsx "$e/stages.mjs" V0 V0diag V0pairs V0curve
```

[단계 측정기](lab.mjs)는 제품의 동일 관측에 진단용 출력과 시각 기록을 추가한다. `controls`는 같은 행에서 셀·반사·확산과 기존 복원식을 분리한다. `screenOff`는 하늘과 직접 조명을 유지하고 화면 반환항만 끈다. `curve`는 행이 바뀔 때 전체 크기를 다시 읽어 판정하므로 처리량을 측정할 수 없다. `union`은 두 행의 개별 지지와 함께 읽은 지지를 같은 픽셀에서 대조한 뒤 원상복구한다. `pair*`는 동결한 원장과 동일 비용에서 논리 주소와 위치를 대조한다. 이 모드의 시간 제한과 실제 제품의 수렴 기한은 다르다. [기하 대조](study/)는 첫 적중 자료를 사후에만 읽는다. 제품의 입력이나 2초 판정에 쓰지 않는다.

각 변경은 [한정 경로의 원본 지문과 패치](changes/)를 보관한다. `version.mjs start`와 `finish`가 시도당 한 번씩 파일을 만든다. `version.mjs verify`는 해당 버전의 변경 패치와 현재 소스의 지문을 확인한다. [시험 출력](tests/)은 `bash "$e/check.sh" <실행명>`에 대응한다. 실행명과 변경 번호는 [변경 원장](../../measurements.ko.md)을 따른다. 동일 후보의 추가 기기 진단에 변경 번호를 새로 주지 않는다.

## 작업 범위와 실험 재현

`V0`는 03에서 보관한 실제 실행본이다. C1의 부호 검사는 기각했고 C2에서 앞면 수치 오차 경계를 고쳤다. C1과 C2의 변경 이력은 각각 [변경 전 지문](changes/C1/before.json)과 [C2 시작 지문](changes/C2/before.json)을 따른다. 새 소스로 옛 이름의 빌드를 만들어 원본을 대체하지 않는다. `version.mjs start` 전에 측정 원장에 가설을 기록했고, `finish`와 `verify`로 해당 파일만 확인했다. 이전 버전을 검사할 때는 [한정 경로 패치](changes/)와 `artifacts/virtualized-gi/04/Cn/source/{before,after}`가 대응한다. 원래 워크트리에 다른 변경이 남아 있으므로 HEAD 하나로 같은 실행본을 특정할 수 없다.

```sh
# 사용한 시험 묶음. 시험 영수증은 이름을 다시 쓰지 않는다.
for tag in C1 C2 C3 C4 C5 C5repeat C6; do
  bash "$e/check.sh" "$tag"
done
bash "$e/interfaces.sh" C6
node --import tsx --test "$e/measurement.test.mjs"
node --import tsx --test tests/docs.test.ts
node --import tsx "$e/version.mjs" verify C6
node --import tsx "$e/build.mjs" C6 standalone editor
node --import tsx "$e/room.mjs" C6 build
node --import tsx "$e/lab.mjs" C6 build
node --import tsx "$e/lab.mjs" C6snapshot build
```

`interfaces.sh`는 배포용 `dist/core/api.json`을 덮어쓰지 않도록 `--output`으로 별도 색인을 만든다. CLI는 현재 패키지 색인을 읽는다. `source.log`의 `main`이 검사 시점의 이 워크트리다. `scope.mjs .`의 표준 출력은 `main`과 비교본의 두 항목을 포함한다. V0 소스와 대조할 때 `main`만 꺼내고 별도의 HEAD 차이를 표시했다.

```sh
node --import tsx "$e/room.mjs" C6
node --import tsx "$e/contact.mjs" C1 C1pixel C2 C3 C3redo C4 C5 C6
node --import tsx "$e/lab.mjs" C6 controls V tower-fhd,basin-fhd
node --import tsx "$e/lab.mjs" C6 screenOff V
node --import tsx "$e/lab.mjs" C6 union V tower-fhd,basin-fhd webgpu
node --import tsx "$e/lab.mjs" C6 curve V tower-fhd,basin-fhd,tower,basin,detail
node --import tsx "$e/lab.mjs" C6snapshot split B,V tower,basin webgl2
node --import tsx "$e/stages.mjs" C6 C6snapshot
node --import tsx "$e/visits.mjs" V0diag C6 webgpu
node --import tsx "$e/visits.mjs" V0diag C6 webgl2
```

- `room`은 같은 캡처를 고정해 1 cm와 0.5 mm 뒤, 앞면, 거리·모멘트·기저를 대조한다. [판정기](contact.mjs)가 유효 신호, 거리, 방향과 진단 순서를 확인한다. 초기 실패를 재실행 결과로 덮어쓰지 않는다.
- `snapshot`은 추가 진단 레이어를 시작과 정지한 마지막 읽기에서만 실행한다. 상시 진단이 갱신 비용에 영향을 주는지 분리한다. `snapshot* pairs` 계열을 만들 때는 다음 변경안의 원본 해시를 검산해 해당 시점의 소스로 복원한다. 기존 실행본과 별개의 진단 빌드다.
- `pairSurface`에 넘기는 마지막 인수는 처음 타일을 256으로 나눈 번호다. 순서가 바뀐 C6에서는 과거의 연속 구간과 같은 입력이라고 간주할 수 없다. `pairFirst`는 각각의 실제 방문 순서에서 처음 유효한 요청이 생긴 묶음만 고정한다. 첫 요청이 만들어지기 전의 실패도 기록한다. 두 경우 모두 모든 예정 행이 게시돼야 해당 묶음의 점수를 채택한다. `visits.mjs`는 처음 8,160개 타일을 순서와 무관하게 대조하고 다음 순회의 32개를 별도로 둔다. 이 검사는 표면 관측에만 적용되며 조명 기여 검사는 [원본 첫 적중](../01/observations.json)을 쓴다.

```sh
node --import tsx "$e/lab.mjs" C4snapshotQpairs pairSurface V basin-fhd webgpu C4block8 8
node --import tsx "$e/lab.mjs" C4snapshotQpairs pairSurface V basin-fhd webgpu C4block16 16
node --import tsx "$e/lab.mjs" C4snapshotQpairs pairSurface V basin-fhd webgpu C4block24 24
for tag in C5snapshotFirstpairs C6snapshotFirstpairs; do
  node --import tsx "$e/lab.mjs" "$tag" build
  node --import tsx "$e/lab.mjs" "$tag" pairFirst V basin-fhd,tower-fhd webgpu
done
node --import tsx "$e/matrix.mjs" C4 timing V basin-fhd,tower-fhd webgl2 1,2,3
node --import tsx "$e/matrix.mjs" C5 timing V basin-fhd,tower-fhd webgl2 1,2,3
node --import tsx "$e/bounds.mjs" C4 C5
node --import tsx "$e/bounds.mjs" C4fences
node --import tsx "$e/fences.mjs" C4fences
```

[비용 확인](bounds.mjs)은 타이머를 **발생한 제출**에 귀속한다. 제출마다 다시 보고한 결과를 중복 집계하지 않는다. WebGL 2의 전체 경과 시간은 주 화면과 갱신으로 나누어 계산할 수 없다. `foreground-only`의 허용은 직전 제출에서 확인한 새 표본 한 개가 단 하나의 작업에만 쓰였는지 별도로 검사한다. [구간 합집합](intervals.mjs)은 실측 중첩을 보존한다. 필터와 화면 출력 구간이 정확히 같을 때 두 값의 합을 GPU 시간으로 보고하지 않는다.

## 첫 표시와 메모리 진단

```sh
mkdir -p "$o/logs/profiles"
node --cpu-prof --cpu-prof-dir="$o/logs/profiles" --cpu-prof-name=projection-c5.cpuprofile --import tsx "$e/projection.mjs" C5
for n in 1 2 3; do
  for lang in wgsl glsl; do
    node --import tsx "$e/linking.mjs" C5fresh tower-fhd,basin-fhd "$lang" "$n"
  done
done
node --import tsx "$e/startup.mjs" C5fresh
node --import tsx "$e/allocations.mjs" V0
node --import tsx "$e/storage.mjs" V0
```

`projection`과 `linking`은 GPU 작업이 없다. 메모리 진단은 별도 브라우저에서 실제 A → V → 편집 → 원복 → A → V를 실행한다. [할당 계측](allocation-probe.mjs)은 생성·크기 변경·반환을 객체별로 한 번씩 센다. 레이어와 상주 페이지의 예약량을 GPU 객체 위에 더하지 않는다. `Runtime.getHeapUsage` 앞뒤의 할당 판·장치 세대·정책·화면 키가 같은 경우에만 JS 힙 사용량, 배경 저장소와 텍스처·버퍼 크기를 같은 표본으로 집계한다. V의 최대 동시 표본에서 첫 A의 최대 동시 표본을 뺀 값은 진단치다. 네이티브 힙과 드라이버 내부의 할당·지연 회수가 보이지 않아 물리 메모리 합격을 증명할 수 없다.

## 이동 중 광량과 원본 데이터

```sh
node --import tsx "$e/movement.mjs" V0 webgpu,webgl2 tower-fhd,basin-fhd,tower,basin,detail V,A,B start,end V0Native
node --import tsx "$e/motion-report.mjs" V0Native V0
node --import tsx "$e/overview.mjs" A01-A01 V0
```

[이동 진단](movement.mjs)은 동결된 실행본이 `layers=1`에서 연 실제 세션과 원래 재생기를 사용한다. 화면과 레이어를 계산하는 코드는 그대로 두고 진단 루프 입구에서만 재생 주체를 바꾼다. 진단 원본과 삽입 후 파일의 지문을 모두 저장한다. `start`는 빈 캐시부터 재방문까지, `end`는 재방문부터 편집·원복까지 연속된 각 720프레임이다. `end` 첫 재방문의 화질 표본은 집계하지 않는다. 이 두 독립 검사를 한 세션처럼 잇지 않는다. 성능·첫 조작·실제 표시 지표에는 이 자료를 쓰지 않는다.

촬영한 R이 있는 `0, 1, 2, 119, 359, 719`에서만 선형층을 꺼낸다. 편집은 해당 편집의 R, 나머지는 같은 카메라와 시각의 미편집 R 두 개를 검산한다. 전체 영역과 고정 ROI의 분자·분모, 합산 위반 수, 네이티브 전 화소의 두 휘도와 지지 등급을 담은 바이너리 지문을 기록한다. 원시 시계열을 [이동 보고서](motion-report.mjs)에서 교차 검증한다. A·B의 기존 잔차 분리와 V의 독립층을 구분한다. 대표 시점 여섯 개로 720장의 화질을 추정하지 않는다. [최초 이동 진단](movement/V0/)에서는 큰 배열을 디버깅 채널의 문자열로 전달했다. 시간 제한에 걸린 결과까지 보존한다. 이후 별도 진단은 해당 브라우저에서 생성한 고정 크기 배열만 로컬로 보내며 같은 기한과 표본 수를 유지한다.

선형 정지층은 `artifacts/virtualized-gi/04/<실행명>/layers/`의 원시 `.f32`, `.u8`, `.i8`다. [저장 공간 공유](share-layers.mjs)는 완료된 C1~C6 자료 중 크기와 해시가 같은 사본만 파일시스템 복제한다. 원본과 복제본의 해시를 검산하고 독립 파일을 보존한다. 03 실행본, V0 원시층, 판정·촬영 데이터에는 쓰지 않는다. 실행 중 캐시나 조명 베이킹에 쓰지 않는다.
