// Verification only. All placement, geometry and transport arithmetic is binary64.
// One world-space median tree over transformed triangles, no product BVH or kernels.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <limits>
#include <map>
#include <string>
#include <utility>
#include <vector>
#include <stdexcept>
using namespace std;
constexpr double pi = 3.14159265358979323846;
constexpr double inf = numeric_limits<double>::infinity();
struct V {
  double x=0,y=0,z=0;
  double& operator[](int k) {return k==0?x:k==1?y:z;}
  double operator[](int k) const {return k==0?x:k==1?y:z;}
  V operator+(V a)const{return {x+a.x,y+a.y,z+a.z};}
  V operator-(V a)const{return {x-a.x,y-a.y,z-a.z};}
  V operator-()const{return {-x,-y,-z};}
  V operator*(V a)const{return {x*a.x,y*a.y,z*a.z};}
  V operator*(double d)const{return {x*d,y*d,z*d};}
  V operator/(V a)const{return {x/a.x,y/a.y,z/a.z};}
  V operator/(double d)const{return *this*(1/d);}
  double length2()const{return x*x+y*y+z*z;}
  double length()const{return sqrt(length2());}
  V unit()const{return length2()>0?*this/length():V{0,1,0};}
  double maximum()const{return max({x,y,z});}
};
constexpr V one{1,1,1};
double dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
V cross(V a,V b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
struct Q {
  V v; double w;
  V operator()(V p) const {return p+cross(v,p*w+cross(v,p))*(2/(w*w+v.length2()));}
};
struct Ray {V o,d;};
struct Box {
  V lo{inf,inf,inf},hi{-inf,-inf,-inf};
  void add(V p){for(int j=0;j<3;j++){lo[j]=min(lo[j],p[j]);hi[j]=max(hi[j],p[j]);}}
  bool possible(V o,V inv,double l,double r) const {
    for(int j=0;j<3;j++){
      if(isinf(inv[j])){if(o[j]<lo[j]||o[j]>hi[j])return false;continue;}
      double a=(lo[j]-o[j])*inv[j],b=(hi[j]-o[j])*inv[j];
      l=max(l,min(a,b));r=min(r,max(a,b));
    }
    return l<=r;
  }
};
struct Segment {V start,ab;double divisor;};
using U=uint32_t;
struct Mesh {
  vector<V> p,n,st,rest;
  vector<array<U,3>> idx;
  vector<Segment> rim;
  void borders(vector<V> v,vector<array<U,3>> triangles) {
    map<array<double,3>,U> ids;
    vector<U> weld;
    for(U k=0;k<v.size();++k)
      weld.push_back(ids.emplace(array<double,3>{{v[k].x,v[k].y,v[k].z}},k).first->second);
    struct Edge {int count=0;V n;bool sharp=false;};
    map<pair<U,U>,Edge> uses;
    for(auto a:triangles){
      V n=cross(v[a[1]]-v[a[0]],v[a[2]]-v[a[0]]).unit();
      for(int j=0;j<3;j++){
        auto i=weld[a[j]],k=weld[a[(j+1)%3]];
        if(i==k)continue;
        auto &e=uses[minmax(i,k)];
        if(e.count++==0)e.n=n;
        else if(dot(e.n,n)<.96)e.sharp=true;
      }
    }
    for(auto [pair,e]:uses)if(e.sharp||e.count!=2){
      auto [a,b]=pair;V d=v[b]-v[a];
      rim.push_back({v[a],d,1/d.length2()});
    }
  }
  double edge(V q)const{
    double best=.012*.012;
    for(const auto &s:rim){
      V d=q-s.start;
      double t=clamp(dot(d,s.ab)*s.divisor,0.,1.);
      best=min(best,(d-s.ab*t).length2());
    }
    return sqrt(best);
  }
};
struct Input {
  ifstream f;
  Input(const string &path):f(path,ios::binary){f.exceptions(ios::badbit|ios::failbit);}
  template<class T> T get(){T a;f.read(reinterpret_cast<char*>(&a),sizeof(a));return a;}
  double number(){return get<double>();}
  int count(){return int(number());}
  V vec(){return {number(),number(),number()};}
  Q rotation(){return {vec(),number()};}
  string name(){string s(count(),' ');f.read(s.data(),s.size());return s;}
  template<class T> vector<T> list(size_t n){
    vector<T> a(n);f.read(reinterpret_cast<char*>(a.data()),a.size()*sizeof(T));return a;
  }
  vector<V> vectors(int n,int channels=3){
    auto vals=list<float>(n*channels);vector<V> dst(n);
    for(int j=0;j<n;j++)for(int k=0;k<channels;k++)dst[j][k]=vals[j*channels+k];
    return dst;
  }
  Mesh mesh(){
    int n=count(),t=count(),tex=count(),displaced=count();
    Mesh m;m.p=vectors(n);m.n=vectors(n);
    if(tex)m.st=vectors(n,2);
    m.idx=list<array<U,3>>(t);
    if(displaced){
      m.rest=vectors(n);
      int count0=count(),t0=count();
      auto p=vectors(count0);
      m.borders(std::move(p),list<array<U,3>>(t0));
    }
    return m;
  }
};
enum Kind {Matte,Window,Wall,Steel,Sill,Deck,Fence,Sodium,Filament,Aperture,Dial,Dunes,Stone,Obsidian,Seam,Tick};
struct Object {
  int mesh; V pos; Q rot; V scale,paint;bool shadows;
  Kind kind;
  vector<pair<double,int>> patches;
  double area=0;
  V normal(V n)const{return rot(n/scale).unit();}
};
struct Face {V origin,ab,ac; int owner,idx;};
struct Intersect {int face=-1;double t=inf,u=0,v=0;};
struct Node {Box bounds; int axis=0,left=0,right=0,begin=0,end=0;};
struct Geometry {
  int shot,w,h;
  V eye;Q camera;
  double fov,nearZ;
  vector<U> pixels;
  vector<Mesh> meshes;
  vector<Object> objects;
  vector<Face> faces;
  vector<int> emit,indices;
  vector<Node> tree;
  Geometry(const string &path){
    Input file(path);
    if(file.count()!=1)throw runtime_error("wrong input");
    shot=file.count();w=file.count();h=file.count();
    eye=file.vec();camera=file.rotation();fov=file.number();nearZ=file.number();
    int n=file.count(),m=file.count(),k=file.count();
    pixels=file.list<U>(n);
    for(int i=0;i<m;i++)meshes.push_back(file.mesh());
    const map<string,Kind> names{{"basalt",Wall},{"recess",Wall},{"pier",Wall},{"steel",Steel},
      {"sill",Sill},{"deck",Deck},{"railMesh",Fence},{"sodium",Sodium},{"filament",Filament},
      {"aperture",Aperture},{"scale",Dial},{"minor",Dial},{"beam",Dial},{"relay",Dial},
      {"dunes",Dunes},{"stone",Stone},{"seam",Seam},{"obsidian",Obsidian},
      {"mark0",Tick},{"mark1",Tick},{"mark2",Tick}};
    for(int i=0;i<k;++i){
      Object o{};o.mesh=file.count();o.pos=file.vec();o.rot=file.rotation();
      o.scale=file.vec();o.paint=file.vec();o.shadows=file.count();
      string name=file.name();
      o.kind=shot==3?(name=="window"?Window:Matte):names.at(name);
      auto &mesh=meshes[o.mesh];
      vector<V> world;
      for(auto v:mesh.p)world.push_back(o.pos+o.rot(v*o.scale));
      bool light=o.kind!=Matte&&o.kind!=Obsidian&&o.kind!=Aperture;
      for(int t=0;t<int(mesh.idx.size());++t){
        auto [a,b,c]=mesh.idx[t];V ab=world[b]-world[a],ac=world[c]-world[a];
        double norm2=cross(ab,ac).length2();
        if(norm2<=1e-24)continue;
        if(light){o.area+=sqrt(norm2)*.5;o.patches.emplace_back(o.area,faces.size());}
        faces.push_back({world[a],ab,ac,i,t});
      }
      if(o.area>0)emit.push_back(i);
      objects.push_back(std::move(o));
    }
    vector<V> centers;
    for(int i=0;i<int(faces.size());++i){
      const auto&f=faces[i];indices.push_back(i);
      centers.push_back(f.origin+(f.ab+f.ac)/3);
    }
    build(0,indices.size(),centers,0);
    cerr<<path<<" faces "<<faces.size()<<" emitters "<<emit.size()<<" nodes "<<tree.size()<<endl;
  }
  int build(int a,int b,const vector<V>&center,int depth){
    int id=tree.size();tree.emplace_back();
    Box box;for(int j=a;j<b;j++)box.add(center[indices[j]]);
    V width=box.hi-box.lo;
    int k=width.x>=width.y&&width.x>=width.z?0:width.y>width.z?1:2;
    if(b-a<=5||width[k]==0||depth>=72){
      Node &n=tree[id];n.begin=a;n.end=b;
      for(int j=a;j<b;j++){
        const auto &f=faces[indices[j]];
        n.bounds.add(f.origin);n.bounds.add(f.origin+f.ab);n.bounds.add(f.origin+f.ac);
      }
      for(int j=0;j<3;j++){n.bounds.lo[j]-=1e-12;n.bounds.hi[j]+=1e-12;}
    }else{
      // Containing walls are much larger than most faces. Choose between
      // spatial partitions of the longest dimension using both child bounds.
      constexpr int pieces=10;
      struct Bin{Box b;int count=0;};
      Bin bins[pieces];
      auto surface=[](Box q){
        V d=q.hi-q.lo;return d.x*d.y+d.y*d.z+d.z*d.x;
      };
      for(int j=a;j<b;j++){
        int face=indices[j];int i=min(pieces-1,int(pieces*(center[face][k]-box.lo[k])/width[k]));
        auto &bin=bins[i];const Face& f=faces[face];
        bin.b.add(f.origin);bin.b.add(f.origin+f.ab);bin.b.add(f.origin+f.ac);bin.count++;
      }
      int mid=a;double minimum=inf,clip=0;
      for(int cut=1;cut<pieces;cut++){
        Box l,r;int count=0;
        for(int t=0;t<pieces;t++)if(bins[t].count){
          Box &dst=t<cut?l:r;dst.add(bins[t].b.lo);dst.add(bins[t].b.hi);
          if(t<cut)count+=bins[t].count;
        }
        if(count&&count<b-a){
          double cost=surface(l)*count+surface(r)*(b-a-count);
          if(cost<minimum){minimum=cost;clip=box.lo[k]+width[k]*cut/pieces;}
        }
      }
      if(minimum<inf)mid=int(partition(indices.begin()+a,indices.begin()+b,
        [&](int i){return center[i][k]<clip;})-indices.begin());
      if(mid==a||mid==b)mid=(a+b)/2;
      int left=build(a,mid,center,depth+1),right=build(mid,b,center,depth+1);
      Node &n=tree[id];n.axis=k;n.left=left;n.right=right;
      n.bounds=tree[left].bounds;
      n.bounds.add(tree[right].bounds.lo);n.bounds.add(tree[right].bounds.hi);
    }
    return id;
  }
  Intersect cast(Ray r,double nearT=1e-9,double farT=inf,bool shadow=false)const{
    Intersect hit{-1,farT,0,0};
    int stack[96]={0},top=1;V inv=one/r.d;
    while(top){
      const auto&n=tree[stack[--top]];
      if(!n.bounds.possible(r.o,inv,nearT,hit.t))continue;
      if(n.left){
        bool reverse=r.d[n.axis]<0;
        stack[top++]=reverse?n.left:n.right;
        stack[top++]=reverse?n.right:n.left;
        continue;
      }
      for(int k=n.begin;k<n.end;k++){
        const auto &f=faces[indices[k]];
        // Intersect the oriented plane and solve the two barycentric coordinates.
        V q=r.o-f.origin,unitArea=cross(f.ab,f.ac);
        double d=dot(unitArea,r.d);
        if(d==0)continue;
        double t=-dot(unitArea,q)/d;
        if(t<nearT||t>=hit.t)continue;
        V vectorArea=cross(q,r.d);
        double u=-dot(vectorArea,f.ac)/d,v=dot(vectorArea,f.ab)/d;
        if(u<0||v<0||u+v>1)continue;
        const auto &o=objects[f.owner];
        if((shadow&&!o.shadows)||(o.kind==Window&&d>=0)||!opaque(o,f,u,v))continue;
        hit={indices[k],t,u,v};if(shadow)return hit;
      }
    }
    return hit;
  }
  V attribute(const vector<V>&v,const Face &f,double u,double b)const{
    auto idx=meshes[objects[f.owner].mesh].idx[f.idx];
    return v[idx[0]]*(1-u-b)+v[idx[1]]*u+v[idx[2]]*b;
  }
  bool opaque(const Object&,const Face&,double,double)const;
};
