# Graphics v2 · 02 설계를 검토한 방법

[통합 설계](execution-contract.ko.md) · [인터페이스](execution-api.ko.md) · [01 근거](execution-analysis.ko.md) · [구현 뒤 실기 판정](execution-acceptance.ko.md)

`main a5979b3c`와 갤러리 `44408579` 기준으로 검사했다. Node.js 24.18.0, 저장소 TypeScript 7.0.2와 Python 3을 사용했다. 아래 명령은 저장소 루트에서 실행한다. 새 선언의 구현이나 WebGPU·WebGL 2 화면을 실행하지 않았다.

| 확인한 범위 | 이번 결과 | 03 이후에 더 확인할 것 |
| --- | --- | --- |
| 문서의 형식과 실제 합성 | TS 6개 블록 통과. 현행 재질 생성·교체·재합성·JSON 왕복과 원본 불변 확인 | 새 선택 필드의 파서·스키마·계획, 장치에 내려간 셰이더 |
| 격자와 수량 | 19,440가지 격자 역상과 직접 열거 일치. 페이지·타일·장치 예산·시간·횟수 검산 통과 | GPU 목록과 장치 수명, 경계 표본의 실제 색과 비용 |
| 범위 추적 | 제안·01·02의 10개 문제별 기술 조합 일치. 7개 기술 모두 서명 연결 | 독립 소비자에서 실제 선택 및 복귀 |
| 기존 회귀 | main 148/148, 갤러리 6/6 통과. 두 실행 모두 건너뜀 0건 | [기존 시험으로 잡지 못한 초기화 중복](execution-analysis-visibility.ko.md#depth)과 [되감기 충돌](execution-analysis-runtime.ko.md#sync) 등의 신규 방어 시험 |

<a id="types"></a>
## 1. 현재 공개 타입과 설계 서명을 함께 검사한다

임시 디렉터리에 [인터페이스 문서](execution-api.ko.md)의 여섯 블록을 순서대로 붙인다. `@ts-expect-error`는 월드 교체·증분 중복, 동적 배율, 대상 없는 강제 실행, 잘못된 표의 행이 **거부되는지**도 확인한다. 새 타입은 문서 안에 선언했다. 실제 패키지에 그 함수가 있다는 뜻은 아니다.

첫 블록만 따로 실행한다. 원래 문서의 지문은 `0423tkiyoog0ds78lukdak`, 교체본은 `1z8zk7cl5cd141txwztia9`였다. 같은 ID의 재질은 하나만 남고 모듈 코드가 달라지며 왕복 뒤 각각의 지문이 유지됐다. 이 검사는 그리기 전의 문서를 다룬다.

```sh
python3 - <<'PY'
from pathlib import Path
from tempfile import TemporaryDirectory
import json, re, subprocess
root = Path.cwd()
doc = root/'docs/features/graphics/v2/execution-api.ko.md'
blocks = re.findall(r'```ts\n([\s\S]*?)\n```', doc.read_text())
assert len(blocks) == 6
src = '\n'.join(blocks).replace('../../../../packages/', root.as_posix()+'/packages/')
with TemporaryDirectory() as tmp:
    base = Path(tmp)
    (base/'contract.mts').write_text(src)
    config = {'extends':str(root/'packages/rendering/tsconfig.json'),
      'compilerOptions':{'noEmit':True,'strict':True,'allowImportingTsExtensions':True,
        'noUnusedLocals':False,'noUnusedParameters':False,'rootDir':'/',
        'typeRoots':[str(root/'node_modules/@types')],'types':['node']},
      'files':['contract.mts'],'include':[]}
    (base/'tsconfig.json').write_text(json.dumps(config))
    subprocess.run([root/'node_modules/.bin/tsc','-p',base/'tsconfig.json'],check=True)
    print('types OK',len(blocks),'blocks')
    public = blocks[0].replace('../../../../packages/', root.as_posix()+'/packages/')
    checks = """
import assert from 'node:assert/strict'
import { hashDocument, parseDocument } from '../../../../packages/rendering/src/index.ts'
const round = doc => parseDocument(JSON.parse(JSON.stringify(doc)))
const before = hashDocument(baseDoc)
const after = hashDocument(edited)
assert.notEqual(before, after)
assert.equal(baseDoc.materials[0].id, 'shore')
assert.equal(edited.materials.length, 1)
assert.notEqual(baseDoc.materials[0].modules[0].code, edited.materials[0].modules[0].code)
const composed = withShore(render.define('empty'))
assert.equal(composed.materials[0].id, 'shore')
assert.equal(hashDocument(round(composed)), hashDocument(composed))
assert.equal(hashDocument(round(edited)), after)
assert.equal(hashDocument(baseDoc), before)
console.log('composition OK',before,after)
"""
    file = base/'sample.mts'
    file.write_text(public+checks.replace('../../../../packages/',root.as_posix()+'/packages/'))
    subprocess.run(['node','--import','tsx',file],check=True)
PY
```

<a id="checks"></a>
## 2. 경계식은 직접 열거한 읽기와 대조한다

[전파식](execution-runtime.ko.md#range)은 한 축 8칸에서 간격 1~4, 이동 −4~4, 반경 0~3과 빈 구간을 포함한 변경 범위 45개를 검사했다. 모든 출력에서 직접 읽은 입력과 반대 방향으로 구한 영향 범위를 비교한다. `clamp`의 끝점, 음수 반복, 바깥 상수의 차이를 포함한다. 비선형 투영이나 런타임 구현의 정확성까지 입증하지는 않는다.

```sh
python3 - <<'PY'
from itertools import product
from math import ceil, floor
N = 8
cases = 0
for s,b,h in product(range(1,5), range(-4,5), range(4)):
    for a,c in product(range(N+1),repeat=2):
        if a > c: continue
        for edge in ['border','clamp','repeat']:
            def read(x):
                if edge == 'clamp': return max(0,min(N-1,x))
                if edge == 'repeat': return x%N
                return x
            actual = {i for i in range(N)
                      if any(a <= read(s*i+b+j) < c for j in range(-h,h+1))}
            lo,hi = b-h,b+s*(N-1)+h+1
            images = [(a,c)]
            if edge == 'clamp':
                images = [(min(lo,0) if a==0 else a, max(hi,N) if c==N else c)]
            if edge == 'repeat':
                images = [(a+k*N,c+k*N) for k in range(lo//N,hi//N+1)]
            inverse = {i for l,r in images if a<c
                       for i in range(max(0,ceil((l-b-h)/s)),min(N,floor((r-1-b+h)/s)+1))}
            assert inverse == actual, (s,b,h,a,c,edge)
            cases += 1
dirty = set(product(range(62,65),repeat=2))
pages = {(x//64,y//64) for x,y in dirty}
assert (len(dirty),len(pages),sum(y<64 for x,y in dirty)) == (9,4,6)
MiB = 2**20
assert 2048*MiB - (1455604590 + (128+96)*MiB) == 456998034
for w,h,t,volume in [(1920,1080,8160,2088960),(3840,2160,32400,8294400)]:
    assert ceil(w/16)*ceil(h/16) == t and t*32*8 == volume
assert len(set(range(6)) | set(range(4,9)) | set(range(12,15))) == 12
groups = 3*2*2*3
assert (groups,groups*20*600,groups*20*120) == (36,432000,86400)
print(cases, 'grid cases OK, pages, memory, time and counts OK')
PY
```

## 3. 문제와 기술의 대응을 검사한다

```sh
python3 - <<'PY'
import re
from pathlib import Path
root=Path('docs/features/graphics/v2')
def doc(name):
    return (root/f'execution-{name}.ko.md').read_text()
def matrix(name):
    return re.findall(r'^\| \[(\d\d) [^|]+\| (T[\d T]+) \|',doc(name),re.M)
rows=matrix('contract')
assert [i for i,_ in rows]==[f'{i:02d}' for i in range(1,11)]
assert rows==matrix('analysis')
for i,ts in rows[:9]:
    assert re.search(r'^### '+i+r'\..*?· '+ts+'$',doc('proposal'),re.M)
assert '· T7 및 T1~T6 전체' in doc('proposal') and rows[-1][1]=='T1 T2 T3 T4 T5 T6 T7'
ids=['T'+str(i) for i in range(1,8)]
assert re.findall(r'^\| \*\*(T\d) ',doc('contract'),re.M)==ids
assert re.findall(r'^\| (T\d) ',doc('proposal'),re.M)==ids
for fn in ('propagate','selectVisible','planReuse','partitionSurface',
           'lowerWork','prepareDelta','attribute'):
    assert 'declare function '+fn+'(' in doc('api') and fn in doc('contract')
print('10 problems, 7 systems, 7 signatures OK')
PY
```

## 4. 기존 합성·스케줄·제출·형상 회귀

다음은 이 작업에서 다시 실행한 기존 시험이다. 두 번째 명령은 [01에 기록한 갤러리 판](execution-analysis.ko.md#revisions)이 해당 경로에 있을 때 실행한다. GPU를 켜는 환경 변수는 0으로 고정했다. 각 시험 수에는 하위 주제의 동일 시험을 중복 합산하지 않는다.

```sh
node --import tsx --test --test-reporter=tap --test-concurrency=1 \
  packages/rendering/tests/{schedule,scene-pack,group,submission-timing,material,lighting,shadow-bounds,sky-lighting,cloud,frame-contract,graphics-final-frame-ground,geometry}.test.ts \
  examples/rendering/execution/measure/timing.test.ts docs/features/graphics/v2/verification/composition.probe.mts
(cd .worktrees/graphics-v1-demos && EVERLIGHT_RASTER_GPU=0 EVERLIGHT_HIERARCHY_GPU=0 node --import tsx --test --test-reporter=tap --test-concurrency=1 packages/rendering/tests/{gpu-hierarchy,virtual-raster}.test.ts)
```

03의 최초 검증은 기존 입력을 보존한 상태에서 [깊이 64조합](execution-analysis-visibility.ko.md#reproduce), [원본 크기와 자원](execution-analysis-native.ko.md#reproduce), [회수된 자료](execution-analysis-evidence.ko.md)를 재현하는 것이다. 그 뒤 수정본을 동일 입력에 넣는다. 04의 실측 원자료는 새 장부로 분리한다.
