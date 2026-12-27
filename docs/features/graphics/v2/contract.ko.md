# Graphics v2 × Procedural Modeling v4 · 공통 계약

2026-12-27 · **02 Max 확정** · `main` `3d3ef35f` · [Graphics v2 설계](architecture.ko.md) · [모델링 v4 설계](../../procedural-modeling/architecture-v4.ko.md) · [통합 인수 기준](acceptance.ko.md) · [실행 근거](verification/contract.test.mjs)

**한 번 확정한 형상과 배치에 마감을 연결하고, 같은 판에서 화면·선택·정적 파일을 만든다.** 형상은 모델링이 소유한다. 빛에 대한 응답과 표시 변환은 Graphics가 소유한다. 조립 원본을 재질 역할과 연결하는 표는 제작자가 소유한다. 이 문서가 두 피처의 유일한 전달 규격이다. 01의 선택지가 충돌하면 02를 적용한다. 여기서 확정한 새 연결과 검사는 03에서 구현한다.

## 1. 이미 있는 경계와 새로 필요한 관계

```text
modeling.source v1 · workshop@4       표면·환경·촬영 선언
           │                               │
     EvaluatedModel                        │
           │                               │
     ModelArtifact ── 배치별 연결표 ──────────┤
           │                   ┌───────────┴────────────┐
           │                paint + textures       paint + finish + 손실
           │                   │                        │
   상세본과 선택 지도 ───── modelWorld                 exportModelGlb
           │                   │                        │
           └── 확인된 프레임 ── RenderWorld + Camera     pbr-static@2
```

| 결정 | 채택 근거 | 배제한 대안과 이유 |
| --- | --- | --- |
| [ModelArtifact](../../../../packages/engine/src/modeling/artifact.ts)와 [modelWorld](../../../../packages/rendering/src/scene/model.ts) 유지 | 로컬 삼각형·차트·배치·행렬·소재 역할, 호스트의 `paint`와 `reuse`가 있다. | 엔진 공통 메시를 차량 전용 메시로 바꾸면 다른 모델과 기존 LOD·선택 경로를 다시 만들어야 한다. |
| 배치별 연결표를 예제에서 합성 | `FrontMedallion`과 `RearCollar-1`은 실제로 같은 메시를 쓰고 각각 크롬과 합금이다. 화면의 `LeftFrontFender`는 편집 원본에서 `left`다. | 메시 ID, 부품 이름의 접두사, 배열 순서로 마감·편집 권한을 추정하면 다른 부품을 바꿀 수 있다. |
| 승인된 한 마감에서 런타임과 배포를 파생 | 실시간 재질과 정적 파일은 표현 범위가 다르다. 둘 다 동일한 단위·시드·원본으로 검사할 수 있다. | 셰이더 상수·인스턴스 값·내보내기 상수를 각각 편집하면 같은 차의 색과 두께가 달라진다. |

새 모델링 연산, 렌더러, 장치 추상화, 전역 스케줄러를 추가하지 않는다. 엔진 기능은 공개된 선언으로 합성하고 차량 치수·실제 도료·프로브 위치·카메라와 완성된 조립은 [Rally 예제](../../../../examples/procedural-modeling/rally/car.ts)에 둔다. 그래픽스가 제어망을 읽거나 모델링이 셰이더 프로그램을 선택하지 않는다.

## 2. 배치별 연결표 v1

**03이 구현할 예제 데이터**다. 최상위는 `{version:1, document, definition, sourceDigest, assemblyDigest, rows}`다. `document`는 프로젝트 ID, `definition`은 실제 `plan.contentId`다. 두 지문은 아래 3절에서 정한다. 다음은 행 하나의 예다.

```json
{
  "instance": "LeftFrontFender",
  "part": "LeftFrontFender",
  "path": ["body", "LeftFrontFender"],
  "owner": { "kind": "source", "document": "frontWing", "part": "left", "source": "flare" },
  "role": "body",
  "finish": "bodyPaint",
  "coordinates": { "kind": "part", "seed": 42 },
  "optics": { "kind": "opaque" }
}
```

| 필드 | 규격과 검사 |
| --- | --- |
| `instance, part, path` | 같은 상세본의 `ArtifactInstance.id`가 행의 유일 키다. `part`는 그 인스턴스의 실제 부품, `path`는 루트부터의 조립 경로다. 각 원소는 빈 문자열이 될 수 없다. 전체 상세본과 행이 일대일여야 한다. 생략된 LOD는 원본 행과 그 생략 사유를 유지한다. |
| `owner` | `source`는 문서·평가된 부품·차트 원본 호출을 명시한다. 승인된 평가에서 배치 경로와 면 키·차트가 일치할 때만 해당 면을 편집한다. `{kind:"assembly"}`는 부품 선택 및 별도 승인된 조립 제어만 허용한다. 수제 렌즈, 편집 문서에 없는 뒤 펜더처럼 차트 유무만으로 권한을 판단할 수 없는 부품도 포함한다. |
| `role, finish` | `role`은 원형의 소재 역할로 `instance.material`과 일치한다. `finish`는 버전이 고정된 마감 표의 키다. 역할별 기본값 위에 경로가 정확히 일치하는 배치 재정의 한 건만 허용한다. 같은 우선순위 충돌·누락은 거절한다. 부품 ID는 표면을 재도장해도 유지한다. |
| `coordinates` | `part`는 실제 크기를 유지하는 부품 국소장, `chart`는 펼친 좌표와 물리 길이 및 방향을 함께 가진다. `assemblyBake`는 휴지 자세 조립 공간에서 계산한 결을 해당 부품의 UV에 굽는다. `chart/assemblyBake`에는 `chartId, basisDigest`가 필수다. 정수 시드 0~1,000,000을 명시한다. 공통 이음에는 같은 기준틀과 시드를 지정한다. |
| `optics` | `opaque` 또는 `{kind:"sheet",thicknessM,section}`이다. `section`은 검증한 단면 ID, `thicknessM`은 양의 유한수다. 면 하나가 한 번 감쇠한다. 한 광학 판에 앞뒤 투명 면을 중복 제출할 수 없다. 투명하지 않은 패킹과 받침은 독립 형상이다. |

읽을 때 엄격한 스키마로 알 수 없는 필드·판·단위·비유한 수를 거절한다. 형상·마감·자산 표와의 참조는 두 번째 검사에서 확인한다. 경로는 배열로 비교하고 문자열 이어붙이기로 합치지 않는다. 유효한 표를 인스턴스별 읽기 전용 인덱스로 변환한 뒤 `paint(item)`과 `finish(item)`에 공유한다. 두 함수 안에서 파일이나 장치를 읽지 않는다. 원본이 같은지도 확인하기 전에 ID만 맞춰 바인딩하지 않는다.

### 좌표와 광학의 한계

- Rally의 [기준 좌표](../../procedural-modeling/verification/v3/design/datum.json)는 차축 중점의 지면, +X 오른쪽·+Y 위·+Z 앞이다. 예제 mm·도 값을 경계에서 m·rad로 한 번 바꾼다. `ArtifactInstance.matrix`는 3개 기저 열과 평행 이동을 담은 12개 값이다. `position = A p + t`, 법선은 정규화한 역전치, 접선은 변환 뒤 법선에 직교시킨다. 특이 행렬과 길이 0은 거절한다.
- 좌우 반전은 `modelWorld`와 기존 [패킹](../../../../packages/rendering/src/scene/pack.ts)의 반전 경로에 맡긴다. 와인딩과 접선 부호를 중복 반전하지 않는다. 전단은 호스트가 선형부를 굽는다. 국소장 기준이 손실되는 전단 배치는 `assemblyBake`와 유효 UV를 요구한다. UV 행렬식 절댓값이 10⁻¹² 이하이거나 미승인 중첩이면 방향성 굽기를 거절한다. 표면 주소의 매개변수와 UV는 별개다.
- 실수 색과 조명 계산은 선형 sRGB 원색·D65 기준이다. `TextureData.encoding=color`만 sRGB로 해석하고 노멀·거칠기·마스크는 `data`다. RGB 흡수계수는 m⁻¹, 투과율·코트 강도·지각적 거칠기는 [0,1]이다. 유리 두께는 모델링 단면에만, 흡수와 굴절률은 마감에만 둔다. 광학 판의 물리적 테두리가 필요하면 옆면 단면을 따로 만든다.

## 3. 무엇을 같은 판으로 보는가

| 수명 | 식별과 소유권 | 사용처 |
| --- | --- | --- |
| 저장·재현 | `sourceDigest`는 정규화한 원본, 정의, 자산별 ID·판·내용 지문, 시드의 SHA-256이다. `assemblyDigest`는 이에 조립 저작 데이터·생성기 판·의존 부품과 경계 대응표를 더한다. 마감·환경·촬영은 독립 지문으로 둔다. | 객체 키를 정렬한 UTF-8 JSON에서 배열 순서를 유지한다. 이진 자산은 원본 바이트를 해시한다. 파일 이름, 임시 폴더, 포인터와 경과 시간은 제외한다. [파일 판](../../../../examples/procedural-modeling/rally/editing.ts)은 덮어쓰기 검사용으로 따로 보관한다. |
| 평가 | `scope.id + generation`, `evaluation`, `plan.revision`과 파일 판을 분리한다. 외부 계산이 있으면 [ModelInputCut](../../../../packages/engine/src/modeling/comparison.ts)의 stamp·assets·seed·quality·precision까지 일치해야 한다. | 승인된 동일 입력에서 전체와 증분 평가를 비교한다. 관절 샘플의 tick과 요청 번호를 서로 대체하지 않는다. |
| 화면 | [ModelFrame](../../../../packages/engine/src/modeling/publication.ts)의 scope·view·device·serial·frame·evaluation·revision·displayRevision·tick·quality를 보존한다. 그 옆에 조립·마감·환경·카메라 지문, 자세, 선택한 LOD, 해상도와 지터를 붙인다. | `artifact.revision = displayRevision`이다. `world.revision`은 호스트가 별도로 발급하고 월드 항목이 바뀔 때 증가시킨다. `modelDisplayId`는 프로세스 안에서만 쓴다. |

**의존성이 달라진 범위만 교체한다.** 변경 전과 같은 메시 객체는 세션별 `WeakMap`에 재사용한다. 마감의 내용 키는 형상과 독립시킨다. `modelWorld`가 새로 만든 동일 값의 표면·조명·프로브 행은 직전의 불변 행을 돌려준다. 기존 배열을 수정하지 않는다. 이동하는 인스턴스와 바뀐 마감만 새 행을 받는다. 세션이나 장치 세대를 넘는 GPU 참조 재사용은 금지한다.

| 변경 | 다시 만들거나 갱신할 범위 | 유지할 범위 |
| --- | --- | --- |
| 조향·문·구름 | 자세·이전 변환·가림과 선택 표본 | 원형 메시와 표면, 기하 업로드 0바이트 |
| 재도장·점등 | 해당 표면·조명, 영향받는 프로브와 시간 이력 | 좌표·메시·조립 주소, 기하 업로드 0바이트 |
| 펜더 변위 | 왼쪽 앞 외판·립·라이너와 종속 검사·굽기 | 반대편과 고정 레일, 무관한 원형 |
| 환경 지문 변경 | 새 환경 자원과 IBL·프로브·뷰 이력 | CPU 원본과 마감. 뷰 교체 비용은 기록한다. |
| 카메라 컷·배율 | [historyStep](../../../../packages/rendering/src/features/temporal/policy.ts)에 따라 컷은 reset, 배율만 변하면 revalidate | 같은 환경과 원본 |

## 4. 평가, 화면과 파일의 확정 시점

1. **평가** · [openModelDocument](../../../../packages/engine/src/modeling/publication.ts)의 `stage → complete` 전 검증에서 조립 제약까지 검사한다. 이전 요청보다 늦게 도착한 작업은 폐기한다. CPU 평가가 거절되면 이전 평가와 저장본을 보존한다. 후보 계산은 전역 상태를 바꾸지 않는다.
2. **표시** · 같은 자세의 상세 선택본과 LOD 표시본을 함께 준비한다. `present.submit`의 임대 값에는 상세본을 두고 같은 프레임의 LOD와 연결표를 같은 수명으로 붙인다. 장치 확인 뒤 `present`가 반환한 토큰과 일치할 때만 화면과 선택 지도를 함께 전환한다. 현재 문서는 표시 슬롯 하나를 갖는다. 두 API 검사는 직렬로, 독립 뷰에는 독립 문서 범위를 사용한다.
3. **선택** · 먼저 현재 토큰 전체를 확인한다. [repickModelFace](../../../../packages/engine/src/modeling/repick.ts)에는 축소 삼각형 번호를 넘기지 않는다. 표시된 인스턴스와 당시 광선으로 상세본을 다시 맞힌다. 후보가 모호하면 부품 선택만 유지한다. 원본 편집은 연결표로 허가된 부품에서 면 키·매개변수·배치 경로를 재확인한 뒤 `modelSurfaceAddress → resolveModelSurface`로 제한한다. 조립 이름에 기존 `document.pick`을 바로 적용하면 소유자가 다를 수 있다.
4. **복구와 수명** · 표시 실패 시 이전 화면은 남기되 현재 평가와 다르면 편집을 막는다. `retain`한 읽기가 끝날 때마다 해제하고 장치 소실은 `invalidate(view,device)`로 철회한다. 재개 시 새 세대로 다시 제출한다. 이전 세대의 지연 완료나 상세본 뒤에 온 같은 평가·tick의 미리보기는 폐기한다.
5. **저장과 배포** · 승인된 CPU 원본과 자산은 `save`의 판 검사와 교체 직전 guard를 통과해야 한다. 파일 실패가 CPU 평가를 되돌리지는 않는다. 정적 배포는 같은 승인 판의 상세본·자세·마감·출력 판으로 [exportModelGlb](../../../../packages/rendering/src/scene/glb.ts)를 한 번 호출한다. `pbr-static@2`, `quality=full`, `sourceRevision=artifact.revision`과 독립 `outputRevision`을 기록한다. `placement`는 행의 `path`다. `sourceFeatures`는 텍스처가 없는 절차 효과까지 열거한다. 승인된 경로별 손실만 `allowLoss`에 투영하고 결과를 원래 경로 목록과 재대조한 뒤 발행한다.

실패는 기존 `Result/EngineIssue`의 코드·경로·맥락을 보존한다. 새 연결 오류는 예제의 `rally.binding`에 `reason`(missing, duplicate, owner, role, coordinates, optics, revision 중 하나), 행 경로와 기대·실제 판을 남긴다. 기존 `model.staleDisplay`, `model.selectionOwner`, `render.glbMaterial`, `render.glbRequired`를 한 코드로 뭉개지 않는다. 정적 파일로 편집 원본을 복원하지 않는다.

## 5. 확인한 사실과 03의 시험 경계

```sh
node --import tsx --test docs/features/graphics/v2/verification/contract.test.mjs
```

[9개 검사](verification/contract.test.mjs)가 통과했다. 앞 펜더 광선은 조립 이름 그대로면 소유자 불일치, 검증용 `left` 대응에서는 주소 재해석 성공, 틀린 배치 경로에서는 거절됐다. [현재 장면](../../../../examples/procedural-modeling/rally/scene.ts)은 같은 내용으로 다시 만들 때 바닥 포함 472개 메시 참조를 유지하지만 표면 1,362개와 조명 1개는 새 참조를 만든다. 두 기록 장치에서 변하지 않은 행을 유지하면 프로브가 `2,2,2,2,2,2,0,0,0`면을, 두 동일 값 월드를 번갈아 쓰면 9프레임 모두 2면을 포착했다. 외부 반정밀도 텍스처의 호스트 쓰기와 하늘 패스도 두 경로에서 확인했다.

이 시험은 기존 API의 연결 가능성과 반례를 확인한다. 완성된 연결표 검사·원자적 전환·실기 셰이더·사진 적합성은 03 이후의 인수 항목이다.
