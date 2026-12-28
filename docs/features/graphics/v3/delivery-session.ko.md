# Graphics v3 03 · 원경 세션과 표시 그룹

[설계 서명](interfaces.ko.md#host) · [제출 계약](execution.ko.md#lifecycle) · [인수 시험](acceptance.ko.md#tests)

## 실행 순서

1. [공개 호스트](../../../../packages/rendering/src/host/index.ts)에서 `createFarSession(linked, providers, farLimits, options)`를 호출한다. 한 렌더러 안에서 같은 계획을 쓰는 뷰가 하나의 세션을 공유한다. 원본의 `key, revision, manifest`와 `plan.far.requiredSources`를 대조한다. 공간 원본에는 `options.select`가 필요하다. [farHierarchy](../../../../packages/rendering/src/far/session/hierarchy.ts)가 소유 범위, 유한한 경계, 부모의 포함 관계, 자식 수량 합계와 페이지 주소를 검사한다. 결과를 `...farHierarchy(directories)`로 넣어 선택과 수락 시 이력 반영을 함께 설치한다.
2. `module: farDrawHost(payload)`로 선택과 렌더 자료를 연결하고, 렌더러의 모듈 배열에 기존 모듈과 `session.module`을 설치한다. `session.prepare(request, world)`에는 같은 월드 객체와 원본 판, 현재 뷰 ID·카메라·출력 격자·컷, `session.previous(view.id)`를 넘긴다. 요청과 선택 결과는 복제해 동결한다. 직접 `view.render` 및 ⅔ 배율은 원경을 쓰는 뷰에서 거부한다.
3. [표시 그룹](../../../../packages/rendering/src/integration/group.ts)을 `createDisplayGroup(session.hooks)`로 한 번 만들고, `group.render({views, seq, time, delta, cut, lease: lease.id})`를 호출한다. 초기 탐색에는 표시 정보가 없다. 실제 준비에서는 모든 입력을 읽기 전에 `HostContext.display`와 계획, 장치, 뷰 목록을 대조한다. 수락된 제출의 영수증을 먼저 저장한 뒤 각 뷰의 이력을 전진시킨다. 관찰자 오류는 경고에 남는다. 다른 그룹의 영수증이나 복사한 객체로 이력을 바꿀 수 없다.
4. `render.displayFrame`의 `context.retry === true`인 경우에만 같은 표시 요청으로 미제출분을 재시도할 수 있다. 포기하면 `abort(id,'unsubmitted')`를 호출한다. 제출 여부를 모르면 `abort(id,'unknown')` 뒤 `await session.complete()`로 완료를 확인한다. 완료가 불분명했던 뷰의 이력은 끊는다. [세션](../../../../packages/rendering/src/far/session/index.ts)은 `idle()`을 호출하기 직전까지 수락한 제출만 일괄 해제한다. 별도 완료 통지가 있으면 `retire(generation,submission)`을 쓴다. 장치 소실은 렌더러가 읽기와 참조를 해제하며, 복구한 장치에서는 새 세션을 만든다.

## 페이지 수명과 관측

- [페이지 저장소](../../../../packages/rendering/src/far/session/pages.ts)는 요청을 합쳐 루트와 낮은 순위 수치부터 처리한다. 공급자가 정확한 길이의 독립 바이트 배열을 넘기면 SHA-256, 선언한 인코딩·디코딩 길이, 원본과 요청의 유효성을 확인한다. 형식별 추가 검사는 `decode`에 연결한다. `flush()`는 이미 시작된 읽기만 기다린다. 아직 루트가 없으면 `render.farCoverage`를 반환한다. 다음 준비에서 전송 예산에 맞춰 나누어 복사하며 마지막 조각이 끝난 뒤에만 선택에 사용한다.
- 고정한 페이지, 공유 루트와 제출 대기 슬롯은 퇴거에서 제외한다. `replace(provider)`는 판이 올라간 한 원본을 교체하고 그 원본의 대기 요청을 취소한다. 다른 원본의 상주 자료는 남긴다. 공간 트리가 바뀌면 새 판의 디렉터리와 선택기도 함께 공급해야 한다. 취소 신호를 무시한 공급자가 늦게 돌려준 데이터는 게시하지 않는다.
- `session.stats()`의 예약과 전송 수치는 이 저장소를 통과한 자료 기준이다. `reserve`로 외부 작업·호스트 예약을 추가할 수 있다. 장치 풀은 세션의 캐시·작업 예약을 뺀 한도와 계획의 한도 중 작은 쪽을 적용한다. 직접 작성한 모듈의 모든 메모리와 외부 I/O 비용까지 자동 집계하지 않는다. 장치에 실제로 쓴 원경 자료는 `view.inspect().metrics['render.far.bytes']`에서 확인한다.
- `view.inspect().far`는 원본 판, 선택, 요청 수, 페이지 수와 오차 초과 노드를 제공한다. 기본 계층 선택기에서는 원본·방문 노드·대표가 덮은 원본 수·차폐된 가지 수도 남긴다. 화면에 직접 기여한 수는 별도 픽셀 판정 전까지 `null`로 둔다.

## 현재 프레임 차폐와 검증

[6.04와 6.05](techniques.ko.md)의 CPU 경로는 [farDepthProof](../../../../packages/rendering/src/far/session/depth.ts)에 원본 크기의 역깊이와 완전 피복 마스크를 전달한다. 표시 순번·소비자·카메라·게시 판이 같을 때만 가지를 지운다. [farOcclusion()](../../../../packages/rendering/src/far/session/occlusion.ts)을 `geometry({occlusion:true})`와 합성하면 컴퓨트 경로의 `far.compact`가 기존 `geometry.pyramid`의 현재 프레임을 읽는다. 증명이 없거나 컴퓨트를 쓰지 않을 때는 후보를 남겨 최종 깊이로 판정한다. CPU의 임의 깊이 자료를 GPU로 전송할 필요는 없다. GPU에서의 픽셀 정확도와 절감량은 별도 실기 비교 대상이다.

저장소 루트에서 Node.js 24로 실행했다.

```sh
node_modules/.bin/tsc -p packages/rendering/tsconfig.json
node --import tsx --test packages/rendering/tests/{far-session*,group,host,host-parts,integration}.test.ts
```

타입 검사 오류 0건, 위 범위 74건 통과. [형제 뷰의 재시도](../../../../packages/rendering/tests/far-session-group.test.ts), [지연 응답과 한도](../../../../packages/rendering/tests/far-session-pages.test.ts), [차폐 증명과 누락](../../../../packages/rendering/tests/far-session-hierarchy.test.ts), [표시 및 완료 경계](../../../../packages/rendering/tests/far-session.test.ts)를 포함한다. 두 장치 프로필의 기록 장치에서 계획과 명령을 확인했다. 이 결과로는 실기 화면과 GPU 시간의 합격을 판정할 수 없다.

## 6.01·6.06 · 상주한 부모와 자식의 GPU 선택

`FarDirectory.gpuFrontier = true`인 그룹에서 [장면 합성](../../../../packages/rendering/src/far/runtime.ts)이 자동 모드에 `visibility.branch.cut`을 추가한다. 연산·간접 드로우 지원 장치는 [far.select](../../../../packages/rendering/src/far/session/selection.ts)에서 가지마다 하나의 GPU 호출로 부모의 보수적 화면 오차를 계산한다. [far.compact](../../../../packages/rendering/src/far/raster.ts)는 이 결정과 시야·차폐 판정을 통과한 인스턴스 번호만 간접 목록에 쓴다. 주 표면과 소유자 확인이 같은 목록을 쓴다. 모든 후보를 그려 놓고 나중에 화면에서 지우는 비용을 피한다.

- 호스트가 CPU 선택 이력에서 실제 확장한 가지만 따라 임의 깊이의 말단 부모를 찾는다. 가려진 자손은 순회하지 않는다. 자식마다 `allowed`를 통과한 후보가 원본 메시 또는 삼각형 페이지 하나인 경우 GPU가 상주 부모와 그 바로 아래 자식 묶음 중 하나를 선택한다. 형식 자격·피복·조명·준비 완료 검사는 호스트가 담당한다. 다른 형식 조합과 정사영, 강제·기준 경로 및 컴퓨트 미지원 장치는 기존 CPU 선택만 제출한다. 임의 깊이의 모든 공간 노드를 GPU로 옮기지는 않았다.
- 급히 확대되거나 면적·광량이 허용 범위 밖이면 세부 표현을 요구한다. 화면 경계의 수치 오차는 상세 쪽을 택하도록 처리한다. 제출 직전 자식 하나라도 준비되지 않았다면 부모를 유지한다. 준비된 자식과 활성 부모의 페이지를 모두 완료까지 보존한다.
- 결정 버퍼의 첫 단어는 뷰 프레임에 1을 더한 번호다. 다음 단어들은 가지 순서대로 0이면 부모, 1이면 자식, 2이면 지연된 자식이 필요하면서 부모를 유지한다. [업로드 모듈](../../../../packages/rendering/src/far/draw.ts)이 비동기 응답을 직전 최대 8건의 수락된 뷰별 판과 대조한다. 같은 원본·판·내용·주소가 다음 준비에서도 여전히 필요한 경우에만 읽기 우선순위를 높인다. 도착 순서가 소유권을 바꾸지 않는다.
- `render.far.branches`는 준비된 가지 수다. `render.far.gpu.expanded`와 `render.far.gpu.requested`는 일치하는 GPU 회신이 있을 때만 기록한다. `render.far.instances`와 토큰 표는 프록시와 자식 양쪽의 제출 후보를 포함할 수 있다. 실제 화면의 소유자는 선택한 픽셀의 `far.owner`로 확인한다.

[선택 시험](../../../../packages/rendering/tests/far-session-selection.test.ts)은 컴퓨트·비컴퓨트 경로, 12단계 상위 노드 아래의 다중 후보와 차폐된 하위 트리, 이력의 두 번 연속 안정 조건, 누락·지연된 페이지와 잘못된 GPU 응답을 대조한다.
