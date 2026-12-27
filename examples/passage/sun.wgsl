// Stable orthographic projection about the pelvis. Depth increases sunward.
fn sunSpace(p:vec3f)->vec3f {
 let l=sunDir();
 let x=normalize(vec3f(-l.z,0.,l.x));
 let y=cross(x,l);
 let v=p-u.centre;
 return vec3f(dot(v,x)/1.72,dot(v,y)/1.72,.5+dot(l,v)*.242);
}
