// The fixed 7.68 s controls, transcribed from the numeric specification.
// This is intentionally a separate implementation, not a second engine API.
#pragma once
#include "geometry.hpp"
double sat(double a) {return clamp(a,0.,1.);}
double ease(double x,double a,double b,double width=0) {
  double t=sat(.5+(x-(a+b)*.5)/copysign(max(abs(b-a),width+1e-6),b-a));
  return (3-2*t)*t*t;
}
double square(double x){return x*x;}
double fourth(double x){return square(square(x));}
constexpr V blue{.66,.97,1},gold{1,.57,.238};
struct Coat {V base;double rough,metal;};
constexpr Coat paint{{.045,.038,.03},.8,0},metal{{.24,.21,.18},.34,1},ash{{.051,.044,.039},.86,0};
Coat overlay(Coat a,Coat b,double mask,double width=.25){
  double t=ease(mask,0,width/(1+width));
  return {a.base*(1-t)+b.base*t,sqrt(sqrt((1-t)*fourth(a.rough)+t*fourth(b.rough))),
    a.metal*(1-t)+b.metal*t};
}
// The integer lattice is part of the authored pattern, not the Monte Carlo stream.
V gradient(int x,int y,int z,U seed){
  U p[]={U(x)+seed*0x9e3779b9u,U(y)+seed*0x7f4a7c15u,U(z)+seed*0x94d049bbu};
  for(U& k:p)k=k*1664525u+1013904223u;
  for(int i=0;i<6;i++){
    if(i==3)for(U &k:p)k^=k>>16;
    p[i%3]+=p[(i+1)%3]*p[(i+2)%3];
  }
  V v;for(int k=0;k<3;k++)v[k]=(p[k]>>8)*0x1p-23-1;
  return v;
}
struct Height {double value=0;V derivative{};};
Height loss(V p) {
  Height result;
  double scale=.17;
  for(int i=0;i<5;++i,scale/=2.03){
    double inv=3*round(1024/(3*1.7*scale))/1024;
    V a=p*inv;
    double shift=dot(a,one)/3;
    V base{floor(a.x+shift),floor(a.y+shift),floor(a.z+shift)};
    V rel=a-base+one*(dot(base,one)/6);
    V order{double(rel.x>=rel.y),double(rel.y>=rel.z),double(rel.z>=rel.x)};
    V f=one-V{order.z,order.x,order.y};
    V corners[]={{},order*f,one-(one-order)*(one-f),one};
    double w=ldexp(92.15/sqrt(1+.25+1./16+1./64+1./256),-i);
    for(int k=0;k<4;k++){
      V u=rel-corners[k]+one*(k/6.);
      double r=.5-u.length2();
      if(r<=0)continue;
      V cell=base+corners[k],g=gradient(cell.x,cell.y,cell.z,31+i*101);
      double proj=dot(g,u);
      result.value+=w*fourth(r)*proj;
      result.derivative=result.derivative+(g*r-u*(8*proj))*(inv*r*r*r*w);
    }
  }
  double range=max(.25,.0005*result.derivative.length()+1e-6);
  double t=sat(.5+(result.value-.675)/range);
  return {t*t*(3-2*t),result.derivative*(6*t*(1-t)/range)};
}
Coat colorAt(const Geometry &g,const Face &f,double u,double v,V normal) {
  const auto &o=g.objects[f.owner];
  switch(o.kind) {
    case Matte: return {o.paint,1,0};
    case Window: return {{},1,0};
    case Wall: return {{.08,.09,.1},.78,0};
    case Dunes: return ash;
    case Sill:case Deck:case Fence:case Sodium:case Filament:case Seam:return metal;
    case Obsidian:case Steel:{
      const auto&m=g.meshes[o.mesh];
      V p=g.attribute(m.rest,f,u,v);auto n=loss(p);
      double amount=sat(n.value+.7*ease(m.edge(p),.012,0));
      double width=amount<1?max(.25,1.25*.0005*n.derivative.length()):.25;
      Coat s=overlay(overlay(paint,metal,amount,width),ash,.09*(1+normal.y));
      if(o.kind==Steel)s.rough=.65;
      return s;
    }
    default:return paint;
  }
}
double passed(double d){return ease(.64-d,-.002,.016);}
bool Geometry::opaque(const Object&o,const Face&f,double u,double v)const{
  if(o.kind!=Deck&&o.kind!=Fence&&o.kind!=Tick)return true;
  V tex=attribute(meshes[o.mesh].st,f,u,v);
  if(o.kind==Tick){
    if(passed(hypot(o.pos.x,o.pos.z)/64)<.025)return false;
    double x=abs(tex.x-.5),y=(1-tex.y)*o.scale.y;
    return x<=.007||ease(x,.2,.18)*ease(cos(2*pi*y*4.75),.965,.99)>=.5;
  }
  bool deck=o.kind==Deck;
  return max(cos(2*pi*tex.x*(deck?1560:2510)),cos(2*pi*tex.y*(deck?34:10)))
    >=-cos(2*pi*(deck?.331:.449));
}
V emission(const Geometry &g,const Object &o,V p){
  switch(o.kind){
    case Matte:case Obsidian:case Aperture:return {};
    case Window:return one*5;
    case Seam:return gold*6500;
    case Sodium:return gold*1800;
    case Filament:return gold*5500;
    case Tick:return gold*(340*passed(hypot(o.pos.x,o.pos.z)/64));
    default:break;
  }
  double d=g.shot?hypot(p.x,p.z):V{p.x,(p.y-72)*.66,p.z+60}.length();
  double reach=d/(g.shot?64:108),t=abs(.64-reach);
  if(o.kind==Dial)return blue*(190+230*passed(reach));
  double lines=g.shot?p.y*10.5:d*.256;
  double l=ease(abs(lines-floor(lines+.5)),.08,.02)*passed(reach)*(g.shot?ease(d,13,27):1);
  return (g.shot?gold:blue)*(480*ease(t,.0035,.00045)+35*exp(-63*t)+90*l);
}
