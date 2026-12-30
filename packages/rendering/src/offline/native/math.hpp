// Private binary64 lowering of the scene math and counter@1 operations.
// The dispatch order of work items never enters a sample address.
#pragma once
#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdint>
#include <limits>
#include <numeric>
#include <stdexcept>
#include <utility>
#include <vector>

namespace offline {
using Index = uint32_t;
constexpr double infinity = std::numeric_limits<double>::infinity();
constexpr double pi = 3.1415926535897932384626433832795;
constexpr double eps = 128 * std::numeric_limits<double>::epsilon();
inline double saturate(double v) { return std::clamp(v, 0., 1.); }
inline double ease(double t) { return t * t * (3 - 2 * t); }
inline double fract(double a) { return a - std::floor(a); }
inline double smooth(double a, double lo, double hi) {
  return ease(saturate((a - lo) / (hi - lo)));
}
inline double sq(double v) { return v * v; }
inline double pow4(double v) { return sq(sq(v)); }
inline double mix(double a, double b, double t) { return a + t * (b - a); }
inline void require(bool ok, const char *what) {
  if (!ok)
    throw std::runtime_error(what);
}
struct Vec {
  double x = 0, y = 0, z = 0;
  constexpr double operator[](Index i) const {
    return i == 0 ? x : i == 1 ? y : z;
  }
  double &operator[](Index i) { return i == 0 ? x : i == 1 ? y : z; }
  Vec operator-() const { return {-x, -y, -z}; }
  Vec operator+(Vec b) const { return {x + b.x, y + b.y, z + b.z}; }
  Vec operator-(Vec b) const { return {x - b.x, y - b.y, z - b.z}; }
  Vec operator*(double v) const { return {x * v, y * v, z * v}; }
  Vec operator*(Vec b) const { return {x * b.x, y * b.y, z * b.z}; }
  Vec operator/(double v) const { return *this * (1 / v); }
  Vec reciprocal() const { return {1 / x, 1 / y, 1 / z}; }
  double max() const { return std::max(x, std::max(y, z)); }
  double norm2() const { return x * x + y * y + z * z; }
  double length() const { return std::sqrt(norm2()); }
  Vec unit(Vec fallback = {0, 1, 0}) const {
    double s = norm2();
    return s > 0 ? *this / std::sqrt(s) : fallback;
  }
  double tolerance() const {
    return eps * std::max({1., std::abs(x), std::abs(y), std::abs(z)});
  }
};
constexpr Vec white{1, 1, 1};
inline double dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec cross(Vec a, Vec b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline Vec mix(Vec a, Vec b, double t) { return a + (b - a) * t; }
struct Rotation {
  Vec v;
  double w;
  Vec apply(Vec d) const {
    Vec t = cross(v, d);
    return d + (t * w + cross(v, t)) * 2;
  }
  Vec invert(Vec d) const {
    Vec t = cross(v, d);
    return d + (cross(v, t) - t * w) * 2;
  }
};
inline Index hash(Index a) {
  a = (a ^ (a >> 16)) * 0x85ebca6bu;
  a = (a ^ (a >> 13)) * 0xc2b2ae35u;
  return a ^ (a >> 16);
}
inline Index keyAt(Index path, Index depth, Index sheet = 0) {
  return hash(hash(path ^ depth) ^ sheet);
}
inline double unit(Index key, Index dim) {
  return (hash(key + dim * 0x9e3779b9u) + .5) * 0x1p-32;
}
inline Vec around(Vec n, double c, double phase) {
  Vec x = cross(std::abs(n.y) < .9 ? Vec{0, 1, 0} : Vec{1, 0, 0}, n).unit(),
      y = cross(n, x);
  double s = std::sqrt(std::max(0., 1 - c * c)), angle = phase * (2 * pi);
  return n * c + (x * (s * std::cos(angle)) + y * (s * std::sin(angle)));
}
struct Ray {
  Vec origin, direction;
  double nearT, farT, width, spread;
};
struct Camera {
  Index width, height, sequence, bounces;
  bool diffuse, ortho;
  Vec eye, forward, right, up, dx, dy;
  double step, nearZ, farZ, focus, radius;
  Index path(Index x, Index y, Index i) const {
    return hash(hash(hash(sequence ^ x) ^ y) ^ i);
  }
  Ray ray(Index x, Index y, Index key, bool central) const {
    double px = x + (central ? .5 : unit(key, 0)) - .5 * width,
           py = y + (central ? .5 : unit(key, 1)) - .5 * height;
    Vec offset = dx * px + dy * py;
    if (ortho)
      return {eye + offset, forward, nearZ, farZ, step, 0};
    Vec origin = eye, aim = forward + offset;
    if (radius > 0 && !central) {
      double theta = 2 * pi * unit(key, 2),
             r = radius * std::sqrt(unit(key, 3));
      Vec pupil = right * (r * std::cos(theta)) + up * (r * std::sin(theta));
      origin = eye + pupil;
      aim = aim * focus - pupil;
    }
    Vec direction = aim.unit();
    return {origin,   direction, nearZ / dot(direction, forward),
            infinity, 0,         step};
  }
  double footprint(const Ray &ray, Vec ng, double t, bool primary) const {
    double cosine = dot(ray.direction, ng);
    if (!primary)
      return (ray.width + t * ray.spread) / std::max(.0001, std::abs(cosine));
    double plane = ortho ? 0 : focus / dot(ray.direction, forward);
    auto distance = [&](Vec d) {
      d = d * focus;
      double a = dot(d, ng), b = cosine + (plane ? a / plane : 0);
      return (plane ? t / plane : 1) *
             (d * cosine - ray.direction * a).length() /
             std::max(.0001, std::abs(b));
    };
    return std::max(distance(dx), distance(dy));
  }
};
} // namespace offline
