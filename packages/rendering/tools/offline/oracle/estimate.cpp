// Independent estimator for the four locked input files. See README in evidence.
// The sky is sampled by the BSDF. Every scattering vertex additionally sees
// a stratified sun sample and an independent uniform draw over surface lights.
#include "coats.hpp"
#include <atomic>
#include <thread>
#include <chrono>
#include <iomanip>
using namespace std::chrono;
struct Stream {
  uint64_t state;
  uint64_t bits(){
    uint64_t z=(state+=0x9e3779b97f4a7c15ULL);
    z=(z^(z>>30))*0xbf58476d1ce4e5b9ULL;
    z=(z^(z>>27))*0x94d049bb133111ebULL;
    return z^(z>>31);
  }
  double uniform(){return ((bits()>>12)+.5)*0x1p-52;}
};
constexpr int dims=8*9+2;
struct Strata {
  // Independent random permutations per pixel and dimension. The two
  // coordinates of a square share a permutation of its 128 x 64 cells.
  array<vector<U>,dims> cells;
  Stream rng{};
  U count=0,k=0;
  void init(U seed,U pixel,U samples){
    rng.state=(uint64_t(seed)<<32)|pixel;
    count=samples;
    for(auto &a:cells){
      a.resize(samples);
      for(U j=0;j<samples;j++){
        U pick=rng.bits()%(j+1);
        a[j]=a[pick];a[pick]=j;
      }
    }
  }
  double at(int d){return (cells[d][k]+rng.uniform())/count;}
  pair<double,double> pairAt(int d){
    U grid=count==8192?128:U(sqrt(count));while(count%grid)grid--;
    U i=cells[d][k];return {(i%grid+rng.uniform())/grid,(i/grid+rng.uniform())/(count/grid)};
  }
};
V direction(V axis,double c,double angle){
  double polar=angle*2*pi;
  V u=cross(axis,abs(axis.z)>.88?V{1,0,0}:V{0,0,1}).unit(),v=cross(axis,u);
  return axis*c+(u*cos(polar)+v*sin(polar))*sqrt(max(0.,(1-c)*(1+c)));
}
struct BRDF {
  Coat s; V eye,n; bool lambert;
  double shape()const{return fourth(max(.045,s.rough));}
  double mixProb()const{return lambert?0:.17+s.metal*.83;}
  V evaluate(V l,double &pdf)const{
    double a=dot(eye,n),b=dot(l,n);pdf=0;
    if(min(a,b)<=0)return {};
    if(lambert){pdf=b/pi;return s.base*pdf;}
    V mid=(l+eye).unit();
    double cosine=min(dot(n,mid),1.),halfCos=min(dot(eye,mid),1.);
    if(cosine<=0||halfCos<=0)return {};
    double k=shape(),denom=1-square(cosine)+k*square(cosine);
    double D=k/(pi*square(denom));
    double G=2/(sqrt(1+k*(1/square(a)-1))+sqrt(1+k*(1/square(b)-1)));
    V F0=one*(.04*(1-s.metal))+s.base*s.metal;
    V F=F0+(one-F0)*pow(1-halfCos,5);
    double p=mixProb();
    pdf=(1-p)*b/pi+p*D*cosine/(4*halfCos);
    return F*(G*D/(4*a))+(one-F)*s.base*((1-s.metal)*b/pi);
  }
  V draw(double coin,double r,double a)const{
    if(coin>=mixProb())return direction(n,sqrt(r),a);
    V m=direction(n,1/sqrt(1+shape()*r/(1-r)),a);
    double s=dot(eye,m);return s>0?m*(2*s)-eye:-n;
  }
};
// Keep the estimator honest before opening a single full-size input file.
void checks(){
  cout<<setprecision(16);
  auto verify=[](string name,V value,V expected){
    cout<<name<<" "<<value.x<<" "<<value.y<<" "<<value.z<<endl;
    if((value-expected).length()>2e-6)throw runtime_error("analytic check failed");
  };
  V up{0,1,0};double pdf;
  BRDF d{{one*.18,1,0},up,up,true};
  verify("diffuse",d.evaluate(up,pdf)*pi,one*.18);
  verify("direct",d.evaluate(up,pdf)*100,one*(18/pi));
  d.s.base={};verify("black",d.evaluate(up,pdf),{});
  verify("rectangle",one*(80./(2*4)),one*10);
  for(int j=0;j<2;j++){
    BRDF b{{j?V{.95,.64,.25}:one,j?.5:1.,1},up,up,false};
    V v{};int n=65536;
    for(int i=0;i<n;i++)v=v+b.evaluate(direction(up,(i+.5)/n,0),pdf)*(2*pi/n);
    verify(j?"gold":"rough",v,j?V{.870023177,.586129809,.228973636}:one*(1-log(2.)));
  }
  V slit{};
  const int n=32;
  // Tensor Simpson integration of the two projected solid angles.
  auto coordinate=[](int k){return k*.4/n-.2;};
  auto weight=[](int i){return (i==0||i==n?1:i%2?4:2)*.4/(3*n);};
  for(int i=0;i<=n;i++)for(int j=0;j<=n;j++){
    V p{coordinate(i),0,coordinate(j)};
    V r=V{1,.5,0}-p;
    double a=r.x*r.y/square(r.length2())*weight(i)*weight(j);
    for(int l=0;l<=n;l++)for(int m=0;m<=n;m++){
      V b=V{coordinate(l),1,coordinate(m)}-p;
      slit=slit+gold*(6500*.8*.6/(pi*pi)*a*weight(m)*weight(l)/square(b.length2()));
    }
  }
  verify("slit",slit,{2.382452822,1.357998109,.567023772});
}
struct Values {V emission,direct,indirect;};
struct Estimate:Geometry{
  V sun,daylight,horizon,zenith;double radius,extent,sunPdf;
  Estimate(const string &p):Geometry(p){
    sun=(shot?V{.76,.24,-.65}:V{-.039,1,-.155}).unit();
    radius=shot?.038:.048;
    extent=1-cos(radius);sunPdf=1/(2*pi*extent);
    double lux=shot?22000:9000;
    daylight=(shot?V{1,.78,.52}:V{.92,.975,1})*(lux/(pi*square(sin(radius))));
    horizon=shot?V{1850,1350,900}:V{360,410,460};
    zenith=shot?V{1160,1020,915}:V{1100,1250,1410};
  }
  Ray primary(U p,double x,double y)const{
    double step=2*tan(fov*.5)/h;
    return {eye,camera(V{(p%w+x-.5*w)*step,(.5*h-p/w-y)*step,-1}.unit())};
  }
  double nearT(Ray ray)const{return nearZ/dot(ray.d,camera({0,0,-1}));}
  double balance(double a,double b)const{return square(a)/(square(a)+square(b));}
  void addPath(Ray ray,Strata &random,Values &result,int sector,int branches)const{
    V beta=one/double(branches);double prev=0;
    for(int depth=0;depth<=8;++depth){
      Intersect hit=cast(ray,depth==0?nearT(ray):1e-9);
      V& out=depth==0?result.emission:depth==1?result.direct:result.indirect;
      if(hit.face<0){
        if(shot!=3){
          V env=horizon+(zenith-horizon)*max(0.,ray.d.y);
          if(dot(ray.d,sun)>=1-extent)env=env+daylight*(depth?balance(prev,sunPdf):1);
          out=out+beta*env;
        }
        return;
      }
      auto &f=faces[hit.face];auto &o=objects[f.owner];auto &mesh=meshes[o.mesh];
      V p=ray.o+ray.d*hit.t;
      V g=cross(f.ab,f.ac).unit();if(o.scale.x*o.scale.y*o.scale.z<0)g=-g;
      V n=o.normal(attribute(mesh.n,f,hit.u,hit.v));
      if(dot(n,g)<0)n=-n;
      V radiance=emission(*this,o,p);
      if(radiance.maximum()>0){
        double pdf=depth&&o.area>0?square(hit.t)/(o.area*emit.size()*abs(dot(g,ray.d))):0;
        out=out+beta*radiance*(depth?balance(prev,pdf):1.);
      }
      if(depth==8||o.kind==Window)return;
      Coat material=colorAt(*this,f,hit.u,hit.v,n);
      if(dot(g,ray.d)>0){g=-g;n=-n;}
      if(dot(n,ray.d)>=0)n=g;
      BRDF b{material,-ray.d,n,shot==3};
      int d=1+9*depth;
      V &sum=depth==0?result.direct:result.indirect;
      auto query=[&](V l,double distance,V e,double density){
        if(dot(g,l)<=0||e.maximum()<=0||density<=0)return;
        double pdf;V f=b.evaluate(l,pdf);if(!pdf)return;
        if(cast({p,l},1e-9,distance-1e-8,true).face>=0)return;
        sum=sum+beta*f*e*(balance(density,pdf)/density);
      };
      if(shot!=3){
        auto [r,a]=random.pairAt(d);
        query(direction(sun,1-r*extent,a),inf,daylight,sunPdf);
      }
      if(!emit.empty()){
        const auto &source=objects[emit[size_t(random.at(d+1)*emit.size())]];
        auto patch=lower_bound(source.patches.begin(),source.patches.end(),
          pair<double,int>{random.at(d+2)*source.area,-1});
        if(patch==source.patches.end())--patch;
        const auto &light=faces[patch->second];
        auto [u,v]=random.pairAt(d+3);
        if(u+v>1){u=1-u;v=1-v;}
        V target=light.origin+light.ab*u+light.ac*v;
        V delta=target-p,l=delta.unit();
        double c=-dot(cross(light.ab,light.ac).unit(),l);
        if((source.kind!=Window||c>0)&&abs(c)>0&&opaque(source,light,u,v))
          query(l,delta.length(),emission(*this,source,target),delta.length2()/(source.area*emit.size()*abs(c)));
      }
      auto [u,v]=random.pairAt(d+4);
      // Average a stratified conditional direction integral at the first hit.
      // Each stratum carries its solid-angle share in beta.
      if(depth==0)v=(sector+v)/branches;
      V l=b.draw(random.at(d+5),u,v);
      if(dot(g,l)<=0)return;
      V val=b.evaluate(l,prev);
      if(prev<=0)return;
      beta=beta*val/prev;
      // No roulette. All eight scattering terms are included in the reference.
      ray={p,l};
    }
  }
};
template<typename F>void parallel(size_t n,F&&fn){
  atomic<size_t> index{0};vector<thread> pool;
  for(int t=0;t<8;t++)pool.emplace_back([&]{
    Strata random;
    while(true){size_t i=index.fetch_add(1);if(i>=n)break;fn(i,random);}
  });
  for(auto &t:pool)t.join();
}
template<class T>void save(string name,const vector<T>&data){
  ofstream f(name,ios::binary);f.exceptions(ios::badbit|ios::failbit);
  f.write(reinterpret_cast<const char*>(data.data()),sizeof(T)*data.size());f.close();
}
int main(int argc,char**argv){
  if(argc==1){checks();return 0;}
  if(argc!=5)return 2;
  auto start=steady_clock::now();
  Estimate scene(argv[1]);int spp=stoi(argv[2]),seed=stoi(argv[3]);
  if(!spp){
    vector<array<double,2>> out(scene.w*scene.h);
    parallel(scene.h,[&](size_t row,Strata&){
      for(int i=row*scene.w;i<int((row+1)*scene.w);i++){
        auto ray=scene.primary(i,.5,.5);
        auto hit=scene.cast(ray,scene.nearT(ray));
        out[i]=hit.face<0?array<double,2>{-1,0}:array<double,2>{double(scene.faces[hit.face].owner),hit.t};
      }
    });save(argv[4],out);
  }else{
    vector<Values> out(scene.pixels.size());
    parallel(scene.pixels.size(),[&](size_t i,Strata &random){
      U pixel=scene.pixels[i];random.init(seed,pixel,spp);
      Values v{};
      const int branches=4;
      array<Strata,branches> directions;
      for(int j=0;j<branches;j++)directions[j].init(seed^(0xa52943d9u*(1+j)),pixel,spp);
      for(random.k=0;random.k<random.count;++random.k){
        auto [x,y]=random.pairAt(0);
        Ray cameraRay=scene.primary(pixel,x,y);
        for(int j=0;j<branches;j++){
          directions[j].k=random.k;
          scene.addPath(cameraRay,directions[j],v,j,branches);
        }
      }
      out[i]={v.emission/spp,v.direct/spp,v.indirect/spp};
    });save(argv[4],out);
  }
  cerr<<argv[4]<<" elapsed "<<duration<double>(steady_clock::now()-start).count()<<" s"<<endl;
}
