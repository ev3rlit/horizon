# Graphics v1 · 04 재개

[05 미완료](final.ko.md#remaining) · [고정 주행과 중단 조건](measurement.ko.md#stop) · [기존 결과](results.ko.md)

2026-12-27. 05의 마지막 커밋 `1db817a0`에서 시작했다. 1~4순위만 다룬다. 입력·오류·선행 측정과 판정은 이전 디렉터리에 둔다. 성공한 설정은 재탐색하지 않는다. 미달한 WebGPU 다섯 설정의 기존 후보 횟수는 각각 2다. 추가 허용 없이는 같은 조건에서 후보 실기를 더 열지 않는다.

## WebGL 2 계측 계획

원래 제출의 `TIME_ELAPSED_EXT`가 벽시계를 넘었다. [ANGLE의 Metal 구현](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/ContextMtl.mm#L1716-L1725)은 [렌더 패스 한도](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/mtl_common.h#L120-L123)에서 명령 버퍼를 중간 제출할 수 있다. 설치된 브라우저의 내부 버퍼별 시간은 관측할 수 없다. 중첩 가설을 검증하기 위해 실제 동기화가 가능한 경로를 분리한다. [Chromium의 finish 구현](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc#L3467-L3477)은 flush를 호출한다.

- 새 계측판 `ab392637`은 엔코더 하나의 동일한 명령과 유니폼 일괄 업로드를 유지한다. [8개씩 실행하고 마지막에도 울타리를 확인](../../../../examples/rendering/graphics/fences.ts)한다. 완성 신호가 오면 바로 다음 묶음을 실행한다. 프레임 전체를 감싼 쿼리는 마지막 명령 직후 닫는다. 첫 울타리부터 마지막까지 명령 목록과 CPU 발행·신호 대기 시간을 남긴다. 쿼리 값은 원래 단위를 변환한 것만 쓴다. 중간 자원 덮어쓰기로 명령이 미리 나갔거나 읽기가 섞인 경우 중단한다.
- 이 경로의 GPU 시간과 유휴 시간은 직렬화한 장치의 값이다. 일반 비동기 재생 성능으로 환산하지 않는다. 화면 캡처에서도 같은 순서로 실행하며 쿼리는 끈다. 기존 시간 유효성·화질·유휴·중단 기준을 모두 유지한다. 선행 실기가 미달한 경우에만 변경 원인을 기록해 다음 계측 방법을 선택한다.
- 두 기록 장치에서 장면·해제·반복 상한을 확인한 뒤 WebGPU `--review`에서 누락된 원시 읽기와 선행 검사를 수집하고, WebGL 2 `--fences`를 처음부터 검사한다. 같은 API의 작은 낮 장면 4회 모두 114/120 이상인 경우만 본선을 연다. 각 API는 공유 잠금 하에 차례로 실행한다. 장면 준비 55초, 소형 25초, 프레임 15초다. 시간 초과·장치 손실·정지 징후가 있으면 모든 실기를 즉시 종료한다. 자동 재시도는 없다.
- 명령은 저장소 루트에서 `TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx examples/rendering/graphics/run.ts` 뒤에 `gates webgpu --review`, `gates webgl2 --fences`를 붙인다. 전자는 신규 선행 검사만 허용한다. 후자는 파일을 `artifacts/graphics-v1-04/fences` 아래에 둔다. 720p 기준 주행의 네 설정은 작은 캡처부터 차례로 실행한다. 1080p 진입 전 각 설정의 720p 기준 비용이 5회 모두 통과해야 한다.

### 업로드 순서 보존

- WebGPU `--review`에서 필드·하늘·셀·가시성·낮 1장과 연속 5장, 두 해상도별 2회가 모두 통과했다. 후속 480개가 유효했다.
- 첫 WebGL 2 `--fences`에서 소형 4개를 통과한 뒤 낮 첫 뷰 준비 1173.27 ms, 제출 시 단일 명령 목록 검사가 거절했다. 실행 ID `9f7a6c59-8b3b-4f81-97a3-dc9e7864a5bd`의 부분 기록을 유지한다. 장치 손실과 시간 초과는 없다. 기록 장치의 래스터 사이에 호스트 업로드가 있었고 기존 백엔드는 사용 중인 버퍼를 다시 쓰기 전에 앞선 명령을 먼저 보낸다.
- `5377662a`에서 계측할 때만 호스트가 쓰는 바이트 구간을 그 순간 복사해 동일한 순서로 제출한다. 복사 뒤 원본을 덮어쓰는 회귀 시험을 추가했다. `--staged`로 별도 폴더에서 WebGL 2의 필드부터 다시 검사한다. 종전 실패와 선행 결과를 승계하거나 덮어쓰지 않는다. 유효성 한도, 묶음 크기, 시간 정의는 그대로다.
