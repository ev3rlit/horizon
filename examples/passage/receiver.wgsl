fn travellerShadow(p:vec3f)->f32 {
 if(distance(p,u.centre)>9.){return 1.;}
 let contact=min(length((p-u.leftSole)*vec3f(1.,1.6,.88)),length((p-u.rightSole)*vec3f(1.,1.6,.88)));
 return (.33+.67*smoothstep(.038,.235,contact))*(.54+.46*trVisibility(p,.0012));
}
