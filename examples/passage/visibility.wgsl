fn trVisibility(point:vec3f,bias:f32)->f32 {
 let p=sunSpace(point);
 if(max(abs(p.x),abs(p.y))>.984){return 1.;}
 let uv=(p.xy*vec2f(.5,-.5)+.5)*512.-.5;
 let f=fract(uv);
 let a=vec2i(floor(uv));
 let covers=vec4f(textureLoad(silhouette,a,0).x,textureLoad(silhouette,a+vec2i(1,0),0).x,
     textureLoad(silhouette,a+vec2i(0,1),0).x,textureLoad(silhouette,a+vec2i(1,1),0).x);
 let test=step(covers,vec4f(p.z+bias));
 return mix(mix(test.x,test.y,f.x),mix(test.z,test.w,f.x),f.y);
}
