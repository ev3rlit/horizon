# TALUS v5 · 04 실기 재현

저장소 루트에서 Node 24, 설치한 워크스페이스 의존성, Playwright Chrome과 하드웨어 가속 장치를 사용한다. [변경안 장부](attempts.ko.md) · [교정](calibration.ko.md) · [관찰자 화면](observer/review.ko.md)

## 보관한 증거 확인

```sh
P=examples/procedural-modeling/pickup
W=docs/features/procedural-modeling/verification/v5/persistent
node --import tsx --test "$P/results.test.ts" "$P/comparison-v5.test.ts"
node --import tsx "$W/verify.mts"
```

[검사기](verify.mts)는 보관한 gzip JSON을 풀고 원시 이벤트로 CSV를 다시 만든다. 네 조합의 출력은 통과 수, 표시한 미리보기 p95, 병합된 이벤트까지 포함한 p95, 놓기→상세 최대 시간(ms), 첫 1초의 최소 표시 수 순서다. `first build`와 `build p95`는 각각 첫 미리보기의 조립 시간과 미리보기 조립 p95를 여섯 번 중 최댓값으로 표시한다. 미리보기를 놓친 드래그가 있으면 두 값 모두 `n/a`다. `FAIL`은 해당 배포본의 성능 미달이다.

누락된 필수 자료나 실행 순서 오류, 환경·형상 불일치, 자원 누적은 예외로 종료한다. 모든 후보에서 Node 판과 전달본 크기·SHA-256을 비교하며, 드래그 중 확인한 각 화면에서도 핸들과 추적 바이트가 예열 상태와 같은지 본다. 보관본만 확인할 때에는 GPU를 열지 않는다.

## 고정 빌드와 독립 CPU 측정

```sh
X=$(mktemp -d "${TMPDIR:-/tmp}/talus-04.XXXXXXXX")
mkdir -p "$X/runs/v4" "$X/runs/v5"
sh "$W/build.sh" 6493ad43 "$X/build/v4"
sh "$W/build.sh" 5b5f454d "$X/build/v5"
for v in v4 v5; do
  node --import tsx "$W/profile.mts" "$X/build/$v" > "$X/runs/$v/profile.json" || exit 1
done
```

[빌드 도구](build.sh)는 지정한 Git 커밋의 실제 소스를 빈 경로로 추출한다. 예제와 에디터를 각각 프로덕션으로 빌드하고 판을 기록한다. 측정기와 제품 판은 독립적이다. [CPU 도구](profile.mts)는 모듈 임포트 뒤 첫 읽기, 연결, 시작 모델 평가를 한 번 기록한다. 구형 파일의 생성 코드와 라이브러리는 호스트에 들어 있고 v5 전달본에는 모듈 원문까지 있다. 미리보기 300개와 상세 6개의 순차 계산은 타이머·렌더러·이벤트 병합이 없다. 별도 프로세스의 최대 RSS에는 Node와 테스트 도구도 포함된다.

## 실기 순서

공유 GPU 잠금과 다른 GPU 작업을 확인한다. 실제 실행은 [기존 전용 탭과 잠금](../../../../../../examples/procedural-modeling/pickup/browser.ts)을 통한다. 탐색 25초, 열기 55초, 프레임 15초다. 실행 중 잠금 충돌·장치 소실·정지·필수 증거 누락 시 해당 검사를 중단하고 마지막 단계와 재개 조건을 기록한다. 자동 재시도하거나 다른 API로 대체하지 않는다. 빌드·CPU 부하 시험과 동시에 실행하지 않는다.

```sh
measure_talus() {
  node --import tsx "$P/measure-v5.ts" "$2" "$3" "$X/runs/$1/$2-$3" "$X/build/$1"
}
measure_talus v4 example webgl2 &&
measure_talus v5 example webgl2 &&
measure_talus v5 editor webgl2 &&
measure_talus v4 editor webgl2 &&
measure_talus v4 example webgpu &&
measure_talus v5 example webgpu &&
measure_talus v5 editor webgpu &&
measure_talus v4 editor webgpu &&
node --import tsx "$W/verify.mts" --check initial "$X/runs" v4 v5 > "$X/initial.csv"
```

후속 변경안은 해당 커밋으로 새 출력 경로를 만들고, 예제 GL → 에디터 GL → 예제 GPU → 에디터 GPU 순서로 24회를 기록한다. `--check b1 "$X/runs" b1`처럼 검사한다. 새 증거를 보관할 때만 `--record`를 사용한다. 기존 파일을 덮어쓰지 않는다.

- 에디터의 모델 구성 트리를 닫아 두 호스트의 캔버스와 슬라이더를 맞춘다. 두 길이를 모두 예열하고 미리보기와 상세의 흑백 비트 표시를 PNG에서 읽어 화면 판과 대조한다.
- 실제 범위 입력의 `input`과 `pointerup` 시각을 쓰고 호스트의 `pickup:display`에서 제출 번호와 GPU 작업 완료 후 첫 애니메이션 콜백을 받는다. 드래그가 진행되는 동안 캡처·파일 저장·형상 검사를 하지 않는다. 시각을 주입하지 않고 포인터 명령마다 실제 발송 오차도 기록한다.
- [기존 판정기](../../../../../../examples/procedural-modeling/pickup/results.ts)의 최근접 순위 p95를 드래그별로 적용한다. 미리보기가 0개인 경우 해당 지연은 비워 두며 전체 입력은 마지막 상세 확인까지 기다린 것으로 센다. 조작 중 중간 값의 이벤트 수와 브라우저가 보여 준 프레임 수는 다를 수 있다.
- [픽셀 비교](pixels.mts)는 `node --import tsx "$W/pixels.mts" "$X/runs/v4" "$X/runs/v5"`로 실행한다. 1,198 × 854 캔버스에서 계측 띠 144 × 8만 제외한다. 시간 누적 표본의 차이를 포함해 RGB 채널의 평균 절대 차이, 99백분위와 최대를 출력한다. PNG 원본은 측정 경로에 남고 보관한 개별 해시는 보고서에서 확인할 수 있다.

## 표본으로 계산 병목 좁히기

별도 Node 프로세스에서만 CPU 표본을 수집한다. 이때의 속도는 위 지연 측정에서 제외한다.

```sh
node --cpu-prof --cpu-prof-dir="$X" --cpu-prof-name=initial.cpuprofile \
  --import tsx "$W/profile.mts" "$X/build/v5" > "$X/diagnostic.json"
node --import tsx "$W/hotspots.mts" "$X/initial.cpuprofile"
```

[최초 표본 분포](data/sampling-v5.json)에서 전체 16,356개 중 12,523개(76.6%)의 호출 스택에 `sheetMesh`가 있었다. 직접 실행 지점이 `project-functions.ts`의 익명 함수인 표본은 9,723개(59.4%)였다. 전자는 내부 수식 실행을 포함하므로 두 수치를 더하지 않는다. [집계기](hotspots.mts)는 같은 스택에서 같은 파일명·함수명이 여러 번 나타나도 포함 건수를 한 번만 센다. 경로와 사용자 식별자가 담길 수 있는 원본 프로필은 로컬에 남긴다.

## 미리보기와 상세의 중간 형상

[고정 길이 대조](drag-shapes.mts)는 성능 측정 밖에서 수행한다. [기존 엔진의 지문](data/drag-shapes.json)은 1,580~2,080 mm의 10 mm 간격 51개 길이마다 미리보기와 상세를 담는다. 기존 [바이트 판정기](../receipt.mts)로 배치 순서·선택 키·제어 관계와 메시의 속성 및 형식을 비교한다. 양 끝의 화면만 같아도 중간 형상이 다르면 실패한다.

```sh
node --import tsx "$W/drag-shapes.mts" "$X/build/v4" > "$X/drag-shapes.json"
cmp "$W/data/drag-shapes.json" "$X/drag-shapes.json"
node --import tsx "$W/drag-shapes.mts" "$X/build/b3" "$X/drag-shapes.json"
```

마지막 명령의 첫 인자는 같은 방법으로 빌드한 후보 폴더다. 한 문서에서 입력을 병합하지 않고 3회 왕복해 미리보기 300개와 놓기 6개를 대조한다. 이어 중간 길이 49개에서도 상세 형상을 대조한다. `27c715d4`에서 355건이 일치했다. 브라우저가 실제로 표시한 프레임 수는 원시 이벤트 기록에서 따로 센다.
