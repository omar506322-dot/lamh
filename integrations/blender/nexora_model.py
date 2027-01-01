"""Procedural modelling, materials, lighting and framing for LAMH (Blender 5.x).

Everything here is plain bpy data access without operators or UI, so the same code runs inside the user's Blender
(nexora_bridge.py) and in background jobs (nexora_job.py). All sizes are metres.
"""
import math
import os
import random
import re
import unicodedata

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

STAGE = "LAMH Stage"
CAMERA = "LAMH Camera"

# ───────────────────────────── colour ─────────────────────────────


def hex_to_linear(value):
    raw = value.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(raw[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def linear_to_hex(rgb):
    out = "#"
    for c in rgb[:3]:
        c = min(max(c, 0.0), 1.0)
        s = c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
        out += f"{round(s * 255):02x}"
    return out


# ───────────────────────────── materials ─────────────────────────────

#            default colour, roughness
MATERIALS = {
    "wood": ("#86603f", 0.46),
    "metal": ("#b4b8be", 0.28),
    "gold": ("#e2a93b", 0.18),
    "glass": ("#eaf5f3", 0.03),
    "plastic": ("#dfe1e4", 0.38),
    "marble": ("#ebe8e3", 0.14),
    "fabric": ("#8b95a1", 0.92),
    "leather": ("#5b3522", 0.46),
    "concrete": ("#9b9994", 0.86),
    "emission": ("#ffd8a0", 0.5),
}


class Graph:
    """Small helper so node trees read like expressions."""

    def __init__(self, tree):
        self.tree = tree

    def add(self, kind, name=None, **props):
        node = self.tree.nodes.new("ShaderNode" + kind)
        for key, value in props.items():
            setattr(node, key, value)
        if name:
            node.name = node.label = name
        return node

    def put(self, socket, value):
        if hasattr(value, "links") and hasattr(value, "node"):
            self.tree.links.new(value, socket)
        elif value is not None:
            socket.default_value = value

    def math(self, op, a, b=None, c=None, clamp=False):
        node = self.add("Math", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            self.put(node.inputs[i], v)
        return node.outputs[0]

    def mix(self, factor, a, b, blend="MIX"):
        node = self.add("Mix", data_type="RGBA", blend_type=blend)
        self.put(node.inputs[0], factor)
        self.put(node.inputs[6], a)
        self.put(node.inputs[7], b)
        return node.outputs[2]

    def scaled(self, vector, scale):
        node = self.add("Mapping")
        self.put(node.inputs["Vector"], vector)
        node.inputs["Scale"].default_value = scale
        return node.outputs[0]

    def noise(self, vector, scale=1.0, detail=2.0, rough=0.5, distortion=0.0):
        node = self.add("TexNoise")
        self.put(node.inputs["Vector"], vector)
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = detail
        node.inputs["Roughness"].default_value = rough
        node.inputs["Distortion"].default_value = distortion
        return node.outputs[0]

    def ramp(self, factor, stops, smooth=False):
        node = self.add("ValToRGB")
        self.put(node.inputs[0], factor)
        ramp = node.color_ramp
        ramp.interpolation = "EASE" if smooth else "LINEAR"
        while len(ramp.elements) < len(stops):
            ramp.elements.new(0.5)
        for element, (pos, col) in zip(ramp.elements, stops):
            element.position = pos
            element.color = (*col, 1) if len(col) == 3 else col
        return node.outputs[0]

    def range(self, value, a, b, c, d, smooth=False):
        node = self.add("MapRange")
        if smooth:
            node.interpolation_type = "SMOOTHSTEP"
        for i, v in enumerate((value, a, b, c, d)):
            self.put(node.inputs[i], v)
        return node.outputs[0]

    def bump(self, height, strength, distance):
        node = self.add("Bump")
        node.inputs["Strength"].default_value = strength
        node.inputs["Distance"].default_value = distance
        self.put(node.inputs["Height"], height)
        return node.outputs[0]


def _coords(g, own_mesh, axis):
    """Metres along the grain, across it, and through the thickness."""
    if own_mesh:
        node = g.add("Attribute", attribute_name="nx_grain")
        return node.outputs["Vector"]
    node = g.add("TexCoord")
    mapping = g.add("Mapping")
    g.put(mapping.inputs["Vector"], node.outputs["Object"])
    mapping.inputs["Rotation"].default_value = {"X": (0, 0, 0), "Y": (0, 0, -math.pi / 2), "Z": (0, math.pi / 2, 0)}[axis]
    mapping.inputs["Location"].default_value = (0.0, 0.03, 0.07)
    return mapping.outputs[0]


def _wood(g, p, color, rough, own_mesh):
    # A real solid texture: growth rings around a tree axis lying outside the board, so faces show cathedral grain and
    # the ends of a board show end grain without any UV work.
    xyz = g.add("SeparateXYZ")
    g.put(xyz.inputs[0], p)
    drift = g.noise(g.scaled(p, (1.1, 5.0, 5.0)), detail=2.0, rough=0.45)
    ragged = g.noise(g.scaled(p, (7.0, 60.0, 60.0)), detail=2.0)
    y2 = g.math("MULTIPLY", xyz.outputs[1], xyz.outputs[1])
    z2 = g.math("MULTIPLY", xyz.outputs[2], xyz.outputs[2])
    radius = g.math("SQRT", g.math("ADD", y2, z2))
    radius = g.math("ADD", radius, g.math("MULTIPLY", g.math("SUBTRACT", drift, 0.5), 0.085))
    radius = g.math("ADD", radius, g.math("MULTIPLY", g.math("SUBTRACT", ragged, 0.5), 0.0035))
    ring = g.math("FRACT", g.math("MULTIPLY", radius, 92.0))
    late = g.ramp(ring, [(0.0, (0.0,) * 3), (0.35, (0.1,) * 3), (0.80, (0.62,) * 3), (0.93, (1.0,) * 3), (1.0, (0.0,) * 3)])
    fibre = g.noise(g.scaled(p, (7.0, 420.0, 420.0)), detail=3.0, rough=0.6)
    fibre = g.range(fibre, 0.3, 0.7, 0.0, 1.0)
    pore = g.noise(g.scaled(p, (28.0, 900.0, 900.0)), detail=1.0)
    pore = g.range(pore, 0.62, 0.72, 0.0, 1.0)
    blotch = g.range(g.noise(g.scaled(p, (1.6, 7.0, 7.0)), detail=1.0), 0.3, 0.7, 0.0, 1.0)

    figure = g.math("ADD", g.math("MULTIPLY", late, 0.50), g.math("MULTIPLY", fibre, 0.32))
    figure = g.math("ADD", figure, g.math("MULTIPLY", blotch, 0.18), clamp=True)
    light = g.mix(1.0, color, (1.34, 1.33, 1.30, 1), "MULTIPLY")
    light = g.mix(1.0, light, (0.010, 0.008, 0.007, 1), "ADD")
    dark = g.mix(1.0, color, (0.44, 0.40, 0.37, 1), "MULTIPLY")
    base = g.mix(figure, light, dark)
    base = g.mix(g.math("MULTIPLY", pore, 0.35), base, dark)
    if own_mesh:
        tone = g.add("Attribute", attribute_name="nx_tone").outputs["Factor"]
        shade = g.add("HueSaturation")
        g.put(shade.inputs["Hue"], g.range(tone, 0, 1, 0.494, 0.506))
        g.put(shade.inputs["Value"], g.range(tone, 0, 1, 0.80, 1.20))
        g.put(shade.inputs["Color"], base)
        base = shade.outputs[0]
    roughness = g.math("ADD", rough, g.math("MULTIPLY", g.math("SUBTRACT", fibre, 0.5), 0.14), clamp=True)
    height = g.math("SUBTRACT", g.math("MULTIPLY", fibre, 0.4), pore)
    return {"Base Color": base, "Roughness": roughness, "Normal": g.bump(height, 0.22, 0.0006), "Coat Weight": 0.08, "Coat Roughness": 0.3}


def _surface(g, kind, p, color, rough, own_mesh, glow):
    if kind == "wood":
        return _wood(g, p, color, rough, own_mesh)
    if kind in ("metal", "gold"):
        brushed = g.noise(g.scaled(p, (3.0, 700.0, 700.0)), detail=2.0)
        r = g.math("ADD", rough, g.math("MULTIPLY", g.math("SUBTRACT", brushed, 0.5), 0.16), clamp=True)
        return {"Base Color": color, "Metallic": 1.0, "Roughness": r, "Anisotropic": 0.35, "Normal": g.bump(brushed, 0.04, 0.0003)}
    if kind == "glass":
        return {"Base Color": color, "Roughness": rough, "Transmission Weight": 1.0, "IOR": 1.45}
    if kind == "plastic":
        return {"Base Color": color, "Roughness": rough, "Coat Weight": 0.25, "Coat Roughness": 0.15}
    if kind == "marble":
        warp = g.add("VectorMath", operation="ADD")
        g.put(warp.inputs[0], p)
        tex = g.add("TexNoise")
        g.put(tex.inputs["Vector"], p)
        tex.inputs["Scale"].default_value = 4.0
        push = g.add("VectorMath", operation="SCALE")
        g.put(push.inputs[0], tex.outputs["Color"])
        push.inputs["Scale"].default_value = 0.35
        g.put(warp.inputs[1], push.outputs[0])
        ridge = g.math("ABSOLUTE", g.math("SUBTRACT", g.noise(warp.outputs[0], 3.2, 5.0, 0.55), 0.5))
        vein = g.range(ridge, 0.0, 0.035, 1.0, 0.0, smooth=True)
        thin = g.math("ABSOLUTE", g.math("SUBTRACT", g.noise(warp.outputs[0], 9.0, 4.0, 0.6), 0.5))
        vein = g.math("ADD", g.math("MULTIPLY", vein, 0.75), g.math("MULTIPLY", g.range(thin, 0.0, 0.02, 1.0, 0.0), 0.22), clamp=True)
        cloud = g.range(g.noise(p, 2.2, 3.0), 0.35, 0.7, 0.0, 0.22)
        grey = g.mix(1.0, color, (0.33, 0.34, 0.37, 1), "MULTIPLY")
        base = g.mix(vein, g.mix(cloud, color, grey), grey)
        return {"Base Color": base, "Roughness": rough, "Coat Weight": 0.35, "Coat Roughness": 0.05}
    if kind == "fabric":
        xyz = g.add("SeparateXYZ")
        g.put(xyz.inputs[0], p)
        a = g.math("SINE", g.math("MULTIPLY", g.math("ADD", xyz.outputs[0], xyz.outputs[2]), 2100.0))
        b = g.math("SINE", g.math("MULTIPLY", g.math("ADD", xyz.outputs[1], xyz.outputs[2]), 2100.0))
        weave = g.math("MULTIPLY", a, b)
        fuzz = g.noise(p, 45.0, 3.0)
        dim = g.mix(1.0, color, (0.72, 0.72, 0.72, 1), "MULTIPLY")
        base = g.mix(g.range(fuzz, 0.3, 0.7, 0.0, 0.4), color, dim)
        out = {"Base Color": base, "Roughness": rough, "Sheen Weight": 0.12, "Sheen Roughness": 0.45, "Specular IOR Level": 0.25,
               "Normal": g.bump(g.math("ADD", g.math("MULTIPLY", weave, 0.5), fuzz), 0.25, 0.0008)}
        if glow:
            out["Emission Color"] = g.mix(1.0, color, (1.0, 0.78, 0.52, 1), "MULTIPLY")
            # Brighter around the bulb, falling off towards the rims like a real shade.
            z = g.add("SeparateXYZ")
            g.put(z.inputs[0], g.add("TexCoord").outputs["Object"])
            away = g.math("ABSOLUTE", g.math("SUBTRACT", z.outputs[2], 1.41))
            out["Emission Strength"] = g.range(away, 0.0, 0.17, glow * 1.9, glow * 0.45, smooth=True)
        return out
    if kind == "leather":
        cells = g.add("TexVoronoi", feature="DISTANCE_TO_EDGE")
        g.put(cells.inputs["Vector"], p)
        cells.inputs["Scale"].default_value = 260.0
        crease = g.range(cells.outputs["Distance"], 0.0, 0.18, 0.0, 1.0)
        worn = g.range(g.noise(p, 9.0, 3.0), 0.3, 0.7, 0.0, 0.5)
        base = g.mix(worn, color, g.mix(1.0, color, (0.62, 0.6, 0.58, 1), "MULTIPLY"))
        return {"Base Color": base, "Roughness": rough, "Coat Weight": 0.12, "Coat Roughness": 0.3, "Normal": g.bump(crease, 0.28, 0.0006)}
    if kind == "concrete":
        big = g.range(g.noise(p, 2.5, 5.0, 0.6), 0.3, 0.7, 0.0, 1.0)
        fine = g.noise(p, 120.0, 4.0, 0.7)
        pits = g.range(g.noise(p, 55.0, 1.0), 0.68, 0.74, 0.0, 1.0)
        dim = g.mix(1.0, color, (0.62, 0.61, 0.6, 1), "MULTIPLY")
        base = g.mix(g.math("ADD", g.math("MULTIPLY", big, 0.55), g.math("MULTIPLY", fine, 0.35), clamp=True), color, dim)
        base = g.mix(g.math("MULTIPLY", pits, 0.6), base, dim)
        return {"Base Color": base, "Roughness": rough, "Normal": g.bump(g.math("SUBTRACT", fine, pits), 0.35, 0.0015)}
    if kind == "emission":
        return {"Base Color": color, "Roughness": rough, "Emission Color": color, "Emission Strength": 6.0}
    raise ValueError(f"unknown material {kind}")


def make_material(kind, color=None, roughness=None, own_mesh=True, axis="X", glow=0.0, chosen=False):
    default_color, default_rough = MATERIALS[kind]
    color = (color or default_color).lower()
    rough = default_rough if roughness is None else roughness
    mat = bpy.data.materials.new(f"NX {kind} {color}")
    mat["nx_kind"] = kind
    mat["nx_chosen_color"] = bool(chosen)
    linear = hex_to_linear(color)
    mat.diffuse_color = (*linear, 1)
    mat.roughness = rough
    mat.metallic = 1.0 if kind in ("metal", "gold") else 0.0
    tree = mat.node_tree
    tree.nodes.clear()
    g = Graph(tree)
    out = g.add("OutputMaterial")
    bsdf = g.add("BsdfPrincipled")
    g.put(out.inputs["Surface"], bsdf.outputs[0])
    col = g.add("RGB", name="NX Color")
    col.outputs[0].default_value = (*linear, 1)
    rgh = g.add("Value", name="NX Roughness")
    rgh.outputs[0].default_value = rough
    sockets = _surface(g, kind, _coords(g, own_mesh, axis), col.outputs[0], rgh.outputs[0], own_mesh, glow)
    for name, value in sockets.items():
        g.put(bsdf.inputs[name], value)
    if kind == "glass":
        mat.use_raytrace_refraction = True
    _layout(tree, out)
    return mat


def _layout(tree, out):
    """Places nodes by distance to the output so the graph is readable when the user opens the shader editor."""
    depth = {out: 0}
    queue = [out]
    while queue:
        node = queue.pop()
        for socket in node.inputs:
            for link in socket.links:
                d = depth[node] + 1
                if d > depth.get(link.from_node, -1) and d < 60:
                    depth[link.from_node] = d
                    queue.append(link.from_node)
    rows = {}
    for node, d in sorted(depth.items(), key=lambda kv: kv[1]):
        row = rows.get(d, 0)
        rows[d] = row + 1
        node.location = (-230 * d, 260 - 200 * row)


def read_material(mat):
    """What the material really is now, read from its nodes rather than from what was requested."""
    if mat is None:
        return None
    info = {"name": mat.name, "kind": mat.get("nx_kind")}
    tree = mat.node_tree
    if tree is None:
        info["color"] = linear_to_hex(mat.diffuse_color)
        return info
    color, rough = tree.nodes.get("NX Color"), tree.nodes.get("NX Roughness")
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if color:
        info["color"] = linear_to_hex(color.outputs[0].default_value)
    elif bsdf:
        info["color"] = linear_to_hex(bsdf.inputs["Base Color"].default_value)
    if rough:
        info["roughness"] = round(rough.outputs[0].default_value, 3)
    elif bsdf:
        info["roughness"] = round(bsdf.inputs["Roughness"].default_value, 3)
    return info


# ───────────────────────────── geometry ─────────────────────────────


def circle(r, n=48, cx=0.0, cy=0.0):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def rounded_rect(w, d, r, seg=5, cx=0.0, cy=0.0):
    r = max(min(r, w / 2 - 1e-5, d / 2 - 1e-5), 1e-5)
    pts = []
    for qx, qy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(seg + 1):
            a = math.radians(start + 90 * i / seg)
            pts.append((cx + qx * (w / 2 - r) + r * math.cos(a), cy + qy * (d / 2 - r) + r * math.sin(a)))
    return pts


def edge_profile(h, top_r, bottom_r, seg=4):
    """(z, inset) pairs of a slab side with rounded edges, bottom to top."""
    out = []
    for i in range(seg + 1):
        a = math.pi / 2 * i / seg
        out.append((-h / 2 + bottom_r * (1 - math.sin(a)), bottom_r * (1 - math.cos(a))))
    out.sort()
    for i in range(seg + 1):
        a = math.pi / 2 * i / seg
        out.append((h / 2 - top_r * (1 - math.sin(a)), top_r * (1 - math.cos(a))))
    return out


def slab(outline, h, top_r=0.003, bottom_r=0.003, seg=4):
    """outline(inset) -> 2D points. Returns rings bottom to top."""
    return [[Vector((x, y, z)) for x, y in outline(inset)] for z, inset in edge_profile(h, top_r, bottom_r, seg)]


def sweep(path, section, up=Vector((0, 0, 1))):
    """Moves a 2D section along a path. section(i, t) -> 2D points."""
    pts = [Vector(p) for p in path]
    rings = []
    for i, p in enumerate(pts):
        tangent = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = up.cross(tangent)
        if side.length < 1e-4:
            side = Vector((1, 0, 0))
        side.normalize()
        normal = tangent.cross(side)
        rings.append([p + side * a + normal * b for a, b in section(i, i / (len(pts) - 1))])
    return rings


def build(name, rings, grain="X", boards=None, seed=0, caps=True, loop=False, smooth=True):
    """Skins rings into a closed mesh and stores the grain coordinates as attributes.

    grain: axis the wood fibres follow, or "ring" for a bent apron whose fibres follow the circle.
    boards: (axis, [cut positions]); each board gets its own piece of the tree and its own tone.
    """
    bm = bmesh.new()
    rows = [[bm.verts.new(co) for co in ring] for ring in rings]
    n = len(rows[0])
    pairs = list(zip(rows, rows[1:])) + ([(rows[-1], rows[0])] if loop else [])
    for low, high in pairs:
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((low[i], low[j], high[j], high[i]))
    if caps and not loop:
        bm.faces.new(list(reversed(rows[0])))
        bm.faces.new(rows[-1])
    return finish(name, bm, grain, boards, seed, smooth)


def finish(name, bm, grain="X", boards=None, seed=0, smooth=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bm.calc_volume(signed=True) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    cuts = []
    if boards:
        axis, cuts = boards
        normal = Vector((axis == "X", axis == "Y", axis == "Z"))
        for c in cuts:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=normal * c, plane_no=normal)
    vec = bm.loops.layers.float_vector.new("nx_grain")
    tone = bm.loops.layers.float.new("nx_tone")
    rnd = random.Random(f"{name}/{seed}")
    pieces = [(rnd.uniform(0, 30), rnd.uniform(-0.07, 0.07), rnd.uniform(0.035, 0.10), rnd.random()) for _ in range(len(cuts) + 1)]
    for face in bm.faces:
        k = 0
        if cuts:
            c = face.calc_center_median()["XYZ".index(axis)]
            k = sum(c > cut for cut in cuts)
        ox, oy, oz, t = pieces[k]
        around = [math.atan2(l.vert.co.y, l.vert.co.x) for l in face.loops] if grain == "ring" else None
        for index, l in enumerate(face.loops):
            co = l.vert.co
            if grain == "ring":
                a = around[index]
                if around[0] - a > math.pi:
                    a += 2 * math.pi
                elif a - around[0] > math.pi:
                    a -= 2 * math.pi
                r = co.xy.length
                g = (a * r, co.z, r * 0.2)
            else:
                g = {"X": (co.x, co.y, co.z), "Y": (co.y, co.x, co.z), "Z": (co.z, co.x, co.y)}[grain]
            l[vec] = (g[0] + ox, g[1] + oy, g[2] + oz)
            l[tone] = t if len(cuts) else 0.35 + 0.3 * t
        face.smooth = smooth
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def cushion(name, w, d, h, corner=0.35, power=4.0, res=22, dish=0.0, wave=0.0, seed=0, grain="X", flat_bottom=False):
    """Soft or carved slab from two grids that share a rim: seats, mattresses, duvets, pillows."""
    bm = bmesh.new()
    axis = [math.sin(math.pi / 2 * (2 * i / res - 1)) for i in range(res + 1)]
    rnd = random.Random(seed)
    phases = [(rnd.uniform(1.5, 5), rnd.uniform(1.5, 5), rnd.uniform(0, 6.28), rnd.uniform(0, 6.28)) for _ in range(6)]

    def point(u, v, side):
        x = u * (1 - corner * (1 - math.sqrt(1 - v * v / 2))) * w / 2
        y = v * (1 - corner * (1 - math.sqrt(1 - u * u / 2))) * d / 2
        rim = max(1 - max(abs(u), abs(v)) ** power, 0.0) ** (1 / power)
        z = h / 2 * rim * side
        if side > 0:
            z -= dish * (1 - u * u) * (1 - v * v)
            if wave:
                z += wave * rim * sum(math.sin(a * u * 2 + p) * math.sin(b * v * 2 + q) for a, b, p, q in phases) / 3
        elif flat_bottom:
            z = -h / 2 * min(1.0, rim * 1.02)
        return x, y, z

    rim_verts = {}
    for side in (1, -1):
        grid = []
        for i, u in enumerate(axis):
            row = []
            for j, v in enumerate(axis):
                border = i in (0, res) or j in (0, res)
                if border and (i, j) in rim_verts:
                    row.append(rim_verts[i, j])
                    continue
                x, y, z = point(u, v, side)
                vert = bm.verts.new((x, y, 0.0 if border else z))
                if border:
                    rim_verts[i, j] = vert
                row.append(vert)
            grid.append(row)
        for i in range(res):
            for j in range(res):
                quad = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
                bm.faces.new(quad if side > 0 else quad[::-1])
    return finish(name, bm, grain, None, seed)


# ───────────────────────────── object groups ─────────────────────────────


class Group:
    """A piece of furniture: an empty on the floor with its parts as children, so the user can move it as one."""

    def __init__(self, scene, label, names):
        self.scene = scene
        self.names = names  # every object created, for rollback
        self.root = bpy.data.objects.new(label, None)
        self.root.empty_display_size = 0.08
        self.root["nx_group"] = True
        scene.collection.objects.link(self.root)
        names.append(self.root.name)

    def part(self, label, mesh, role, location=(0, 0, 0), rotation=None, material=None, weighted=True):
        obj = bpy.data.objects.new(f"{self.root.name} {label}", mesh)
        obj["nx_part"] = role
        obj["nx_label"] = label.lower()
        obj.parent = self.root
        obj.location = location
        if rotation:
            obj.rotation_euler = rotation
        if material:
            mesh.materials.append(material)
        self.scene.collection.objects.link(obj)
        if weighted and mesh is not None:
            # Without face weighting, large flat faces pick up a dark gradient from the rounded edges around them.
            mod = obj.modifiers.new("Weighted Normal", "WEIGHTED_NORMAL")
            mod.keep_sharp = True
        self.names.append(obj.name)
        return obj


def look_material(look, kind, color, glow=0.0):
    look = look or {}
    chosen = look.get("material") or kind
    base = look.get("color") or (color if chosen == kind else None)
    return make_material(chosen, base, look.get("roughness"), glow=glow, chosen=bool(look.get("color")))


def even_cuts(span, board):
    count = max(1, round(span / board))
    return [span * (i / count - 0.5) for i in range(1, count)]


def tapered_leg(name, h, top, bottom, straight, sx, sy, seed):
    """Square leg tapered on its two inner faces only, the way a joiner cuts it. Origin at the top centre."""
    rings = []
    for z, s in ((0, top), (-straight, top), (-straight - 0.012, top * 0.985), (-h + 0.004, bottom), (-h, bottom - 0.005)):
        shift = (top - s) / 2 if z > -h else (top - bottom) / 2
        rings.append([Vector((x, y, z)) for x, y in rounded_rect(s, s, 0.0055, 4, sx * shift, sy * shift)])
    rings.reverse()
    return build(name, rings, "Z", seed=seed)


def round_leg(name, start, end, r0, r1, seed, steps=10):
    """Turned leg with a soft swell, from the seat (start) to the floor (end)."""
    a, b = Vector(start), Vector(end)

    def section(_i, t):
        r = r0 + (r1 - r0) * t + 0.0025 * math.sin(math.pi * min(t * 1.6, 1))
        if t > 0.985:
            r -= 0.002
        return circle(r, 24)

    ts = [i / steps for i in range(steps)] + [0.985, 1.0]
    return build(name, sweep([a.lerp(b, t) for t in ts], section, up=Vector((0, 1, 0))), "Z", seed=seed)


def create_table(scene, names, shape="rectangular", size=None, top=None, legs=None, seed=0):
    w, d, h = size or {"rectangular": (1.6, 0.9, 0.75), "square": (0.95, 0.95, 0.75), "round": (1.2, 1.2, 0.75)}[shape]
    if shape == "round":
        w = d = min(w, d)
    span = max(w, d)
    small = min(w, d)
    t = min(max(0.022 + 0.008 * span, 0.018), 0.05, h * 0.25)
    leg = min(max(0.036 + 0.017 * span, 0.03), 0.10, small * 0.16)
    apron_h = min(0.095, (h - t) * 0.16)
    inset = min(0.055, small * 0.07)
    under = h - t
    wood = "#8a6444"
    top_mat = look_material(top, "wood", wood)
    leg_mat = look_material(legs, "wood", (top or {}).get("color") if not legs and (top or {}).get("material", "wood") == "wood" else wood)
    g = Group(scene, "Table", names)

    chamfer = min(0.011, t * 0.42)
    if shape == "round":
        r = w / 2
        rings = slab(lambda i: circle(r - i, 128), t, 0.0045, chamfer, 5)
        g.part("Top", build("Table Top", rings, "X", ("Y", even_cuts(d, 0.155)), seed), "main", (0, 0, h - t / 2), material=top_mat)
        ring_r = r * 0.66
        half = 0.010
        # A closed section lofted around the axis: four rings, joined last to first.
        profile = [(ring_r - half, -apron_h / 2), (ring_r + half, -apron_h / 2), (ring_r + half, apron_h / 2), (ring_r - half, apron_h / 2)]
        rings = [[Vector((x, y, z)) for x, y in circle(q, 96)] for q, z in profile]
        apron = build("Table Apron", rings, "ring", seed=seed, loop=True)
        apron.set_sharp_from_angle(angle=math.radians(40))
        g.part("Apron", apron, "accent", (0, 0, under - apron_h / 2), material=leg_mat)
        for i in range(4):
            a = math.radians(45 + 90 * i)
            out = Vector((math.cos(a), math.sin(a), 0))
            start, end = out * ring_r + Vector((0, 0, 0)), out * (r * 0.84) + Vector((0, 0, -under))
            g.part(f"Leg {i + 1}", round_leg("Table Leg", start, end, leg * 0.46, leg * 0.24, seed + i), "accent", (0, 0, under), material=leg_mat)
        return g.root

    corner = min(0.022, small * 0.05)
    rings = slab(lambda i: rounded_rect(w - 2 * i, d - 2 * i, corner, 6), t, 0.0045, chamfer, 5)
    along, across = ("X", "Y") if w >= d else ("Y", "X")
    g.part("Top", build("Table Top", rings, along, (across, even_cuts(small, 0.155)), seed), "main", (0, 0, h - t / 2), material=top_mat)
    lx, ly = w / 2 - inset - leg / 2, d / 2 - inset - leg / 2
    thick, back = 0.021, 0.007
    for axis, length, offset, across_axis in (("X", 2 * lx - leg, ly, 1), ("Y", 2 * ly - leg, lx, 0)):
        for side in (-1, 1):
            dims = (length + 0.004, thick) if axis == "X" else (thick, length + 0.004)
            mesh = build("Table Apron", slab(lambda i, s=dims: rounded_rect(s[0] - 2 * i, s[1] - 2 * i, 0.0015, 2), apron_h, 0.0015, 0.003, 3), axis, seed=seed + side * 3 + across_axis)
            pos = [0, 0, under - apron_h / 2]
            pos[across_axis] = side * (offset + leg / 2 - back - thick / 2)
            g.part(f"Apron {'FBLR'[across_axis * 2 - 2 + (side + 1) // 2]}", mesh, "accent", pos, material=leg_mat)
    index = 0
    for sx in (-1, 1):
        for sy in (-1, 1):
            index += 1
            mesh = tapered_leg("Table Leg", under, leg, leg * 0.56, apron_h + 0.02, sx, sy, seed + index)
            g.part(f"Leg {index}", mesh, "accent", (sx * lx, sy * ly, under), material=leg_mat)
    return g.root


def create_chair(scene, names, main=None, accent=None, seed=0):
    main_mat = look_material(main, "wood", "#a37a55")
    leg_mat = look_material(accent, "wood", (main or {}).get("color") if not accent and (main or {}).get("material", "wood") == "wood" else "#a37a55")
    g = Group(scene, "Chair", names)
    seat_h, w, d = 0.455, 0.46, 0.44
    g.part("Seat", cushion("Chair Seat", w, d, 0.036, corner=0.42, power=9, res=30, dish=0.011, seed=seed, grain="Y"), "main", (0, 0, seat_h - 0.018), material=main_mat, weighted=False)
    bottom = seat_h - 0.034
    for i, sx in enumerate((-1, 1)):
        g.part(f"Leg {i + 1}", round_leg("Chair Leg", (sx * 0.165, -0.145, bottom + 0.004), (sx * 0.205, -0.205, 0), 0.0175, 0.0115, seed + i), "accent", material=leg_mat)
        g.part(f"Leg {i + 3}", round_leg("Chair Leg", (sx * 0.155, 0.150, bottom + 0.004), (sx * 0.195, 0.225, 0), 0.0175, 0.0115, seed + i + 2), "accent", material=leg_mat)
        # Back posts lean back and curve slightly, like steam-bent wood.
        path = [Vector((sx * (0.170 + 0.018 * k / 12), 0.165 + 0.02 * (k / 12) + 0.075 * (k / 12) ** 1.7, seat_h - 0.012 + 0.405 * k / 12)) for k in range(13)]
        g.part(f"Post {i + 1}", build("Chair Post", sweep(path, lambda _i, t: circle(0.0135 - 0.003 * t, 20), up=Vector((1, 0, 0))), "Z", seed=seed + i + 5), "accent", material=leg_mat)
    leg_at = lambda sx, back, z: Vector((sx * (0.165 + 0.04 * (1 - z / bottom)), -0.145 - 0.06 * (1 - z / bottom), z)) if not back else Vector((sx * (0.155 + 0.04 * (1 - z / bottom)), 0.150 + 0.075 * (1 - z / bottom), z))
    for i, sx in enumerate((-1, 1)):
        a, b = leg_at(sx, False, 0.20), leg_at(sx, True, 0.20)
        g.part(f"Stretcher {i + 1}", build("Chair Stretcher", sweep([a.lerp(b, k / 6) for k in range(7)], lambda _i, t: circle(0.0075 + 0.0025 * math.sin(math.pi * t), 16)), "Y", seed=seed + 8 + i), "accent", material=leg_mat)
    mid = [leg_at(sx, False, 0.20).lerp(leg_at(sx, True, 0.20), 0.5) for sx in (-1, 1)]
    g.part("Stretcher 3", build("Chair Stretcher", sweep([mid[0].lerp(mid[1], k / 6) for k in range(7)], lambda _i, t: circle(0.0075 + 0.0025 * math.sin(math.pi * t), 16)), "X", seed=seed + 11), "accent", material=leg_mat)
    for label, z, height, depth in (("Top Rail", 0.405, 0.095, 0.045), ("Lower Rail", 0.235, 0.05, 0.040)):
        k = (z + 0.012) / 0.405
        y0 = 0.165 + 0.02 * k + 0.075 * k ** 1.7
        half = 0.170 + 0.018 * k + (0.032 if label == "Top Rail" else 0.0)
        path = [Vector((half * math.sin(math.pi / 2 * (2 * i / 20 - 1)), 0, 0)) for i in range(21)]
        for p in path:
            p.y = y0 + depth * (1 - (p.x / half) ** 2) - (0.0 if label == "Top Rail" else 0.004)
            p.z = seat_h + z

        def section(_i, t, height=height, tip=label == "Top Rail"):
            soft = 1 - (0.30 * abs(2 * t - 1) ** 5 if tip else 0)
            return rounded_rect(0.017, height * soft, 0.0078, 5)

        rail = build(f"Chair {label}", sweep(path, section), "X", seed=seed + 12)
        g.part(label, rail, "main", rotation=(0, 0, 0), material=main_mat)
    return g.root


def create_shelf(scene, names, main=None, accent=None, seed=0):
    main_mat = look_material(main, "wood", "#a9845f")
    back_mat = look_material(accent, "wood", "#6b4a30")
    g = Group(scene, "Shelf", names)
    w, d, h, t = 0.95, 0.32, 1.85, 0.024
    for i, sx in enumerate((-1, 1)):
        rings = slab(lambda q: rounded_rect(t - 2 * q, d - 2 * q, 0.002, 3), h, 0.0025, 0.0025, 3)
        g.part(f"Side {i + 1}", build("Shelf Side", rings, "Z", ("Y", even_cuts(d, 0.16)), seed + i), "main", (sx * (w / 2 - t / 2), 0, h / 2), material=main_mat)
    inner = w - 2 * t
    base = 0.075
    for i in range(6):
        z = base + t / 2 + (h - base - t - 0.012) * i / 5
        rings = slab(lambda q: rounded_rect(inner - 2 * q, d - 0.016 - 2 * q, 0.002, 3), t, 0.0025, 0.0025, 3)
        g.part(f"Board {i + 1}", build("Shelf Board", rings, "X", ("Y", even_cuts(d, 0.16)), seed + 4 + i), "main", (0, -0.004, z), material=main_mat)
    rings = slab(lambda q: rounded_rect(inner + 0.01 - 2 * q, 0.008 - 2 * q, 0.001, 2), h - base - 0.01, 0.001, 0.001, 2)
    g.part("Back", build("Shelf Back", rings, "Z", ("X", even_cuts(inner, 0.13)), seed + 11), "accent", (0, d / 2 - 0.006, base + (h - base) / 2), material=back_mat)
    rings = slab(lambda q: rounded_rect(inner - 2 * q, 0.018 - 2 * q, 0.0015, 2), base, 0.001, 0.001, 2)
    g.part("Plinth", build("Shelf Plinth", rings, "X", seed=seed + 12), "accent", (0, -d / 2 + 0.03, base / 2), material=back_mat)
    return g.root


def create_bed(scene, names, main=None, accent=None, seed=0):
    main_mat = look_material(main, "wood", "#7a583d")
    leg_mat = look_material(accent, "wood", (main or {}).get("color") if not accent and (main or {}).get("material", "wood") == "wood" else "#7a583d")
    white, linen, pillow = make_material("fabric", "#efece6"), make_material("fabric", "#8fa0ad"), make_material("fabric", "#f4f1ec")
    g = Group(scene, "Bed", names)
    w, length = 1.62, 2.02
    rail_h, rail_z, thick = 0.16, 0.26, 0.032
    outer_w, outer_l = w + 2 * thick + 0.01, length + thick + 0.01
    for i, sx in enumerate((-1, 1)):
        rings = slab(lambda q: rounded_rect(thick - 2 * q, outer_l - 2 * q, 0.006, 4), rail_h, 0.006, 0.004, 4)
        g.part(f"Rail {i + 1}", build("Bed Rail", rings, "Y", seed=seed + i), "main", (sx * (outer_w / 2 - thick / 2), 0, rail_z), material=main_mat)
    rings = slab(lambda q: rounded_rect(outer_w - 2 * q, thick - 2 * q, 0.006, 4), rail_h, 0.006, 0.004, 4)
    g.part("Foot Rail", build("Bed Rail", rings, "X", seed=seed + 3), "main", (0, -outer_l / 2 + thick / 2, rail_z), material=main_mat)
    rings = slab(lambda q: rounded_rect(outer_w + 0.06 - 2 * q, 0.042 - 2 * q, 0.012, 5), 0.86, 0.010, 0.006, 5)
    g.part("Headboard", build("Bed Headboard", rings, "X", ("Z", even_cuts(0.86, 0.17)), seed + 4), "main", (0, outer_l / 2 + 0.021, 0.18 + 0.43), rotation=(math.radians(-4), 0, 0), material=main_mat)
    rings = slab(lambda q: rounded_rect(w - 2 * q, length - 2 * q, 0.01, 3), 0.02, 0.002, 0.002, 2)
    g.part("Base", build("Bed Base", rings, "X", ("Y", even_cuts(length, 0.11)), seed + 5), "accent", (0, 0, 0.255), material=leg_mat)
    index = 0
    for sx in (-1, 1):
        for sy in (-1, 1):
            index += 1
            mesh = tapered_leg("Bed Leg", 0.19, 0.062, 0.040, 0.01, sx, sy, seed + 6 + index)
            g.part(f"Leg {index}", mesh, "accent", (sx * (outer_w / 2 - 0.07), sy * (outer_l / 2 - 0.09), 0.19), material=leg_mat)
    g.part("Mattress", cushion("Bed Mattress", w - 0.015, length - 0.015, 0.24, corner=0.09, power=11, res=36, seed=seed, grain="X"), "detail", (0, 0, 0.385), material=white, weighted=False)
    duvet = cushion("Bed Duvet", w + 0.13, length * 0.70, 0.20, corner=0.10, power=7, res=64, wave=0.012, seed=seed + 2, grain="X", flat_bottom=True)
    g.part("Duvet", duvet, "detail", (0, -length * 0.15 - 0.015, 0.455), material=linen, weighted=False)
    fold = cushion("Bed Fold", w + 0.135, 0.30, 0.085, corner=0.12, power=4, res=48, wave=0.006, seed=seed + 5, grain="X")
    g.part("Fold", fold, "detail", (0, length * 0.20 + 0.02, 0.545), material=white, weighted=False)
    for i, sx in enumerate((-1, 1)):
        mesh = cushion("Bed Pillow", 0.70, 0.44, 0.19, corner=-0.16, power=2.3, res=34, wave=0.008, seed=seed + 7 + i, grain="X")
        g.part(f"Pillow {i + 1}", mesh, "detail", (sx * 0.385, length / 2 - 0.27, 0.600), rotation=(math.radians(17), 0, math.radians(-3 * sx)), material=pillow, weighted=False)
    return g.root


def create_lamp(scene, names, main=None, accent=None, seed=0):
    shade_mat = look_material(main, "fabric", "#efe3cd", glow=0.55)
    metal = look_material(accent, "metal", "#3a3835")
    bulb_mat = make_material("emission", "#ffd6a1")
    g = Group(scene, "Lamp", names)
    g.part("Base", build("Lamp Base", slab(lambda q: circle(0.15 - q, 72), 0.022, 0.006, 0.002, 5), "X", seed=seed), "accent", (0, 0, 0.011), material=metal)
    collar = [[Vector((x, y, z)) for x, y in circle(r, 32)] for z, r in ((0.020, 0.024), (0.030, 0.021), (0.045, 0.012), (0.060, 0.0095))]
    g.part("Collar", build("Lamp Collar", collar, "Z", seed=seed), "accent", material=metal)
    pole = [[Vector((x, y, z)) for x, y in circle(0.0085, 24)] for z in (0.05, 0.5, 1.0, 1.40)]
    g.part("Pole", build("Lamp Pole", pole, "Z", seed=seed), "accent", material=metal)
    socket = [[Vector((x, y, z)) for x, y in circle(r, 32)] for z, r in ((1.395, 0.012), (1.40, 0.019), (1.445, 0.019), (1.45, 0.016))]
    g.part("Socket", build("Lamp Socket", socket, "Z", seed=seed), "accent", material=metal)
    for i in range(3):
        a = 2 * math.pi * i / 3
        out = Vector((math.cos(a), math.sin(a), 0))
        spoke = sweep([out * 0.012 + Vector((0, 0, 1.44)), out * 0.09 + Vector((0, 0, 1.47)), out * 0.149 + Vector((0, 0, 1.52))], lambda _i, _t: circle(0.002, 8))
        g.part(f"Spoke {i + 1}", build("Lamp Spoke", spoke, "X", seed=seed), "accent", material=metal)
    low, high, r_low, r_high, wall = 1.28, 1.56, 0.205, 0.150, 0.0022
    rings = [[Vector((x, y, z)) for x, y in circle(r, 96)] for z, r in ((low, r_low - wall), (low, r_low), (high, r_high), (high, r_high - wall))]
    shade = g.part("Shade", build("Lamp Shade", rings, "ring", seed=seed, loop=True), "main", material=shade_mat, weighted=False)
    shade.data.set_sharp_from_angle(angle=math.radians(40))
    shade["nx_glow"] = 0.55
    bulb = cushion("Lamp Bulb", 0.06, 0.06, 0.075, corner=1.0, power=2, res=16)
    g.part("Bulb", bulb, "detail", (0, 0, 1.482), material=bulb_mat, weighted=False)
    light = bpy.data.lights.new("Lamp Light", "POINT")
    light.energy, light.color, light.shadow_soft_size = 75.0, (1.0, 0.74, 0.46), 0.035
    lamp = bpy.data.objects.new(f"{g.root.name} Light", light)
    lamp["nx_part"], lamp["nx_label"] = "detail", "light"
    lamp.parent, lamp.location = g.root, (0, 0, 1.40)
    scene.collection.objects.link(lamp)
    names.append(lamp.name)
    # The light sits inside the stem and bulb; without this they would swallow it.
    for obj in g.root.children:
        if obj.type == "MESH" and obj["nx_label"] not in ("base", "shade"):
            obj.visible_shadow = False
    return g.root


FURNITURE = {"chair": create_chair, "shelf": create_shelf, "bed": create_bed, "lamp": create_lamp}


def _arabic_forms():
    table = {}
    for code in range(0xFE70, 0xFEFD):
        parts = unicodedata.decomposition(chr(code)).split()
        if parts and parts[0] in ("<isolated>", "<final>", "<initial>", "<medial>"):
            table.setdefault("".join(chr(int(p, 16)) for p in parts[1:]), {})[parts[0][1:-1]] = chr(code)
    return table


def shape_arabic(text):
    """Blender's text objects place characters left to right without joining them, so Arabic must arrive already
    joined (presentation forms) and in visual order. Latin words and numbers keep their own direction."""
    if not any("\u0590" <= c <= "\u08ff" for c in text):
        return text
    forms = _arabic_forms()
    lines = []
    for line in text.split("\n"):
        chars = [c for c in line if unicodedata.category(c) != "Mn"]
        units, i = [], 0
        while i < len(chars):
            pair = "".join(chars[i:i + 2])
            step = 2 if len(pair) == 2 and pair[0] == "\u0644" and pair in forms else 1
            units.append("".join(chars[i:i + step]))
            i += step
        joins_next = lambda k: 0 <= k < len(units) and "initial" in forms.get(units[k], {})
        joins_prev = lambda k: 0 <= k < len(units) and "final" in forms.get(units[k], {})
        out = []
        for k, unit in enumerate(units):
            before, after = joins_next(k - 1) and joins_prev(k), joins_next(k) and joins_prev(k + 1)
            form = "medial" if before and after else "final" if before else "initial" if after else "isolated"
            out.append(forms.get(unit, {}).get(form, unit))
        mirrored = "".join(out)[::-1].translate(str.maketrans("()[]<>«»", ")(][><»«"))
        lines.append(re.sub(r"[0-9A-Za-z\u00c0-\u024f\u0660-\u0669](?:[0-9A-Za-z\u00c0-\u024f\u0660-\u0669 .,:'/%+-]*[0-9A-Za-z\u00c0-\u024f\u0660-\u0669])?", lambda m: m.group()[::-1], mirrored))
    return "\n".join(lines)


def create_primitive(scene, names, kind, name=None, text=None, scale=None, look=None, seed=0):
    size = 1.0
    if kind == "text":
        body = text or name or "LAMH"
        curve = bpy.data.curves.new(name or "Text", "FONT")
        curve.body = shape_arabic(body)
        curve.size, curve.extrude, curve.bevel_depth, curve.bevel_resolution = 0.5, 0.055, 0.007, 3
        curve.align_x = "CENTER"
        if any(ord(c) > 0x2AF for c in body):
            font = next((p for p in (os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts", f) for f in ("segoeuib.ttf", "tahomabd.ttf", "arialbd.ttf")) if os.path.exists(p)), None)
            if font:
                curve.font = bpy.data.fonts.load(font, check_existing=True)
        obj = bpy.data.objects.new(name or "Text", curve)
        obj.rotation_euler = (math.pi / 2, 0, 0)
        obj["nx_text"] = body
        lift = 0.0
    else:
        label = name or kind.capitalize()
        if kind == "cube":
            mesh = build(label, slab(lambda i: rounded_rect(size - 2 * i, size - 2 * i, 0.03, 5), size, 0.03, 0.03, 5), "X", seed=seed)
            lift = size / 2
        elif kind == "cylinder":
            mesh = build(label, slab(lambda i: circle(0.5 - i, 96), size, 0.02, 0.02, 5), "Z", seed=seed)
            lift = size / 2
        elif kind == "cone":
            rings = [[Vector((x, y, z)) for x, y in circle(r, 96)] for z, r in ((0, 0.485), (0.004, 0.495), (0.015, 0.5), (0.03, 0.494), (0.985, 0.012), (0.996, 0.006), (1.0, 0.001))]
            mesh = build(label, rings, "Z", seed=seed)
            lift = 0.0
        elif kind == "torus":
            rings = [[Vector(((0.38 + 0.12 * math.cos(b)) * math.cos(a), (0.38 + 0.12 * math.cos(b)) * math.sin(a), 0.12 * math.sin(b))) for a in (2 * math.pi * i / 96 for i in range(96))] for b in (2 * math.pi * j / 40 for j in range(40))]
            mesh = build(label, rings, "ring", seed=seed, loop=True)
            lift = 0.12
        elif kind == "sphere":
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=48, radius=0.5)
            mesh = finish(label, bm, "X", None, seed)
            lift = 0.5
        elif kind == "plane":
            bm = bmesh.new()
            bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1.0)
            mesh = finish(label, bm, "X", None, seed)
            lift = 0.002
        elif kind == "monkey":
            bm = bmesh.new()
            bmesh.ops.create_monkey(bm)
            bmesh.ops.scale(bm, vec=(0.5, 0.5, 0.5), verts=bm.verts)
            mesh = finish(label, bm, "Z", None, seed)
            lift = -min(v.co.z for v in mesh.vertices)
        else:
            raise ValueError(f"unknown primitive {kind}")
        obj = bpy.data.objects.new(label, mesh)
    scene.collection.objects.link(obj)
    names.append(obj.name)
    if kind in ("cube", "cylinder", "cone"):
        obj.modifiers.new("Weighted Normal", "WEIGHTED_NORMAL").keep_sharp = True
    if kind == "monkey":
        sub = obj.modifiers.new("Subdivision", "SUBSURF")
        sub.levels = sub.render_levels = 2
    obj["nx_group"] = True
    obj["nx_part"] = "main"
    obj["nx_label"] = kind
    look = look or {}
    kind_of = look.get("material") or "plastic"
    own = kind != "text"
    obj.data.materials.append(make_material(kind_of, look.get("color") or (None if look.get("material") else "#4f7cc4"), look.get("roughness"), own_mesh=own, chosen=bool(look.get("color"))))
    if scale:
        obj.scale = scale
        lift *= scale[2]
    obj["nx_lift"] = lift
    obj.location.z = lift
    return obj


# ───────────────────────────── designed parts ─────────────────────────────


def spline(points, steps=8, closed=False):
    """A soft curve through every point (Catmull-Rom). Works for 2D and 3D."""
    pts = [Vector(p) for p in points]
    if len(pts) < 3:
        return pts
    out = []
    count = len(pts) if closed else len(pts) - 1
    at = (lambda i: pts[i % len(pts)]) if closed else (lambda i: pts[min(max(i, 0), len(pts) - 1)])
    for i in range(count):
        a, b, c, d = at(i - 1), at(i), at(i + 1), at(i + 2)
        # Centripetal knots: no loops or overshoots where the points are unevenly spaced.
        t1 = max((b - a).length, 1e-6) ** 0.5
        t2 = t1 + max((c - b).length, 1e-6) ** 0.5
        t3 = t2 + max((d - c).length, 1e-6) ** 0.5
        for k in range(steps):
            t = t1 + (t2 - t1) * k / steps
            p = a.lerp(b, t / t1)
            q = b.lerp(c, (t - t1) / (t2 - t1))
            r = c.lerp(d, (t - t2) / (t3 - t2))
            u = p.lerp(q, t / t2)
            v = q.lerp(r, (t - t1) / (t3 - t1))
            out.append(u.lerp(v, (t - t1) / (t2 - t1)))
    if not closed:
        out.append(pts[-1])
    return out


def soften(obj, width, angle=38):
    """Real edges are never knife-sharp: they catch the light."""
    if width > 1e-6:
        bevel = obj.modifiers.new("Bevel", "BEVEL")
        bevel.width, bevel.segments, bevel.limit_method, bevel.angle_limit = width, 3, "ANGLE", math.radians(angle)
        bevel.harden_normals = False
    obj.modifiers.new("Weighted Normal", "WEIGHTED_NORMAL").keep_sharp = True


def lathe(name, profile, wall=0.0, smooth=False, seed=0, segments=96):
    """Turned like on a potter's wheel: [radius, height] from the bottom up. `wall` makes a hollow vessel, open at the top."""
    pts = [Vector((max(float(r), 0.0), float(z))) for r, z in profile]
    line = [Vector(p[:2]) for p in (spline(pts, 8) if smooth else pts)]
    for p in line:
        p.x = max(p.x, 0.0)
    if wall > 0:
        inner = []
        for i, p in enumerate(line):
            along = line[min(i + 1, len(line) - 1)] - line[max(i - 1, 0)]
            normal = Vector((-along.y, along.x)).normalized() if along.length > 1e-9 else Vector((-1, 0))
            inner.append(Vector((p.x + normal.x * wall, p.y + normal.y * wall)))
        floor = line[0].y + wall
        kept = [q for q in inner if q.x > wall * 0.5 and q.y >= floor - 1e-6]
        # A straight wall has no point of its own where the floor begins.
        below = [q for q in inner if q.x > wall * 0.5 and q.y < floor - 1e-6]
        if below:
            kept.insert(0, Vector((below[-1].x, floor)))
        inner = kept or [Vector((max(line[-1].x - wall, 1e-4), line[-1].y))]
        # The rim is level and rounded, and the inside ends in a flat floor.
        inner[-1] = Vector((max(line[-1].x - wall, 1e-4), line[-1].y))
        low = min(inner, key=lambda q: q.y)
        line = line + list(reversed(inner)) + [Vector((low.x * 0.6, max(floor, low.y - wall * 0.2)))]
    # A section that ends where it began is a ring, open in the middle.
    loop = len(line) > 3 and (line[0] - line[-1]).length < 1e-7
    if loop:
        line.pop()
    bm = bmesh.new()
    rows = []
    for p in line:
        if p.x < 1e-5:
            rows.append([bm.verts.new((0, 0, p.y))])
        else:
            rows.append([bm.verts.new((p.x * math.cos(2 * math.pi * i / segments), p.x * math.sin(2 * math.pi * i / segments), p.y)) for i in range(segments)])
    for low, high in list(zip(rows, rows[1:])) + ([(rows[-1], rows[0])] if loop else []):
        if len(low) == 1 and len(high) == 1:
            continue
        for i in range(segments):
            j = (i + 1) % segments
            if len(low) == 1:
                bm.faces.new((low[0], high[j], high[i]))
            elif len(high) == 1:
                bm.faces.new((low[i], low[j], high[0]))
            else:
                bm.faces.new((low[i], low[j], high[j], high[i]))
    for ring in () if loop else (rows[0], rows[-1]):
        if len(ring) > 1:
            bm.faces.new(ring)
    return finish(name, bm, "Z", seed=seed)


def tube(name, path, radius, smooth=True, closed=False, flat=1.0, seed=0, sides=20):
    """A bent pipe: handles, branches, cables, rails. `radius` may be a list, one for every point of the path."""
    pts = [Vector(p) for p in path]
    radii = list(radius) if isinstance(radius, (list, tuple)) else [radius] * len(pts)
    radii = (radii + [radii[-1]] * len(pts))[:len(pts)]
    if smooth and len(pts) > 2:
        steps = 8
        line = spline(pts, steps, closed)
        thick = [v.x for v in spline([Vector((r, i, 0)) for i, r in enumerate(radii)], steps, closed)]
    else:
        line, thick = pts, radii
    count = len(line)
    tangents = []
    for i in range(count):
        a = line[(i - 1) % count] if closed else line[max(i - 1, 0)]
        b = line[(i + 1) % count] if closed else line[min(i + 1, count - 1)]
        tangents.append((b - a).normalized() if (b - a).length > 1e-9 else Vector((0, 0, 1)))
    side = tangents[0].orthogonal().normalized()
    if abs(tangents[0].y) < 0.95:
        side = tangents[0].cross(Vector((0, 1, 0))).normalized()
    rings = []
    for i, p in enumerate(line):
        # The frame is carried along, so the pipe never twists.
        side = (side - tangents[i] * side.dot(tangents[i]))
        side = side.normalized() if side.length > 1e-6 else tangents[i].orthogonal().normalized()
        up = tangents[i].cross(side)
        r = max(thick[i], 1e-5)
        rings.append([p + side * r * math.cos(2 * math.pi * k / sides) + up * r * flat * math.sin(2 * math.pi * k / sides) for k in range(sides)])
    return build(name, rings, "X", seed=seed, loop=closed)


def prism(name, outline, height, taper=1.0, smooth=False, seed=0, puff=False):
    """A flat outline given a thickness: fins, signs, gears, roofs, blades. `taper` is the size of the far side."""
    pts = [Vector(p[:2]) for p in outline]
    if smooth:
        pts = [Vector(p[:2]) for p in spline(pts, 6, True)]
    mid = Vector((sum(p.x for p in pts) / len(pts), sum(p.y for p in pts) / len(pts)))
    if puff:
        rings = []
        for i in range(1, 24):
            a = math.pi * (i / 24 - 0.5)
            k = math.cos(a) ** 0.72
            rings.append([Vector((mid.x + (p.x - mid.x) * k, mid.y + (p.y - mid.y) * k, height / 2 * math.sin(a))) for p in pts])
        return build(name, rings, "X", seed=seed)
    bm = bmesh.new()
    low = [bm.verts.new((p.x, p.y, -height / 2)) for p in pts]
    bm.faces.new(low)
    if taper <= 1e-3:
        tip = bm.verts.new((mid.x, mid.y, height / 2))
        for i, v in enumerate(low):
            bm.faces.new((v, low[(i + 1) % len(low)], tip))
    else:
        high = [bm.verts.new((mid.x + (p.x - mid.x) * taper, mid.y + (p.y - mid.y) * taper, height / 2)) for p in pts]
        bm.faces.new(high)
        for i in range(len(low)):
            j = (i + 1) % len(low)
            bm.faces.new((low[i], low[j], high[j], high[i]))
    return finish(name, bm, "X", seed=seed)


def create_part(scene, names, part, seed=0, used=None):
    """One part of a designed model at its true size. Returns every copy that `mirror` and `around` ask for."""
    kind = part["kind"]
    look = {k: part[k] for k in ("color", "material", "roughness") if part.get(k) is not None}
    label = part.get("name") or kind.capitalize()
    place = Vector(part.get("location") or (0, 0, 0))
    turn = Euler([math.radians(v) for v in part.get("rotation") or (0, 0, 0)])
    size = part.get("size")
    if kind in ("lathe", "tube", "prism", "cube", "cylinder"):
        soft = bool(part.get("smooth"))
        if kind == "lathe":
            mesh = lathe(label, part["profile"], part.get("wall") or 0.0, soft, seed)
        elif kind == "tube":
            mesh = tube(label, part["path"], part.get("radius") or 0.01, part.get("smooth") is not False, bool(part.get("closed")), part.get("flat") or 1.0, seed)
        elif kind == "prism":
            mesh = prism(label, part["outline"], part.get("height") or 0.02, 1.0 if part.get("taper") is None else part["taper"], soft, seed, bool(part.get("puff")))
        else:
            w, d, h = (max(abs(v), 1e-4) for v in size or (1, 1, 1))
            least = min(w, d, h)
            r = min(part["round"] if part.get("round") is not None else least * 0.06, least / 2.02)
            if kind == "cube":
                corner = min(r, w / 2, d / 2)
                mesh = build(label, slab(lambda i: rounded_rect(w - 2 * i, d - 2 * i, max(corner - i, 1e-5), 5), h, r, r, 5), "XYZ"[max(range(3), key=lambda k: (w, d, h)[k])], seed=seed)
            else:
                mesh = build(label, slab(lambda i: [(x * (w / 2 - i), y * (d / 2 - i)) for x, y in circle(1, 72)], h, r, r, 5), "Z", seed=seed)
        obj = bpy.data.objects.new(label, mesh)
        scene.collection.objects.link(obj)
        names.append(obj.name)
        if kind in ("lathe", "tube", "prism"):
            span = [max(v.co[k] for v in mesh.vertices) - min(v.co[k] for v in mesh.vertices) for k in range(3)]
            # A thin sheet keeps its thickness, and a vessel its rim.
            least = min([s for s in span if s > 1e-6] + ([part["wall"]] if part.get("wall") else []))
            mesh.set_sharp_from_angle(angle=math.radians(50))
            soften(obj, 0 if kind == "tube" else part["round"] if part.get("round") is not None else min(least * 0.22, max(span) * 0.012))
        else:
            obj.modifiers.new("Weighted Normal", "WEIGHTED_NORMAL").keep_sharp = True
        chosen = look.get("material") or "plastic"
        # Parts that look the same share one material: eighty of them would each be compiled on their own.
        used = {} if used is None else used
        same = (chosen, look.get("color") or (None if look.get("material") else "#4f7cc4"), look.get("roughness"))
        if same not in used:
            used[same] = make_material(*same, chosen=bool(look.get("color")))
        mesh.materials.append(used[same])
        obj.rotation_euler = turn
        obj.location = place
    else:
        own = []
        obj = create_primitive(scene, own, kind, part.get("name"), part.get("text"), None, look, seed)
        names.extend(own)
        bpy.context.view_layer.update()
        box = [Vector(c) for c in obj.bound_box]
        low, high = Vector(map(min, *box)), Vector(map(max, *box))
        extent = high - low
        if kind == "text":
            turn = Euler((math.pi / 2 + turn.x, turn.y, turn.z))
            if size:
                obj.scale = [size[0] / max(extent.x, 1e-5)] * 3
        elif size:
            obj.scale = [max(size[k], 0.001) / extent[k] if extent[k] > 1e-5 else 1 for k in range(3)]
        obj.rotation_euler = turn
        middle = Vector(a * b for a, b in zip((low + high) / 2, obj.scale))
        obj.location = place - turn.to_matrix() @ middle
        obj.pop("nx_group", None)
    obj["nx_part"] = part.get("role") or "part"
    obj["nx_label"] = label.lower()
    made = [obj]
    if part.get("mirror") and obj.type == "MESH":
        twin = obj.copy()
        twin.data = obj.data.copy()
        twin.data.transform(Matrix.Scale(-1, 4, Vector((1, 0, 0))))
        twin.data.flip_normals()
        twin.location.x = -obj.location.x
        twin.rotation_euler = (obj.rotation_euler.x, -obj.rotation_euler.y, -obj.rotation_euler.z)
        scene.collection.objects.link(twin)
        names.append(twin.name)
        made.append(twin)
    count = int(part.get("around") or 1)
    if count > 1:
        for one in list(made):
            matrix = Matrix.LocRotScale(one.location, one.rotation_euler, one.scale)
            for i in range(1, count):
                copy = one.copy()
                copy.matrix_world = Matrix.Rotation(2 * math.pi * i / count, 4, "Z") @ matrix
                scene.collection.objects.link(copy)
                names.append(copy.name)
                made.append(copy)
    return made


# ───────────────────────────── scene queries ─────────────────────────────


def stage_objects(scene):
    collection = bpy.data.collections.get(STAGE)
    return set(collection.objects) if collection else set()


def content(scene):
    """Everything the user would call "the scene": no stage, cameras or loose lights."""
    stage = stage_objects(scene)
    return [o for o in scene.objects if o not in stage and o.type in {"MESH", "CURVE", "FONT", "SURFACE", "META", "CURVES", "POINTCLOUD", "VOLUME", "ARMATURE"}]


def groups(scene):
    return [o for o in scene.objects if o.get("nx_group")]


def family(obj):
    return [obj, *obj.children_recursive]


def bounds(objects):
    """World-space box from evaluated geometry, or None."""
    low, high = Vector((math.inf,) * 3), Vector((-math.inf,) * 3)
    found = False
    graph = bpy.context.evaluated_depsgraph_get()
    for obj in objects:
        if obj.type in {"EMPTY", "LIGHT", "CAMERA"}:
            continue
        evaluated = obj.evaluated_get(graph)
        for corner in evaluated.bound_box:
            p = evaluated.matrix_world @ Vector(corner)
            low = Vector(map(min, low, p))
            high = Vector(map(max, high, p))
            found = True
    return (low, high) if found else None


def free_spot(scene, box, ignore):
    """Offset that puts `box` beside whatever is already in the scene instead of on top of it."""
    taken = []
    seen = set(ignore)
    for obj in content(scene):
        top = obj
        while top.parent:
            top = top.parent
        if top in seen or obj in seen:
            continue
        seen.add(top)
        b = bounds(family(top))
        if b:
            taken.append(b)
    low, high = box
    gap = 0.35
    size = high - low

    def clear(dx, dy):
        return all(low.x + dx - gap >= h.x or high.x + dx + gap <= l.x or low.y + dy - gap >= h.y or high.y + dy + gap <= l.y for l, h in taken)

    if clear(0, 0):
        return Vector((0, 0, 0))
    candidates = [(0.0, 0.0)]
    for l, h in taken:
        candidates += [(h.x + gap - low.x + 1e-4, 0.0), (l.x - gap - high.x - 1e-4, 0.0), (0.0, h.y + gap - low.y + 1e-4), (0.0, l.y - gap - high.y - 1e-4)]
    for k in range(1, 13):
        for i in range(8 * k):
            a = 2 * math.pi * i / (8 * k)
            candidates.append((math.cos(a) * k * (size.x + gap), math.sin(a) * k * (size.y + gap)))
    # Behind the others (+Y) is the last choice: from the usual view it would be hidden.
    open_spots = [c for c in candidates if clear(*c)]
    best = min(open_spots, key=lambda c: (round(math.hypot(*c) + (0.8 if c[1] > 0.01 else 0.0), 3), -c[0]), default=candidates[-1])
    return Vector((*best, 0))


# ───────────────────────────── stage and lighting ─────────────────────────────

# horizon and zenith are what the camera sees; the HDRI (bundled with Blender, CC0) only lights and reflects.
PRESETS = {
    "studio": dict(hdri="studio.exr", power=0.95, horizon="#cdced2", mid="#bcbec4", zenith="#a3a6ae", floor="#c4c4c6",
                   lights=[("AREA", (-1.5, -1.7, 1.9), 70, "#fff4e6", 1.5), ("AREA", (1.9, 0.9, 1.6), 30, "#eef2ff", 1.2), ("AREA", (0.2, 2.0, 1.3), 24, "#ffffff", 0.9)]),
    "soft": dict(hdri="interior.exr", power=1.0, horizon="#e6ded3", mid="#ddd3c6", zenith="#c8bdb0", floor="#d3cabd",
                 lights=[("AREA", (-0.6, -0.8, 2.5), 80, "#fff2e2", 3.2), ("AREA", (1.8, -0.6, 1.4), 24, "#f1f4ff", 2.4)]),
    "day": dict(hdri="courtyard.exr", power=0.9, horizon="#cfe3f2", mid="#93c0e6", zenith="#3f7fc4", floor="#b7b3aa",
                sun=(50, -38, 3.6, "#fff1da", 0.7), lights=[]),
    "sunset": dict(hdri="sunset.exr", power=0.7, horizon="#ffb070", mid="#ee7f72", zenith="#5a4a86", floor="#a08a78",
                   sun=(17, -48, 7.5, "#ff9a4d", 1.6), lights=[("AREA", (0.5, -1.3, 2.4), 62, "#ffe3d2", 2.6), ("AREA", (-0.5, 2.1, 1.2), 34, "#ffa566", 1.2)]),
    "night": dict(hdri="night.exr", power=0.45, horizon="#1f2b47", mid="#131d36", zenith="#080c1a", floor="#3a4054",
                  sun=(38, 140, 0.55, "#8fb0ff", 1.0), lights=[("AREA", (-1.6, 1.5, 1.8), 30, "#7d9eff", 1.4), ("AREA", (1.0, -1.7, 1.5), 30, "#ffd0a0", 0.9)]),
    "dramatic": dict(hdri="studio.exr", power=0.07, horizon="#1b1c20", mid="#101114", zenith="#060607", floor="#2b2c30",
                     lights=[("SPOT", (-1.5, -0.9, 2.2), 620, "#ffe2bd", 0.10), ("AREA", (1.5, 1.7, 1.5), 70, "#8fb4ff", 0.7)]),
}


def _hdri_path(name):
    return os.path.join(bpy.utils.resource_path("LOCAL"), "datafiles", "studiolights", "world", name)


def _stage_collection(scene):
    collection = bpy.data.collections.get(STAGE) or bpy.data.collections.new(STAGE)
    if collection.name not in scene.collection.children:
        scene.collection.children.link(collection)
    return collection


def _world(scene, preset, strength):
    old = scene.world
    world = bpy.data.worlds.new("LAMH World")
    world["nx_preset"] = preset
    p = PRESETS[preset]
    tree = world.node_tree
    tree.nodes.clear()
    g = Graph(tree)
    out = g.add("OutputWorld")
    ambient = g.add("Background", name="NX Ambient")
    image = bpy.data.images.load(_hdri_path(p["hdri"]), check_existing=True)
    if not image.packed_file:
        image.pack()  # keeps the .blend complete when it is moved to another PC
    env = g.add("TexEnvironment", image=image)
    g.put(ambient.inputs[0], env.outputs[0])
    ambient.inputs[1].default_value = p["power"] * strength
    seen = g.add("Background", name="NX Backdrop")
    xyz = g.add("SeparateXYZ")
    g.put(xyz.inputs[0], g.add("TexCoord").outputs["Generated"])
    ramp = g.ramp(xyz.outputs[2], [(0.0, hex_to_linear(p["horizon"])), (0.22, hex_to_linear(p["mid"])), (0.75, hex_to_linear(p["zenith"]))], smooth=False)
    g.put(seen.inputs[0], ramp)
    seen.inputs[1].default_value = 0.6 + 0.4 * min(strength, 2.5)
    mix = g.add("MixShader")
    g.put(mix.inputs[0], g.add("LightPath").outputs["Is Camera Ray"])
    g.put(mix.inputs[1], ambient.outputs[0])
    g.put(mix.inputs[2], seen.outputs[0])
    g.put(out.inputs[0], mix.outputs[0])
    _layout(tree, out)
    # The HDRI's own sun would add a second set of shadows next to ours.
    world.sun_threshold = 0.0
    scene.world = world
    if old and old.get("nx_preset") and old.users == 0:
        bpy.data.worlds.remove(old)


def _floor(collection, preset, strength, center, reach):
    p = PRESETS[preset]
    old = next((o for o in collection.objects if o.get("nx_floor")), None)
    if old:
        mesh = old.data
        bpy.data.objects.remove(old)
        bpy.data.meshes.remove(mesh)
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=120, segments=96)
    mesh = bpy.data.meshes.new("LAMH Floor")
    bm.to_mesh(mesh)
    bm.free()
    floor = bpy.data.objects.new("LAMH Floor", mesh)
    floor["nx_floor"] = True
    floor.hide_select = True
    floor.location = (center.x, center.y, -0.0005)
    collection.objects.link(floor)
    mat = bpy.data.materials.new("NX floor")
    mat.diffuse_color = (*hex_to_linear(p["floor"]), 1)
    tree = mat.node_tree
    tree.nodes.clear()
    g = Graph(tree)
    out = g.add("OutputMaterial")
    bsdf = g.add("BsdfPrincipled")
    where = g.add("TexCoord").outputs["Object"]
    grain = g.noise(where, 1.3, 4.0)
    base = g.mix(g.range(grain, 0.3, 0.7, 0.0, 0.10), (*hex_to_linear(p["floor"]), 1), (0, 0, 0, 1))
    g.put(bsdf.inputs["Base Color"], base)
    g.put(bsdf.inputs["Roughness"], g.range(grain, 0.3, 0.7, 0.46, 0.60))
    bsdf.inputs["Specular IOR Level"].default_value = 0.35
    far = g.add("Emission")
    far.inputs[0].default_value = (*hex_to_linear(p["horizon"]), 1)
    far.inputs[1].default_value = 0.6 + 0.4 * min(strength, 2.5)
    distance = g.add("VectorMath", operation="LENGTH")
    g.put(distance.inputs[0], where)
    # The floor dissolves into the horizon, so there is no hard line behind the subject.
    haze = g.range(distance.outputs["Value"], reach * 1.25, reach * 5.5, 0.0, 1.0, smooth=True)
    haze = g.math("MULTIPLY", haze, g.add("LightPath").outputs["Is Camera Ray"])
    mix = g.add("MixShader")
    g.put(mix.inputs[0], haze)
    g.put(mix.inputs[1], bsdf.outputs[0])
    g.put(mix.inputs[2], far.outputs[0])
    g.put(out.inputs[0], mix.outputs[0])
    _layout(tree, out)
    mesh.materials.append(mat)
    return floor


def apply_lighting(scene, preset, strength=1.0):
    p = PRESETS[preset]
    collection = _stage_collection(scene)
    for obj in list(collection.objects):
        if obj.type == "LIGHT":
            data = obj.data
            bpy.data.objects.remove(obj)
            bpy.data.lights.remove(data)
    _world(scene, preset, strength)
    box = bounds(content(scene)) or (Vector((-0.8, -0.5, 0)), Vector((0.8, 0.5, 0.8)))
    center = (box[0] + box[1]) / 2
    reach = max((box[1] - box[0]).length / 2, 0.45)
    _floor(collection, preset, strength, center, reach)

    def place(name, data, position, target):
        obj = bpy.data.objects.new(name, data)
        obj.location = position
        obj.rotation_euler = (target - position).to_track_quat("-Z", "Y").to_euler()
        collection.objects.link(obj)

    if "sun" in p:
        elevation, azimuth, energy, color, angle = p["sun"]
        data = bpy.data.lights.new("LAMH Sun", "SUN")
        data.energy, data.color, data.angle = energy * strength, hex_to_linear(color), math.radians(angle)
        e, a = math.radians(elevation), math.radians(azimuth)
        direction = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
        place("LAMH Sun", data, center + direction * reach * 4, center)
    for i, (kind, offset, power, color, size) in enumerate(p["lights"]):
        data = bpy.data.lights.new(f"LAMH {kind.title()} {i + 1}", kind)
        # Power follows the square of the distance so a cup and a bed are lit the same.
        data.energy, data.color = power * strength * reach * reach * 1.6, hex_to_linear(color)
        if kind == "AREA":
            data.shape, data.size = "DISK", size * reach
        else:
            data.spot_size, data.spot_blend, data.shadow_soft_size = math.radians(48), 0.55, size * reach
        position = Vector((center.x, center.y, box[0].z)) + Vector(offset) * reach * 1.45
        place(data.name, data, position, center)
    scene["nx_lighting"] = preset
    scene["nx_lighting_strength"] = strength
    eevee = scene.eevee
    eevee.use_raytracing = True
    eevee.use_shadows = True
    for look in ("AgX - Medium High Contrast", "Medium High Contrast"):
        try:
            scene.view_settings.look = look
            break
        except TypeError:
            continue


def read_lighting(scene):
    collection = bpy.data.collections.get(STAGE)
    lights = [o.name for o in collection.objects if o.type == "LIGHT"] if collection else []
    world = scene.world.get("nx_preset") if scene.world else None
    return {"preset": world, "lights": len(lights)}


def tidy(scene):
    """Drops our own unused materials so repeated colour changes leave nothing behind."""
    for mat in [m for m in bpy.data.materials if m.users == 0 and (m.get("nx_kind") or m.name.startswith("NX floor"))]:
        bpy.data.materials.remove(mat)


# ───────────────────────────── camera ─────────────────────────────

ANGLES = {  # yaw from the front, elevation, degrees
    "front": (0, 8), "side": (90, 8), "top": (0, 89.5), "three_quarter": (34, 19), "low": (28, 3),
}


def view_direction(angle):
    yaw, elevation = map(math.radians, ANGLES[angle])
    return Vector((math.sin(yaw) * math.cos(elevation), -math.cos(yaw) * math.cos(elevation), math.sin(elevation)))


def frame_camera(scene, angle="three_quarter", lens=None, margin=1.16):
    """Places the LAMH camera so that every corner of the scene's content fits, with a little air around it."""
    camera = bpy.data.objects.get(CAMERA)
    if camera is None or camera.type != "CAMERA":
        camera = bpy.data.objects.new(CAMERA, bpy.data.cameras.new(CAMERA))
        scene.collection.objects.link(camera)
    data = camera.data
    data.lens = lens or 62
    data.clip_end = 500
    box = bounds(content(scene)) or (Vector((-0.5, -0.5, 0)), Vector((0.5, 0.5, 1)))
    low, high = box
    center = (low + high) / 2
    direction = view_direction(angle)
    rotation = (-direction).to_track_quat("-Z", "Y")
    if angle == "top":
        rotation = Quaternion((1, 0, 0, 0))
    render = scene.render
    aspect = (render.resolution_x * render.pixel_aspect_x) / (render.resolution_y * render.pixel_aspect_y)
    half = data.sensor_width / 2 / data.lens
    tan_x, tan_y = (half, half / aspect) if aspect >= 1 else (half * aspect, half)
    inverse = rotation.inverted()
    corners = [inverse @ (Vector((x, y, z)) - center) for x in (low.x, high.x) for y in (low.y, high.y) for z in (low.z, high.z)]
    distance = max(max(abs(c.x) / tan_x, abs(c.y) / tan_y) * margin + c.z for c in corners)
    camera.location = center + direction * max(distance, 0.1)
    if angle != "top" and camera.location.z < 0.04 and low.z >= -0.001:
        camera.location.z = 0.04
    camera.rotation_mode = "XYZ"
    camera.rotation_euler = rotation.to_euler()
    scene.camera = camera
    return camera


def camera_sees(scene, camera):
    """Share of the content's bounding corners inside the camera frame, measured rather than assumed."""
    box = bounds(content(scene))
    if not box:
        return None
    bpy.context.view_layer.update()
    render = scene.render
    projection = camera.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(), x=render.resolution_x, y=render.resolution_y)
    full = projection @ camera.matrix_world.inverted()
    inside = 0
    for x in (box[0].x, box[1].x):
        for y in (box[0].y, box[1].y):
            for z in (box[0].z, box[1].z):
                p = full @ Vector((x, y, z, 1))
                inside += p.w > 0 and abs(p.x / p.w) <= 1.001 and abs(p.y / p.w) <= 1.001
    return inside / 8


def look_rotation(angle="three_quarter"):
    return (-view_direction(angle)).to_track_quat("-Z", "Y")
