precision highp float;
in vec2 uv;
uniform highp sampler2D scene,zbuffer;
uniform vec4 projection;
uniform mat3 camera;
uniform vec3 eye;
uniform float amount;
out vec4 pixel;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*4312.239);}
float linearZ(float z){return projection.w/(z*2.-1.-projection.z);}
float lum(vec3 x){return dot(x,vec3(.213,.715,.072));}
vec3 film(vec3 s){return 4.*s*s;}
// Adjacent pixels can be sky and steel. Implicit derivatives are not
// defined inside that branch, so resolve edges on the base image.
vec3 sampleAt(vec2 p){return textureLod(scene,p,0.).rgb;}
void main(){
    vec2 texel=1./vec2(textureSize(scene,0));
    vec3 ray=normalize(camera*vec3((uv*2.-1.)/projection.xy,1));
    float depth=textureLod(zbuffer,uv,0.).r;
    vec3 center=film(sampleAt(uv));
    vec3 c=center;
    if(depth>=1.){
        float v=smoothstep(-.18,.71,ray.y);
        c=mix(vec3(.102,.399,.691),vec3(.159,.54,.871),v);
        float cloud=sin(18.*ray.x+ray.y*8.)*.37+sin(ray.x*8.-7.*ray.y)*.62;
        c+=cloud*.006;
    }else{
        vec3 a=sampleAt(uv+vec2(texel.x,0)),b=sampleAt(uv-vec2(texel.x,0));
        vec3 d=sampleAt(uv+vec2(0,texel.y)),e=sampleAt(uv-vec2(0,texel.y));
        float edge=smoothstep(.036,.141,max(abs(lum(a-b)),abs(lum(d-e))));
        vec2 dir=vec2(lum(d-e),lum(b-a));
        vec2 span=texel*(dir/(length(dir)+.00001))*.73;
        vec3 smoothColor=film((sampleAt(uv+span)+sampleAt(uv-span))*.5);
        c=mix(c,smoothColor,.76*edge);
    }
    // Horizon pairs reject planar slopes. Thin contact shadows follow
    // newly compressed treads without rebuilding the station or a shadow map.
    float z=linearZ(depth);
    float ao=0.;
    vec3 glow=vec3(0.);
    // Prefilter before sampling the bright parts of the work lamps. A
    // single stochastic sample of an unfiltered filament produces sparks.
    for(int j=0;j<4;j++){
        float lod=float(j)+1.;
        vec2 o=texel*exp2(lod)*.79;
        vec3 m=(textureLod(scene,uv+vec2(o.x,0),lod).rgb+textureLod(scene,uv-vec2(o.x,0),lod).rgb+
                textureLod(scene,uv+vec2(0,o.y),lod).rgb+textureLod(scene,uv-vec2(0,o.y),lod).rgb)*.25;
        glow+=max(film(m)-vec3(.56,.75,.99),vec3(0.))*(.53+.19*lod);
    }
    float angle=hash(floor(gl_FragCoord.xy))*.39;
    for(int i=0;i<12;i++){
        float t=(float(i)+.5)/12.;
        float theta=angle+2.399963*float(i);
        vec2 delta=vec2(cos(theta),sin(theta))*texel;
        if(z<64.){
            vec2 o=delta*(1.+t*t*min(36.,.17*projection.y/texel.y/z));
            float a=z-linearZ(textureLod(zbuffer,uv+o,0.).r);
            float b=z-linearZ(textureLod(zbuffer,uv-o,0.).r);
            float scale=max(.014,z*texel.y*4.);
            float occluder=smoothstep(scale*.18,scale*2.7,a+b);
            ao+=occluder*(1.-smoothstep(.16,1.15,max(abs(a),abs(b))));
        }
    }
    c*=1.-.028*ao;
    c+=glow*.085;
    // A soft shoulder leaves the sodium lamp tint in highlights.
    float peak=max(c.r,max(c.g,c.b));
    vec3 tone=min(c,vec3(.72))+.28*(1.-exp(-max(c-.72,vec3(0.))*3.57));
    tone=mix(tone,c/max(1.,peak),.4*smoothstep(.91,2.4,peak));
    vec3 display=max(vec3(0.),1.055*pow(max(tone,vec3(0.)),vec3(1./2.4))-.055);
    // Exposure-length streaks in world direction. Their projection follows
    // the lens on a pan, with a fixed shutter for deterministic comparisons.
    vec2 sky=vec2(atan(ray.x,-ray.z),asin(ray.y));
    sky=mat2(.77,.64,-.64,.77)*sky*vec2(11.,17.);
    float flake=0.;
    for(int i=0;i<2;i++){
        vec2 q=sky*(1.+float(i)*2.21)+float(i)*13.;
        vec2 k=floor(q);
        float chance=hash(k+5.);
        vec2 off=fract(q)-vec2(.22+.55*hash(k),.16+.69*hash(k+17.));
        float shape=exp(-dot(off*vec2(7.,56.),off*vec2(7.,56.)));
        flake+=shape*smoothstep(.969,1.,chance)*smoothstep(.4,4.,z);
    }
    display=mix(display,vec3(.90,.975,1.),min(.51,amount*flake*.72));
    float grain=hash(gl_FragCoord.xy)-.5;
    pixel=vec4(display+grain*.007,1.);
}
