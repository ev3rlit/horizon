#!/bin/bash
# Legacy three-channel publication on the same storage. No radiometric conversion.
set -euo pipefail
for i in 1 2 3; do
node --import tsx --input-type=module - "$i" <<'NODE'
import * as radiance from '@everlight/rendering/radiance'
const trial=+process.argv[2]
for (const route of trial===2?['axis','row']:['row','axis']) {
  const h=radiance.hierarchy(12,i=>({position:[i,0,0],area:1,luminance:1}),{leafSize:4})
  const publish=()=>{ if (h.revision()===0) h.update([{index:0,luminance:44}]) }
  const v=[0,0,0]; if (route==='axis') Object.defineProperty(v,0,{get(){publish();return 7}})
  let stale=false
  try{h.update([{index:8,luminance:11},{index:0,position:v,get luminance(){if(route==='row')publish();return 17}}])}
  catch(error){if(error.path.join('/')!=='hierarchy/stale')throw error;stale=true}
  const q=h.query({direction:[0,0,1]})
  console.log(JSON.stringify({trial,route,stale,value:q.value,unit:q.unit,revision:q.revision}))
}
NODE
done
