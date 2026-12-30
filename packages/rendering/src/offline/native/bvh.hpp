#pragma once
#include "math.hpp"

namespace offline {
struct Bounds {
  Vec lo{infinity, infinity, infinity}, hi{-infinity, -infinity, -infinity};
  void add(Vec p) {
    for (Index i = 0; i < 3; i++) {
      lo[i] = std::min(lo[i], p[i]);
      hi[i] = std::max(hi[i], p[i]);
    }
  }
  void include(const Bounds &b) {
    if (b.lo.x <= b.hi.x) {
      add(b.lo);
      add(b.hi);
    }
  }
  Vec middle() const { return (lo + hi) * .5; }
  double cost() const {
    Vec w = hi - lo;
    return w.x < 0 ? 0 : w.x * w.y + w.x * w.z + w.y * w.z;
  }
  double distance2(Vec p) const {
    Vec q;
    for (Index k = 0; k < 3; k++)
      q[k] = std::max({lo[k] - p[k], p[k] - hi[k], 0.});
    return q.norm2();
  }
  void pad() {
    double v = std::max(lo.tolerance(), hi.tolerance());
    lo = lo - white * v;
    hi = hi + white * v;
  }
};
struct Slabs {
  Vec o, inv;
  Index a, b, c;
  double minimum;
  bool parallel;
  Slabs(Vec origin, Vec dir, double t)
      : o(origin), inv(dir.reciprocal()), a(dir.x < 0), b(dir.y < 0),
        c(dir.z < 0), minimum(t),
        parallel(!std::isfinite(inv.x) || !std::isfinite(inv.y) ||
                 !std::isfinite(inv.z)) {}
  double entry(const Bounds &box, double t) const {
    if (parallel) {
      double s = minimum;
      for (Index k = 0; k < 3; k++) {
        if (!std::isfinite(inv[k])) {
          if (o[k] < box.lo[k] || o[k] > box.hi[k])
            return infinity;
        } else {
          double x = (box.lo[k] - o[k]) * inv[k],
                 y = (box.hi[k] - o[k]) * inv[k];
          s = std::max(s, std::min(x, y));
          t = std::min(t, std::max(x, y));
        }
      }
      return s <= t ? s : infinity;
    }
    Vec l = (box.lo - o) * inv, h = (box.hi - o) * inv;
    double from = std::max(std::max(a ? h.x : l.x, b ? h.y : l.y),
                           std::max(c ? h.z : l.z, minimum));
    double to = std::min(std::min(a ? l.x : h.x, b ? l.y : h.y),
                         std::min(c ? l.z : h.z, t));
    return from <= to ? from : infinity;
  }
};

// One binned surface-area tree for each unique mesh, one for the placements.
// Children occupy successive records, leaves address the original indices.
struct BVH {
  struct Node {
    Bounds box;
    Index first = 0, count = 0;
  };
  std::vector<Index> keys;
  std::vector<Node> nodes;
  size_t bytes() const {
    return nodes.capacity() * sizeof(Node) + keys.capacity() * sizeof(Index);
  }
  void build(const std::vector<Bounds> &boxes, Index leaf = 4) {
    if (boxes.empty())
      return;
    keys.resize(boxes.size());
    std::iota(keys.begin(), keys.end(), 0);
    nodes.reserve(2 * boxes.size() / leaf + 1);
    nodes.emplace_back();
    split(boxes, leaf, 0, 0, keys.size(), 0);
  }
  void split(const std::vector<Bounds> &boxes, Index leaf, Index slot, Index a,
             Index b, Index depth) {
    Bounds bounds, centers;
    for (Index j = a; j < b; j++) {
      const Bounds &box = boxes[keys[j]];
      bounds.include(box);
      centers.add(box.middle());
    }
    bounds.pad();
    nodes[slot] = {bounds, a, b - a};
    if (b - a <= leaf || depth >= 60)
      return;
    constexpr Index binCount = 12;
    double best = infinity, cut = 0;
    int axis = -1;
    struct Bucket {
      Bounds box;
      Index count = 0;
    };
    for (int d = 0; d < 3; d++) {
      double span = centers.hi[d] - centers.lo[d];
      if (!(span > 0))
        continue;
      Bucket bins[binCount];
      double stride = binCount / span;
      for (Index j = a; j < b; j++) {
        auto &box = boxes[keys[j]];
        double t = (box.middle()[d] - centers.lo[d]) * stride;
        Index n = Index(std::clamp(t, 0., double(binCount - 1)));
        bins[n].box.include(box);
        bins[n].count++;
      }
      Bucket left, right;
      double costs[binCount];
      for (Index k = 0; k + 1 < binCount; k++) {
        left.box.include(bins[k].box);
        left.count += bins[k].count;
        costs[k] = left.box.cost() * left.count;
      }
      for (Index k = binCount - 1; k > 0; k--) {
        right.box.include(bins[k].box);
        right.count += bins[k].count;
        double cost = costs[k - 1] + right.box.cost() * right.count;
        if (cost < best) {
          best = cost;
          axis = d;
          cut = centers.lo[d] + span * k / binCount;
        }
      }
    }
    Index mid = a;
    if (axis >= 0) {
      mid = Index(std::partition(
                      keys.begin() + a, keys.begin() + b,
                      [&](Index i) { return boxes[i].middle()[axis] < cut; }) -
                  keys.begin());
    }
    if (mid == a || mid == b)
      mid = a + (b - a) / 2;
    Index child = nodes.size();
    nodes[slot].first = child;
    nodes[slot].count = 0;
    nodes.resize(child + 2);
    split(boxes, leaf, child, a, mid, depth + 1);
    split(boxes, leaf, child + 1, mid, b, depth + 1);
  }
  template <class Intersect>
  bool visit(const Slabs &ray, double &until, Intersect &&hit) const {
    if (nodes.empty() || ray.entry(nodes[0].box, until) >= until)
      return false;
    struct Task {
      Index node;
      double at;
    };
    Task deferred[64];
    Index count = 0, slot = 0;
    for (;;) {
      const Node &n = nodes[slot];
      Index a = n.first, b = a + 1;
      if (n.count) {
        for (Index j = a; j < a + n.count; ++j)
          if (hit(keys[j]))
            return true;
      } else {
        double left = ray.entry(nodes[a].box, until),
               right = ray.entry(nodes[b].box, until);
        if (left > right) {
          std::swap(left, right);
          std::swap(a, b);
        }
        if (left < until) {
          if (right < until)
            deferred[count++] = {b, right};
          slot = a;
          continue;
        }
      }
      while (count && deferred[count - 1].at >= until)
        --count;
      if (!count)
        return false;
      slot = deferred[--count].node;
    }
  }
};
struct Border {
  Vec a, d;
  double length2;
};
struct Triangle {
  Index a, b, c;
};
struct Mesh {
  std::vector<Vec> points, normals, uv, rest;
  std::vector<Border> edges;
  std::vector<Triangle> triangles;
  BVH tree, edgeTree;
  size_t bytes() const {
    return (points.capacity() + normals.capacity() + uv.capacity() +
            rest.capacity()) *
               sizeof(Vec) +
           edges.capacity() * sizeof(Border) +
           triangles.capacity() * sizeof(Triangle);
  }
  void build() {
    std::vector<Bounds> boxes(triangles.size());
    for (Index i = 0; i < triangles.size(); i++) {
      auto [a, b, c] = triangles[i];
      boxes[i].add(points[a]);
      boxes[i].add(points[b]);
      boxes[i].add(points[c]);
    }
    tree.build(boxes);
    if (edges.size() <= 16)
      return;
    boxes.assign(edges.size(), Bounds{});
    for (Index i = 0; i < edges.size(); i++) {
      boxes[i].add(edges[i].a);
      boxes[i].add(edges[i].a + edges[i].d);
    }
    edgeTree.build(boxes);
  }
  double edgeDistance(Vec p) const {
    double best = infinity;
    auto test = [&](const Border &e) {
      Vec d = p - e.a;
      best =
          std::min(best, (d - e.d * saturate(dot(d, e.d) / e.length2)).norm2());
    };
    if (edgeTree.nodes.empty()) {
      for (auto &e : edges)
        test(e);
    } else {
      Index stack[64] = {}, count = 1;
      while (count) {
        const auto &n = edgeTree.nodes[stack[--count]];
        if (n.box.distance2(p) >= best)
          continue;
        if (n.count) {
          for (Index j = 0; j < n.count; j++)
            test(edges[edgeTree.keys[n.first + j]]);
        } else {
          Index a = n.first, b = a + 1;
          if (edgeTree.nodes[a].box.distance2(p) <
              edgeTree.nodes[b].box.distance2(p))
            std::swap(a, b);
          stack[count++] = a;
          stack[count++] = b;
        }
      }
    }
    return std::sqrt(best);
  }
};
struct Placement {
  Index mesh, material, rank;
  Vec position, scale, inverse;
  Rotation rotation;
  bool shadows, both, emitter, masked;
  double cutoff, texel;
  std::vector<double> cdf;
  double area = 0, prob = 0;
  Vec point(Vec q) const { return position + rotation.apply(q * scale); }
  Vec normal(Vec n) const { return rotation.apply(n * inverse).unit(); }
};
struct Hit {
  Index row = 0, face = 0;
  double u = 0, v = 0, t = infinity;
};
struct At {
  const Mesh &mesh;
  const Placement &object;
  Triangle tri;
  double u, v;
  Vec position, normal, geometric;
  Vec interpolate(const std::vector<Vec> &a) const {
    return a[tri.a] * (1 - u - v) + a[tri.b] * u + a[tri.c] * v;
  }
  Vec original() const {
    return interpolate(mesh.rest.empty() ? mesh.points : mesh.rest);
  }
  double edge() const { return mesh.edgeDistance(original()); }
  Vec uv() const { return mesh.uv.empty() ? Vec{} : interpolate(mesh.uv); }
  double uvRate() const {
    if (mesh.uv.empty())
      return 0;
    auto [a, b, c] = tri;
    Vec x = (mesh.points[b] - mesh.points[a]) * object.scale,
        y = (mesh.points[c] - mesh.points[a]) * object.scale;
    Vec l = mesh.uv[b] - mesh.uv[a], r = mesh.uv[c] - mesh.uv[a];
    double det = cross(x, y).norm2();
    return det ? std::sqrt(std::max(0., (l.norm2() * y.norm2() +
                                         r.norm2() * x.norm2() -
                                         2 * dot(l, r) * dot(x, y)) /
                                            det))
               : 0;
  }
};
struct World {
  std::vector<Mesh> meshes;
  std::vector<Placement> objects;
  BVH root;
  std::vector<Index> emitters;
  size_t vertexBytes = 0, bvhBytes = 0, triangleCount = 0, lightBytes = 0;
  void build() {
    for (auto &m : meshes) {
      m.build();
      vertexBytes += m.bytes();
      bvhBytes += m.tree.bytes() + m.edgeTree.bytes();
    }
    std::vector<Bounds> boxes(objects.size());
    for (Index i = 0; i < objects.size(); ++i) {
      auto &o = objects[i];
      auto &m = meshes[o.mesh];
      triangleCount += m.triangles.size();
      const auto &b = m.tree.nodes[0].box;
      for (Index k = 0; k < 8; k++)
        boxes[i].add(o.point({k & 1 ? b.hi.x : b.lo.x, k & 2 ? b.hi.y : b.lo.y,
                              k & 4 ? b.hi.z : b.lo.z}));
      boxes[i].pad();
      if (o.emitter) {
        o.cdf.reserve(m.triangles.size());
        for (auto [a, b, c] : m.triangles) {
          Vec q = o.point(m.points[a]);
          o.area += cross(o.point(m.points[b]) - q, o.point(m.points[c]) - q)
                        .length() *
                    .5;
          o.cdf.push_back(o.area);
        }
        if (o.area > 0)
          emitters.push_back(i);
        lightBytes += o.cdf.capacity() * sizeof(double);
      }
    }
    std::sort(emitters.begin(), emitters.end(), [&](Index a, Index b) {
      return objects[a].rank < objects[b].rank;
    });
    root.build(boxes, 1);
    bvhBytes += root.bytes();
  }
  At attributes(const Hit &h) const {
    const auto &o = objects[h.row];
    const auto &m = meshes[o.mesh];
    auto tri = m.triangles[h.face];
    At s{m, o, tri, h.u, h.v, {}, {}, {}};
    Vec a = m.points[tri.a];
    s.position = o.point(s.interpolate(m.points));
    s.geometric = o.normal(cross(m.points[tri.b] - a, m.points[tri.c] - a));
    s.normal = o.normal(s.interpolate(m.normals));
    if (dot(s.normal, s.geometric) < 0)
      s.normal = -s.normal;
    return s;
  }
  // Dominant-axis shear, as in the portable executor. Shared edges evaluate
  // the identical pair of products with reversed sign.
  template <class Accept>
  bool closest(const Ray &ray, Hit &out, bool shadow, Accept &&accept) const {
    out.t = ray.farT;
    bool found = false;
    double bound = ray.farT;
    root.visit(
        Slabs(ray.origin, ray.direction, ray.nearT), bound, [&](Index i) {
          const auto &o = objects[i];
          if (shadow && !o.shadows)
            return false;
          const auto &mesh = meshes[o.mesh];
          Vec origin = o.rotation.invert(ray.origin - o.position) * o.inverse;
          Vec dir = o.rotation.invert(ray.direction) * o.inverse;
          double a = std::abs(dir.x), b = std::abs(dir.y), c = std::abs(dir.z);
          Index z = a > b && a > c ? 0
                    : b > c        ? 1
                                   : 2,
                x = (z + 1) % 3, y = (z + 2) % 3;
          double sx = dir[x] / dir[z], sy = dir[y] / dir[z];
          auto test = [&](Index j) {
            auto idx = mesh.triangles[j];
            Vec p = mesh.points[idx.a] - origin,
                q = mesh.points[idx.b] - origin,
                r = mesh.points[idx.c] - origin;
            double px = p[x] - p[z] * sx, py = p[y] - p[z] * sy;
            double qx = q[x] - q[z] * sx, qy = q[y] - q[z] * sy;
            double rx = r[x] - r[z] * sx, ry = r[y] - r[z] * sy;
            double A = qx * ry - qy * rx, B = rx * py - ry * px,
                   C = px * qy - py * qx;
            if ((A < 0 || B < 0 || C < 0) && (A > 0 || B > 0 || C > 0))
              return false;
            double det = A + B + C;
            if (!det || (!o.both && det * dir[z] >= 0))
              return false;
            double t = (A * p[z] + B * q[z] + C * r[z]) / (dir[z] * det);
            if (!(t >= ray.nearT && t < bound))
              return false;
            double pad = eps * std::max(1., std::abs(t));
            if (found && t >= out.t - pad &&
                (out.row < i || (out.row == i && out.face <= j)))
              return false;
            Hit h{i, j, B / det, C / det, t};
            if (o.masked && !accept(h))
              return false;
            out = h;
            found = true;
            bound = std::min(ray.farT, t + pad);
            return shadow;
          };
          return mesh.tree.visit(Slabs(origin, dir, ray.nearT), bound, test);
        });
    return found;
  }
};
} // namespace offline
