# Graphics v1 · 04 Persistent 실기 측정 조건

> 이 조건과 누적 한도는 [05 이후 04 재개](recovery.ko.md)에서도 유지했다. 직렬 계측의 범위와 추가 기능 검사의 입력·판정은 재개 기록에 있다.

[03 구현](implementation.ko.md) · [04 결과와 설정](results.ko.md) · [8개 설정 비교](measurements/report.html) · [소형 실기 결과](measurements/probes.ko.md) · [WebGPU 720p](measurements/webgpu-720.ko.md) · [WebGPU 1080p](measurements/webgpu-1080.ko.md) · [WebGL 2 주행](measurements/webgl2.ko.md) · [고정 입력](../../../../examples/rendering/graphics/route.ts) · [실행기](../../../../examples/rendering/graphics/run.ts) · [중단 조건](#stop)

2026-12-27에 03의 마지막 커밋 `20e19c2d`를 출발점으로 삼았다. 테스트용 도로에서 1~4순위를 함께 실행한다. Passage와 5~7순위는 변경하지 않는다. 아래 판정과 마스크는 도로의 첫 GPU 실행 전에 정했다.

## 입력과 독립 대조

- [장면](../../../../examples/rendering/graphics/scene.ts)은 일반 인스턴스 414개, 광선과 구의 교차 두 개, 높이장 하나를 한 역깊이와 네 표면 첨부에 쓴다. 노출은 f/11, 1/125 s, ISO 100으로 고정한다. 선형 HDR을 복원한 뒤 한 번만 색 보정과 표시 변환을 한다. 모션 블러는 끈다.
- [지형](../../../../examples/rendering/graphics/ground.ts)은 2 m 간격 129×129 바닥과 0.25 m 간격 65×65 상세 영역을 쓴다. 반지름 6.8 m 안을 보호한다. 두께 0.0625 m의 평평한 띠도 움직이는 상세 입력으로 공급한다. 지면 재질과 산포의 시드는 371이다.
- 카메라의 높이는 1.6 m, 수직 화각은 60도, 근평면은 0.04 m다. 60 Hz로 순번 0~59를 예열하고, 60~119 정지, 120~239 초속 46 m로 −Z 방향 이동, 240~299 정지 순이다. 전체 거리는 92 m다. 150번에 바람을 (3, 0, 2)에서 (−6, 0, 4) m/s로 바꾼다. 주기 배정은 의존 순서로 매번 3부분이다.
- [독립 계산](../../../../examples/rendering/graphics/masks.ts)은 렌더러 행렬과 GPU 결과를 사용하지 않는다. 평면, 상자의 세 축별 교차 구간, 구의 이차방정식으로 물체 ID와 깊이를 계산한다. 8개 고정 행에서 경계 양쪽 2픽셀, 정지 평면, 가림 해제 직후 연속 3회 보이는 평면을 고른다. 새로 드러난 곳은 행마다 최대 8개 좌표를 균등 선택한다. 깊이는 내부 크기와 독립 계산한 2·3진 지터를 써서 경계 ¼픽셀과 교차 거리 차 5 mm 미만을 제외한다. 예상 역깊이와의 상대 오차 0.001 초과를 불일치로 세고 평면의 높이 오차를 별도 계산한다.
- [입력 동결](../../../../examples/rendering/graphics/freeze.ts)이 해상도별 좌표와 기대값을 `artifacts/graphics-v1-04/input`에 저장한다. 전체 명세의 SHA-256은 `33dfbfadd0bfd5be14bee1c2b1e5e625bc0c33d7db1ff9fc8e4c1088d25e602b`다. 파일 또는 원본이 바뀌면 실행을 거절한다.

| 출력 | 정지 휘도 | 경계 | 가림 해제 뒤 3회 합 | ⅔ 내부 |
| --- | ---: | ---: | ---: | --- |
| 160×90 | 15,360 | 11,259 | 6,042 | 107×60 |
| 320×180 | 19,200 | 13,358 | 9,027 | 214×120 |
| 1280×720 | 20,040 | 14,363 | 13,974 | 854×480 |
| 1920×1080 | 20,040 | 14,398 | 14,730 | 1280×720 |

## 실기 순서

공유 잠금과 선행 프로세스를 확인한다. 매번 브라우저·API·장면을 하나씩 사용한다. 먼저 두 기록 장치에서 필드 0.2→0.8, 하늘 평가 61회와 완성 1·1·1·1·5·5, 셀 16개, 낮 장면, 이동식 지형의 비용 상한과 파이프라인 실패 해제를 검사한다.

실기에서는 WebGPU 다음 WebGL 2 순서로 각 API의 단색 필드, 소형 하늘, 셀, AO·구름 감쇠를 읽는다. 평면과 배경의 AO는 1, 모서리는 0 초과 0.99 미만이어야 한다. 표면과 공중의 태양광은 각각 40·50에서 10·12.5로 변해야 한다. `physical/wide` 낮 320×180 한 프레임, 연속 5프레임을 거친다. 160×90과 320×180에서 독립 브라우저 2회씩, 회당 31프레임 예열과 새 뷰 4개×31프레임, 별도 31프레임 캡처를 한다. 첫 프레임을 제외한 120개 중 114개 이상이어야 한다. 이 자료는 도로 표본과 섞지 않는다.

도로는 작은 해상도에서 먼저 검사하고 같은 API 경로에서 720p 통과 뒤에만 1080p를 연다. 각 출력에서 원본 크기 공간 보간(`native`), ⅔ 공간 보간(`spatial`), ⅔ 시간축 복원(`temporal`), 원본 크기 시간축 복원(`taa`)을 구분한다. 원본 크기 공간 보간은 지터 없는 선형 참조다. 동적 비율 변경은 비용 표본에 넣지 않는다.

## 채택 기준

1. 각 조건별 독립 실행 5회다. [타이머](../../../../examples/rendering/graphics/meter.ts)는 WebGPU의 동일 제출 패스 구간 합집합과 WebGL 2의 단일 경과 쿼리를 사용한다. 두 API의 시간 정의가 다르므로 서로 순위를 매기지 않는다. 식별 오류, 늦거나 불완전한 값, disjoint, 다중 제출과 벽시계 +0.35 ms 초과는 결측으로 남긴다. 유효 표본은 각 실행의 전반과 후반 모두 114/120 이상이어야 한다.
2. GPU p95는 오름차순 `ceil(0.95×N)`번째다. 5회 p95의 중앙값·최솟값·최댓값을 보존한다. 호스트 준비, 제출, 장치 유휴, 업로드와 최대 동시 할당 추정 바이트를 나눈다. 브라우저 왕복을 포함한 요청 간격은 자유 재생 FPS로 해석할 수 없다. 실제 VRAM 상주량은 API가 제공하지 않는다.
3. [화면 읽기](../../../../examples/rendering/graphics/read.ts)는 별도 뷰에서 모든 중간 자원을 보존하고 비용 집계에서 제외한다. 선형 `scene.resolved`에서 BT.709 휘도를 계산한다. 정지 두 구간을 나눠 픽셀별 모집단 표준편차를 구하고 평균한다. 가림 해제 뒤 3프레임의 같은 시각 참조 대비 휘도 절대오차 p95를 구한다. 유효한 표본 집합이 다르면 비교를 거절한다.
4. 같은 설정의 구현 변경에서는 8비트 RGB 채널별 오차를 검사한다. 정지는 절댓값, 이동은 직전 오차와의 차이의 절댓값이다. 두 평균 각각 0.25 이하, 정지·이동·전체 절대오차 p99는 모두 1 이하이며 주기 이력·반응 지연은 동일해야 한다. 국소 누락, 비동률 깊이 오판과 중복 표시 처리는 0건, 접점은 1 mm 이내다.
5. [주기](../../../../examples/rendering/graphics/evidence.ts)는 구름 그림자·하늘·구름 돔·환경광 순으로 32·32·32·8회, 최장 간격 8·8·8·30프레임 이하, 최대 원본 나이 8·8·9·29프레임 이하다. 직접광·체적 안개·공중 원근에서 구름 투영의 같은 완성본을 읽어야 한다.
6. 기준을 측정한 뒤 조합, 바꿀 요인 하나와 목표를 기록하고 후보를 연다. GPU p95의 5회 중앙값이 같은 API의 기준보다 10% 이상 줄고 두 휘도 지표는 악화되지 않아야 한다. 구현 교체 시 두 API의 AB·BA 순서에서 유휴까지 p50 5% 이상 감소, p95 증가 10% 이내도 검사한다. 대조 실행과 후보 회차를 구분한다.

[영역별 구간과 중첩](measurements/groups.ko.md)에서 1~4순위의 패스와 완료 시점을 구분한다. [개선 실험의 사전 결정](measurements/choices.ko.md)에 입력별 목표와 변경 순서를 남겼다. [첫 시간축 보정 결과](measurements/surface.ko.md)는 출력별 채택 조건과 다음 비교 구성을 나눈다. 그림자 상한의 [720p](measurements/bounds-720.ko.md)와 [1080p](measurements/bounds-1080.ko.md)에서 추가 메모리와 순서 대조를 확인할 수 있다.

## 순서 대조와 보관

[AB·BA 검사](../../../../examples/rendering/graphics/pairs.ts)는 후보 측정 이전에 고정한 별도 유휴 시간 대조다. 같은 입력의 0~119번까지 뷰를 준비하고, 이동하는 120~239번의 120개만 집계한다. 새 브라우저에서 A(기준), B(후보), B, A 순서로 실행한다. 매번 캡처와 조명 이력이 일치해야 한다. 각 쌍의 B/A 비가 유휴 p50 0.95 이하, p95 1.10 이하이고 장치 시간이 각각 114/120 이상 유효해야 한다. 주행 본선 5회의 GPU p95와 섞지 않는다. 타이머 사전 검사를 통과하지 못한 경로는 720p 이내에서 후보의 픽셀과 순서 대조만 진단할 수 있다. 해당 경로의 후보 본선, 채택 및 1080p는 닫혀 있다.

[기준 소스](../../../../examples/rendering/graphics/builds.ts)를 번들할 때 원래 커밋의 코드를 불러온다. [보관기](../../../../examples/rendering/graphics/archive.ts)는 입력·장치·주기와 독립 브라우저 5개를 재검사한 다음 JSON을 gzip으로 압축한다. 각 파일의 `capture.data.pixels`에 프레임별 휘도, 역깊이와 RGB 지문, `runs[].data.measures`에 예열을 포함한 제출별 시간과 갱신 기록이 있다. `timing.passes` 항목은 [`labels` 배열의 인덱스, 프레임 기준 시작 ns, 종료 ns]다. 원소가 하나면 빈 패스다. `comparison`과 `cross`에는 전체 화면과 국소 집계가 있다. 로컬 `artifacts/graphics-v1-04`에 보존한 `capture.json.frames/순번.gz`에서 좌상단부터 행 순서 RGB8 원본을 읽을 수 있다.

### 보관 자료 재계산

저장소 루트에서 아래 세 명령은 장치를 사용하지 않는다.

```sh
node --import tsx examples/rendering/graphics/recheck.ts
node --import tsx examples/rendering/graphics/verdict.ts
node --import tsx examples/rendering/graphics/groups.ts docs/features/graphics/v1/measurements/webgpu-*-baseline.json.gz
```

[재계산기](../../../../examples/rendering/graphics/recheck.ts)는 기준과 후보의 압축 기록을 읽고 [구간 복원](../../../../examples/rendering/graphics/unpack.ts) 뒤 제출별 시간, 5회 요약, 독립 깊이와 선형 휘도를 대조한다. [판정기](../../../../examples/rendering/graphics/verdict.ts)는 보관된 표시 오차와 AB·BA 각 120개를 사용한다. 마지막 명령은 [영역별 시간](measurements/groups.ko.md)을 출력한다. 압축 자료는 프레임별 RGB 지문과 오차 통계까지 포함한다. 전체 화면 RGB 통계를 처음부터 다시 만들 때는 로컬의 전체 원본이 필요하다. [보관한 PNG](measurements/frames/index.html#taa)는 별도 [테스트](../../../../examples/rendering/graphics/screens.test.ts)로 검증한다.

[비교 화면](measurements/report.html)은 원자료의 5회 p95, 각 후보와 기준의 화질 차이, 순서 대조를 보여 준다. `node --import tsx examples/rendering/graphics/report.ts`로 [표시용 데이터](measurements/report-data.js)가 보관한 측정과 일치하는지 확인한다. `--write`를 명시하면 이 파일만 다시 만든다.

### 최종 소스와 측정판 대조

저장소 루트에서 `node --import tsx examples/rendering/graphics/relink.ts`로 대조한다. [측정판 선택](../../../../examples/rendering/graphics/builds.ts)에 적힌 커밋을 읽을 수 있는 작업 사본에서 실행한다. [비교기](../../../../examples/rendering/graphics/relink.ts)는 보관된 WebGPU 설정을 하나씩 읽고, 같은 설정을 당시 소스와 현재 소스에서 각각 번들한다. [기록 장치](../../../../examples/rendering/graphics/relink-road.ts)에서 처음 제출한 프레임의 패스·자원·의존 관계, 파이프라인의 타깃·바인딩·셰이더를 비교한다. 캐시 키, 진단용 줄 번호, 빈 줄, 줄 양끝의 공백과 런타임 시간은 제외한다. 23개 설정을 WGSL·GLSL로 검사했다. 이 검사는 브라우저를 열지 않으며 WebGL 2의 실기 허용 범위를 넓히지 않는다.

<a id="stop"></a>

## 중단

잠금 충돌은 소유자를 남기고 보류한다. 소형 25초, 장면 시작 55초, 프레임 15초를 넘기거나 장치를 잃고 응답이 멈추는 징후가 있으면 즉시 실기를 종료한다. [실행 기록](../../../../examples/rendering/graphics/session.ts)은 마지막 정상 요청과 장치·브라우저·할당 추정·오류를 보존한다. 자동 재시도는 없다. `physical/night`와 전체 `test:gpu`는 실행하지 않는다. `sunset`의 주기 분할은 기록 장치에서만 다룬다.

조건별 기준 5회, 개선안 최대 2개에 각 5회까지 허용한다. 성공한 조건의 탐색은 즉시 끝낸다. 필수 측정 결측·기준 미달·상한 도달은 미완료로 기록하고 직전 검증 설정을 유지한다. 이후 05에서는 보관한 원자료와 입력을 독립 재계산한다.
