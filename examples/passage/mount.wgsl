// Both the camera and the shadow pass consume the same two-influence palette.
fn skinVertex(p:vec4f,n:vec4f,w:f32)->mat4x4f {
  return u.joints[u32(p.w)]*w + u.joints[u32(n.w)]*(1.0-w);
}
