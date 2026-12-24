import score from './art/observatory.mp3?url'
import sorcery from './art/sorcery.mp3?url'
import type { Cue } from './battle'

// Only two local recordings. Window the transients separately and limit voices
// by real time so fast-forward and large volleys do not stack full-scale hits.
export function sound(enabled:boolean,onError:()=>void) {
  let mixer:AudioContext|undefined
  let music:AudioBuffer|undefined, bank:AudioBuffer|undefined, source:AudioBufferSourceNode|undefined
  let offset=0,began=0
  const live=new Set<AudioBufferSourceNode>()
  let nextCast=0,nextHit=0
  function mute() {
    if(source) {
      offset=(offset+mixer!.currentTime-began)%music!.duration
      source.stop()
      source=undefined
    }
    for(const voice of live)voice.stop()
    live.clear()
  }
  function play() {
    if(!mixer||!music||source||!enabled||document.hidden)return
    began=mixer.currentTime
    const gain=mixer.createGain()
    gain.gain.setValueAtTime(0,began).linearRampToValueAtTime(0.34,began+0.5)
    gain.connect(mixer.destination)
    source=mixer.createBufferSource()
    source.buffer=music
    source.loop=true
    source.connect(gain)
    source.start(0,offset)
  }
  function failed(){
    mute()
    enabled=false
    onError()
  }
  function unlock() {
    if(!enabled)return
    if(!mixer){
      try {
        const context=mixer=new AudioContext()
        const decode=async(url:string)=>context.decodeAudioData(await (await fetch(url)).arrayBuffer())
        Promise.all([decode(sorcery),decode(score)]).then(([sfx,track])=>{
          bank=sfx;music=track;play()
        }).catch(failed)
      } catch {failed();return}
    }
    if(mixer.state==='suspended')void mixer.resume().catch(failed)
    play()
  }
  function sample(start:number,duration:number,level:number,speed=1,pan=0) {
    if(!mixer||!bank||!enabled||document.hidden||live.size>=9)return
    const t=mixer.currentTime,end=t+duration/speed
    const voice=mixer.createBufferSource(),gain=mixer.createGain(),panner=mixer.createStereoPanner()
    voice.buffer=bank
    voice.playbackRate.value=speed
    panner.pan.value=pan
    gain.gain.setValueAtTime(0,t).linearRampToValueAtTime(level,t+0.008)
      .setValueAtTime(level,t+(end-t)*0.55).linearRampToValueAtTime(0,end)
    voice.connect(gain).connect(panner).connect(mixer.destination)
    live.add(voice)
    voice.onended=()=>live.delete(voice)
    voice.start(t,start,duration)
  }
  function step(events:Cue[]) {
    if(!mixer||!enabled||!bank)return
    const now=mixer.currentTime
    for(const cue of events) {
      const pan=cue.to.x/620
      const rate=0.84+cue.unit%5*0.092
      if(cue.kind==='skill'&&now>=nextCast) {
        sample(9.02,0.72,0.23,0.75,pan)
        nextCast=now+0.23
      } else if(cue.kind==='ward'&&cue.amount&&now>=nextHit) {
        sample(3.08,0.36,0.105,1.35,pan)
        nextHit=now+0.13
      } else if(cue.kind==='cast'&&now>=nextCast) {
        sample(0,0.36,0.135,rate,pan)
        nextCast=now+0.13
      } else if((cue.kind==='fall'||cue.kind==='clash')) {
        sample(6.38,1.41,0.29,0.8,pan)
        nextHit=now+0.14
      } else if(cue.kind==='hit'&&now>=nextHit) {
        const metal=cue.element==='ice'||cue.element==='bolt'||cue.element==='wind'
        sample(metal?3.08:0.41,metal?0.78:0.67,0.21,rate,pan)
        nextHit=now+0.105
      }
    }
  }
  document.addEventListener('visibilitychange',()=>document.hidden?mute():play())
  return {
    unlock,step,get enabled(){return enabled},
    toggle(){enabled=!enabled;if(!enabled)mute();else unlock()},
    pick:()=>sample(9.02,0.51,0.22,1.18),
    end:(win:boolean)=>win?sample(9,2.24,0.45):sample(0.45,1.4,0.34,0.72),
  }
}
