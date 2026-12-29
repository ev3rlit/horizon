# 재질을 만든 위치부터 정적 파일까지

[01 Ultra 분석 요약](analysis.ko.md) · 2026-12-27 · `ce06723a` · [제안서 20장, 31~37장, 46~50장](proposal.ko.md) · [MapSynth 비교](mapsynth.ko.md)

**벽의 한 점을 클릭하면 어느 마감의 어떤 값을 바꿔야 하는가?** 지금은 표시 삼각형에서 원본 면과 소재를 찾고, 원본 모델의 인수를 고쳐 미리 볼 수 있다. 콘크리트의 기공 반경까지 따라가려면 그 소재에 연결된 **재질 함수의 호출과 편집 가능한 인수**가 필요하다. 정적 파일에는 굽고 남은 채널과 손실을 기록하고 편집 원본은 별도로 유지한다.

## 1. 형상에서 재질로 전달되는 정보

| 경로 | 현행 코드에서 읽을 수 있는 정보 | 적용 범위 |
| --- | --- | --- |
| [원본 면 속성](../../../packages/engine/src/modeling/source.ts#L87-L105) → [표시 형상](../../../packages/engine/src/modeling/artifact.ts#L168-L205) | 한 부품에서 `material`이 같은 면을 묶는다. [메시](../../../packages/engine/src/modeling/artifact.ts#L10-L34)는 삼각형마다 원본 면 키와 선택적 역할·차트를 보존한다. | [선택](../../../packages/engine/src/modeling/artifact.ts#L213-L241)은 표시 판과 상세도를 검사한다. 면의 `role`만 바꾸면 소재 영역은 그대로다. |
| [상세면 투영](../../../packages/engine/src/modeling/transfer.ts#L9-L37) | 저해상도 면의 UV 표본에 대응하는 원본 면·UV, 위치, 법선, 부호 있는 거리(m), 선택적 마스크를 얻는다. | [같은 부품 공간과 소재](../../../packages/engine/src/modeling/transfer.ts#L131-L166)가 필요하다. [시험](../../../tests/modeling-transfer.test.ts#L49-L106)에서 필수 표본 누락은 거절하고 선택 표본의 구멍은 보고한다. 양쪽 경계를 관통한 두께나 광학적 차폐는 별도로 구해야 한다. |
| [표시 형상 → 렌더 월드](../../../packages/rendering/src/scene/model.ts#L29-L71) | 위치·법선·UV·색·인덱스·접선을 보내고 `paint(item)`으로 영역별 프로그램과 값을 지정한다. | 삼각형별 역할과 원본 차트는 [렌더 메시](../../../packages/rendering/src/scene/types.ts#L8-L23)에 자동 전달되지 않는다. [곡률](../../../packages/rendering/src/features/material/shaders/field.ts#L232-L245)은 화면 미분을 쓰므로 오프라인 표면 분석에 그대로 쓸 수 없다. |

**이미 정한 연결 규격.** [Graphics v2 배치별 연결표 v1](../graphics/v2/contract.ko.md#L31-L62)은 동일한 상세본에서 인스턴스마다 한 행을 둔다. 행의 `role`은 `instance.material`과 일치한다. `finish`는 마감 표의 키다. 제작자가 지정한 `part`·`chart`·`assemblyBake`와 시드를 공유한다. 이 표는 두 피처의 02 설계이며, 현행 `modelWorld`가 자동으로 만들어 주는 데이터는 아니다.

[모델링 v4의 분할 규칙](../procedural-modeling/architecture-v4.ko.md#L40-L44)은 승인된 분할 대응표로만 표면 주소를 옮긴다. [현행 주소 해석](../../../packages/engine/src/modeling/repick.ts#L143-L210)은 문서·정의·부품·배치·원본·패치를 확인한다. [Rally 시험](../graphics/v2/verification/contract.test.mjs#L58-L104)에서 메시를 공유하는 두 배치의 마감은 달랐다. 앞 펜더의 조립 이름만 넘기면 `model.selectionOwner`로 거절됐다. 시험용 원본 부품 `left`로 대응했을 때만 주소를 얻었고, 배치 경로를 바꾸면 다시 거절됐다.

**재질 피처가 풀 문제.** [MapSynth의 마감·파단면](https://github.com/xirtus/Mapsynth/blob/2c8be180657b053fc8b63aac1c7341d3ec8683d2/src/solid.rs#L638-L677)처럼 같은 콘크리트에 다른 가공을 표현하려면, 원본의 소재 영역을 나눠 연결표에 반영하거나 한 영역의 가공 마스크를 명시적으로 제공해야 한다. 아래 반례에서는 면 역할이 달라도 마감 입력은 하나다. [`point.object({shared:true})`](../../../packages/rendering/src/features/material/point.ts#L6-L16)는 인스턴스별 시드를 빼도 [각 인스턴스의 원점](../../../packages/rendering/src/features/material/shaders/field.ts#L182-L196)을 사용한다. 공동 기준틀과 시드를 유지한 뒤 같은 절단 위치에서 두 조각의 골재 무늬가 맞는지 확인하는 것이 다음 시험이다.

## 2. 코드·그래프·인스펙터와 CLI

- [절차적 재질 6종](../../../examples/rendering/materials/all.ts#L9-L18)과 [구·평면 비교 장면](../../../examples/rendering/materials/sheet.scene.ts#L17-L40)을 재사용할 수 있다. [콘크리트](../../../examples/rendering/materials/concrete.ts#L38-L70)는 `at`과 `seed`를 받는다. 기공 반경 계수는 함수 안에 있다. [노드와 순회](../../../packages/rendering/src/features/material/node.ts#L10-L24)는 값 종류·셰이더 식·선행 인수를 담고, [순회 순서](../../../packages/rendering/src/features/material/node.ts#L94-L106)는 객체 참조에 의존한다. [프로그램 생성](../../../packages/rendering/src/features/material/define.ts#L15-L39) 후에는 기공 반경을 가리키는 편집 주소가 없다.
- [CLI의 모델 편집](../../../packages/cli/src/model.ts#L56-L120)과 [인스펙터](../../../packages/editor/src/ui/ModelInspector.tsx#L166-L219)는 원본 인수, 변경 전 값과 영향 범위, 미리보기와 저장을 연결한다. [모델 미리보기](../../../packages/editor/src/host/model-preview.ts#L67-L111)는 깊이·면 선택과 간단한 음영을 계산한다. [프로젝트 패널](../../../packages/editor/src/panels/project.ts#L19-L35)과 [렌더 디버그 화면](../../../packages/rendering/src/features/debug.ts#L4-L37)은 도구 구성과 최종 채널 확인에 쓸 수 있다. 임의의 중간 노드를 선택해 코드 위치·파라미터·비용을 함께 보는 연결은 이 경로에서 확인되지 않았다.
- **02에서 확인할 편집 단위**는 배치별 마감 키가 가리키는 재질 원본의 판·호출·인수다. 같은 선언의 기공 크기를 바꿀 때 두 배치가 함께 바뀌는 경우와 한 배치의 마감만 재정의하는 경우를 구분한다. 선택한 노드의 편집 전 값·단위·영향 채널을 CLI와 패널에서 대조한다. 오래된 요청이 거절되면 확정 화면과 원본이 유지돼야 한다. 모델 표면 주소는 해당 마감의 형상 위치를 찾는 데만 사용한다.

저장소 루트에서 기존 프로젝트 색인 `dist/core/api.json` 형식 3, `hash` 앞 12자리 `5fcc13683fc1`로 조회했다. 마지막 세 명령은 거절을 확인하는 사례다.

```sh
cli=packages/cli/src/main.ts
model=docs/features/procedural-modeling/armor.source.json
node --import tsx "$cli" find example --api '@everlight/rendering/material#defineMaterial' --json
node --import tsx "$cli" describe example shore@base,shore@default --json --read-only | node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/material#defineMaterial'
node --import tsx "$cli" inspect model -f "$model" --part starboard --json
node --import tsx "$cli" edit model -f "$model" --call plate --field width --value 8 --dry-run --json
node --import tsx "$cli" edit model -f "$model" --call plate --field roughness --value 0.31 --dry-run --json
node --import tsx "$cli" describe example rendering/materials/concrete --json
node --import tsx "$cli" inspect material concrete --json
```

검색된 예제는 5개다. 두 해안 변형에서 [호출](../../../examples/rendering/water/shore.ts#L26-L32)은 `candidate`, 검사 상태는 모두 `unverified`였다. `plate.width`는 10 m에서 8 m로 바꾸면 `port`와 `starboard`에 영향을 준다. 마지막 세 명령의 오류는 차례로 `model.argument`·`example.missing`·`resource.unknown`이다. 소스에 콘크리트가 있어도 이 예제 ID로는 조회되지 않는다. [기존 CLI의 surface](../../../packages/cli/src/surfaces.ts#L26-L40)는 높이 격자와 샘플 반경을 다룬다.

렌더러의 [도구 세션](../../../packages/rendering/tools/session.ts#L57-L131)은 JSON·YAML 형식의 `rendering.source`와 신뢰하는 라이브러리를 오프라인에서 읽는다. [세션의 출처 조회](../../../packages/rendering/tools/session.page.ts#L169-L214)는 원본 호출과 패스를 연결한다. [콘크리트 시험](verification/analysis.probe.mts#L68-L104)에서 확인한 재질 호출과 옵션 경로를 이 편집 흐름에 쓸 수 있다. 엔진 CLI에 재질 명령을 추가할 때 두 도구가 같은 호출을 해석하는지가 검토 대상이다.

## 3. GLB에서 보존되는 것과 사라지는 것

[정적 내보내기](../../../packages/rendering/src/scene/glb.ts#L191-L255)는 GLB 2.0 바이트와 별도 손실 보고서를 반환한다. 기본 `model.glb@1`에서 사용자 프로그램을 계수로 축소하려면 손실 승인이 필요하다. [`pbr-static@2`](../../../packages/rendering/src/scene/static-pbr.ts#L95-L147)는 전체 상세도와 `paint`·`finish`를 요구하고, 바탕색·금속도/거칠기·법선·차폐·발광의 다섯 슬롯을 받는다. 텍스처에는 [RGBA8 PNG 인코더](../../../packages/rendering/src/scene/static-pbr.ts#L29-L69)가 필요하다. [실시간 표면](../../../packages/rendering/src/scene/types.ts#L34-L53)이 받는 높이 맵은 이 목록에서 빠진다. 높이(m)와 영점이 필요한 배포에서는 원본과 별도 전달 경로를 유지하거나 손실을 거절해야 한다. [다시 읽은 형상](../../../packages/rendering/src/scene/model.ts#L74-L87)의 삼각형 키는 가져온 판에서 시작한다.

[Rally의 현재 배포 코드](../../../examples/procedural-modeling/rally/export.ts#L44-L74)는 텍스처가 있는 경우에 `pattern` 손실을 추가한다. [Graphics v2가 정한 배포 절차](../graphics/v2/contract.ko.md#L85-L90)에서는 텍스처 없는 절차 효과도 `sourceFeatures`로 열거한다. `allowLoss`가 받는 값은 손실 종류이므로 발행 전에 원래 승인 경로와 결과 보고서를 대조한다. 아래 시험은 프로그램 이름만 묶는다. 셰이더 실행이나 자동 베이킹은 포함하지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import {boxSolid, materializeModel, pickModelFace} from './packages/engine/src/modeling/index.ts'
import {modelWorld, exportModelGlb} from './packages/rendering/src/host/index.ts'
const box = boxSolid('wall', [1.15, 1.15, 0.04])
const solid = {...box, faces:box.faces.map((f,i) =>
  ({...f, material:'concrete', role:i === 0 ? 'finished' : 'broken'}))}
const matrix = [1,0,0, 0,1,0, 0,0,1, 0,0,0]
const a = materializeModel([{id:'wall', solid, color:'#dddddd', matrix}], 1).value
const paint = () => ({program:'concrete'})
console.log(modelWorld(a,{paint}).surfaces.length, [0,2].map(triangle =>
  pickModelFace(a,{revision:1,instance:'draw0',triangle}).value.role))
const allowLoss = ['calls','history','selection','polygons','corners','role']
const base = {document:'wall',quality:'full',time:0,outputRevision:2,paint,allowLoss}
const full = {...base,profile:'pbr-static@2',finish:()=>({})}
for (const options of [base, {...base,allowLoss:[...allowLoss,'program']}, full,
  {...full,paint:()=>({program:'standard',metallic:0,roughness:0.8})}]) {
  const r = exportModelGlb(a, options)
  console.log(r.ok ? r.value.report.losses.map(l=>l.item) : [r.error.code,r.error.path.at(-1)])
}
JS
```

표면은 1개이며 두 삼각형은 각각 `finished`와 `broken`으로 선택됐다. 기본 프로필은 `program`에서 `render.glbRequired`로 거절한 뒤, 허용 시 그 손실을 보고했다. 정적 PBR에서 `concrete`는 `render.glbMaterial`로 거절됐고 `standard`는 성공했다. [정적 PBR 거절 시험](../../../packages/rendering/tests/model-glb-static.test.ts#L172-L193)은 프로그램 손실을 허용해도 임의 프로그램과 높이 맵을 거절한다. 따라서 마감 함수의 굽기와 정적 채널 변환 사이에서 지원 여부를 먼저 판정해야 한다.

## 4. 재현 범위

```sh
node --import tsx --test tests/modeling-transfer.test.ts packages/rendering/tests/model-glb-static.test.ts packages/editor/tests/modeling-preview.test.ts
node --import tsx --test --test-name-pattern='one prototype|an assembly hit' docs/features/graphics/v2/verification/contract.test.mjs
```

Node 22.16.0에서 투영 4건·정적 PBR 5건·미리보기 3건과 Graphics 연결 2건이 통과했다. [Three.js 독립 판독](../../../packages/rendering/tests/model-glb-static.test.ts#L79-L134)은 코트·발광·투과 계수를, [엔진 재입력](../../../packages/rendering/tests/model-glb-static.test.ts#L135-L171)은 이미지 채널과 인코딩을 확인한다. 브라우저 조작, 실기 렌더링과 GPU 비용, EXR·KTX2·MaterialX 교환은 검증하지 않았다.
