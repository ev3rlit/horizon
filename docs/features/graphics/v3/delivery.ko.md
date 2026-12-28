# Graphics v3 03 Ultra · 대규모 월드 통합 기록

2026-12-28 · `feat/graphics-v3-03` · 기준 `main@9f386c7b` · [설계](architecture.ko.md) · [인수 조건](acceptance.ko.md) · [기술별 원장](techniques.ko.md) · [검산기](verification/03/check.mjs)

**일곱 핵심 기능을 같은 프레임에서 실행한다.** 기존 메시와 새 원경을 한 깊이 버퍼에 그려 가림과 재질, 모션, 시간축 복원과 표시를 공유한다. WebGPU와 WebGL 2에서 내부와 출력이 각각 1920×1080, 3840×2160인 것을 확인했다. 83개 항목은 아래 세 표에서 모두 추적한다. 설계의 공통 51·선택 21·대조 10·제약 1은 경로 분류다. 각 항목의 장치 통합 및 품질 통과 여부는 따로 판단한다.

**03 판정은 부분 통과다.** 원본을 1억 개까지 주소 지정하는 64km × 64km 입력을 재생할 수 있다. 밀집 구간에서 실제 픽셀을 차지한 원본 수와 대표 오차, 최초 전송 예산은 [목표](acceptance.ko.md#baseline)에 미달했다. 재질·표본 일부와 표현 간 전환은 독립 연산 검증까지 진행했다. 이 결과로 광역 월드의 최종 화질이나 FPS를 보장할 수 없다.

## 직접 열기

작업 트리 루트, Node.js 24에서 `npm run demo:graphics`를 실행한다. 별도 자산 다운로드 없이 절차 입력을 쓴다.

- [D21 · VAST WILDERNESS](http://127.0.0.1:5198/rendering/meadow/?view=1&api=webgpu&h=1080)에서 초원, 숲과 구릉을 직접 탐색한다. 6번은 연속 비행, [9번은 가지 아래에서 보는 잎](http://127.0.0.1:5198/rendering/meadow/?view=9&api=webgpu&h=2160)이다. [03 조작과 실측](wilderness.ko.md), [04 원경 안정화·근접 재질·4K 비교](wilderness-persistent.ko.md)를 따로 기록했다.
- Valley의 공개 구간은 [C](http://127.0.0.1:5198/rendering/valley/?route=C&api=webgpu&h=1080&profile=1)와 [두 뷰가 켜지는 D](http://127.0.0.1:5198/rendering/valley/?route=D&i=240&api=webgpu&h=1080&profile=1)다. 첫 화면은 정지 상태이고 한 단계는 1/60초다. A·B와 예전 D09 링크는 D21로 연결한다. 아래 A·B 수치와 오프라인 입력은 변경 전 03 인수 기록의 재현을 위해 보존한다.
- [D01 비교](http://127.0.0.1:5198/rendering/demos/?d=D01&far=1&api=webgpu&h=1080&profile=1)에서 `d`를 D07·D08·D20으로 변경할 수 있다. `far=1`을 빼면 기존 장면이다. 비교 변형은 고정한 지형과 암석군을 더해 합성을 확인한다. 기존 장면 전체를 새 월드로 바꾸지는 않는다.
- `api=webgpu` 또는 `api=webgl2`, `h=1080` 또는 `h=2160`을 사용한다. 창에 맞춘 CSS 크기와 내부 픽셀 수를 구별한다. 캔버스의 해상도 축소로 비용을 맞추지 않는다. HUD의 제출 후보에는 GPU가 버릴 부모와 자식이 모두 들어갈 수 있다. 최종 기여 수는 아래의 별도 읽기에서 구한다.

## 공용 엔진에서 합성하기

[선언](../../../../packages/rendering/src/far/declarations.ts)과 [연결기](../../../../packages/rendering/src/far/link.ts), [실행 어댑터](../../../../packages/rendering/src/far/runtime.ts)와 [실제 사용 예](../../../../examples/rendering/valley/frame.ts)를 같이 읽는다. 다음 코드는 Valley 모듈에서 사용하는 경계다.

```ts
import { withFarScene, bindFarScene } from '@everlight/rendering/host'
import { valleyInputs } from './directory'
import { foundation } from './frame'

const inputs = valleyInputs('standard')
const document = withFarScene(foundation(), inputs)
const binding = bindFarScene(device, document, inputs)
// createRenderer의 modules에 sceneHost()와 binding.module을 함께 넣는다.
// 각 뷰에 고유 id를 주고 binding.render(views, world, t, dt, cut, cameras, size)를 호출한다.
// 마지막 제출 뒤 binding.dispose()와 renderer.dispose()로 수명을 닫는다.
```

`far.frame`과 일곱 제작 함수를 기존 `render.define`과 `render.override`에 사용한다. JSON은 같은 스키마의 `farCalls`를 호출한다. `withFarScene`이 로컬 이력을 요청하면 기존 누적 패스를 소유자 검사 버전으로 교체한다. 직접 확장한 문서는 `farTemporalResolve`로 현재와 전 프레임 토큰을 모두 읽어야 한다. 자산 본문, 페이지 공급자와 선택기는 호스트에서 바인딩한다. 선언과 파일 참조를 바꿀 때 해당 판의 공급자와 베이크를 함께 바꿔야 한다. 이미 생성한 모델 데이터를 문서 매개변수만으로 다시 굽지 않는다.

| 단계 | 연결한 코드와 시험 | 관측 범위 |
| --- | --- | --- |
| W0 | [고정 입력](../../../../examples/rendering/valley/input.test.ts) · [독립 원본 투영](../../../../examples/rendering/valley/reference.ts) | 정책 지문, 25만 셀의 처음·끝 ID와 2,404개 시각을 고정했다. 원본 삼각형에서 작은 창의 깊이·ID·면적을 64·256·1,024표본으로 대조한다. 수렴 실패도 그대로 보고한다. |
| W1 · T0 | [작성과 거부](../../../../packages/rendering/tests/far-contract.test.ts) · [재합성](../../../../examples/rendering/valley/compose.test.ts) | 함수와 JSON, 필수 공급자 삭제·중복·보호·잘못된 이력, 네이티브 제한과 강제 경로를 시험했다. D01·Valley × 두 프로필 × 일곱 역할에서 각각 교체·왕복·원복한 문서와 계획을 대조했다. |
| W2 · T1·T8 | [게시·퇴거·제출](delivery-session.ko.md) | 원본 판과 장치 세대, 뷰별 수락과 재시도, 지연 응답과 예약 경계, 현재 깊이 증명을 확인했다. 페이지 저장소를 거치지 않는 전체 직접 업로드는 별도 계측한다. |
| W3 · T1~T4 | [공간·월드 26행](delivery-space.ko.md) | 공유 자산 계층, 원본·집합·희소 블록·방향 영상, 토러스 지형과 변경 띠를 연결했다. 지형이 움직이면 전체 패킹과 비교 비용이 남는다. |
| W4 · T5~T7 | [표본·재질·시간·대기 47행](delivery-surface.ko.md) | 해시·면적·위상·거칠기·반짝임과 이력 거부를 표면에 적용한다. 방향성 분포 전체와 중요도 조명, 가상 그림자 지도 등의 독립 연산은 표에서 구분한다. |
| W5 · T8~T9 | [GPU 10행](#gpu) · [한 깊이와 두 뷰](../../../../examples/rendering/valley/frame.test.ts) | 장치별 합성, 실제 소유자와 깊이, 부분 갱신, ⅔ 거부, 카메라가 복셀 안으로 들어갈 때와 깊이 영상 근평면에서 원본 복귀를 시험했다. |
| W6 | [기존 데모](../../../../examples/rendering/valley/comparison.ts) · [A~D](../../../../examples/rendering/valley/replay.ts) · [별도 그림자와 프로브](../../../../examples/rendering/valley/consumers.ts) | 비교판 4개와 독립 월드를 두 API로 실행했다. 보조 광원·반사 범위는 기록 장치에서 별도 제출을 확인했다. A~D의 실기는 지정 시점의 표본이다. |

<a id="gpu"></a>
## GPU 실행 10행

[선택](../../../../packages/rendering/src/far/session/selection.ts) → [업로드와 인스턴스](../../../../packages/rendering/src/far/draw.ts) → [압축·교차·표면](../../../../packages/rendering/src/far/raster.ts) → [픽셀별 깊이와 소유자](../../../../packages/rendering/src/far/shader.ts) 순이다. CPU 선택과 GPU 후보 수, 깊이에서 살아남은 ID를 별도 집계한다.

| 번호 | 기술 | 실제 경로와 제약 |
| --- | --- | --- |
| 6.01 | GPU-driven Rendering | `far.select`가 방문한 계층의 말단 부모와 원본 자식 묶음을 선택한다. 지연된 결과는 페이지 요청 우선순위에만 반영한다. 깊은 상위 공간 탐색과 준비 여부는 CPU가 담당한다. |
| 6.02 | GPU Instancing | 동일 자산을 최대 256개씩 묶고 상대 위치·이전 위치·표본·저장된 원본 키를 나눈다. 같은 자산과 배치의 재전송을 장치 세대별로 생략한다. |
| 6.03 | GPU Frustum Culling | `far.compact`가 주 뷰 투영과 보수적인 구 경계로 검사한다. 호스트는 [무지터 평면](../../../../packages/rendering/src/far/space/hierarchy.ts)과 소비자별 범위를 먼저 검사한다. |
| 6.04 | Hierarchical Occlusion Culling | [깊이 증명](../../../../packages/rendering/src/far/session/depth.ts)이 일치할 때만 하위 방문을 생략한다. 별도 캐스터와 프로브의 시야는 [독립 입력](../../../../packages/rendering/tests/far-surface-consumers.test.ts)에서 선택한다. |
| 6.05 | Hierarchical Z-Buffer (Hi-Z) | [farOcclusion](../../../../packages/rendering/src/far/session/occlusion.ts)이 현재 프레임의 `geometry.pyramid`를 읽는다. 증명이 없으면 후보를 남긴다. WebGL 2에서 같은 GPU 압축을 강제하지 않는다. |
| 6.06 | GPU LOD Selection | 부모 오차와 안정 이력, 자식 준비 여부로 하나의 덮개를 선택한다. [12단계 트리와 모호한 후보](../../../../packages/rendering/tests/far-session-selection.test.ts), 실기 원본 ID를 대조한다. |
| 6.07 | Indirect Drawing | `far.arguments`의 정점 수와 가시 인스턴스 수를 두 패스가 공유한다. WebGL 2는 호스트에서 목록을 준비한다. 최종 드로우 수와 압축 전 후보 수를 구별한다. |
| 6.08 | Compute-based Rasterization | [기존 가상 삼각형](../../../../packages/rendering/src/features/geometry/raster.ts)과 복셀 교차가 분리된다. WebGPU `far.traceBricks`가 압축 뒤 블록마다 중심 8×8 원본 픽셀의 적중 면 주소를 저장한다. 4,096개·1MiB 밖이나 타일 경계 밖은 직접 광선으로 계산한다. 두 경로가 같은 보간과 깊이 경쟁을 거친다. |
| 6.09 | Visibility Buffer | `far.identify`는 같은 가시 목록과 마스크를 공유하고 공통 역깊이가 같은 픽셀에만 RGBA8 토큰을 기록한다. 0은 원경 이외의 픽셀이다. 토큰 표에서 원본 키·형식·세대를 읽는다. 모든 일반 메시의 ID까지 반환하는 버퍼는 아니다. |
| 6.10 | GPU-driven Work Compaction | 묶음마다 겹치지 않는 고정 길이 구간을 예약하고 통과한 원본의 순서를 유지한다. 전체 접두합이 필요 없는 이 경로의 인덱스 상한은 24비트다. 총량을 넘는 입력은 분할이 필요하다는 진단과 함께 거부한다. |

<a id="results"></a>
## 실기 결과와 남은 작업

Apple M1 Max의 Chrome 159.0.8154.113에서 브라우저를 한 번에 하나씩 실행했다. WebGPU 어댑터의 `isFallbackAdapter`는 false였다. 비교 환경의 전원·표시 주기와 GPU 시계는 04에서 따로 고정한다. 아래 결과는 **지정 시점의 기능 검사**다. 일시 정지·재생 가능한 601개 입력을 만들었지만 전 구간을 연속 실측하지 않았다.

| 관측 | FHD 1920×1080 | 4K 3840×2160 |
| --- | ---: | ---: |
| 작은 장면의 원경 소유 픽셀, WebGPU / WebGL 2 | 754,641 / 754,641 | 3,019,812 / 3,019,813 |
| 작은 장면의 고유 토큰 수, 양쪽 동일 | 189 | 206 |
| 작은 장면의 WebGPU 타일 대 직접 경로, 소유자 / 깊이 불일치 픽셀 | 0 / 0 | 0 / 0 |
| A 고정 카메라 원본 구의 절두체 교차 수 | 30,275,185 | 30,275,185 |
| A 첫 화면에 직접 기여한 원본 ID, 두 API | 46,899 | 85,940 |
| B 첫 화면에 직접 기여한 원본 ID, 두 API | 29,381 | 58,298 |
| B 첫 화면의 모든 형식 고유 토큰 수, 두 API | 34,497 | 70,004 |
| B 첫 화면에서 허용 오차를 초과한 선택 노드 | 2,638 | 3,910 |

- **픽셀 검증.** [작은 장면](verification/03/native-tiles.ndjson)의 모든 소유 픽셀에서 알 수 없는 ID와 무효 깊이는 0건이었다. 원본·대표·복셀·방향 영상과 지면의 실제 기여를 각각 확인했다. 네 G-buffer와 표시 자원의 크기 및 소유자별 한 지점의 유한값도 검사했다. 서로 다른 API의 4K 소유 면적은 1픽셀 차이가 났다. 두 API 전체 이미지가 픽셀별로 일치한다고 볼 수 없다.
- **복셀 경계.** [첫 두 비교](verification/03/depth-before.ndjson)는 FHD에서 소유자가 모두 같았지만 깊이 544개와 551개가 달랐다. 면 주소를 저장하고 최종 보간 셰이더와 자원 배치를 통일한 뒤 WebGPU 자동·강제 하드웨어 경로를 전 픽셀에서 비교했다. [로컬 좌표를 2⁻¹⁷로 줄이고 배치 배율을 2¹⁷배로 키운 시험](verification/03/native-scaled.ndjson)에서도 소유자별 면적이 유지됐다. 두 경우 모두 96개 블록을 실제 사용했고 원본 메시 복귀는 0개였다.
- **재사용.** 작은 장면의 두 번째 정지 프레임에 자산과 인스턴스 본문 전송은 모두 0B였다. 묶음과 선택 자료를 포함한 원경 전송은 WebGPU 2,040B, WebGL 2 1,672B였다. [변경 범위 시험](../../../../packages/rendering/tests/far-space-patches.test.ts)과 [실제 프레임 명령](../../../../examples/rendering/valley/frame.test.ts)에서 움직임과 원복을 대조한다. 디바이스가 바뀌거나 쓰기 도중 실패하면 게시 전의 복사본을 신뢰하지 않는다.
- **넓은 월드.** [20개 원자료](verification/03/valley-tiles.ndjson)는 A0·B0·C120·C480·D240 × 두 API × 두 격자다. C에서는 50,100,000번 배치의 제거·복원 시점에 각각 99,999,999개와 100,000,000개의 원본이 있다. D는 보조 뷰도 같은 크기로 제출하고 주 화면을 읽었다. 모든 표본에서 알 수 없는 토큰과 무효 깊이는 0개였다. A의 120개 카메라 입력이 같다는 검산과 첫 화면의 직접 기여 수를 구분한다.
- **기존 장면.** [배포 빌드](verification/03/build.ndjson)는 D01·D07·D08·D20의 비교 변형과 Valley를 두 API 및 두 격자로 열어 캔버스·실행과 예외 유무를 검사했다. 원래 D01~D20의 [80개 계획](verification/matrix.json)과 [01 관측](verification/observed.json)을 재생한 출력은 각각 기존 JSON과 바이트 단위로 일치했다. 기존 계획에서 추출한 WGSL 154개를 Naga로 검증했다. 이 154개에 신규 셰이더를 합산하지 않았다.

### 미달과 재개 지점

1. **최초 전송 예산.** 큰 월드의 주 뷰 첫 전송이 표본당 63,215,512~71,282,556B였다. 20개 모두 16,777,216B 한도를 초과했다. D 보조 뷰를 합산하기 전 값이다. [페이지 예약](../../../../packages/rendering/src/far/session/pages.ts)과 별개로 직접 패킹한 지형·배치도 같은 표시별 예약에 연결하고, 여러 회차에 걸쳐 준비한 뒤 완전한 판만 교체해야 한다. 변화가 없을 때 재사용한 수치로 최초 전송을 상쇄하지 않는다.
2. **밀집도와 대표 오차.** B0의 직접 원본 수는 목표 100,000개보다 각각 70,619개, 41,702개 부족하다. 같은 월드에서 실제 보이는 원본 수를 늘리려면 [디렉터리](../../../../examples/rendering/valley/directory.ts)의 370개 셀 직접 전개 한도, 가림, 표본 면적과 자산 분포의 영향을 분리해야 한다. 집합 표현을 원본으로 합산하지 않는다. 현재 대리 지형·수관은 실측 전 보수적인 상한을 두어 20개 모두 `overLimit`이 남는다. 최대 4,118개다. 대표의 투과·윤곽·반사 오차를 원본으로 보정해야 한다.
3. **장면과 재질.** 현재 입력은 소나무·바위·박공지붕과 높이장으로 구성한 절차 시험 월드다. A의 원거리 표식과 수면 반사 띠, D의 젖은 돌·물·눈, 구름과 광원의 독립 검증은 남았다. C 편집은 장면을 새 판으로 다시 열어 적용한다. 무중단 교체·장거리 재방문·모든 역재생에서의 이력은 검증하지 않았다. [원본 기준](../../../../examples/rendering/valley/reference.test.ts)은 불투명 원본 삼각형을 다룬다. 지면·캐스터·반사까지 포함한 고표본 광량 기준과 장면 전체의 미세 디테일 합격선은 아직 없다.
4. **공용 경로의 남은 연결.** `5.03~5.04`의 희소 텍스처 공급은 단일 채널 CPU 시험까지 진행했다. `7.08~7.10`의 상보 전환과 대응점 보간은 독립 연산과 지형 경계에서 검증했다. 임의의 이전·새 HLOD 덮개에 대해 두 적중을 함께 유지하고 프레임별로 전환하는 자동 실행은 남았다. 방향별 미세 재질과 광원 중요도 표본을 모든 특수 표현에 전달하는 작업, 32km 그림자 투과 지도 공급도 남았다. 별도 캐스터·프로브 어댑터는 종류별 관측 범위 한 개와 삼각형 대체를 요구한다.
5. **미실행.** 과거 D01의 35개 좌표와 새 화면의 최초 차이, 모든 표현의 동일 프레임 소유권 전수 대조, 8시드 영상 품질, 120장 연속 규모 하한, 04의 GPU 시간과 표시 간격, 05 독립 검증은 판정하지 않았다. 03의 남은 연결과 기준 입력을 확정한 뒤 [04의 12묶음 기준판·최대 36묶음 제한](acceptance.ko.md#persistent)을 적용한다. 여기 기록한 단일 프레임 진단은 04 표본에 넣지 않는다.

## 재현과 원자료

`main@9f386c7b`의 기존 작업 폴더에 커밋되지 않았던 v3 제안·분석·설계와 해당 색인을 작업 트리에 선별해 보존했다. 구현 지문 기준은 `aa876f8a`이며, [입력·엔진 파일 지문과 두 기록 장치의 계획](verification/03/manifest.json)은 실행 환경을 바꿀 때 재생성해 비교한다. 정책 지문은 [W0 시험](../../../../examples/rendering/valley/input.test.ts)에 고정했다. 입출력 검증은 독립 스크립트가 수행한다. 83개 번호와 이름의 대조는 기술별 실기 합격 판정과 별개다.

```sh
p=docs/features/graphics/v3/verification/03
node "$p/check.mjs"
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$p/manifest.mts" | cmp - "$p/manifest.json"
node_modules/.bin/tsc --noEmit -p packages/rendering
node_modules/.bin/tsc --noEmit -p examples/rendering
node --import tsx --test --test-concurrency=3 packages/rendering/tests/*.test.ts
npm run test:graphics
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test --test-concurrency=2 examples/rendering/valley/*.test.ts
npm --prefix examples/passage test
npm run build:graphics
node examples/rendering/valley/verify-build.mjs
node examples/rendering/valley/verify.mjs --original
node examples/rendering/valley/verify.mjs
for api in webgpu webgl2; do
  for h in 1080 2160; do
    for key in 'A 0' 'B 0' 'C 120' 'C 480' 'D 240'; do
      node examples/rendering/valley/verify.mjs "$api" "$h" "${key% *}" "${key#* }" || exit 1
    done
  done
done
```

Node.js 24.18.0에서 [렌더링 750건](verification/03/rendering.log.gz), [갤러리 96건](verification/03/gallery.log.gz), [독립 Valley 19건](verification/03/valley.log.gz), [Passage 44건](verification/03/passage.log.gz)이 통과했다. Passage는 해당 예제의 TypeScript 경로 설정이 필요해 위와 같이 예제 폴더의 npm 스크립트로 실행한다. 렌더링과 예제 타입 검사는 진단이 없었다. 배포 빌드는 성공했고 일부 축소 번들이 3,000kB를 초과한다는 경고가 남았다.

`verify.mjs`의 기본 실행은 작은 로컬 메시 시험이다. `native-tiles`는 보통 크기, `native-scaled`는 축소한 로컬 형상과 같은 월드 배율의 기록이다. `native-compact`, `native-selection`, `native-reuse`, `valley-ab`, `valley-cd`, `frontier`는 각각 중간 구현의 진단으로 보존했다. 같은 폴더의 최신 판과 수치를 합치지 않는다.
