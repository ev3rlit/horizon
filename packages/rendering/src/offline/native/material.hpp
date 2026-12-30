// Scalar jets carry the material graph's first derivatives, including its
// fixed surface footprint. Values here are linear and unlit.
#pragma once
#include "bvh.hpp"

namespace offline {
struct Field {
  double v = 0;
  Vec g{};
};
inline Field operator+(Field a, Field b) { return {a.v + b.v, a.g + b.g}; }
inline Field operator-(Field a, Field b) { return {a.v - b.v, a.g - b.g}; }
inline Field operator*(Field a, Field b) {
  return {a.v * b.v, a.g * b.v + b.g * a.v};
}
inline Field inverse(Field a) { return {1 - a.v, -a.g}; }
inline Field absolute(Field a) { return {std::abs(a.v), a.v < 0 ? -a.g : a.g}; }
inline Field cycle(Field a) {
  return {std::sin(2 * pi * a.v), a.g * (2 * pi * std::cos(2 * pi * a.v))};
}
inline Field limit(Field a, double l, double h) {
  return {std::clamp(a.v, l, h), a.v > l && a.v < h ? a.g : Vec{}};
}
inline Field filter(Field a, double l, double h, double width) {
  double d = std::copysign(1., h - l) /
             std::max(std::abs(h - l), a.g.length() * width + 1e-6);
  double t = saturate((a.v - .5 * (l + h)) * d + .5);
  return {ease(t), a.g * (6 * t * (1 - t) * d)};
}
struct Point {
  Vec p;
  Vec scale;
  Field coordinate(Index i) const {
    Vec g{};
    g[i] = scale[i];
    return {p[i], g};
  }
};
inline Point uvPoint(const At &hit) {
  double r = hit.uvRate();
  return {hit.uv(), {r, r, 0}};
}
// pcg3d integer gradient lattice used by spatial.noise.
inline Vec lattice(Vec cell, Index seed) {
  Index x = Index(int64_t(cell.x)) + seed * 0x9e3779b9u;
  Index y = Index(int64_t(cell.y)) + seed * 0x7f4a7c15u;
  Index z = Index(int64_t(cell.z)) + seed * 0x94d049bbu;
  x = x * 1664525u + 1013904223u;
  y = y * 1664525u + 1013904223u;
  z = z * 1664525u + 1013904223u;
  x += y * z;
  y += z * x;
  z += x * y;
  x ^= x >> 16;
  y ^= y >> 16;
  z ^= z >> 16;
  x += y * z;
  y += z * x;
  z += x * y;
  return Vec{double(x >> 8), double(y >> 8), double(z >> 8)} * 0x1p-23 - white;
}
inline Field simplex(Vec p, Index seed) {
  double s = (p.x + p.y + p.z) / 3;
  Vec b{std::floor(p.x + s), std::floor(p.y + s), std::floor(p.z + s)};
  Vec x = p - b + white * ((b.x + b.y + b.z) / 6);
  Vec g{double(x.x >= x.y), double(x.y >= x.z), double(x.z >= x.x)};
  Vec h = white - Vec{g.z, g.x, g.y};
  Vec corners[] = {{}, g * h, g + h - g * h, white};
  Field r{};
  for (int i = 0; i < 4; ++i) {
    Vec d = corners[i], a = x - d + white * (i / 6.);
    double t = .5 - dot(a, a);
    if (t <= 0)
      continue;
    Vec dir = lattice(b + d, seed);
    double v = dot(dir, a);
    r.v += pow4(t) * v;
    r.g = r.g + (dir * pow4(t) - a * (8 * t * t * t * v));
  }
  return {r.v * 92.15, r.g * 92.15};
}
inline Field fbm(Point p, double spacing, int layers, double gain, double ratio,
                 Index seed, double width) {
  Field a{};
  double weight = 1, total = 0;
  for (int i = 0; i < layers; i++, weight *= gain, spacing /= ratio) {
    double shown = 1 - ease(saturate((width / spacing - .3) / .6));
    if (shown > 0) {
      double k =
          std::max(1., std::round(1024 / (spacing * 3 * 1.7))) * 3 / 1024;
      Field v = simplex(p.p * k, seed + 101 * i);
      a.v += weight * (shown * v.v);
      a.g = a.g + (v.g * k) * (weight * shown);
    }
    total += weight * weight;
  }
  double f = 1 / std::sqrt(total);
  return {a.v * f, a.g * (f)*p.scale};
}
struct Material {
  Vec base{};
  double rough = 1, metal = 0;
  Vec emission{};
  double alpha = 1;
  Material emit(Vec e) const {
    auto m = *this;
    m.emission = e;
    return m;
  }
  Material cut(Field a) const {
    auto m = *this;
    m.alpha = a.v;
    return m;
  }
  Material polish(Field a) const {
    auto m = *this;
    m.rough = saturate(a.v);
    return m;
  }
  Material metallic(Field a) const {
    auto m = *this;
    m.metal = saturate(a.v);
    return m;
  }
  Material paint(Vec v) const {
    auto m = *this;
    m.base = v;
    return m;
  }
};
inline Material makeSurface(Vec rgb, Field r, Field m) {
  return {rgb, saturate(r.v), saturate(m.v)};
}
// Only zero-relief layers reach this lowering. Displacement has already
// been evaluated on the immutable cut. Nonzero relief is rejected by the
// linker.
inline Material cover(Material a, Material b, Field mask, double soft,
                      double width) {
  if (mask.v <= 0)
    return a;
  double w = std::max(soft, (mask.g * (1 + soft)).length() * width);
  double t = ease(saturate(mask.v * (1 + w) / w));
  return {mix(a.base, b.base, t),
          std::sqrt(std::sqrt(mix(pow4(a.rough), pow4(b.rough), t))),
          mix(a.metal, b.metal, t), mix(a.emission, b.emission, t),
          mix(a.alpha, b.alpha, t)};
}
} // namespace offline
