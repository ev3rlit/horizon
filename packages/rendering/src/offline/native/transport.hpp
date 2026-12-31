#pragma once
#include "generated.hpp"

namespace offline {
struct BSDF {
  const Material &m;
  Vec n, v;
  bool diffuse;
  double glossy() const { return diffuse ? 0 : (1 + m.metal) * .5; }
  double alpha2() const { return pow4(std::max(.045, m.rough)); }
  Vec evaluate(Vec l, double &pdf) const {
    const double nl = dot(n, l), nv = dot(n, v);
    pdf = 0;
    if (nl <= 0 || nv <= 0)
      return {};
    const double cosine = nl / pi;
    if (diffuse) {
      pdf = cosine;
      return m.base * cosine;
    }
    const Vec h = (l + v).unit();
    const double nh = std::min(1., dot(n, h)), vh = std::min(1., dot(v, h));
    if (nh <= 0 || vh <= 0)
      return {};
    const double k = alpha2(), D = k / (pi * sq(1 + (k - 1) * nh * nh));
    const double V = .5 / (nl * std::sqrt(k + (1 - k) * nv * nv) +
                           nv * std::sqrt(k + (1 - k) * nl * nl));
    const double f = pow4(1 - vh) * (1 - vh);
    Vec f0 = white * (.04 * (1 - m.metal)) + m.base * m.metal;
    Vec F = mix(f0, white, f);
    pdf = (1 - glossy()) * cosine + glossy() * D * nh / (4 * vh);
    return m.base * (cosine * (1 - m.metal)) * (white - F) + F * (nl * D * V);
  }
  Vec draw(bool isGlossy, double a, double b) const {
    if (isGlossy) {
      Vec h = around(n, std::sqrt((1 - a) / (1 - a + alpha2() * a)), b);
      double vh = dot(v, h);
      return vh > 0 ? h * (2 * vh) - v : -n;
    }
    double x = 2 * a - 1, y = 2 * b - 1;
    if (x == 0 && y == 0)
      return n;
    bool horizontal = std::abs(x) > std::abs(y);
    double r = horizontal ? x : y, t = horizontal ? y / x : 2 - x / y;
    return around(n, std::sqrt(std::max(0., 1 - r * r)),
                  t / 8 + (r < 0 ? .5 : 0));
  }
};
inline double mis(double p, double q) {
  return p <= 0 ? 0 : 1 / (1 + sq(q / p));
}
struct Disk {
  Vec axis, color;
  double cosine, pdf;
};
struct Sample {
  Vec light, direction;
  double dist = infinity, pdf = 0;
  bool delta = false;
};
struct Counts {
  uint64_t rays = 0, visibility = 0, paths = 0;
};
struct Layers {
  Vec emission, direct, indirect;
};
struct Center {
  Index row;
  double t;
  Vec normal;
};
struct Plan {
  const World &world;
  Camera camera;
  const double *inputs;
  Vec horizon, zenith;
  std::vector<Disk> suns;
  Vec span{}, mass{};
  Vec environment(Vec d) const {
    double s = std::max(0., d.y);
    return horizon * (1 - s) + zenith * s;
  }
  Vec miss(Vec d, double prev) const {
    Vec a = span.x > 0
                ? environment(d) * (prev ? mis(prev, mass.x / (4 * pi)) : 1.)
                : Vec{};
    for (const auto &s : suns)
      if (s.pdf > 0 && dot(d, s.axis) >= s.cosine)
        a = a + s.color * (prev ? mis(prev, s.pdf * mass.y) : 1.);
    return a;
  }
  bool trace(const Ray &ray, Hit &hit, bool primary, bool shadow,
             Counts &counts) const {
    ++counts.rays;
    if (shadow)
      ++counts.visibility;
    return world.closest(ray, hit, shadow, [&](const Hit &h) {
      At at = world.attributes(h);
      return shade(at, camera.footprint(ray, at.geometric, h.t, primary),
                   inputs)
                 .alpha >= at.object.cutoff;
    });
  }
  Center center(Index x, Index y, Counts &counts) const {
    Ray r = camera.ray(x, y, 0, true);
    Hit h;
    if (!trace(r, h, true, false, counts))
      return {~Index(0), 0, {}};
    auto at = world.attributes(h);
    Vec g = at.geometric, n = at.normal;
    if (dot(r.direction, g) >= 0) {
      n = -n;
      g = -g;
    }
    if (dot(n, r.direction) >= 0)
      n = g;
    return {h.row, h.t, n};
  }
  Sample sample(Vec p, Index key, double width, double spread) const {
    const double total = span.x + span.y + span.z;
    if (total == 0)
      return {};
    const double u = unit(key, 4) * total, a = unit(key, 6), b = unit(key, 7);
    if (u < span.x) {
      Vec d = around({0, 1, 0}, 2 * a - 1, b);
      return {environment(d), d, infinity, mass.x / (4 * pi)};
    }
    if (u < span.x + span.y) {
      const auto &s = suns[Index((u - span.x) * suns.size() / span.y)];
      if (!s.pdf)
        return {s.color, s.axis, infinity, mass.y, true};
      return {s.color, around(s.axis, 1 - (1 - s.cosine) * a, b), infinity,
              s.pdf * mass.y};
    }
    Index row = world.emitters[Index((u - span.x - span.y) *
                                     world.emitters.size() / span.z)];
    const auto &o = world.objects[row];
    double target = unit(key, 5) * o.area;
    auto it = std::upper_bound(o.cdf.begin(), o.cdf.end(), target);
    Index face = std::min(Index(o.cdf.size() - 1), Index(it - o.cdf.begin()));
    double r = std::sqrt(a);
    At at = world.attributes({row, face, r * (1 - b), r * b, 0});
    Vec diff = at.position - p;
    double r2 = diff.norm2();
    if (r2 <= 0)
      return {};
    double d = std::sqrt(r2);
    Vec l = diff / d;
    double c = -dot(l, at.geometric);
    if (c == 0 || (!o.both && c < 0))
      return {};
    auto m =
        shade(at, (width + d * spread) / std::max(.0001, std::abs(c)), inputs);
    if (m.emission.max() <= 0 || (o.masked && m.alpha < o.cutoff))
      return {};
    return {m.emission, l, d, r2 / (o.area * std::abs(c)) * mass.z};
  }
  Layers path(Index x, Index y, Index index, Counts &counts) const {
    counts.paths++;
    const Index address = camera.path(x, y, index);
    Ray ray = camera.ray(x, y, keyAt(address, 0), false);
    Layers out{};
    Vec beta = white;
    double prev = 0;
    for (Index depth = 0; depth <= camera.bounces; depth++) {
      Vec &layer = depth == 0   ? out.emission
                   : depth == 1 ? out.direct
                                : out.indirect;
      Hit hit;
      if (!trace(ray, hit, depth == 0, false, counts)) {
        layer = layer + beta * miss(ray.direction, prev);
        break;
      }
      At at = world.attributes(hit);
      const double width =
          camera.footprint(ray, at.geometric, hit.t, depth == 0);
      Material m = shade(at, width, inputs);
      if (m.emission.max() > 0) {
        double weight = 1;
        if (prev > 0 && at.object.area > 0) {
          double density =
              mass.z * hit.t * hit.t /
              (at.object.area * std::abs(dot(ray.direction, at.geometric)));
          weight = mis(prev, density);
        }
        layer = layer + beta * (m.emission * weight);
      }
      if (depth == camera.bounces || (camera.diffuse && m.base.max() == 0))
        break;
      Vec g = at.geometric, n = at.normal;
      if (dot(g, ray.direction) >= 0) {
        g = -g;
        n = -n;
      }
      if (dot(n, ray.direction) >= 0)
        n = g;
      BSDF scatter{m, n, -ray.direction, camera.diffuse};
      Index key = keyAt(address, depth);
      bool glossy = unit(key, 8) < scatter.glossy();
      double spread = std::max(
          ray.spread, glossy ? 2 * std::tan(sq(m.rough) * pi * .25) : 2.);
      double bias = at.position.tolerance();
      auto source = sample(at.position, key, width, spread);
      if (source.pdf > 0 && dot(source.direction, g) > 0) {
        double pdf = 0;
        Vec bsdf = scatter.evaluate(source.direction, pdf);
        double bound = std::isfinite(source.dist)
                           ? source.dist - std::max(bias, source.dist * eps)
                           : infinity;
        Hit obstacle;
        if (pdf > 0 && bound > bias &&
            !trace({at.position, source.direction, bias, bound, width, spread},
                   obstacle, false, true, counts)) {
          double w = source.delta ? 1 : mis(source.pdf, pdf);
          Vec &dest = depth == 0 ? out.direct : out.indirect;
          dest = dest + (source.light * bsdf * beta) * (w / source.pdf);
        }
      }
      Vec d = scatter.draw(glossy, unit(key, 9), unit(key, 10));
      if (dot(d, g) <= 0)
        break;
      Vec brdf = scatter.evaluate(d, prev);
      if (prev <= 0)
        break;
      beta = beta * (brdf / prev);
      if (beta.max() <= 0)
        break;
      if (depth >= 3) {
        double survive = std::clamp(beta.max(), .05, .95);
        if (unit(key, 12) >= survive)
          break;
        beta = beta / survive;
      }
      ray = {at.position + g * bias, d, bias, infinity, width, spread};
    }
    return out;
  }
};
} // namespace offline
