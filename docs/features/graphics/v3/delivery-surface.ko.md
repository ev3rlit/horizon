# Graphics v3 W4 · 원경의 재질과 시간축 구현 기록

[기술별 계약](techniques.ko.md) · [화면 판정 기준](acceptance.ko.md) · [공개 연산](../../../../packages/rendering/src/far/surface/index.ts)

제작자는 `@everlight/rendering/features`의 `farSurface`에서 표본·피복·재질·시간·조명 연산을 조합한다. 표 아래에 적은 연결 범위로 실행 결과를 구분한다. 각 행은 재현 가능한 최소 연산과 제약을 나타낸다.

## 1 · [sampling.ts](../../../../packages/rendering/src/far/surface/sampling.ts)와 [시험](../../../../packages/rendering/tests/far-surface-sampling.test.ts)

| 번호 | 기술 | 구현과 확인 범위 |
| --- | --- | --- |
| 1.01 | Blue Noise Sampling | `rank, rankVolume` · 128² 슬라이스의 14비트 순열과 균일 30% 마스크의 저주파 오차를 백색 8시드와 대조했다. |
| 1.02 | Spatiotemporal Blue Noise (STBN) | `rank` · 수락 번호에 따라 64개 시간 구간을 한 번씩 지난다. 표현 전체의 정지 잔차 시험은 남았다. |
| 1.03 | Stochastic Rendering | `pick` · 이산 사건과 입체각의 단위를 구분하고 누락된 표면 인자를 거부한다. |
| 1.04 | Stochastic Shading | `estimate, sampleLights` · 방사휘도와 2차 모멘트를 반환하며 기여가 불명확한 0 가중치는 전수 평가한다. |
| 1.05 | Hashed Alpha Testing | `stableHash, far_hash` · 물질 좌표와 독립 표본으로 인접 단계 중 한 해시를 고른다. |
| 1.06 | Stochastic Alpha Testing | `coverage, farMaskMaterial` · 같은 면적에서 원본 UV와 위상으로 임계값을 결정한다. |
| 1.07 | Stochastic Texture Sampling | `sampleTap` · 부호가 있는 커널의 절댓값 분포에서 고른 탭에 원래 부호를 복원한다. |
| 1.08 | Importance Sampling | `distribution` · 1∶3 중점 검산과 0 합, 0 확률 대체 경로를 확인했다. |

## 2 · [material.ts](../../../../packages/rendering/src/far/surface/material.ts)와 [시험](../../../../packages/rendering/tests/far-surface-material.test.ts)

| 번호 | 기술 | 구현과 확인 범위 |
| --- | --- | --- |
| 2.01 | Specular Glint Rendering | `glint, far_glint` · 반짝임 배율의 기댓값은 1이다. 조명 완료 화면의 평균과 꼬리 분포는 별도 검증한다. |
| 2.02 | Microfacet BRDF | `shade` · 프레넬과 상관 Smith 가시성을 사용한다. 금속의 반구 반사 에너지를 적분했다. |
| 2.03 | Procedural Microgeometry | `microBands, farMaskMaterial` · 변위 상한과 양 시점의 정점 함수를 제공한다. 선언한 진폭만큼 형상 가림 경계를 늘려야 한다. |
| 2.04 | Procedural Microdetail | `microBands` · 절대 좌표에서 평가한 파형의 미해상 분산을 분리한다. |
| 2.05 | Detail Normal Mapping | `detailNormal` · 뒤집힌 부호와 비균일 척도를 공통 기저에서 적용한다. |
| 2.06 | Detail Texture Mapping | `detailTexture` · 색 채널만 선형화해 결합한다. |
| 2.07 | Normal Distribution Function (NDF) | `ndf` · 비등방 GGX 주축, 투영 반구 정규화를 검사했다. |
| 2.08 | Appearance Prefiltering | `prefilter` · 기저와 재질이 같은 표본끼리 두 층까지 결합한다. 그 이상은 직접 평가를 요구한다. |
| 2.09 | Material LOD | `chooseAppearance` · 투영 미분의 짧은 축에서 단계와 혼합량을 산출한다. |

## 3 · [coverage.ts](../../../../packages/rendering/src/far/surface/coverage.ts)와 [시험](../../../../packages/rendering/tests/far-surface-coverage.test.ts)

| 번호 | 기술 | 구현과 확인 범위 |
| --- | --- | --- |
| 3.01 | Subpixel Detail Preservation | `support` · 겹치는 경계의 면적을 한 번만 합산한다. 사각형의 지지 범위만 계산한다. |
| 3.02 | Alpha Coverage Preservation | `areaTexture, areaMip, maskPyramid` · 문턱 판정 후 피복 면적과 선형색을 별도로 축소한다. |
| 3.03 | Alpha Coverage Mipmap | `thresholdMip` · 동률이 있는 이산 알파에서 가능한 가장 가까운 면적과 남은 오차를 반환한다. |
| 3.04 | Alpha-to-Coverage | `sampleMask` · 표본 마스크 대조 연산이다. 단일 표본은 거부한다. 장치의 다중 표본 패스는 미검증이다. |
| 3.05 | Normal Distribution Filtering | `combine, statistics` · 질량·기울기 합·외적 합을 합쳐 공분산을 계산한다. |
| 3.06 | Specular Anti-Aliasing | `specularAA, far_roughness` · 고유 폭과 미해상 폭을 한 번 합산한다. |
| 3.07 | Toksvig Filtering | `specularAA` · 기존 surface_toksvig의 길이 보정과 같은 식이다. |
| 3.08 | LEAN Mapping | `slopeMoments` · 대각선의 상관항과 회전한 주축을 사용한다. CPU 축별 폭을 전체 장면 G-buffer로 전달하는 작업은 남았다. |
| 3.09 | LEADR Mapping | `displacedMoments` · 한 단면의 방향별 가림 비교다. 임의 3차원 변위장은 대상 밖이다. |
| 3.10 | Anisotropic Filtering | `filter` · 장축의 탭 수가 한도를 넘으면 구간을 분할한다. |

## 7 · [time.ts](../../../../packages/rendering/src/far/surface/time.ts)와 [시험](../../../../packages/rendering/tests/far-surface-time.test.ts)

| 번호 | 기술 | 구현과 확인 범위 |
| --- | --- | --- |
| 7.01 | Temporal Anti-Aliasing (TAA) | `farTemporalResolve` · 기존 resolve.temporal의 누적 패스만 교체한다. |
| 7.02 | Temporal Accumulation | `accumulate, nextSample` · 제출 수락과 위상을 뷰별로 분리한다. 누적자는 하나다. |
| 7.03 | Temporal Reprojection | `reproject, accumulatePass` · 이동 뒤 화면 바깥과 과거 보간의 기여 탭을 확인한다. |
| 7.04 | Temporal Super Resolution (TSR) | `nextSample` · ⅔ 입력을 거부한다. 데모는 ⅔ 요청에도 원본 격자를 유지한다. |
| 7.05 | Motion Vector | `motion` · 지터를 제외한 현재와 과거 UV의 차이를 구한다. 미대응은 null이다. |
| 7.06 | History Rejection | `historyTokens, accumulatePass` · 호환되지 않은 토큰을 쓰는 기여 탭 하나라도 있으면 신뢰도를 0으로 만든다. |
| 7.07 | Variance Clipping | `accumulate` · 신뢰하는 이력에만 이웃 편차 한계를 적용한다. GPU는 기존 temporal_clip을 사용한다. |
| 7.08 | Stochastic LOD Transition | `chooseOwner` · 면적 판정과 독립된 차원에서 한 소유자를 고른다. |
| 7.09 | Dithered LOD Crossfade | `chooseOwner` · 시간 위상을 고정한 129개 문턱의 면적과 한쪽만 적중했을 때의 소유권을 검산했다. |
| 7.10 | Geomorphing | `slide` · 현재와 이전 대응점의 이동량을 독립적으로 반영한다. |

## 8 · [light.ts](../../../../packages/rendering/src/far/surface/light.ts)와 [시험](../../../../packages/rendering/tests/far-surface-light.test.ts)

| 번호 | 기술 | 구현과 확인 범위 |
| --- | --- | --- |
| 8.01 | Atmospheric Scattering | `distantLighting` · 엔진의 대기 산란 표와 합성 패스를 사용한다. |
| 8.02 | Rayleigh Scattering | `airSample` · 단일 산란 분자층의 고도별 감쇠와 각도 함수를 대조한다. |
| 8.03 | Mie Scattering | `airSample` · 에어로졸의 흡수와 산란을 분리한다. |
| 8.04 | Aerial Perspective | `aerial` · 실제 전경 및 배경 거리에 대해 한 번 적분한 광량·투과율만 합성한다. |
| 8.05 | Volumetric Fog | `volume` · 중복 매질을 거부하고 정해진 광선 구간을 지수 적분한다. |
| 8.06 | Height Fog | `heightFog` · 고도 감쇠를 체적 매질에 한 번 넣는다. |
| 8.07 | Hierarchical Shadow LOD | `shadowCut` · 수광 영역에서 태양 방향으로 이동한 범위로 화면 밖 캐스터도 선별한다. |
| 8.08 | Cascaded Shadow Maps | `shadowVisibility` · 기존 캐스케이드 4km 구간과 집합 투과율을 3.5~4km에서 혼합한다. 32km 투과 지도의 실제 공급은 남았다. |
| 8.09 | Virtual Shadow Maps | `shadowPage` · 페이지 요청 기준과 재사용의 비교 경로다. 가상 타일 장치별 비용 측정은 남았다. |
| 8.10 | Distance Field Shadows | `traceDistance` · 보수적 척도와 알려진 범위만 사용한다. 미확정은 캐스터 경로로 보낸다. |

## 실제로 연결한 경로

- [표본 셰이더](../../../../packages/rendering/src/far/surface/shader.ts)는 원경 패스에서 깊이와 소유자 재생에 같은 면적 판정을 제공한다. 절대 좌표 해시와 위상별 순위를 구분한다. 순위 집합은 128×128×64의 순열을 절차적으로 계산하거나 2MiB의 정수 자료로 생성할 수 있다. 정적 시험의 저주파 비교 통과만으로 모든 장면의 시공간 잡음이 합격했다는 판정을 내리지 않는다.
- [피복 재질](../../../../packages/rendering/src/far/surface/mask.ts)은 원본 알파부터 이진 면적으로 변환한 후 엔진의 선형 밉 생성기를 사용한다. 표면색은 조건부 색으로 복원한다. [깊이·표면·그림자·프로브 연결 시험](../../../../packages/rendering/tests/far-surface-mask.test.ts)에서 두 셰이더 언어로 연결했다. 캐시를 공유하는 영구 조명은 고정 해시로 선언한다. 확률 모드로 선언한 재질의 모든 소비자는 같은 위상 의존성을 가진다.
- [시간축 복원](../../../../packages/rendering/src/features/temporal/resolve.ts)은 원경이 있는 경우 RGBA8 소유자 텍스처의 과거 4×4 영역 중 실제 가중치가 있는 모든 탭을 현재 소유자와 대조한다. 일반 형상끼리의 0은 기존 깊이 검사로 넘어간다. 원경의 출현·소실이나 다른 소유자가 섞인 탭은 국소적으로 거부한다. 이 검사는 원경이 없는 기존 경로에서 실행되지 않는다.
- 방향성 재질 전체, 확률적 조명·탭, 장거리 캐스터, 가상 그림자 페이지, 거리장, LEADR 단면과 다중 표본 비교는 각각 독립 CPU 연산의 근거를 가진다. 통합된 기본 장면의 모든 픽셀에 이 연산이 적용된다고 판정하지 않는다. 장치별 광량, 반사 피크·지속시간, 정지·이동 오차, 장거리 가림의 허용치와 비용은 04에서 별도로 판단한다.

## 재현

저장소 루트에서 다음 명령으로 7개 시험 파일의 CPU 비교와 WGSL·GLSL 프로그램 연결을 검사한다. 26건이 통과했다. GPU 캡처와 시간 계측은 이 시험에 포함되지 않는다.

```sh
node --import tsx --test --test-concurrency=2 packages/rendering/tests/far-surface*.test.ts
```

## T9 · 카메라 밖 캐스터와 반사 포착

[보조 소비자 어댑터](../../../../packages/rendering/src/far/surface/consumers.ts)는 같은 원본 디렉터리에서 태양을 향한 수광 영역과 반사 프로브의 여섯 면을 독립적으로 선택한다. `prepare`에는 전체 월드의 메시·재질 목록, 판을 고정한 표시 요청, 페이지 조회 함수와 선택한 노드를 인스턴스로 변환하는 순수 함수를 전달한다. 발행판의 `revision`에는 표시 순번을 사용한다. 같은 순번은 같은 입력에서만 다시 사용한다. 실제로 수락한 소비자만 `accept`해 이전 선택을 갱신한다.

- 기존 `extend → within → override`로 그림자와 프로브의 패스에 별도 재질 집합을 연결한다. 원래 물체는 해당 집합에도 참여한다. 새 보조 인스턴스는 보조 집합 하나에만 속하므로 주 화면에서 다시 그려지지 않는다. 프로브 전용 인스턴스의 그림자는 끈다.
- [T9 시험](../../../../packages/rendering/tests/far-surface-consumers.test.ts)에서 주 화면 뒤에 있는 노드를 그림자 쪽에서 선택했다. 같은 두 번째 노드도 그림자에서는 원본, 반사 포착에서는 허용 오차 안의 대표를 선택했다. 재질의 프로그램 목록과 제출한 두 간접 드로 범위가 분리됐는지 모두 검사한다.
- [Valley의 추가 입력](../../../../examples/rendering/valley/consumers.ts)은 절차 월드의 중앙 셀에서 카메라 뒤쪽의 원본만 꺼내 일반 인스턴스로 투영한다. 아래 네 조합 모두 그림자 27개 노드와 프로브 2개 노드를 선택했다. 두 캐스케이드와 여섯 반사 면이 기존 물체와 보조 물체를 서로 다른 간접 범위로 제출했다. 해제 뒤 기록 장치의 잔여 자원은 0개였다.
- 한 번에 소비자 종류당 하나의 보수적인 관측 범위를 사용한다. 삼각형 원본·페이지·대표·지형을 기존 장면의 메시로 변환할 수 있어야 한다. 복셀과 임포스터만 있고 대체 가능한 메시가 없으면 해당 소비자를 위해 먼저 메시를 준비해야 한다. 각 보조 패스에서 복셀 광선을 직접 추적하지 않는다. 실제 GPU에서의 그림자 선명도·반사 기여와 여러 프로브를 별도 세부 단계로 유지하는 비용은 미검증이다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import {createRecordingDevice} from './packages/rendering/src/backend.ts'
import {openValleyConsumers} from './examples/rendering/valley/consumers.ts'
for (const compute of [true,false]) for(const size of [[1920,1080],[3840,2160]]){
  const device=createRecordingDevice({compute})
  try {
    const scene=await openValleyConsumers(device,size)
    try {
      const counts=scene.choices.map(c=>c.draws.length)
      const passes=device.commands.filter(c=>c.kind==='raster' && c.batches.length===2 &&
        /^(shadow\.cascade[01]\.still\.solid|probes\.face[0-5])$/.test(c.label))
      assert.deepEqual(counts,[27,2])
      assert.equal(passes.length,8)
      for(const pass of passes){
        const [a,b]=pass.batches.map(b=>b.draw)
        assert.ok(a.kind==='indirect'&&b.kind==='indirect'&&a.first!==b.first&&a.count&&b.count)
      }
      console.log(device.language,size,counts,passes.length)
    } finally {scene.dispose()}
    assert.equal(device.live.length,0)
  } finally {device.dispose()}
}
JS
```
