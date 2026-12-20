"""Cycles surface library. All tile sizes and the packed depth field are in metres."""

from pathlib import Path
import bpy

WHITE = (0.82, 0.876, 0.945, 1)
TILES = {
    "snow": ("snow_02", 2),
    "frost": ("snow_02", 1.25),
    "enamel": ("blue_metal_plate", 2.52),
    "patch": ("green_metal_rust", 1.45),
    "steel": ("metal_plate_02", 1.78),
    "zinc": ("rusty_metal_sheet", 2.25),
    "iron": ("metal_plate_02", 1.42),
    "rubber": ("rubber_tiles", 2),
    "glass": ("snow_floor", 2.03),
    "ochre": ("green_metal_rust", 1.12),
    "oxide": ("rusty_metal_sheet", 1.9),
    "roof": ("box_profile_metal_sheet", 2.3),
    "tread": ("metal_plate", 0.56),
}
TINT = {"roof": (0.29, 0.37, 0.45, 1), "tread": (0.16, 0.22, 0.28, 1)}


class Surface:
    def __init__(self, folder, plan, name):
        self.root = folder
        self.plan = plan
        mat = self.mat = bpy.data.materials.new(name)
        if not mat.node_tree:
            mat.use_nodes = True
        self.tree = mat.node_tree
        self.tree.nodes.clear()
        self.cursor = {}
        self.output = self.node("OutputMaterial", 10)
        self.bsdf = self.node("BsdfPrincipled", 8)
        self.link(self.bsdf.outputs[0], self.output.inputs[0])
        self.geo = self.node("NewGeometry", -9)
        self.pos = self.geo.outputs["Position"]
        self.xyz = self.separate(self.pos, -8)
        self.base = self.bsdf.inputs["Base Color"]

    def node(self, name, x):
        n = self.tree.nodes.new("ShaderNode" + name)
        n.location = (x * 252, self.cursor.get(x, 0))
        self.cursor[x] = n.location.y - (
            450 if name in ("BsdfPrincipled", "TexImage", "TexNoise") else 235
        )
        return n

    def link(self, a, b):
        if isinstance(a, bpy.types.NodeSocket):
            self.tree.links.new(a, b)
        else:
            b.default_value = a

    def op(self, kind, a, b, x=2):
        n = self.node("Math", x)
        n.operation = kind
        self.link(a, n.inputs[0])
        self.link(b, n.inputs[1])
        return n.outputs[0]

    def v(self, kind, a, b, x=-6):
        n = self.node("VectorMath", x)
        n.operation = kind
        self.link(a, n.inputs[0])
        self.link(b, n.inputs[1])
        return n.outputs[1 if kind == "DOT_PRODUCT" else 0]

    def mul(self, a, b, x=2):
        return self.op("MULTIPLY", a, b, x)

    def mix(self, amount, a, b, x=3, kind="MIX"):
        n = self.node("MixRGB", x)
        n.blend_type = kind
        for key, k in enumerate((amount, a, b)):
            self.link(k, n.inputs[key])
        return n.outputs[0]

    def separate(self, v, x=-3):
        n = self.node("SeparateXYZ", x)
        self.link(v, n.inputs[0])
        return list(n.outputs)

    def remap(self, a, lo, hi, b=0, c=1, x=0):
        n = self.node("MapRange", x)
        n.clamp = True
        for key, k in enumerate((a, lo, hi, b, c)):
            self.link(k, n.inputs[key])
        return n.outputs[0]

    def noise(self, p, scale, detail=3, x=-5):
        n = self.node("TexNoise", x)
        self.link(p, n.inputs["Vector"])
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = 0.65
        return n.outputs["Fac"]

    def image(self, path, p, box=False, color=False, x=-4, nearest=False):
        file = Path(path).resolve()
        image = bpy.data.images.load(str(file), check_existing=True)
        image.colorspace_settings.name = "sRGB" if color else "Non-Color"
        n = self.node("TexImage", x)
        n.image = image
        if box:
            n.projection = "BOX"
            n.projection_blend = 0.11
        if nearest:
            n.interpolation = "Closest"
        self.link(p, n.inputs[0])
        return n.outputs[0]

    def tile(self, name, size, offset=(0, 0, 0)):
        folder = self.root / "sources" / name
        p = self.v("MULTIPLY", self.v("ADD", self.pos, offset, -8), (1 / size,) * 3, -7)
        color = self.image(folder / "Diffuse.jpg", p, True, True)
        arm = self.separate(self.image(folder / "arm.jpg", p, True))
        height = self.image(folder / "Displacement.jpg", p, True)
        return color, arm, height

    def projected(self, info, file, nearest=False):
        p = self.v("ADD", self.pos, (-info["x"], -info["d"], 0), -8)
        coords = self.v("MULTIPLY", p, (1 / info["width"], 1 / info["length"], 0), -7)
        return self.separate(self.image(self.root / file, coords, x=-6, nearest=nearest), -5)

    def cover(self):
        r, g, _ = self.projected(self.plan["survey"], "exposure.png", True)
        h = self.op("ADD", self.mul(r, 0.51, -4), self.mul(g, 130.56, -4), -3)
        gap = self.op("SUBTRACT", h, self.op("ADD", self.xyz[2], 40, -3), -2)
        exposed = self.remap(gap, 0.04, 0.19, 1, 0, -1)
        z = self.separate(self.geo.outputs["Normal"], -7)[2]
        flake = self.noise(self.pos, 8, 4, -5)
        c = self.remap(self.op("ADD", z, self.mul(flake, 0.57, -4), -3), 0.79, 1.31, 0, 1, -1)
        return self.mul(c, exposed, 0)

    def bump(self, height, distance, strength, normal=None, x=4):
        n = self.node("Bump", x)
        self.link(height, n.inputs["Height"])
        self.link(distance, n.inputs["Distance"])
        self.link(strength, n.inputs["Strength"])
        if normal:
            self.link(normal, n.inputs["Normal"])
        return n.outputs[0]

    def finish(self, color, roughness, metal, normal, amount=None):
        if amount is not None:
            # Snow facing the sky fills scratches and covers the reflective metal.
            raw = self.noise(self.pos, 71, 2, -4)
            snow = self.mix(0.13, WHITE, raw, 3, "MULTIPLY")
            color = self.mix(amount, color, snow, 5)
            metal = self.mul(metal, self.op("SUBTRACT", 1, amount, 3), 4)
            roughness = self.mix(amount, roughness, (0.76, 0.76, 0.76, 1), 5)
            normal = self.bump(raw, 0.0023, self.mul(amount, 0.39, 3), normal, 6)
        self.link(color, self.base)
        self.link(metal, self.bsdf.inputs["Metallic"])
        self.link(roughness, self.bsdf.inputs["Roughness"])
        self.link(normal, self.bsdf.inputs["Normal"])
        assert all(edge.is_valid for edge in self.tree.links)
        return self.mat

    def metal(self, role, vertex=False):
        source, size = TILES[role]
        rgb, arm, relief = self.tile(source, size)
        if role in TINT:
            tint = TINT[role][:3]
        elif vertex:
            n = self.node("VertexColor", -5)
            n.layer_name = "Pigment"
            tint = n.outputs[0]
        else:
            tint = self.node("ObjectInfo", -5).outputs["Color"]
        bevel = self.node("Bevel", -5)
        bevel.samples = 2
        bevel.inputs["Radius"].default_value = 0.006
        if role == "glass":
            self.bsdf.inputs["IOR"].default_value = 1.49
            self.bsdf.inputs["Coat Weight"].default_value = 0.42
            return self.finish(
                tint,
                self.remap(arm[1], 0.2, 0.9, 0.09, 0.24),
                0.53,
                self.bump(relief, 0.0007, 0.18, bevel.outputs[0]),
                self.cover(),
            )
        # Match the aluminium station's paint while retaining the scan's
        # scratches, discolouration and pitting. The tile spans real metres.
        lum = self.node("RGBToBW", -2)
        self.link(rgb, lum.inputs[0])
        gain = {"enamel": 0.054, "patch": 0.067, "roof": 0.11, "frost": 0.3, "tread": 0.057}
        value = self.remap(lum.outputs[0], 0, gain.get(role, 0.14), 0.43, 1.39, -1)
        stained = self.v("MULTIPLY", tint, value, 0)
        if role in ("enamel", "patch"):
            stained = self.v("MULTIPLY", stained, (0.371, 0.633, 0.65), 1)
        color = self.mix(0.17 if role not in ("enamel", "frost") else 0.08, stained, rgb, 1)
        color = self.mix(0.38, color, arm[0], 2, "MULTIPLY")
        if role in ("enamel", "patch"):
            # Actual cladding joints at fixed intervals, and paint wear
            # following gravity. Accumulate neither across the glass.
            wall = self.op("ADD", self.xyz[0], self.xyz[1], -6)
            s = self.op("MODULO", self.op("ABSOLUTE", wall, 0, -5), 1.79, -4)
            t = self.op("MODULO", self.op("ADD", self.xyz[2], 36.16, -6), 2.38, -4)
            u = self.op("MINIMUM", s, self.op("SUBTRACT", 1.79, s, -3), -2)
            v = self.op("MINIMUM", t, self.op("SUBTRACT", 2.38, t, -3), -2)
            seam = self.op("MINIMUM", u, v, -1)
            track = self.remap(seam, 0.004, 0.014, 0.32, 1, 0)
            color = self.mix(0.88, color, track, 3, "MULTIPLY")
            # Streaking follows the fasteners. Vary the wetting length
            # independently of both the steel tile and the panel interval.
            streak = self.noise(self.v("MULTIPLY", self.pos, (6, 6, 0.52), -7), 3.2, 4, -6)
            leak = self.remap(streak, 0.53, 0.74, 0, 0.76, 0)
            gap = self.op("ABSOLUTE", self.op("SUBTRACT", u, 0.04, -1), 0, 0)
            rust = self.mul(self.remap(gap, 0.005, 0.125, 1, 0, 1), leak, 2)
            color = self.mix(rust, color, (0.201, 0.081, 0.032, 1), 3)
            lip = self.remap(seam, 0.007, 0.025, 0, 1, 0)
            relief = self.op("ADD", relief, self.mul(lip, 0.75, 1), 2)
            radius = self.op("MODULO", self.op("ADD", self.xyz[2], 43.104, -6), 0.34, -4)
            bolt = self.op(
                "ADD",
                self.op("POWER", self.op("SUBTRACT", u, 0.038, -1), 2, 0),
                self.op("POWER", self.op("SUBTRACT", radius, 0.17, -1), 2, 0),
                1,
            )
            hole = self.remap(bolt, 0.000075, 0.00023, 1, 0, 2)
            color = self.mix(hole, color, (0.082, 0.121, 0.134, 1), 4)
            relief = self.op("ADD", relief, self.mul(hole, 0.66, 2), 3)
        strength = 0.42 if role != "roof" else 0.65
        normal = self.bump(relief, 0.011 if role != "roof" else 0.042, strength, bevel.outputs[0])
        bare = 0.63 if role in ("zinc", "iron", "tread", "steel") else 0.12
        return self.finish(
            color, self.remap(arm[1], 0.1, 0.91, 0.24, 0.83), self.mul(arm[2], bare), normal, self.cover()
        )

    def hardware(self, layer):
        uv = self.node("TexCoord", -7).outputs["UV"]

        def texture(key, color=False):
            return self.image(self.root / "sources" / layer[key], uv, color=color)

        rgb = texture("rgb", True)
        if "arm" in layer:
            ao, rough, metal = self.separate(texture("arm"))
            rgb = self.mix(0.48, rgb, ao, 0, "MULTIPLY")
        else:
            rough = texture("roughness")
            metal = texture("metalness")
            age = self.separate(self.node("ObjectInfo", -4).outputs["Color"], -3)[0]
            clean = self.root / "sources" / layer["rgb"].replace("_rusted_", "_")
            rgb = self.mix(age, self.image(clean, uv, color=True), rgb, 1)
        metal = self.mul(metal, layer["metal"])
        # Use station-space weathering so two copies of a cabinet do not
        # acquire identical drips on top of the original UV scan.
        if not layer["glass"]:
            wet = self.noise(self.v("MULTIPLY", self.pos, (5.2, 5.2, 0.49), -7), 3.2, 4, -6)
            streaks = self.remap(wet, 0.49, 0.81, 0, 0.44, 0)
            rgb = self.mix(streaks, rgb, (0.32, 0.245, 0.174, 1), 2, "MULTIPLY")
            rough = self.mix(streaks, rough, (0.32, 0.32, 0.32, 1), 1)
        if layer["name"].endswith("_brick_doors"):
            rgb = self.mix(0.88, rgb, (0.16, 0.275, 0.356, 1), 3, "MULTIPLY")
        if "emission" in layer:
            self.link(texture("emission", True), self.bsdf.inputs["Emission Color"])
            self.bsdf.inputs["Emission Strength"].default_value = 2.8
        if layer["glass"]:
            self.bsdf.inputs["Coat Weight"].default_value = 0.53
            rough = self.mul(rough, 0.45)
            if layer["asset"] == "industrial_wall_lamp":
                self.bsdf.inputs["Emission Color"].default_value = (1, 0.62, 0.25, 1)
                self.bsdf.inputs["Emission Strength"].default_value = 5.2
            else:
                rgb = self.mix(0.58, rgb, (0.037, 0.075, 0.093, 1))
                metal = 0.52
                if layer["asset"] == "modular_factory_facade":
                    grain, _, ice = self.tile("snow_floor", 0.88)
                    fog = self.remap(ice, 0.48, 0.77, 0, 0.34, 0)
                    rgb = self.mix(fog, rgb, grain, 2)
                    rough = self.mix(fog, rough, (0.78, 0.78, 0.78, 1), 2)
        n = self.node("NormalMap", 0)
        self.link(texture("normal"), n.inputs["Color"])
        return self.finish(rgb, rough, metal, n.outputs[0], self.cover())

    def snow(self, field=False):
        rgb, arm, relief = self.tile("snow_02", 2.18)
        soft = self.mix(0.18, (0.74, 0.991, 1, 1), rgb, 0)
        soft = self.mix(0.26, soft, arm[0], 1, "MULTIPLY")
        bump = self.bump(relief, 0.032, 0.66, None, 1)
        if not field:
            return self.finish(soft, 0.81, 0, bump)
        depth, pressure, _ = self.projected(self.plan["deck"], "snow-depth.png")
        worn, compact, scuff = self.tile("snow_01", 2.19, (1.32, 2.6, 0.23))
        ice, crust, scrape = self.tile("snow_floor", 2.37, (-0.8, 0.44, 0))
        weight = self.remap(pressure, 0.08, 0.71, 0.05, 1)
        dark = self.remap(depth, 0.018, 0.095, 0.67, 0)
        pressed = self.mix(0.47, worn, compact[0], 0, "MULTIPLY")
        # The scoured tracks reveal the frozen anti-slip plate at the bottom.
        base = self.mix(self.mul(weight, 0.7, 1), soft, pressed, 2)
        exposed = self.mix(0.62, ice, (0.042, 0.083, 0.105, 1), 1)
        base = self.mix(dark, base, exposed, 3)
        # Deep, fresh boot contact is darker than the broader wind scour.
        base = self.mix(self.remap(pressure, 0.505, 0.92, 0, 0.53), base, (0.116, 0.182, 0.235, 1), 4)
        rough = self.mix(weight, (0.8, 0.8, 0.8, 1), compact[1], 2)
        rough = self.mix(dark, rough, crust[1], 4)
        bump = self.bump(scuff, 0.031, self.mul(weight, 0.78, 1), bump, 3)
        bump = self.bump(scrape, 0.013, self.mul(dark, 0.63, 2), bump, 4)
        # The grid carries the large drifts. Fine contact relief is the
        # residual between the millimetre field and the tessellated surface.
        delta = self.op("SUBTRACT", self.mul(depth, 0.255, 2), self.xyz[2], 3)
        bump = self.bump(delta, 1, 0.84, bump, 5)
        return self.finish(base, rough, self.mul(dark, 0.15, 3), bump)
