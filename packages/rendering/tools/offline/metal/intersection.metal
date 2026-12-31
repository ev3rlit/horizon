#include <metal_stdlib>
#include <metal_raytracing>
using namespace metal;
using namespace raytracing;

// This is a geometry oracle. Masking, materials and path integration remain outside this probe.
struct Query { float4 originMin, directionMax; };
struct Answer { uint primitive; float distance; uint blocked; uint written; float nativeDistance; };

// A grazing hit on a large world-space triangle can lose millimetres after
// its vertices are narrowed. Recover t from the selected primitive's original
// plane. TwoSum and the product residual require non-reassociated arithmetic.
float planeDot(float4 hi, float4 lo, float4 v) {
    float s = 0, err = 0;
    for (uint i = 0; i < 4; ++i) {
        float p = hi[i] * v[i], t = s + p, delta = t - s;
        err += (s - (t - delta)) + (p - delta);
        err += fma(hi[i], v[i], -p) + lo[i] * v[i];
        s = t;
    }
    return s + err;
}

kernel void intersection(device const Query *queries [[buffer(0)]],
                         primitive_acceleration_structure scene [[buffer(1)]],
                         device Answer *answers [[buffer(2)]],
                         device const float4 *planes [[buffer(3)]],
                         uint i [[thread_position_in_grid]]) {
    Query q = queries[i];
    ray r;
    r.origin = q.originMin.xyz;
    r.min_distance = q.originMin.w;
    r.direction = q.directionMax.xyz;
    r.max_distance = q.directionMax.w;
    intersector<triangle_data> test;
    test.assume_geometry_type(geometry_type::triangle);
    test.force_opacity(forced_opacity::opaque);
    auto hit = test.intersect(r, scene);
    bool found = hit.type == intersection_type::triangle;
    float t = 0;
    if (found) {
        float4 hi = planes[2 * hit.primitive_id], lo = planes[2 * hit.primitive_id + 1];
        t = -planeDot(hi, lo, float4(r.origin, 1)) / planeDot(hi, lo, float4(r.direction, 0));
    }
    test.accept_any_intersection(true);
    auto blocker = test.intersect(r, scene);
    answers[i] = {found ? hit.primitive_id : 0xffffffffu, t,
                  uint(blocker.type != intersection_type::none), 0x65766c74u, found ? hit.distance : 0.0f};
}
