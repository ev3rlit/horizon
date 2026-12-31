// Node-API host. JS owns the film and commits completed tiles. The resident
// acceleration structure holds no JS pointers. Typed arrays are borrowed
// synchronously, and worker threads join before the call returns.
#include "transport.hpp"
#include <atomic>
#include <memory>
#include <node_api.h>
#include <string>
#include <thread>

namespace offline {
using JS = napi_value;
using Env = napi_env;
inline void check(napi_status s) {
  require(s == napi_ok, "Invalid native argument");
}
struct Arguments {
  Env env;
  JS values[9];
  size_t count = 9;
  Arguments(Env e, napi_callback_info info) : env(e) {
    check(napi_get_cb_info(e, info, &count, values, nullptr, nullptr));
  }
  JS operator[](Index i) const {
    require(i < count, "Missing native argument");
    return values[i];
  }
  JS item(JS a, Index i) const {
    JS v;
    check(napi_get_element(env, a, i, &v));
    return v;
  }
  Index size(JS v) const {
    Index n;
    check(napi_get_array_length(env, v, &n));
    return n;
  }
  JS numbers(std::initializer_list<double> a) const {
    JS result;
    check(napi_create_array_with_length(env, a.size(), &result));
    Index k = 0;
    for (double n : a) {
      JS v;
      check(napi_create_double(env, n, &v));
      check(napi_set_element(env, result, k++, v));
    }
    return result;
  }
};
template <typename T> struct Span {
  T *data;
  size_t n;
  Span(Env env, JS value, napi_typedarray_type type, size_t size = SIZE_MAX) {
    void *ptr = nullptr;
    napi_typedarray_type actual;
    check(napi_get_typedarray_info(env, value, &actual, &n, &ptr, nullptr,
                                   nullptr));
    require(actual == type && (size == SIZE_MAX || size == n) && (!n || ptr),
            "Unexpected array layout");
    data = static_cast<T *>(ptr);
  }
  T operator[](Index i) const {
    require(i < n, "Array index");
    return data[i];
  }
};
struct Message : Span<double> {
  size_t pos = 0;
  Message(Env env, JS v) : Span(env, v, napi_float64_array) {}
  double take() {
    require(pos < n && std::isfinite(data[pos]), "Invalid numeric parameter");
    return data[pos++];
  }
  Index index() {
    double d = take();
    require(d >= 0 && d <= UINT32_MAX && d == std::floor(d), "Invalid index");
    return Index(d);
  }
  Vec vec() { return {take(), take(), take()}; }
  bool flag() { return index() != 0; }
  void done() const { require(pos == n, "Unexpected data in plan"); }
};
struct Storage {
  std::shared_ptr<World> world;
  int64_t size;
  ~Storage() = default;
};
constexpr napi_type_tag typeTag = {0x4d7efc13c910fa10ULL,
                                   0xe4815abd60d13f24ULL};
Storage &get(const Arguments &args) {
  bool ok = false;
  check(napi_check_object_type_tag(args.env, args[0], &typeTag, &ok));
  require(ok, "Incorrect scene handle");
  void *ptr = nullptr;
  check(napi_unwrap(args.env, args[0], &ptr));
  auto *record = static_cast<Storage *>(ptr);
  require(record && record->world, "Scene is closed");
  return *record;
}
void dispose(Env e, Storage &storage) {
  if (!storage.world)
    return;
  storage.world.reset();
  int64_t total;
  napi_adjust_external_memory(e, -storage.size, &total);
}
void release(Env e, void *ptr, void *) {
  auto storage = static_cast<Storage *>(ptr);
  dispose(e, *storage);
  delete storage;
}
JS prepare(const Arguments &a) {
  Env e = a.env;
  auto world = std::make_shared<World>();
  for (Index i = 0; i < a.size(a[0]); i++) {
    auto row = a.item(a[0], i);
    Mesh m;
    auto points = [&](Index slot, std::vector<Vec> &out, Index channels) {
      Span<float> v(e, a.item(row, slot), napi_float32_array);
      require(v.n % channels == 0, "Bad vertex span");
      out.resize(v.n / channels);
      for (size_t k = 0; k < out.size(); k++)
        for (Index j = 0; j < channels; j++)
          out[k][j] = v.data[channels * k + j];
    };
    points(0, m.points, 3);
    points(1, m.normals, 3);
    points(2, m.uv, 2);
    points(3, m.rest, 3);
    size_t n = m.points.size();
    require(n && m.normals.size() == n && (m.uv.empty() || m.uv.size() == n) &&
                (m.rest.empty() || m.rest.size() == n),
            "Bad vertex count");
    Span<Index> ids(e, a.item(row, 4), napi_uint32_array);
    require(ids.n && ids.n % 3 == 0, "Bad triangle count");
    m.triangles.reserve(ids.n / 3);
    for (size_t k = 0; k < ids.n; k += 3) {
      Index l = ids[k], v = ids[k + 1], r = ids[k + 2];
      require(l < n && v < n && r < n, "Mesh index");
      m.triangles.push_back({l, v, r});
    }
    Message edges(e, a.item(row, 5));
    while (edges.pos < edges.n)
      m.edges.push_back({edges.vec(), edges.vec(), edges.take()});
    world->meshes.push_back(std::move(m));
  }
  Message data(e, a[1]);
  while (data.pos < data.n) {
    Placement o{};
    o.mesh = data.index();
    o.material = data.index();
    o.rank = data.index();
    require(o.mesh < world->meshes.size() && o.material < surfaceCount,
            "Bad placement");
    o.position = data.vec();
    o.rotation = {data.vec(), data.take()};
    o.scale = data.vec();
    require(o.scale.x && o.scale.y && o.scale.z, "Zero scale");
    o.inverse = o.scale.reciprocal();
    o.shadows = data.flag();
    o.both = data.flag();
    o.emitter = data.flag();
    o.masked = data.flag();
    o.cutoff = data.take();
    o.texel = data.take();
    world->objects.push_back(std::move(o));
  }
  world->build();
  JS handle;
  check(napi_create_object(e, &handle));
  check(napi_type_tag_object(e, handle, &typeTag));
  auto storage = std::make_unique<Storage>();
  storage->world = world;
  storage->size =
      int64_t(world->vertexBytes + world->bvhBytes + world->lightBytes);
  int64_t total;
  check(napi_adjust_external_memory(e, storage->size, &total));
  check(napi_wrap(e, handle, storage.get(), release, nullptr, nullptr));
  storage.release();
  return handle;
}
JS inspect(const Arguments &a) {
  auto &w = *get(a).world;
  return a.numbers({double(w.triangleCount), double(w.vertexBytes),
                    double(w.bvhBytes), double(w.lightBytes),
                    double(w.emitters.size())});
}
JS close(const Arguments &a) {
  auto &s = get(a);
  dispose(a.env, s);
  return a.numbers({});
}

Plan plan(const Arguments &a) {
  const auto &w = *get(a).world;
  Message d(a.env, a[1]);
  Plan v{w, {}, nullptr, {}, {}, {}};
  auto &c = v.camera;
  c.width = d.index();
  c.height = d.index();
  c.sequence = d.index();
  c.bounces = d.index();
  require(c.width && c.height && uint64_t(c.width) * c.height <= (1 << 25) &&
              c.bounces <= 64,
          "Invalid camera");
  c.diffuse = d.flag();
  c.ortho = d.flag();
  c.eye = d.vec();
  c.forward = d.vec();
  c.right = d.vec();
  c.up = d.vec();
  c.step = d.take();
  c.nearZ = d.take();
  c.farZ = d.take();
  c.focus = d.take();
  c.radius = d.take();
  c.dx = c.right * c.step;
  c.dy = c.up * (-c.step);
  v.horizon = d.vec();
  v.zenith = d.vec();
  Index suns = d.index();
  for (Index i = 0; i < suns; i++)
    v.suns.push_back({d.vec(), d.vec(), d.take(), d.take()});
  v.span = d.vec();
  v.mass = d.vec();
  require(d.n == d.pos + inputCount, "Unlinked inputs");
  v.inputs = d.data + d.pos;
  require((v.span.y > 0) == !v.suns.empty() &&
              (v.span.z > 0) == !w.emitters.empty(),
          "Invalid light intervals");
  return v;
}
template <class F> Counts parallel(Index threads, size_t tasks, F run) {
  require(threads >= 1 && threads <= 64, "Invalid thread count");
  std::atomic<size_t> j{0};
  std::vector<Counts> local(threads);
  auto worker = [&](Index i) {
    for (;;) {
      size_t task = j.fetch_add(1, std::memory_order_relaxed);
      if (task >= tasks)
        break;
      run(task, local[i]);
    }
  };
  std::vector<std::thread> group;
  group.reserve(threads - 1);
  try {
    for (Index i = 1; i < threads; ++i)
      group.emplace_back(worker, i);
  } catch (...) {
    for (auto &t : group)
      t.join();
    throw;
  }
  worker(0);
  for (auto &t : group)
    t.join();
  Counts sum{};
  for (auto c : local) {
    sum.paths += c.paths;
    sum.rays += c.rays;
    sum.visibility += c.visibility;
  }
  return sum;
}
inline double loss(double a, double b, double s) {
  const double z = s - a;
  return (a - (s - z)) + (b - z);
}
inline void deposit(double &hi, double &lo, double v) {
  double s = hi + v;
  lo += loss(hi, v, s);
  hi = s;
}
struct Film {
  double *high[4], *low, *mean, *m2;
  Index *counts;
  Film(const Arguments &a, JS arrays, size_t n) {
    auto data = [&](int slot, int stride) {
      return Span<double>(a.env, a.item(arrays, slot), napi_float64_array,
                          n * stride)
          .data;
    };
    for (int i = 0; i < 4; i++)
      high[i] = data(i, 3);
    low = data(4, 12);
    mean = data(5, 1);
    m2 = data(6, 1);
    counts = Span<Index>(a.env, a.item(arrays, 7), napi_uint32_array, n).data;
  }
  void sample(const Plan &plan, Index x, Index y, Index start, Index end,
              Counts &total) {
    Index i = y * plan.camera.width + x;
    for (Index n = start; n < end; n++) {
      auto v = plan.path(x, y, n, total);
      double luminance = 0;
      for (Index c = 0; c < 3; c++) {
        Index k = 3 * i + c, j = 12 * i + c;
        double e = v.emission[c], d = v.direct[c], b = v.indirect[c], a = e + d,
               s = a + b;
        deposit(high[0][k], low[j], e);
        deposit(high[1][k], low[j + 3], d);
        deposit(high[2][k], low[j + 6], b);
        deposit(high[3][k], low[j + 9], s);
        low[j + 9] += loss(e, d, a) + loss(a, b, s);
        luminance += s * (c == 0 ? .2126 : c == 1 ? .7152 : .0722);
      }
      double delta = luminance - mean[i];
      mean[i] += delta / (n + 1.);
      m2[i] += delta * (luminance - mean[i]);
    }
    counts[i] = end;
  }
};
JS trace(const Arguments &a) {
  auto view = plan(a);
  const auto &camera = view.camera;
  Span<Index> tasks(a.env, a[2], napi_uint32_array);
  require(tasks.n >= 3, "No tiles");
  Index threads = tasks[0], start = tasks[1], end = tasks[2];
  require(start < end && end - start <= 4, "Invalid batch");
  Film film(a, a[3], camera.width * camera.height);
  const Index grid = (camera.width + 31) / 32;
  for (Index j = 3; j < tasks.n; ++j) {
    require(tasks[j] < grid * ((camera.height + 31) / 32), "Bad tile id");
    for (Index k = 3; k < j; k++)
      require(tasks[k] != tasks[j], "Overlapping tiles");
  }
  auto c = parallel(threads, (tasks.n - 3) * 8, [&](size_t job, Counts &s) {
    Index tile = tasks.data[3 + job / 8];
    Index left = tile % grid * 32, top = tile / grid * 32 + Index(job % 8) * 4;
    for (Index y = top; y < std::min(top + 4, camera.height); y++)
      for (Index x = left; x < std::min(left + 32, camera.width); x++)
        film.sample(view, x, y, start, end, s);
  });
  return a.numbers({double(c.rays), double(c.visibility), double(c.paths)});
}
JS centers(const Arguments &a) {
  auto view = plan(a);
  Index w = view.camera.width, h = view.camera.height;
  Span<Index> options(a.env, a[2], napi_uint32_array, 3);
  Index threads = options[0], start = options[1], end = options[2];
  require(start <= end && end <= h, "Invalid rows");
  Span<double> depth(a.env, a[3], napi_float64_array, w * h),
      ns(a.env, a[4], napi_float64_array, w * h * 3);
  Span<int32_t> ids(a.env, a[5], napi_int32_array, w * h);
  parallel(threads, end - start, [&](Index row, Counts &c) {
    for (Index x = 0; x < w; x++) {
      Index y = row + start, i = y * w + x;
      auto sample = view.center(x, y, c);
      depth.data[i] = sample.t;
      ids.data[i] = int32_t(sample.row);
      for (int j = 0; j < 3; j++)
        ns.data[3 * i + j] = sample.normal[j];
    }
  });
  return a.numbers({});
}
// Selected pixels use the exact same kernel, sample addresses and order as a
// whole frame.
JS read(const Arguments &a) {
  auto view = plan(a);
  Span<Index> pixels(a.env, a[2], napi_uint32_array),
      options(a.env, a[3], napi_uint32_array, 3);
  Index threads = options[0], start = options[1], end = options[2],
        w = view.camera.width;
  require(start < end && end - start <= 65536, "Invalid sample window");
  for (Index i = 0; i < pixels.n; i++)
    require(pixels[i] < w * view.camera.height, "Invalid pixel");
  Span<double> out(a.env, a[4], napi_float64_array,
                   9 * pixels.n * (end - start));
  auto sum = parallel(threads, pixels.n, [&](Index i, Counts &c) {
    Index p = pixels.data[i];
    double *dst = out.data + size_t(i) * (end - start) * 9;
    for (Index n = start; n < end; n++) {
      auto v = view.path(p % w, p / w, n, c);
      for (auto rgb : {v.emission, v.direct, v.indirect})
        for (int k = 0; k < 3; k++)
          *dst++ = rgb[k];
    }
  });
  return a.numbers(
      {double(sum.rays), double(sum.visibility), double(sum.paths)});
}
template <JS (*fn)(const Arguments &)>
JS invoke(Env e, napi_callback_info info) {
  try {
    return fn(Arguments(e, info));
  } catch (const std::exception &error) {
    napi_throw_error(e, nullptr, error.what());
    return nullptr;
  }
}
JS init(Env e, JS exports) {
  const napi_property_descriptor props[] = {
      {"prepare", nullptr, invoke<prepare>},
      {"inspect", nullptr, invoke<inspect>},
      {"close", nullptr, invoke<close>},
      {"trace", nullptr, invoke<trace>},
      {"centers", nullptr, invoke<centers>},
      {"read", nullptr, invoke<read>}};
  check(napi_define_properties(e, exports, sizeof(props) / sizeof(props[0]),
                               props));
  return exports;
}
} // namespace offline
NAPI_MODULE(offline, offline::init)
