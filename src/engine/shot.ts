import type {World,Pose} from './world.js'
import {clamp} from './time.js'

export const fps=24
export function timecode(time:number){
 const frames=Math.round(time*fps)
 return [Math.floor(frames/(60*fps)),Math.floor(frames/fps)%60,frames%fps].map(n=>String(n).padStart(2,'0')).join(':')
}
export function setKey(track:World['camera'],seconds:number,pose:Pose){
 const end=track.at(-1)!.at
 const at=clamp(Math.round(seconds*fps)/fps,0,end)
 const nearest=track.findIndex(k=>Math.abs(k.at-at)<.5/fps)
 const key={...pose,at:nearest<0?at:track[nearest].at}
 if(nearest>=0)track[nearest]=key
 else{
   if(track.length>=64)throw new Error('A shot supports up to 64 keys.')
   track.push(key)
   track.sort((a,b)=>a.at-b.at)
 }
 return key.at
}
