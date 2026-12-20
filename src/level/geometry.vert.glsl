precision highp float;
precision highp int;
layout(location=0) in vec3 local;
layout(location=1) in vec2 texcoord;
layout(location=2) in vec3 smoothN;
layout(location=3) in uint code;
uniform highp sampler2D basis;
uniform mat3 camera;
uniform vec3 eye;
uniform vec4 projection;
#ifdef MULTI
uniform int first[128];
#else
uniform int start;
#endif
out vec3 world, normal;
out vec2 uv;
flat out int slot;
flat out float wear;
void main(){
#ifdef MULTI
    int id=first[gl_DrawID]+gl_InstanceID;
#else
    int id=start+gl_InstanceID;
#endif
    ivec2 cell=ivec2((id%64)*4,id/64);
    vec4 u=texelFetch(basis,cell,0);
    vec4 v=texelFetch(basis,cell+ivec2(1,0),0);
    vec3 w=texelFetch(basis,cell+ivec2(2,0),0).xyz;
    vec3 p=texelFetch(basis,cell+ivec2(3,0),0).xyz;
    world=p+mat3(u.xyz,v.xyz,w)*(local-.5);
    slot=u.w<0.?int(code):int(u.w);
    wear=v.w;
    uv=texcoord/8192.;
    normal=mat3(u.xyz/dot(u.xyz,u.xyz),v.xyz/dot(v.xyz,v.xyz),w/dot(w,w))*smoothN;
    vec3 view=(world-eye)*camera;
    gl_Position=vec4(view.xy*projection.xy,view.z*projection.z+projection.w,view.z);
}
