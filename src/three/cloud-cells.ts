import { hash } from '../../packages/engine/src/terrain'
import {clamp} from '../../packages/engine/src/time'

// Periodic Worley F1. Splat a sphere around each lattice point. Neighbours
// farther than one cell cannot affect the truncated nearest distance. Work
// per voxel is bounded independently of the octave's cell count.
function cells(side:number,n:number,seed:number){
  const length=side/n
  const output=new Float32Array(side**3).fill(length**2)
  for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const lane=x+n*y
    const center=(axis:number,offset:number)=>(axis+.06+.88*hash(lane,z,seed+offset))*length
    const cx=center(x,0),cy=center(y,1),cz=center(z,2)
    for(let k=Math.ceil(cz-length);k<cz+length;k++) {
      const zz=(k+side)%side*side*side
      for(let j=Math.ceil(cy-length);j<cy+length;j++){
        const base=zz+(j+side)%side*side
        const d=(k-cz)**2+(j-cy)**2
        if(d>=length*length)continue
        for(let i=Math.ceil(cx-length);i<cx+length;i++){
          const idx=base+(i+side)%side
          output[idx]=Math.min(output[idx],d+(i-cx)**2)
        }
      }
    }
  }
  return output.map(v=>1-Math.sqrt(v)/length)
}

// R keeps the familiar low-frequency fBm for the valley fog. The billows,
// hollow parts and small curls can each be filtered separately in GBA.
export function cloudCells(density:Uint8Array,side:number){
  if(side**3!==density.length)throw Error('구름 밀도 격자 크기를 확인하세요.')
  const p=new Uint8Array(density.length*4)
  const large=cells(side,5,734),medium=cells(side,11,829),fine=cells(side,21,1982)
  for(let i=0;i<density.length;i++){
    p[4*i]=density[i]
    p[4*i+1]=Math.round(255*clamp(large[i]))
    p[4*i+2]=Math.round(255*clamp(medium[i]))
    p[4*i+3]=Math.round(255*clamp(fine[i]))
  }
  return p
}
