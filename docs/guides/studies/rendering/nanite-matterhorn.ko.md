# 마터호른에서 나나이트의 이득은 어디서 생기는가

2026-12-18 · [Everlight 월드 09](../worlds/matterhorn.ko.md) · [측정 코드](../../../../examples/studio/tests/matterhorn-geometry.mjs)

후속 실험인 [마터호른 고갯길 · 30cm에서 200m까지](../worlds/matterhorn-rocks.ko.md)에서는 283만 면의 실사 암반을 추가해 일반 메시와 가상화의 화질, 재생 속도, 메모리와 전송량을 비교했다. 이 글에서 다루는 기존 돌무더기 실험과는 자산과 카메라 경로가 다르다.

**고갯길 굽이에 있는 돌 하나를 30cm에서 보고, 몸을 돌려 설산까지 보는 상황**을 목표로 삼았다. 접근하면 바위의 깨진 모서리가 하늘과 겹치는 윤곽을 바꾸고, 그 아래 홈이 옆으로 이동하며 드러나야 한다. 멀어지면 그 홈은 한 픽셀보다 작아진다. 그때는 봉우리 윤곽, 명암 덩어리와 눈의 경계가 더 중요하다.

이번 실험에서 가장 유망한 조합은 **기존 지형·바위 가상화에 근접 재질을 더하는 것**이었다. 로컬의 30초 경로 표본에서 기본 46.3ms, 가상화 44.2ms, 가상화와 원본 재질을 함께 쓰면 44.6ms였다. 마지막 조합은 첫 화면까지 평균 2.28초가 더 걸렸다. 실제 웹에서는 로딩과 메모리도 함께 줄여야 한다. 배포 설정은 유지했다.

## 1. Epic은 어떤 일을 줄였나

### 한 절벽에서 가까운 면과 먼 면을 따로 고른다

첫 단계는 제작 시점에 한다. Epic의 2021년 공개 설계에서는 인접한 삼각형을 약 128개씩 묶어 클러스터를 만든다. 이웃 클러스터들을 합친 뒤 바깥 경계를 고정한 채 내부를 대략 절반으로 단순화하고, 다시 작은 클러스터로 쪼갠다. 다음 단계에서 묶이는 이웃이 달라져 이전 경계도 단순화할 기회가 생긴다. 여러 자식과 부모가 연결되는 방향성 비순환 그래프(DAG)가 만들어진다. 교체할 때는 서로의 경계를 공유하는 묶음을 함께 바꿔 틈을 막는다. [Karis·Stubbe·Wihlidal, SIGGRAPH 2021, 클러스터 구성](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf#page=46)

런타임에는 단순화로 생긴 월드 공간의 오차가 현재 화면에서 몇 픽셀인지 추정한다. 다음 식은 광축 부근의 직관을 위한 근사식이다. 실제 판정에는 물체의 범위, 변환, 근평면도 고려한다.

```text
예상 화면 오차(px) ≈ 월드 오차(m) × 렌더 높이(px) / (2 × 거리(m) × tan(세로 화각 / 2))
```

고갯길의 세로 화각 47°, 높이 675px에서 1cm 오차는 5m 앞에서 1.55px, 50m에서 0.16px이다. 1px을 허용한다면 가까운 곳만 더 잘게 나누면 된다. 같은 거리에서 높이를 두 배로 올리면 예상 오차도 두 배다. 부모의 오차는 허용치를 넘고 현재 단계는 통과하는 지점을 찾으면 중복이나 공백 없이 화면을 덮을 수 있다. 이 값은 색 차이나 실루엣 이동의 실측 상한을 보장하지 않는다. [원 발표의 LOD 선택](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf#page=63)

### 보이지 않는 작업을 버리고, 필요한 데이터만 옮긴다

1. **가시성** — GPU가 시야 밖 후보를 버린다. 지난 프레임의 깊이를 여러 해상도로 축약한 HZB로 가려진 후보를 보류한다. 나머지를 먼저 그리고 새 깊이로 보류 목록을 다시 검사한다. 바위 뒤로 돌아나오며 보이는 호숫가가 같은 프레임에 복원되는 이유다. [2단계 가림 판정](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf#page=75)
2. **래스터화와 재질** — 공개 설계는 큰 삼각형에 하드웨어 래스터화, 아주 작은 삼각형에 GPU 컴퓨트 래스터화를 활용한다. 가장 앞의 깊이와 삼각형 식별자를 가시성 버퍼에 기록해 최종 표면의 재질 계산을 분리한다. 마스크나 바람에 의한 정점 변형은 가시성 단계에도 비용을 더한다. [래스터화](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf#page=84) · [Fortnite의 프로그래머블 래스터화](https://www.unrealengine.com/tech-blog/bringing-nanite-to-fortnite-battle-royale-in-chapter-4)
3. **스트리밍** — 기본 형상을 메모리에 남기고, 부족한 상세 페이지는 GPU가 우선순위와 함께 요청한다. 의존 데이터가 도착할 때까지 이미 준비된 형상으로 그린다. 이동이 빠르거나 저장장치가 느리면 선명해지는 시점이 늦어질 수 있다. [페이지 요청과 우선순위](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf#page=127)

따라서 효과의 크기는 원본 면 수만으로 예측하기 어렵다. 가까운 바위 한 겹이 뒤를 가려 줄 때 유리하다. 잎 사이로 다른 잎이 계속 보이는 군락, 거의 같은 자리에 포개진 바위, 복잡한 재질과 수면 반사에서는 다른 비용이 커진다. [Epic의 콘텐츠 제작 지침](https://dev.epicgames.com/documentation/unreal-engine/working-with-naniteenabled-content)

## 2. Pooya의 WebGPU 예제에서 가져올 부분

[Pooya Eimandar의 해설](https://pooya.ai/webgpu/nanite/#about)과 [Rust 구현](https://github.com/PooyaEimandar/webgpu/blob/main/examples/nanite.rs), [WGSL 선택·가림 코드](https://github.com/PooyaEimandar/webgpu/blob/main/shaders/nanite_compute.wgsl)를 함께 봤다. 학습할 때는 아래의 순서로 읽으면 각 단계가 어떤 비용을 다루는지 보인다.

| 단계 | Pooya 예제 | 마터호른에서의 판단 |
| --- | --- | --- |
| 상세도 | Jax 하나를 격자로 단순화한 4단계, 11,960 → 6,474 → 2,424 → 386면. 기본 1.5px로 인스턴스 하나의 단계를 정한다. | 큰 절벽의 일부만 접근할 때는 Everlight의 부분 단위 교체를 유지한다. |
| 묶음 | Morton 순서로 정렬한 뒤 최대 96면씩 묶는다. 메시렛 8개가 한 페이지다. | 작은 반복 물체의 목록을 GPU에서 만드는 예로 적합하다. |
| 상주 여부 | 네 단계 합계 224개 메시렛, 30페이지. 원하는 단계 전체가 준비되어야 전환한다. 최저 단계 1페이지는 고정한다. | 32칸 요청이 실제 30칸으로 제한되어 전부 들어간다. CPU에 원본이 이미 있어 장거리 웹 이동 중 재다운로드 비용을 알 수 없다. |
| GPU 피드백 | 요청을 32비트에 담고 비동기로 회수해 주기당 최대 4페이지를 올린다. | Everlight의 지형은 1,889페이지다. 단일 비트 마스크를 그대로 쓸 수 없다. |
| 그리기 | 일반·전체 상세 그룹 각각에 본 패스와 복구 패스를 두어 간접 명령 4개를 사용한다. | 화면에 보이는 목록과 명령 수를 분리한다. 짧은 메시렛도 고정된 288개 정점 호출을 받는다. |

**가장 유용한 실험은 가림 판정을 두 번 하는 비용을 분리하는 것이다.** 예제의 HZB 체크를 꺼도 깊이 피라미드 생성은 계속된다. 복구 직전에 만든 피라미드에는 복구된 물체도 아직 없다. 그러므로 체크박스 전후 차이로 HZB 전체 비용을 추정하면 안 된다. 원문에 나온 53 FPS는 장치가 명시되지 않은 캡처 한 장이다. 이번 인앱 브라우저에서도 데모 캔버스가 검게 표시돼 재생 수치를 독립적으로 확인하지 못했다. [데모의 복구 알고리즘과 한계](https://pooya.ai/webgpu/nanite/#about)

구현 차이도 중요하다. Pooya는 일반 깊이에서 먼 값인 최댓값을 모은다. 마터호른은 역방향 깊이이므로 최솟값을 모은다. 4× MSAA의 미피복 샘플, 홀수 크기 가장자리, 근평면을 가로지르는 바운드까지 보수적으로 처리한다. 예제의 고정 깊이 편향 0.0015는 이 카메라의 거리별 오차로 다시 계산해야 한다. [Pooya 깊이 축소](https://github.com/PooyaEimandar/webgpu/blob/main/shaders/nanite_hzb_reduce.wgsl) · [Everlight 깊이 축소](../../../../src/three/depth-pyramid.ts)

Epic의 공개 설계에서 깊이와 식별자를 한 번에 경쟁시키는 64비트 연산도 이식 비용이 든다. [WGSL 명세](https://www.w3.org/TR/WGSL/#atomic-types)의 `atomic<vec2<u32>>` 최소·최대 연산에는 선택 확장 `atomic_vec2u_min_max`가 필요하다. 이번 Chrome은 이를 노출하지 않았다. 깊이와 ID를 독립적인 두 번의 쓰기로 바꾸면 승자가 엇갈릴 수 있다. 우선 하드웨어 깊이 검사와 기존 간접 그리기를 유지한다. [Epic의 나나이트 지원 범위](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-virtualized-geometry-in-unreal-engine)에도 MSAA 제약이 있다.

## 3. Everlight에서 실제로 켠 기능

- [현재 월드](../../../../examples/studio/worlds/09-matterhorn.json)는 `compactAlpine`과 기존 바위 상세도 설정을 사용한다. `virtualGeometry`는 지정하지 않았다. 실험은 메모리에서 설정을 바꿨다.
- **바위** — [CPU 기준 선택](../../../../src/three/virtual/selection.ts), [GPU DAG 순회와 출력 위치 계산](../../../../src/three/virtual/gpu.ts), [직접 그리기](../../../../src/three/virtual/direct.ts), [범위 읽기](../../../../src/three/virtual/residency.ts)가 있다. 측정한 `direct` 경로에는 Pooya식 2단계 HZB가 없다. 별도 [래스터화 실험](../../../../src/three/virtual/raster.ts)과 구분한다.
- **지형** — [워커](../../../../src/three/virtual/terrain.worker.ts)가 지형을 준비하고 [CPU가 3단계 중 선택](../../../../src/three/virtual/terrain.ts)한다. 본 카메라와 반사 시야를 함께 고려한다. 지형의 페이지 교체는 로컬 버퍼 갱신이다. 지형 그림자 버퍼는 별도로 유지한다.
- **재질** — [512px 묶음](../../../../src/three/compact-alpine.ts)과 저장소의 기존 768~4,096px 맵을 바꿨다. 모든 실험에 같은 지형과 바위 원본을 사용했다. 새 스캔이나 Megascans는 추가하지 않았다.

## 4. 마터호른 실측

Apple M1 Max · Chrome 159.0.8154.108 · 네이티브 WebGPU Metal · 역방향 깊이 · MSAA 4× · 1200×675 · DPR 1. 두 실험 각각에서 같은 브라우저와 장치를 유지하고 네 조건을 순방향과 역방향으로 한 번씩 돌렸다. 각 시점에서 준비를 기다리고 12회 예열한 뒤 60회씩, 조건당 120개 표본을 합쳤다.

고갯길과 호숫가는 198프레임에 고정했다. 이동은 24fps 경로에서 12프레임 간격으로 60곳을 뽑았다. 매번 `engine.draw()` 호출부터 `gpu.submitted()` 완료까지 기다렸다. CPU 작업과 GPU 대기가 섞인 경과 시간이다. 실시간 플레이 FPS, 순수 GPU 타임스탬프, GPT Sites 전송 성능은 이 표로 추정하지 않는다. 첫 화면은 로컬 월드 로드부터 최초 제출 완료까지 두 실행 평균이다. 모든 상세 페이지를 기다리는 시간은 별도다.

| 조건 | 고갯길 중앙값 ms | 호숫가 중앙값 ms | 이동 중앙값 ms | 이동 p95 ms | 첫 화면 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| A · 기본 | 39.30 | 38.10 | 45.80 | 51.50 | 4.34 |
| A · 바위만 가상화 | 39.10 | 38.30 | 45.70 | 49.80 | 4.25 |
| A · 바위 + 지형 512칸 | 37.70 | 36.50 | 43.40 | 46.70 | 6.18 |
| A · 기본에서 근접 풀 레이어 끔 | 36.30 | 33.50 | 41.50 | 45.80 | 4.27 |
| B · 기본 | 39.60 | 37.80 | 46.30 | 60.00 | 4.25 |
| B · 바위 + 지형 768칸 | 37.95 | 36.70 | 44.20 | 48.90 | 6.20 |
| B · 바위 + 지형 768칸 + 원본 재질 | 38.60 | 37.20 | 44.60 | 48.10 | 6.53 |
| B · 원본 재질만 | 40.00 | 38.20 | 46.20 | 51.30 | 4.31 |

**호출과 시간.** 호숫가에서 바위만 바꾸면 호출은 219 → 184회, 경과 시간은 38.1 → 38.3ms였다. 상세 경로를 쓴 바위는 고갯길 1개, 호숫가 14개였다. B에서 지형까지 가상화하면 이동 중앙값이 2.1ms 줄었지만 CPU의 그리기 호출부터 반환까지는 중앙값 6.45 → 8.40ms로 늘었다. 간접 그리기에서 렌더러가 집계한 삼각형 숫자도 실제 래스터화한 수와 다를 수 있다.

**품질과 메모리.** A의 512칸은 고갯길에서 75칸, 호숫가에서 52칸 부족했다. 지형의 최대 예상 오차가 각각 1.472px와 1.496px였다. 이동 종료 시 누적 퇴출은 290회였다. B의 768칸에서는 두 고정 시점과 이동 종료 시 부족분과 누적 퇴출이 모두 0이고 최대 예상 오차는 각각 0.9998, 0.9997, 0.9928px였다. 화면용 지형 버퍼는 31,406,640 → 41,765,424바이트로 9.88MiB 늘었다. 그림자용 26,252,592바이트는 동일했다. 경로의 모든 순간이나 더 높은 해상도에서도 768칸이면 충분하다는 보장은 없다.

**눈으로 본 차이.** 고갯길 오른쪽 아래 흙길과 왼쪽 이끼의 작은 명암이 원본에서 더 잘 갈라진다. 큰 바위의 윤곽은 비슷하다. B 기본과 원본 재질만 비교하면 고갯길 / 호숫가의 8비트 RGB 채널 절대차 p99는 17 / 13, 가상화만 비교하면 6 / 8이다. 이는 바뀐 정도다. 선호도와 깜박임은 따로 검사해야 한다. B 기본의 두 이동 중앙값도 47.2와 45.5ms로 갈렸다. 특히 0.4ms 같은 차이에 성능 보장을 붙이지 않는다.

**잔디.** 근접 풀을 끈 A는 이동에서 4.3ms가 줄었다. [전환 범위](../../../../src/three/grass-tiles.ts)에 쓰러진 잎과 꽃도 포함되어 잎 접힘만의 비용을 뜻하지 않는다. 군락 안에 빈틈이 많으면 깊이 가림 효율이 낮다. 가까운 잎은 보존하고 중거리에서 군락의 피복률과 역광 투과를 유지하며 잎 수와 바람 계산을 줄이는 실험을 권한다. Epic도 [식생용 어셈블리·복셀·스키닝](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-foliage)을 실험 기능으로 분리한다. [움직이는 식생의 그림자 갱신](https://dev.epicgames.com/documentation/unreal-engine/virtual-shadow-maps-in-unreal-engine)도 별도 비용이다.

## 5. 고해상도 재질과 Megascans 도입 순서

Epic의 [디스크 사용량 사례](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-technical-details)에서 약 150만 면 나나이트 메시가 19.64MB, 4K 법선 맵 한 장이 21.85MB다. 자산별 편차가 크다. 마터호른에서 전환한 지표 맵 9장의 파일 크기 합계는 3,128,098 → 23,338,346바이트다. 모두 RGBA8로 풀면 최상위 레벨만 9 → 128.5MiB로 추산된다. 밉맵·디코딩 버퍼·실제 GPU 할당량과 웹 전송량은 별도다.

1. **기준 자산으로 먼저 검증한다.** 저장소에 이미 있는 [Poly Haven CC0 스캔 두 점](../../../../examples/studio/assets/virtual/sources.json)은 원본 2,829,072면이다. [기존 롬스달렌 기록](../../../../examples/studio/docs/REALTIME.md#고밀도-실사-스캔--g19)은 근접 719,676면, 전경 388,972면을 선택했다. 이번 마터호른 수치와 구분한다. 같은 바위 하나를 고갯길에 묻고 카메라를 0.3m, 2m, 10m, 50m로 옮긴다. 동일한 원본·재질로 전체 상세 고정과 DAG 선택을 비교한다. 바닥과의 틈, 시차, 실루엣, 그림자와 보행 충돌을 검사한다.
2. **가까운 자산에만 큰 맵을 할당한다.** 겉윤곽과 깊은 절리는 실제 형상, 얕은 결은 법선과 거칠기, 먼 사면의 색 변화는 기존 절차적 재질에 둔다. 작은 기본 맵을 우선 표시하고 접근하는 바위와 길의 상세 밉을 별도 요청한다. KTX2 압축, 부분 전송, GPU 상주 정책을 각각 검증한다. 타일 단위 피드백과 캐시가 필요한 [가상 텍스처](https://dev.epicgames.com/documentation/unreal-engine/streaming-virtual-texturing-in-unreal-engine)는 더 큰 면적에서 전송량과 지연을 따로 비교한다.
3. **웹 빌드의 누락과 과전송을 검사한다.** [전용 빌드](../../../../examples/studio/scripts/build-matterhorn.mjs)는 원본 맵과 선택 스캔 아카이브를 제외한다. 쓸 파일만 명시하고 실제 호스트에서 Range 요청에 206과 올바른 Content-Range가 오는지, 전체 파일을 반복 전송하지 않는지 확인한다. 새 캐시와 재방문에서 첫 조작 가능 시간, 첫 고화질 도달 시점, 다운로드 바이트, 업로드 순간의 p95를 기록한다.
4. **Megascans는 취득 조건을 자산별로 기록한다.** [Fab Standard 요약](https://www.fab.com/eula)은 호환 도구 사용과 프로젝트에 통합한 배포를 허용하고 자산 자체의 독립 배포를 제한한다. [과거 Quixel 취득분](https://dev.epicgames.com/documentation/en-us/fab/purchasing-and-downloading-assets-in-fab)은 라이선스가 다를 수 있다. 웹 사용 권리, 원본 접근 제한과 배포 형식을 확인한 항목만 포함한다.
5. **가림 판정은 마지막에 손익을 잰다.** 절벽을 돌아나오는 구간과 탁 트인 호수에서 각각 HZB 완전 비활성, 피라미드 생성만, 두 단계 가림과 복구를 비교한다. 같은 시점의 전체 표시 기준과 색·깊이·물체 ID를 비교한다. 급회전, 순간이동, 해상도 변경, 반사 및 그림자 시야에서 누락이 없는지 확인한다. GPU 타임스탬프로 피라미드 생성과 재검사 비용을 포함해 절감이 재현되는 구간에서만 채택한다.

## 재현

```sh
export NATIVE_GPU=1 CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
node examples/studio/tests/matterhorn-geometry.mjs
node examples/studio/tests/matterhorn-geometry.mjs --detail
```

`artifacts/matterhorn/nanite/` 아래에 고정 시점의 PNG, 각 실행의 JSON과 두 시리즈의 `timings.json`, `detail-timings.json`이 생긴다. JSON의 각 표본은 GPU 완료까지의 경과 시간(ms), 그리기 호출 반환까지의 시간(ms), 호출 수, 렌더러 집계 삼각형 수 순이다. 같은 명령에 `--summary`를 추가하면 기존 결과에서 통계를 다시 계산한다.
