"""Report the native desktop coordinates and nominal rates without changing display settings."""
import ctypes as c
import json

cg = c.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
uint, ptr = c.c_uint32, c.c_void_p
class Pair(c.Structure):
    _fields_ = [('x', c.c_double), ('y', c.c_double)]
class Rect(c.Structure):
    _fields_ = [('origin', Pair), ('size', Pair)]
cg.CGDisplayBounds.restype = Rect
cg.CGDisplayCopyDisplayMode.restype = ptr
cg.CGDisplayModeGetRefreshRate.argtypes = [ptr]
cg.CGDisplayModeGetRefreshRate.restype = c.c_double
cg.CGDisplayModeRelease.argtypes = [ptr]
screens = (uint * 16)()
count = uint()
assert cg.CGGetActiveDisplayList(16, screens, c.byref(count)) == 0
data = []
for screen in screens[:count.value]:
    r = cg.CGDisplayBounds(screen)
    mode = cg.CGDisplayCopyDisplayMode(screen)
    try:
        data.append(dict(x=r.origin.x, y=r.origin.y, width=r.size.x, height=r.size.y,
                         hz=cg.CGDisplayModeGetRefreshRate(mode)))
    finally:
        cg.CGDisplayModeRelease(mode)
print(json.dumps(data))
