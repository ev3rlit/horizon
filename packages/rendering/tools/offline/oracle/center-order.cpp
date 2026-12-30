// Secondary check of coincident hits. The original (unordered) distances
// are not changed. Enumerate all containing triangles at the ray endpoint.
#include "coats.hpp"
#include <thread>
#include <atomic>
int main(int argc,char**argv){
  if(argc!=4)return 1;
  Geometry g(argv[1]);Input file(argv[2]);
  auto samples=file.list<array<double,2>>(g.w*g.h);
  atomic<int> rows{0},changed{0},ties{0};
  vector<thread> workers;
  for(int worker=0;worker<8;worker++)workers.emplace_back([&]{
    while(true){
      int y=rows.fetch_add(1);if(y>=g.h)break;
      for(int x=0;x<g.w;x++){
        auto &s=samples[y*g.w+x];if(s[0]<0)continue;
        double step=2*tan(g.fov/2)/g.h;
        V dir=g.camera(V{(x+.5-.5*g.w)*step,(.5*g.h-y-.5)*step,-1}.unit());
        V point=g.eye+dir*s[1];
        int owner=int(s[0]),first=owner;
        double tolerance=128*numeric_limits<double>::epsilon()*max(1.,s[1]);
        int pending[96]={},count=1;
        bool tie=false;
        while(count){
          const auto &item=g.tree[pending[--count]];bool valid=true;
          for(int k=0;k<3;k++)if(point[k]<item.bounds.lo[k]-tolerance||point[k]>item.bounds.hi[k]+tolerance)valid=false;
          if(!valid)continue;
          if(item.left){pending[count++]=item.left;pending[count++]=item.right;continue;}
          for(int j=item.begin;j<item.end;j++){
            const auto &face=g.faces[g.indices[j]];
            if(face.owner==owner)continue;
            const auto &o=g.objects[face.owner];
            V n=cross(face.ab,face.ac);
            double projection=dot(n,dir);
            if(projection==0||(o.kind==Window&&projection>=0))continue;
            V offset=point-face.origin;
            if(abs(dot(n,offset)/projection)>tolerance)continue;
            double u=dot(cross(offset,face.ac),n)/n.length2();
            double v=dot(cross(face.ab,offset),n)/n.length2();
            if(u<0||v<0||u+v>1||!g.opaque(o,face,u,v))continue;
            tie=true;first=min(first,face.owner);
          }
        }
        if(tie)++ties;
        if(first!=owner){s[0]=first;++changed;}
      }
    }
  });
  for(auto&t:workers)t.join();
  cout<<argv[1]<<" coincident "<<ties<<" first-owner changes "<<changed<<endl;
  ofstream out(argv[3],ios::binary);
  out.write(reinterpret_cast<const char*>(samples.data()),samples.size()*sizeof(samples[0]));
  return out?0:2;
}
