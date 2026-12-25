# 에셋과 자연환경

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

건물과 산맥을 만드는 절차를 데이터로 남긴다. 만들어진 형상과 표면을 렌더링·충돌·보행에서 함께 사용한다.

[Assets](#assets) · [Terrain & Environment](#terrain--environment)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Assets

**현재 범위** — [구조물 생성](../../packages/engine/src/architecture.ts), [스캔 메시 패킹](../../examples/studio/scripts/pack-scan.ts), [가상 지오메트리 검증](../../examples/studio/tests/virtual-geometry.test.ts)이 있다. 모델링·리깅·외부 형식을 통합한 공통 에셋 그래프는 미확인이다.

외부 파일과 절차적 생성 결과를 같은 에셋 그래프에서 참조한다. 아래 건물 예제는 [풍화된 콘크리트](graphics.ko.md#materials)를 사용하고 같은 원형에서 거리별 메시와 충돌체를 생성한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/assets/definition` | `@engine/asset` | 에셋 정의 및 참조 |
| `@engine/assets/graph` | `@engine/asset-graph` | 에셋 생성 의존성 |
| `@engine/assets/loader` | `@engine/asset-loader` | 비동기 로딩 |
| `@engine/assets/cache` | `@engine/asset-cache` | 에셋 캐싱 |
| `@engine/assets/registry` | `@engine/asset-registry` | 에셋 등록 및 검색 |
| `@engine/assets/pipeline` | `@engine/asset-pipeline` | 변환, 압축, 빌드 |
| `@engine/assets/mesh-processing` | `@engine/mesh-processing` | 메시 최적화 |
| `@engine/assets/modeling` | `@engine/modeling` | 절차적 모델링 |
| `@engine/assets/uv` | `@engine/uv` | UV 생성 및 배치 |
| `@engine/assets/baking` | `@engine/baking` | Normal, AO, Lightmap Baking |
| `@engine/assets/rigging` | `@engine/rigging` | 스켈레톤 및 리깅 |
| `@engine/assets/skinning` | `@engine/skinning` | 메시 스키닝 |
| `@engine/assets/scattering` | `@engine/scattering` | 인스턴스 분포 |
| `@engine/assets/grammar` | `@engine/grammar` | Shape Grammar, L-System |
| `@engine/assets/architecture` | `@engine/architecture` | 절차적 건축물 생성 |
| `@engine/assets/formats/gltf` | `@engine/gltf` | glTF, GLB 지원 |
| `@engine/assets/formats/usd` | `@engine/usd` | USD 연동 |
| `@engine/assets/modeling/csg` | `@engine/csg` | Boolean Geometry |
| `@engine/assets/modeling/voxel` | `@engine/voxel` | 복셀 모델링 |
| `@engine/assets/modeling/spline` | `@engine/spline` | 곡선 및 경로 |
| `@engine/assets/modeling/subdivision` | `@engine/subdivision` | 메시 세분화 |
| `@engine/assets/modeling/remesh` | `@engine/remesh` | 메시 재구성 |
| `@engine/assets/modeling/simplification` | `@engine/simplification` | 폴리곤 감소 |

### 절차적 모델링 연산

| 영역 | 대표 함수 |
| --- | --- |
| 기본 형상 | `box`, `sphere`, `cylinder`, `plane`, `capsule` |
| 형상 연산 | `union`, `difference`, `intersection` |
| 모델링 | `extrude`, `bevel`, `inset`, `subdivide`, `loft` |
| 변환 | `translate`, `rotate`, `scale`, `mirror`, `bend` |
| 반복 | `array`, `repeat`, `scatter`, `distribute` |
| 표면 | `displace`, `smooth`, `remesh`, `decimate` |
| 조립 | `attach`, `connect`, `align`, `snap` |
| 생성 | `generateLOD`, `generateUV`, `generateCollider` |

```ts
const Building = asset(
    geometry(
        extrude(
            rectangle(meters(30), meters(20)),
            meters(100),
        ),
        bevel(meters(0.2)),
        facade(),
        repeatFloors(30),
    ),

    material(WeatheredConcrete),
    generateLOD(5),
    generateCollider(),
);
```

## Terrain & Environment

**현재 범위** — [지표 분석](../../packages/engine/src/analysis.ts), [식생](../../packages/engine/src/meadow.ts), [지형 변형](../../packages/terrain-deformation/README.md)과 [해안 파동](../../packages/engine/src/sea-spectrum.ts)을 사용한다. [자연환경 연구 목록](../features/ta/README.md)에는 미구현 후보도 포함된다.

생물의 성장과 개체군 변화는 [생태계 시뮬레이션](gameplay.ko.md#simulation)에서 다룬다. 이 영역은 서식 조건과 지표 상태를 제공한다.

산지의 경사와 고도로 지표를 나누고 바람과 접촉에 따라 식생과 눈을 바꾼다. GPU 잔디 인스턴싱, 지형 클립맵, 가상 텍스처, 젖은 표면과 물 고임, 지형 복원, 동적 침식, 해양 FFT 시뮬레이션을 검토한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/environment/terrain` | `@engine/terrain` | 지형 생성 및 관리 |
| `@engine/environment/biome` | `@engine/biome` | 생물군계 |
| `@engine/environment/vegetation` | `@engine/vegetation` | 식생 생성 |
| `@engine/environment/wind` | `@engine/wind` | 바람 필드 및 상호작용 |
| `@engine/environment/weather` | `@engine/weather` | 동적 날씨 |
| `@engine/environment/seasons` | `@engine/seasons` | 계절 변화 |
| `@engine/environment/day-night` | `@engine/day-night` | 시간대 변화 |
| `@engine/environment/ocean` | `@engine/ocean` | 해양 및 파도 |
| `@engine/environment/water` | `@engine/water` | 호수, 강, 수면 |
| `@engine/environment/hydrology` | `@engine/hydrology` | 물의 흐름 및 수계 |
| `@engine/environment/planet` | `@engine/planet` | 행성 규모 지형 |
| `@engine/environment/terrain/heightfield` | `@engine/heightfield` | 높이 필드 |
| `@engine/environment/terrain/erosion` | `@engine/erosion` | 수력, 열, 바람 침식 |
| `@engine/environment/terrain/deformation` | `@engine/terrain-deformation` | 발자국, 바퀴 자국, 지형 변형 |
| `@engine/environment/terrain/streaming` | `@engine/terrain-streaming` | 지형 스트리밍 |
| `@engine/environment/terrain/material` | `@engine/terrain-material` | 지형 재질 혼합 |
| `@engine/environment/vegetation/grass` | `@engine/grass` | 대규모 잔디 렌더링 |
| `@engine/environment/vegetation/trees` | `@engine/trees` | 절차적 나무 |
| `@engine/environment/vegetation/foliage` | `@engine/foliage` | 잎, 관목, 지피식물 |
| `@engine/environment/weather/precipitation` | `@engine/precipitation` | 비, 눈, 우박 |

```ts
const AlpineBiome = biome(
    mountains(),
    hydraulicErosion(),

    vegetation(
        scatter(alpineGrass()),
        scatter(pineTrees()),
        windInteraction(),
    ),

    surface(
        blendBySlope(grass(), rock()),
        blendByAltitude(snow()),
    ),

    deformation(
        footprints(),
        tireTracks(),
        snowCompression(),
    ),
);
```

## 검증 예시

같은 시드의 지형에 같은 발자국을 남기고, 보행이 읽는 높이와 화면에 보이는 높이를 대조한다. [지형 변형 패키지](../../packages/terrain-deformation/README.md)와 [자연환경 연구](../features/ta/README.md)를 참고한다.
