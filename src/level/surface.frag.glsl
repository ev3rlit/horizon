precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp usampler2D;
uniform vec3 eye;
uniform mat3 camera;
uniform vec4 projection;
uniform vec4 deck,survey;
uniform vec3 tint[14];
uniform vec4 layers[32]; // layer, glass, light, worn paint
uniform sampler2DArray fieldColor,fieldNormal,fieldHeight;
uniform sampler2DArray kitColor,kitNormal,kitLamp;
uniform sampler2D depthMap,lamps;
uniform usampler2D skyline,nearby;
uniform float amount;
in vec3 world,normal;
in vec2 uv;
flat in int slot;
flat in float wear;
out vec4 pixel;
const float pi=3.14159265;
float sat(float x){return clamp(x,0.,1.);}
float sq(float x){return x*x;}
float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.11369,.13787));
    a+=dot(a,a.yzx+19.19);
    return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
    vec2 i=floor(p),t=fract(p);
    t=t*t*(3.-2.*t);
    return mix(mix(hash(i),hash(i+vec2(1,0)),t.x),mix(hash(i+vec2(0,1)),hash(i+1.),t.x),t.y);
}
vec2 ground(vec3 p){return vec2(p.x,-p.z);}
vec2 coords(vec3 p){return (ground(p)-deck.xy)/deck.zw;}
float ceiling(vec3 p){
    vec2 s=(ground(p)-survey.xy)/survey.zw;
    if(any(lessThan(s,vec2(0.)))||any(greaterThan(s,vec2(1.))))return -40.;
    return float(textureLod(skyline,s,0.).r)*.002-40.;
}
// The pressure map is neither a screen-space decal nor a camera-relative
// normal. Look for the first crossing of the slab, then refine the bracket.
vec3 snowHit(vec3 p,vec3 dir){
    vec3 hi=p+dir*(.241*amount/dir.y);
    vec3 a=hi,b=p;
    for(int i=1;i<=20;i++){
        vec3 q=mix(hi,p,float(i)*.05);
        if(q.y<=textureLod(depthMap,coords(q),0.).r*(.255*amount)){
            b=q;
            break;
        }
        a=q;
    }
    for(int i=0;i<5;i++){
        vec3 q=.5*(a+b);
        if(q.y>textureLod(depthMap,coords(q),0.).r*(.255*amount))a=q;
        else b=q;
    }
    return .5*(a+b);
}
vec3 linearColor(vec3 s){return s*s*(.75+.25*s);}
vec3 mapped(vec3 n,vec3 T,vec3 B,vec2 xy,float gain){
    return normalize(n*max(.32,sqrt(max(0.,1.-dot(xy,xy))))+(T*xy.x+B*xy.y)*gain);
}
vec3 directLight(vec3 p,vec3 n,vec3 view,vec3 kd,vec3 f0,float rough){
    // Two RGBA8UI texels select up to eight sources for each spatial cell.
    ivec2 cell=clamp(ivec2(floor((ground(p)-survey.xy)*.5)),ivec2(0),textureSize(nearby,0)/ivec2(2,1)-1);
    vec3 total=vec3(0.);
    float nv=max(.05,dot(n,view));
    float a2=sq(sq(max(.17,rough)));
    for(int k=0;k<2;k++){
        uvec4 ids=texelFetch(nearby,ivec2(2*cell.x+k,cell.y),0);
        for(int j=0;j<4;j++){
            int id=int(ids[j]);
            if(id==255)continue;
            vec4 lamp=texelFetch(lamps,ivec2(0,id),0);
            vec3 r=lamp.xyz-p;
            float d2=dot(r,r);
            if(d2>96.)continue;
            vec3 l=r*inversesqrt(max(.001,d2));
            float nl=sat(dot(l,n));
            vec3 axis=texelFetch(lamps,ivec2(1,id),0).xyz;
            float cone=sat(-dot(axis,l));
            if(nl*cone<=0.)continue;
            vec3 radiance=texelFetch(lamps,ivec2(2,id),0).rgb;
            vec3 h=normalize(view+l);
            float nh=sat(dot(n,h)),lh=sat(dot(l,h));
            float D=a2/(pi*sq(nh*nh*(a2-1.)+1.));
            float vis=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
            vec3 F=mix(f0,vec3(1.),pow(1.-lh,5.));
            float solid=cone*lamp.w/(d2+lamp.w*.34)*sq(1.-d2/96.);
            total+=radiance*nl*solid*(kd/pi+min(vec3(.85),F*D*vis));
        }
    }
    return total;
}
void main(){
    vec3 p=world;
    vec3 dpdx=dFdx(p),dpdy=dFdy(p);
    vec2 tx=dFdx(uv),ty=dFdy(uv);
    vec3 view=normalize(eye-p);
    vec3 N=normalize(cross(dpdx,dpdy));
    if(dot(N,view)<0.)N=-N;
    vec3 n=N;
    gl_FragDepth=gl_FragCoord.z;
    vec3 rgb=vec3(.7),emission=vec3(0.);
    float gloss=.7,metal=0.,snow=0.,compression=0.,mask=0.,occlusion=1.;
    float d=length(p-eye);
    bool top=slot==DECK&&N.y>.99&&abs(p.y)<.002;
    bool slab=top&&amount>.001;
    if(slot>=LIGHTS){
        int i=slot-LIGHTS;
        vec3 radiance=texelFetch(lamps,ivec2(2,i),0).rgb;
        vec3 norm=texelFetch(lamps,ivec2(1,i),0).xyz;
        float front=dot(view,norm);
        emission=front>0.?radiance*(radiance.r>20.?3.5:1.57)/radiance.r:vec3(.012,.023,.032);
        mask=front>0.?.48:0.;
    }else if(slab){
        p=snowHit(p,view);
        d=length(p-eye);
        float z=dot(p-eye,camera[2]);
        gl_FragDepth=.5+.5*(projection.z+projection.w/z);
        vec2 s=coords(p);
        vec2 size=vec2(textureSize(depthMap,0)),dd=1./size;
        vec2 dr=textureLod(depthMap,s,0.).rg;
        float l=textureLod(depthMap,s-vec2(dd.x,0.),0.).r;
        float r=textureLod(depthMap,s+vec2(dd.x,0.),0.).r;
        float a=textureLod(depthMap,s-vec2(0.,dd.y),0.).r;
        float b=textureLod(depthMap,s+vec2(0.,dd.y),0.).r;
        vec2 slope=vec2(l-r,b-a)*(.1275*amount)*size/deck.zw;
        float fade=1.-smoothstep(7.,41.,d);
        n=normalize(vec3(slope.x*fade,1.,slope.y*fade));
        compression=smoothstep(.08,.72,dr.g);
        float tread=smoothstep(.49,.92,dr.g);
        float scrape=1.-smoothstep(.019,.102,dr.r*amount);
        vec2 st=ground(p)*.459;
        vec2 dx=ground(dpdx)*.459,dy=ground(dpdy)*.459;
        vec3 clean=linearColor(textureGrad(fieldColor,vec3(st,0),dx,dy).rgb);
        vec3 hard=linearColor(textureGrad(fieldColor,vec3(st+vec2(.6,1.2),1),dx,dy).rgb);
        vec3 ice=linearColor(textureGrad(fieldColor,vec3(st*.91,2),dx,dy).rgb);
        rgb=mix(mix(vec3(.8,.955,1.),clean,.34),hard,compression*.68);
        rgb=mix(rgb,mix(ice,vec3(.078,.128,.15),.74),scrape*.75);
        rgb=mix(rgb,vec3(.12,.172,.21),tread*.54);
        vec4 crystal=textureGrad(fieldNormal,vec3(st,0),dx,dy);
        vec4 packedIce=textureGrad(fieldNormal,vec3(st+vec2(.6,1.2),1),dx,dy);
        n=mapped(n,vec3(1,0,0),vec3(0,0,-1),mix(crystal.xy,packedIce.xy,compression)*2.-1.,.48);
        gloss=mix(.84,.37,max(compression,scrape));
        metal=.08*scrape;
        float hollow=sat(((l+r+a+b)*.25-dr.r)*5.);
        occlusion=1.-.45*hollow*fade-.096*compression-.11*tread;
        snow=1.;mask=1.;
    }else if(slot<PAINT){
        vec4 material=layers[slot];
        vec3 s=vec3(uv,material.x);
        rgb=linearColor(textureGrad(kitColor,s,tx,ty).rgb);
        vec4 m=textureGrad(kitNormal,s,tx,ty);
        gloss=clamp(m.b,.17,.98);metal=m.a;
        n=normalize(normal);
        if(dot(n,N)<0.)n=-n;
        float signUV=sign(tx.x*ty.y-tx.y*ty.x);
        if(abs(signUV)>.5){
            vec3 t=dpdx*ty.y-dpdy*tx.y,b=dpdy*tx.x-dpdx*ty.x;
            if(dot(t,t)>1.e-22&&dot(b,b)>1.e-22)
                n=mapped(n,normalize(t)*signUV,normalize(b)*(-signUV),m.xy*2.-1.,.85);
        }
        if(material.w>0.)rgb=mix(vec3(.67,.69,.65),rgb,.54+.46*wear);
        if(material.w<0.)rgb*=vec3(.26,.36,.43);
        if(material.y==0.){
            float streak=smoothstep(.49,.81,noise(vec2(p.x-p.z,p.y)*vec2(16.6,1.57)))*.37;
            rgb*=mix(vec3(1.),vec3(.32,.245,.174),streak);
            gloss=mix(gloss,.32,streak);
        }
        if(material.y>0.){
            rgb=mix(rgb,vec3(.03,.068,.085),.57);
            gloss=.182;metal=.47;
        }
        if(material.z>0.){
            float lum=material.z==2.?1.:textureGrad(kitLamp,s,tx,ty).r;
            emission=vec3(2.8,1.49,.46)*lum;
            mask=lum*.44;
        }
    }else{
        int mat=slot-PAINT;
        vec3 a=abs(N);
        vec3 T=a.x>a.z&&a.x>a.y?vec3(0,0,-sign(N.x)):vec3(sign(N.z==0.?1.:N.z),0,0);
        if(a.y>=max(a.x,a.z))T=vec3(1,0,0);
        vec3 B=normalize(cross(N,T));
        int tex=mat<=1||mat==14?0:mat==2?3:mat==3||mat==9?4:mat==12||mat==13?5:mat==5||mat==10?6:mat==11?7:mat==7?9:mat==8?2:8;
        float size=tex==3?2.52:tex==4?1.45:tex==5?.56:tex==8?1.78:2.25;
        vec2 q=vec2(dot(p,T),dot(p,B));
        vec2 dx=vec2(dot(dpdx,T),dot(dpdx,B))/size,dy=vec2(dot(dpdy,T),dot(dpdy,B))/size;
        vec3 st=vec3(q/size,float(tex));
        vec3 tile=linearColor(textureGrad(fieldColor,st,dx,dy).rgb);
        vec4 arm=textureGrad(fieldNormal,st,dx,dy);
        float ref=dot(tile,vec3(.24,.68,.08));
        float relief=textureGrad(fieldHeight,st,dx,dy).r;
        float gain=tex==3?.055:tex==4?.073:tex==5?.056:.143;
        rgb=mat==11?vec3(.29,.37,.45):mat>=12?vec3(.15,.23,.26):tint[min(mat,13)];
        rgb=mix(rgb*(.48+.89*sat(ref/gain)),tile,.13)*(.94+.12*relief);
        gloss=.21+.62*arm.b;
        metal=arm.a*(mat==4||mat==5||mat==6||mat>=11?.71:.23);
        n=mapped(N,T,B,arm.xy*2.-1.,mat==11?.85:.48);
        if(mat==2||mat==3){
            rgb*=vec3(.51,.72,.76);
            float s=p.x-p.z;
            vec2 steel=vec2(s,p.y+36.16),span=vec2(1.79,2.38);
            vec2 seam=abs(fract(steel/span+.5)-.5)*span;
            float joint=min(seam.x,seam.y);
            float aa=clamp((length(dpdx)+length(dpdy))*.32,.001,.15);
            rgb*=1.-.55*(1.-smoothstep(.003,.016+aa,joint))*min(1.,.012/aa);
            float head=length(vec2(seam.x-.038,mod(p.y+43.104,.34)-.17));
            rgb*=1.-.72*(1.-smoothstep(.008,.016+aa,head))*min(1.,.014/aa);
            float wet=noise(steel*vec2(18.,1.24))*.65+.35*noise(steel*vec2(68.,2.45));
            rgb=mix(rgb,vec3(.16,.081,.032),.57*smoothstep(.49,.83,wet)*(1.-smoothstep(.02,.15,seam.x)));
            rgb*=.86+.25*noise(steel*vec2(3.7,.41));
        }
        if(mat==8){metal=.52;gloss=.18;rgb=tint[8]*.69;}
        if(mat<=1||slot==CAP){
            float weight=slot==CAP?1.:amount;
            rgb=mix(vec3(.17,.25,.28),mix(vec3(.78,.91,1.),tile,.29),weight);
            metal=0.;gloss=.8;snow=weight;
        }
    }
    if(slot<LIGHTS&&snow<.999&&!top){
        float up=smoothstep(.32,1.,N.y+noise(ground(p)*7.9)*.38-.12);
        float exposure=1.-smoothstep(.035,.175,ceiling(p)-p.y);
        float w=amount*up*exposure;
        if(w>.001){
            vec3 frost=vec3(.78,.889,.965)*(.87+.21*noise(ground(p)*49.));
            rgb=mix(rgb,frost,w);gloss=mix(gloss,.82,w);metal*=1.-w;
            n=normalize(mix(n,vec3(0.,1.,0.),.56*w));snow=max(snow,w);
        }
    }
    vec3 color=emission;
    if(slot<LIGHTS){
        vec3 f0=mix(vec3(.04),rgb,metal);
        vec3 diffuse=rgb*(1.-metal);
        vec3 env=vec3(.139,.49,.849);
        float hemi=.58+.39*n.y;
        vec3 R=reflect(-view,n);
        float fres=pow(1.-sat(dot(view,n)),5.);
        vec3 horizon=env*mix(.17,1.,smoothstep(-.5,.27,R.y));
        vec3 spec=horizon*mix(f0,vec3(1.-.83*gloss),fres)*(.81-.33*gloss);
        float windward=sat(dot(n,normalize(vec3(-.4,.74,.37))));
        color+=occlusion*(diffuse*env*(hemi+.081*windward)+spec);
        color+=directLight(p,n,view,diffuse,f0,gloss)*occlusion;
    }
    float fog=.0016+.031*smoothstep(6.,68.,-p.z)+.06*smoothstep(7.,27.,-p.y);
    float opaque=exp(-d*fog);
    float mist=noise(vec2(p.x*.047,p.y*.064-p.z*.031))-.5;
    vec3 horizon=mix(vec3(.102,.39,.674),vec3(.15,.53,.843),smoothstep(-23.,39.,p.y));
    color=mix(horizon*(1.+.073*mist),color,opaque);
    if(mask>0.&&mask<.9)mask*=max(.32,opaque);
    // Store sqrt-linear RGB at half exposure, reserving headroom for lamps.
    pixel=vec4(.5*sqrt(max(vec3(0.),color)),mask);
}
