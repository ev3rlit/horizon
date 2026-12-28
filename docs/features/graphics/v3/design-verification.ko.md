# Graphics v3 02 · 설계 검산 기록

[통합 설계](architecture.ko.md) · [선언과 인터페이스](interfaces.ko.md) · [기술 원장](techniques.ko.md) · [구현 뒤의 인수 기준](acceptance.ko.md)

2026-12-28 · 기준 소스 `9f386c7b` · Node.js 24.18.0 · TypeScript 7.0.2 · Python 3.13.7. 아래 명령은 저장소 루트에서 실행한다. **02의 결과는 서명과 기존 동작, 설계식의 검증이다.** 새 `far` 함수나 64km 월드를 실행하지 않았다. 브라우저·실기 GPU·화질과 성능 측정, 저장소 전체 빌드는 이번 범위 밖이다.

| 확인한 범위 | 관측한 결과 | 아직 증명하지 않은 것 |
| --- | --- | --- |
| 기존 합성과 원복 | 두 기록 장치의 능력에서 직접 작성과 JSON 호출 전개가 같은 문서 해시를 냈다. 복원 중복은 `render.ambiguousOrder`였다. | 신규 역할의 스키마와 두 장치의 실제 셰이더 |
| 새 인터페이스 | TS 6개 블록과 JSON의 그룹 옵션이 타입 검사에 통과했다. 예상 오류 표시를 제거하자 해당 여섯 행에서만 오류가 났다. | ID 존재 여부, 자료 판·용량·세대, 실행 상태의 실제 검사 |
| 원장과 산술 | 원본·제안·01·02에서 83개 명칭, 번호가 있는 문서의 순서, 원문 12개 우선순위와 핵심 기술 연결이 맞았다. 지형 이동 1,761건, 광선 쌍 256건, 전환 문턱 129건이 일치했다. | 여러 단계의 실제 화면 오차, 캐시 적중률과 메모리 사용량 |
| 기존 회귀 | 32파일, 266건 통과. 실패·취소·건너뜀 0건. 01 진단 JSON과 재실행 결과가 바이트 단위로 일치했다. | 03의 신규 T0~T9와 실기 제출, 04·05의 비교 |

## 1. 공개 호출과 설계 서명의 대조

[기존 조명 장면의 복원자 교체](interfaces.ko.md#today)만 실행한다. 뒤의 `declare`는 서명 검사 전용이다. 두 프로필 모두 조립한 문서 `0zs7zh8tno90mkpcvwnnez` → 선명화 변경 `1oqete4q6eq0stdeqf7vqt` → 원복 `0zs7zh8tno90mkpcvwnnez`였다. 임시 타입 검사 폴더는 같은 패키지 해석을 사용하도록 저장소 안에 만들고 종료 시 정리한다.

```sh
python3 - <<'PY'
from pathlib import Path
from tempfile import TemporaryDirectory
import json, re, subprocess
root = Path.cwd()
folder = root / 'docs/features/graphics/v3'
doc = (folder / 'interfaces.ko.md').read_text()
blocks = re.findall(r'```ts\n([\s\S]*?)\n```',doc)
assert len(blocks)==6 and doc.count('// @ts-expect-error')==6
with TemporaryDirectory(dir=root) as tmp:
    d=Path(tmp)
    api='\n'.join(blocks).replace('../../../../packages/',str(root/'packages')+'/')
    sample=json.loads(re.search(r'```json\n(.*)\n```',doc)[1])
    assert sample['use']=='far.group@1'
    api+='\nconst groupOptions='+json.dumps(sample['options'])+' satisfies Group\n'
    (d/'design.mts').write_text(api)
    cfg={'extends':str(root/'packages/rendering/tsconfig.json'),
         'compilerOptions':{'rootDir':'/','strict':True,'noEmit':True,
           'noUnusedLocals':False,'noUnusedParameters':False,'allowImportingTsExtensions':True,
           'typeRoots':[str(root/'node_modules/@types')],'types':['node']},
         'files':['design.mts'],'include':[]}
    (d/'tsconfig.json').write_text(json.dumps(cfg))
    subprocess.run([root/'node_modules/.bin/tsc','-p',d/'tsconfig.json'],check=True)
    print('typecheck OK',len(blocks),'blocks')
    lines=api.splitlines()
    expected=[i+2 for i,line in enumerate(lines) if line.startswith('// @ts-expect-error')]
    (d/'design.mts').write_text(api.replace('@ts-expect-error','expected'))
    errors=subprocess.run([root/'node_modules/.bin/tsc','-p',d/'tsconfig.json','--pretty','false'],
                          capture_output=True,text=True)
    report=errors.stdout+errors.stderr
    rejects=[int(n) for n in re.findall(r'design\.mts\((\d+),\d+\): error TS',report)]
    assert errors.returncode and rejects==expected and report.count(': error TS')==6,report
    print('six expected diagnostics confirmed')
subprocess.run(['node','--import','tsx','--input-type=module-typescript'],
    input=blocks[0].replace('../../../../packages/','./packages/'),text=True,check=True)
PY
```

## 2. 원문 대조와 독립 계산

직접 격자 열거로 이동 공식을 검사한다. 4개 광선의 모든 앞뒤 조합을 독립 열거해 통과 수와 점유 비트 합집합을 대조한다. 표본 문턱 검사는 균일 순위의 상보 조건만 증명한다. Blue Noise와 STBN의 공간·시간 스펙트럼은 [화질 시험](acceptance.ko.md#quality)에서 따로 측정해야 한다.

```sh
python3 - <<'PY'
from pathlib import Path
from collections import Counter
from itertools import product
import hashlib, json, re
d = Path("docs/features/graphics/v3")
raw = (d/"sources/technologies.ko.md").read_text()
source = re.findall(r"^- (.+)$",raw,re.M)
priority = dict(re.findall(r"^\| (.+?)\s*\| (P[01])\s*\|",raw,re.M))
old = re.findall(r"^\| (.+?) \| (P[01]|—) \| ([1-7·]+) \|", (d/"technology-map.ko.md").read_text(), re.M)
a = re.findall(r"^\| (\d\.\d\d) \| ([^|]+) \|", '\n'.join(
    f.read_text() for f in d.glob("analysis-*.ko.md")), re.M)
ids = [f"{i}.{j:02}" for i,n in enumerate([8,9,10,14,12,10,10,10],1)
       for j in range(1,n+1)]
tech = (d/"techniques.ko.md").read_text()
rows = [[s.strip() for s in line.split("|")[1:-1]] for line in tech.splitlines()
        if re.match(r"^\| \d\.\d\d \|",line)]
assert len(set(source)) == len(rows) == len(old) == 83
assert sorted(a) == list(zip(ids,source))
assert len(priority)==12 and Counter(priority.values()) == {"P0":6,"P1":6}
for row,key,name,prev in zip(rows,ids,source,old,strict=True):
    assert len(row)==7 and all(row)
    assert row[:2]==[key,name] and tuple(row[1:4])==prev
    assert row[2]==priority.get(name.split(" (")[0],"—")
assert set(''.join(r[3] for r in rows).replace('·','')) == set('1234567')
assert Counter(r[4] for r in rows)=={'공통':51,'선택':21,'대조':10,'제약':1}
doc=(d/'acceptance.ko.md').read_text()
s=re.search(r'```json\n([\s\S]*?)\n```',doc)[1]
assert hashlib.sha256(s.encode()).hexdigest() in doc
c=json.loads(s)
assert c["scale"]==[1,1] and c["sizes"]==[[1920,1080],[3840,2160]]
assert c["minimum"]["world"] == (64000//c["cellM"])**2*400
assert c["clip"]["stepM"]*2**(c["clip"]["levels"]-1)*c["clip"]["quads"]==131072
runs=len(c["sizes"])*len(c["api"])*c["repeat"]
assert runs*(1+c["maxCandidates"])==c["maxRuns"]==36
assert runs*len(c["routes"])*c["intervals"]==28800
for (w,h),tiles in zip(c["sizes"],[4080,16200],strict=True):
    assert ((w+15)//16)*((h+15)//16)//2 == tiles
assert 3840*2160*(16+8+32)==464486400
assert [64*size**2*layers*16*20//2**20 for size,layers in [(64,1),(128,2)]]==[80,640]
assert 128**2*64*2==2*2**20 and 4096*31==126976
def fresh(n,x,z):
    return n*n-max(0,n-abs(x))*max(0,n-abs(z))
assert [fresh(257,*v) for v in [(0,0),(1,0),(2,2),(257,0)]] == [0,257,1024,66049]
tested=0
for n in range(1,10):
    first=set(product(range(n),repeat=2))
    for dx,dz in product(range(-n-1,n+2),repeat=2):
        new={(i+dx,j+dz) for i,j in first}
        assert len(new-first)==fresh(n,dx,dz)
        assert len({(i%n,j%n) for i,j in new})==n*n
        tested+=1
for a,b in product(range(16),repeat=2):
    visible=sum(not((a>>k)&1 or (b>>k)&1) for k in range(4))
    assert visible==4-(a|b).bit_count()
for m in range(129):
    ranks=[(k+0.5)/128 for k in range(128)]
    assert sum(u<m/128 for u in ranks)==m
    assert all((u<m/128) != (u>=m/128) for u in ranks)
print('83 terms, 12 priorities, budget and schedule OK')
print(tested,'grid shifts, 256 ray pairs, 129 transition thresholds')
PY
```

## 3. 기존 동작과 사용 경로

[기존 01 진단](analysis-verification.ko.md)의 10km 구·100,144개 배치·트리·이력·출력 크기와 제출 상태를 다시 확인했다. CLI는 `shore@base`와 `shore@default`에서 [호출 위치](../../../../examples/rendering/water/shore.ts#L42)를 `candidate`로 보고했고 해당 색인의 검사 상태는 `unverified`였다. 타입과 직접 실행 결과를 구분했다. 실기 시험을 시작하는 명령은 포함하지 않는다.

```sh
set -o pipefail
v3=docs/features/graphics/v3/verification
node --import tsx "$v3/inspect.mts" | cmp - "$v3/observed.json"
node --import tsx packages/cli/src/main.ts describe example shore@base,shore@default \
  --json --read-only | node skills/everlight/scripts/brief.mjs \
  --api '@everlight/rendering/features#temporalResolve'
cd packages/rendering
node --import tsx --test --test-reporter=tap --test-concurrency=2 \
  tests/{compose,source,source-contract,group,frame-contract,execution-work,scene-pack,geometry,virtual-archive,virtual-selection,virtual-residency,virtual-world,virtual-host,virtual-raster,virtual-resolve,atmosphere,terrain-window,terrain,scatter,field,material,temporal,temporal-policy,graphics-final-temporal-light,graphics-final-temporal-light-receipts,shadow-bounds,shadow-cascades,shadow-host,shadow-tiles,sky-lighting,integration,lighting}.test.ts
```
