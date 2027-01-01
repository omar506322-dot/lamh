"""Makes a realistic person and saves them as a .blend of their own, in a Blender nobody sees.

The body comes from MPFB (MakeHuman for Blender), the skins, hair and clothes from MakeHuman's CC0 collection.
Both live in LAMH's own folder; the user's Blender and its settings are never touched.
Run as: blender -b --python nexora_human.py -- '{"out": "...", "assets": "...", ...}'
"""
import json
import math
import os
import random
import sys
import traceback

import bmesh
import bpy
import numpy
from mathutils import Matrix, Vector

MALE = {
    "casual": ["male_casualsuit06", "male_casualsuit01", "male_casualsuit05", "male_casualsuit03"],
    "formal": ["male_elegantsuit01"], "work": ["male_worksuit01"], "sport": ["male_casualsuit06"],
}
FEMALE = {
    "casual": ["female_casualsuit01"], "formal": ["female_elegantsuit01"], "work": ["male_worksuit01"], "sport": ["female_casualsuit01"],
}
SHOES = {"casual": "shoes01", "formal": "shoes04", "work": "shoes06", "sport": "shoes05"}
SKIRTS = {"female_elegantsuit01": "shoes03"}
HAIR = {
    "male": {"short": "short02", "long": "long01", "curly": "afro01", "tied": "ponytail01"},
    "female": {"short": "bob01", "long": "long01", "curly": "afro01", "tied": "ponytail01", "braid": "braid01"},
}
HAIR_COLORS = {
    "black": ((0.004, 0.003, 0.003), (0.045, 0.035, 0.03)), "brown": ((0.02, 0.009, 0.004), (0.16, 0.075, 0.035)),
    "blond": ((0.16, 0.085, 0.03), (0.72, 0.5, 0.25)), "red": ((0.07, 0.012, 0.004), (0.42, 0.11, 0.035)),
    "grey": ((0.09, 0.09, 0.09), (0.48, 0.48, 0.47)), "white": ((0.4, 0.4, 0.39), (0.9, 0.9, 0.88)),
}
RACES = {"light": "caucasian", "medium": "asian", "dark": "african"}


def curve(points, x):
    """Straight lines between the points."""
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        if x <= x2:
            return y1 + (y2 - y1) * max(0.0, x - x1) / (x2 - x1)
    return points[-1][1]


def describe(a):
    """What was asked for, in the words of MPFB."""
    male = a.get("gender", "male") == "male"
    sex = "male" if male else "female"
    years = float(a.get("age", 28))
    grown = years >= 16
    build = a.get("build", "average")
    race = RACES[a.get("skin", "light")]
    shares = {r: (0.86 if r == race else 0.07) for r in RACES.values()}
    body = {
        "gender": 1.0 if male else 0.0,
        "age": curve([(1, 0.0), (10, 0.1875), (25, 0.5), (90, 1.0)], years),
        "muscle": {"slim": 0.45, "average": 0.55, "athletic": 0.8, "muscular": 1.0, "heavy": 0.5}[build],
        "weight": {"slim": 0.35, "average": 0.5, "athletic": 0.5, "muscular": 0.62, "heavy": 0.92}[build],
        "height": 0.5, "proportions": 0.75, "cupsize": 0.45, "firmness": 0.6, "race": shares,
    }
    period = "young" if years < 40 else "middleage" if years < 62 else "old"
    outfit = a.get("outfit", "casual")
    choice = random.Random(a.get("seed", 1))
    clothes = choice.choice((MALE if male else FEMALE)[outfit])
    hair = a.get("hair", "short" if male else "long")
    wears = [clothes, SKIRTS.get(clothes, SHOES[outfit])] + (["fedora01"] if a.get("hat") else [])
    info = {
        "phenotype": body, "rig": "default", "eyes": "high-poly/high-poly.mhclo",
        "eyebrows": "eyebrow%s/eyebrow%s.mhclo" % (("010",) * 2 if male else ("006",) * 2),
        "eyelashes": "eyelashes02/eyelashes02.mhclo" if male else "eyelashes04/eyelashes04.mhclo",
        "teeth": "teeth_base/teeth_base.mhclo", "tongue": "tongue01/tongue01.mhclo",
        "hair": "" if hair == "none" else "{0}/{0}.mhclo".format(HAIR[sex].get(hair, HAIR[sex]["short"])),
        "clothes": ["{0}/{0}.mhclo".format(c) for c in wears],
        "skin_mhmat": "{0}/{0}.mhmat".format("%s_%s_%s" % (period, race, sex)),
        "skin_material_type": "ENHANCED_SSS",
    }
    color = a.get("hairColor") or ("white" if years >= 75 else "grey" if years >= 58 else "brown" if race == "caucasian" else "black")
    return info, color, grown


def dye(obj, color):
    """Keeps the strands of the texture and gives them another colour."""
    dark, light = HAIR_COLORS[color]
    for slot in obj.material_slots:
        tree = slot.material and slot.material.node_tree
        if not tree:
            continue
        for link in list(tree.links):
            if link.from_node.type != "TEX_IMAGE" or link.from_socket.name != "Color" or link.to_socket.type != "RGBA":
                continue
            grey, ramp = tree.nodes.new("ShaderNodeRGBToBW"), tree.nodes.new("ShaderNodeValToRGB")
            ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (*dark, 1), (*light, 1)
            ramp.color_ramp.elements[1].position = 0.55
            source, target = link.from_socket, link.to_socket
            tree.links.new(source, grey.inputs[0])
            tree.links.new(grey.outputs[0], ramp.inputs[0])
            tree.links.new(ramp.outputs[0], target)


def turn(rig, bone, axis, degrees):
    """Turns a bone where it hangs now, around an axis of the world, or around itself ("own")."""
    pose = rig.pose.bones.get(bone)
    if not pose:
        return
    bpy.context.view_layer.update()
    head = pose.matrix.to_translation()
    around = pose.matrix.to_3x3().col[1].normalized() if axis == "own" else axis
    pose.matrix = Matrix.Translation(head) @ Matrix.Rotation(math.radians(degrees), 4, around) @ Matrix.Translation(-head) @ pose.matrix
    bpy.context.view_layer.update()


def strike(rig, pose):
    """The body is made with its arms out; people stand otherwise. Left is +X, the face looks to -Y."""
    if pose == "arms_out":
        return
    for side, s in (("L", 1), ("R", -1)):
        if pose == "wave" and side == "R":
            turn(rig, "upperarm01.R", "Y", 25)
            turn(rig, "lowerarm01.R", "Y", 95)
            continue
        # The shoulder goes down a little with the arm, otherwise it bulges.
        turn(rig, "clavicle." + side, "Y", s * 4)
        turn(rig, "upperarm01." + side, "Y", s * 24)
        turn(rig, "upperarm02." + side, "Y", s * 13)
        turn(rig, "lowerarm01." + side, "X", 6)
        turn(rig, "lowerarm01." + side, "own", s * TWIST)
        turn(rig, "lowerarm02." + side, "own", s * TWIST)
        turn(rig, "wrist." + side, "Y", s * -6)
    for side, s in (("L", 1), ("R", -1)):
        if pose == "walk":
            turn(rig, "upperleg01." + side, "Y", s * 6)
            turn(rig, "upperleg01." + side, "X", s * -22)
            turn(rig, "lowerleg01." + side, "X", 6 if s > 0 else 26)
            turn(rig, "foot." + side, "X", 10 if s > 0 else 6)
            turn(rig, "upperarm01." + side, "X", s * 20)
            turn(rig, "lowerarm01." + side, "X", -14)
        else:
            turn(rig, "upperleg01." + side, "Y", s * 4)
            turn(rig, "foot." + side, "Y", s * -4)


TWIST = 17


def plain(obj):
    """The shirt without the badge of the collection: cloth from beside it goes over it."""
    for slot in obj.material_slots:
        for node in slot.material.node_tree.nodes if slot.material else ():
            image = node.image if node.type == "TEX_IMAGE" else None
            if not image or image.name != "female_casualsuit01_diffuse.png":
                continue
            width, height = image.size
            px = numpy.empty(width * height * 4, numpy.float32)
            image.pixels.foreach_get(px)
            px = px.reshape(height, width, 4)
            x1, x2, y1, y2 = (int(v * n) for v, n in ((0.706, width), (0.874, width), (0.682, height), (0.85, height)))
            aside = int(0.172 * width)
            edge = max(4, width // 100)
            soft = numpy.ones((y2 - y1, x2 - x1), numpy.float32)
            for i in range(edge):
                soft[i, :] = numpy.minimum(soft[i, :], i / edge)
                soft[-1 - i, :] = numpy.minimum(soft[-1 - i, :], i / edge)
                soft[:, i] = numpy.minimum(soft[:, i], i / edge)
                soft[:, -1 - i] = numpy.minimum(soft[:, -1 - i], i / edge)
            soft = soft[..., None]
            px[y1:y2, x1:x2] = px[y1:y2, x1:x2] * (1 - soft) + px[y1:y2, x1 - aside:x2 - aside] * soft
            image.pixels.foreach_set(px.ravel())
            image.update()
            image.pack()


def hide_socks(obj):
    """Under trousers the socks would come through the cloth."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    world = obj.matrix_world
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if (world @ v.co).z > 0.135], context="VERTS")
    mesh.to_mesh(obj.data)
    mesh.free()


def main(a):
    from bl_ext.user_default.mpfb.services import HumanService
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    info, color, grown = describe(a)
    settings = HumanService.get_default_deserialization_settings()
    body = HumanService.deserialize_from_dict(info, settings)
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    hair = os.path.basename(info["hair"]).split(".")[0]
    for o in bpy.data.objects:
        if hair and o.type == "MESH" and o.name.endswith(hair):
            dye(o, color)
        if o.type == "MESH" and "casualsuit01" in o.name:
            plain(o)
        if o.type == "MESH" and ".shoes" in o.name and grown and "female_elegant" not in str(info["clothes"]):
            hide_socks(o)
    strike(rig, a.get("pose", "stand"))
    bpy.context.view_layer.update()
    # Height is given in centimetres: the whole figure is scaled, so the clothes fit as before.
    graph = bpy.context.evaluated_depsgraph_get()

    def corners(o):
        e = o.evaluated_get(graph)
        return [e.matrix_world @ v.co for v in e.to_mesh().vertices]

    skin = corners(body)
    tall = max(v.z for v in skin) - min(v.z for v in skin)
    if a.get("height"):
        rig.scale *= float(a["height"]) / 100 / tall
        bpy.context.view_layer.update()
        graph = bpy.context.evaluated_depsgraph_get()
    low = min(v.z for o in bpy.data.objects if o.type == "MESH" for v in corners(o))
    rig.location.z -= low
    name = a.get("name") or ("Man" if a.get("gender", "male") == "male" else "Woman")
    people = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(people)
    for o in list(bpy.data.objects):
        for c in list(o.users_collection):
            c.objects.unlink(o)
        people.objects.link(o)
        o.name = name + "." + ("rig" if o.type == "ARMATURE" else "body" if o == body else o.name.split(".", 1)[-1])
        for m in o.modifiers:
            if m.type == "SUBSURF":
                m.levels = 1
    rig.hide_viewport = False
    rig.show_in_front = False
    rig.data.display_type = "WIRE"
    rig.hide_set(True)
    for image in bpy.data.images:
        if image.source == "FILE" and not image.packed_file:
            image.pack()
    bpy.ops.wm.save_as_mainfile(filepath=a["out"], compress=True, check_existing=False)
    size = [round(max(v[i] for o in people.objects if o.type == "MESH" for v in corners(o)) - min(v[i] for o in people.objects if o.type == "MESH" for v in corners(o)), 3) for i in range(3)] if a.get("measure") else None
    say("done", file=a["out"], collection=name, rig=rig.name, size=size, clothes=info["clothes"], skin=info["skin_mhmat"])


def say(event, **more):
    print("NEXORA " + json.dumps({"event": event, **more}), flush=True)


if __name__ == "__main__":
    try:
        import addon_utils
        addon_utils.enable("bl_ext.user_default.mpfb", default_set=True)
        main(json.loads(sys.argv[sys.argv.index("--") + 1]))
    except BaseException as error:
        say("error", message=f"{type(error).__name__}: {error}", traceback=traceback.format_exc()[-3000:])
        sys.exit(1)
