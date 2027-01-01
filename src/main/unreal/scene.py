# LAMH's own batch for the editor's ProgrammaticToolset (UE 5.8). DATA is set by the app below this text; no model writes here.
# Every run is one undo step, and the editor takes all of it back when something fails on the way.
import json, math

SCENE, ACTOR, OBJECT, ASSET = ["editor_toolset.toolsets." + t for t in ("scene.SceneTools.", "actor.ActorTools.", "object.ObjectTools.", "asset.AssetTools.")]
MODEL = "editor_toolset.toolsets.static_mesh.StaticMeshTools."
MATERIAL, INSTANCE = ["editor_toolset.toolsets." + t for t in ("material.MaterialTools.", "material_instance.MaterialInstanceTools.")]
APP = "EditorToolset.EditorAppToolset."
FOLDER = "/Game/LAMH"
TAG = "LAMH"

def call(tool, **args):
    out = execute_tool(tool, json.dumps(args))
    return out["returnValue"] if isinstance(out, dict) and "returnValue" in out else None

def ref(path):
    return {"refPath": path}

def vec(x, y, z):
    return {"x": x, "y": y, "z": z}

def xform(at, yaw=0, pitch=0, roll=0, scale=(1, 1, 1)):
    return {"location": vec(*at), "rotation": {"pitch": pitch, "yaw": yaw, "roll": roll}, "scale": vec(*scale)}

def xyz(v):
    return [v["x"], v["y"], v["z"]]

# ── materials ──

def master(finish):
    """One material per kind of surface, made once per project; every colour is an instance of it. The engine's own files stay as they are."""
    name = {"matte": "M_LAMH_Solid", "glossy": "M_LAMH_Solid", "metal": "M_LAMH_Metal", "glow": "M_LAMH_Glow", "glass": "M_LAMH_Glass"}[finish]
    path = "%s/%s.%s" % (FOLDER, name, name)
    if call(ASSET + "exists", path=path):
        return path
    m = call(MATERIAL + "create_material", folder_path=FOLDER, asset_name=name)
    def node(kind, y, **props):
        e = call(MATERIAL + "add_expression", material_or_function=m, expression_class=ref("/Script/Engine.MaterialExpression" + kind), x=-400, y=y)
        call(OBJECT + "set_properties", instance=e, values=json.dumps(props))
        return e
    def out(e, prop):
        call(MATERIAL + "connect_to_output", expression=e, output_name="", material_property=prop)
    call(OBJECT + "set_properties", instance=m, values=json.dumps({"bUsedWithInstancedStaticMeshes": True}))
    color = node("VectorParameter", 0, ParameterName="Color", DefaultValue={"r": 0.8, "g": 0.8, "b": 0.8, "a": 1})
    if finish == "glass":
        call(OBJECT + "set_properties", instance=m, values=json.dumps({"BlendMode": "BLEND_Translucent", "TranslucencyLightingMode": "TLM_SurfacePerPixelLighting"}))
        out(node("Constant", 400, R=0.35), "MP_Opacity")
    if finish == "glow":
        bright = node("Multiply", 400, ConstB=12)
        call(MATERIAL + "connect_expressions", from_expression=color, from_output_name="", to_expression=bright, to_input_name="A")
        out(bright, "MP_EmissiveColor")
    out(color, "MP_BaseColor")
    out(node("Constant", 200, R=1 if finish == "metal" else 0), "MP_Metallic")
    out(node("ScalarParameter", 300, ParameterName="Roughness", DefaultValue=0.25), "MP_Roughness")
    call(MATERIAL + "recompile", material_or_function=m)
    return path

def material(m):
    name = "MI_" + m["name"]
    path = "%s/Materials/%s.%s" % (FOLDER, name, name)
    made = ref(path) if call(ASSET + "exists", path=path) else call(INSTANCE + "create", folder_path=FOLDER + "/Materials", asset_name=name, parent=ref(master(m["finish"])))
    # Set every time: a run that failed half way is taken back, but the file it made stays without its colour.
    r, g, b = m["color"]
    call(INSTANCE + "set_vector_parameter", instance=made, name="Color", value={"r": r, "g": g, "b": b, "a": 1})
    call(INSTANCE + "set_scalar_parameter", instance=made, name="Roughness", value={"matte": 0.75, "glossy": 0.15, "metal": 0.25, "glow": 0.5, "glass": 0.05}[m["finish"]])
    return path

def paint(component, path):
    call(OBJECT + "set_properties", instance=component, values=json.dumps({"OverrideMaterials": [path]}))

# ── finding and placing ──

NOISE = ("LandscapeStreamingProxy", "HLOD", "WorldSettings", "Brush", "WorldDataLayers", "BuoyancyManager", "DefaultPhysicsVolume", "GameplayDebugger", "WorldPartition", "AbstractNavData", "RecastNavMesh", "Actor", "NavigationData", "ChaosDebug")

def label(a):
    return call(ACTOR + "get_label", actor=a)

def everything(name="", tag=""):
    found = []
    for a in call(SCENE + "find_actors", name=name, tag=tag, collision_channels=[]) or []:
        l = label(a)
        if l and not l.startswith(NOISE):
            found.append((a, l))
    return found

def find(name):
    """An exact name first, then LAMH's own objects with that word in their name, then the others."""
    hits = everything(name=name)
    exact = [h for h in hits if h[1].lower() == name.lower()]
    if exact:
        return exact
    own = {json.dumps(a) for a, _ in everything(name=name, tag=TAG)}
    mine = [h for h in hits if json.dumps(h[0]) in own]
    # Something of the user's is only touched when it is clear which one was meant.
    if not mine and len(hits) > 1:
        raise ValueError("SEVERAL " + "|".join(l for _, l in hits[:8]))
    if not mine and not hits:
        raise ValueError("NOT_FOUND " + name)
    return mine or hits

def all_of(names):
    out, seen = [], set()
    for name in names:
        for a, l in find(name):
            if json.dumps(a) not in seen:
                seen.add(json.dumps(a))
                out.append((a, l))
    return out[:60]

def bounds(a):
    b = call(ACTOR + "get_actor_bounds", actor=a)
    return xyz(b["min"]), xyz(b["max"])

def told(a, l):
    lo, hi = bounds(a)
    return {"name": l, "at": [round((lo[0] + hi[0]) / 200, 2), round((lo[1] + hi[1]) / 200, 2), round(lo[2] / 100, 2)], "size": [round((hi[i] - lo[i]) / 100, 2) for i in range(3)]}

def view():
    t = call(APP + "GetCameraTransform")
    yaw = round(t["rotation"]["yaw"] / 90) * 90
    return xyz(t["location"]), yaw

def across(yaw):
    r = math.radians(yaw)
    forward = (round(math.cos(r)), round(math.sin(r)))
    return forward, (-forward[1], forward[0])

def ground(x, y, z):
    for top in (z + 50, z + 50000):
        d = call(SCENE + "trace_world", start=vec(x, y, top), end=vec(x, y, top - 200000))
        if d is not None:
            return top - d
    return 0

def spot(where, size):
    """Where the origin goes, in centimetres, and the quarter turn that faces the viewer. size: [right, forward, up] and how far the front is from the origin, in metres."""
    eye, yaw = view()
    forward, right = across(yaw)
    w, d, h = [v * 100 for v in size["size"]]
    front = size["front"] * 100
    beside = where.get("beside")
    if beside:
        hits = find(beside)
        lo, hi = bounds(hits[-1][0])
        mid = [(lo[i] + hi[i]) / 2 for i in range(3)]
        half = [(hi[i] - lo[i]) / 2 for i in range(3)]
        side = where.get("side", "right")
        gap = 0 if side == "on" else 50
        along = {"right": right, "left": (-right[0], -right[1]), "behind": forward, "front": (-forward[0], -forward[1]), "on": (0, 0)}[side]
        reach = abs(along[0]) * half[0] + abs(along[1]) * half[1] + gap + (w / 2 if side in ("right", "left") else d / 2)
        if side == "on":
            reach = 0
        centre = front + d / 2
        x = mid[0] + along[0] * reach - forward[0] * centre
        y = mid[1] + along[1] * reach - forward[1] * centre
        z = hi[2] if side == "on" else lo[2]
    else:
        far = max(400, 0.9 * max(w, h)) - front
        x, y = eye[0] + forward[0] * far, eye[1] + forward[1] * far
        z = ground(x, y, eye[2])
    r, f, u = [v * 100 for v in where.get("move", [0, 0, 0])]
    return [x + right[0] * r + forward[0] * f, y + right[1] * r + forward[1] * f, z + u], yaw

# ── what the app asks for ──

MESH = {"cube": "/Engine/BasicShapes/Cube", "sphere": "/Engine/BasicShapes/Sphere", "cylinder": "/Engine/BasicShapes/Cylinder", "cone": "/Engine/BasicShapes/Cone"}

def matrix(p):
    x, y, z = [v * 100 for v in p["at"]]
    w, d, h = p["size"]
    c, s = math.cos(math.radians(p.get("turn", 0))), math.sin(math.radians(p.get("turn", 0)))
    row = lambda a, b, c, d: {"x": a, "y": b, "z": c, "w": d}
    return {"transform": {"xPlane": row(c * d, s * d, 0, 0), "yPlane": row(-s * w, c * w, 0, 0), "zPlane": row(0, 0, h, 0), "wPlane": row(y, x, z, 1)}}

def build(actor, parts, paths):
    """All equal shapes of one colour are one component with many instances: a castle of 700 pieces takes one call per colour."""
    groups = {}
    for p in parts:
        groups.setdefault((p["shape"], p["material"]), []).append(p)
    for (shape, m), same in groups.items():
        c = call(ACTOR + "add_component", owner=actor, component_type=ref("/Script/Engine.InstancedStaticMeshComponent"), name="%s_%s" % (shape, DATA["materials"][m]["name"]))
        # The editor puts the last entry of a list that grew back to the origin, so the list is written twice. The shape comes
        # after them: with it the editor works out places and bounds of all pieces once, in one go.
        pieces = json.dumps({"PerInstanceSMData": [matrix(p) for p in same]})
        for _ in (1, 2):
            call(OBJECT + "set_properties", instance=c, values=pieces)
        call(OBJECT + "set_properties", instance=c, values=json.dumps({"StaticMesh": MESH[shape] + "." + MESH[shape].rsplit("/", 1)[-1]}))
        paint(c, paths[m])
        kept = json.loads(call(OBJECT + "get_properties", instance=c, properties=["PerInstanceSMData"]))["PerInstanceSMData"]
        end, want = kept[-1]["transform"]["wPlane"], matrix(same[-1])["transform"]["wPlane"]
        if len(kept) != len(same) or any(abs(end[k] - want[k]) > 1 for k in "xyz"):
            raise RuntimeError("the editor did not keep the pieces of " + shape)

KINDS = {"light": "/Script/Engine.PointLight", "camera": "/Script/CinematicCamera.CineCameraActor", "player_start": "/Script/Engine.PlayerStart"}

def make():
    paths = [material(m) for m in DATA["materials"]]
    origin, yaw = None, 0
    if DATA.get("replace"):
        # Where the user may have moved it to since.
        for a, l in everything(name=DATA["replace"], tag=TAG):
            if l == DATA["replace"]:
                t = call(ACTOR + "get_actor_transform", actor=a)
                origin, yaw = xyz(t["location"]), t["rotation"]["yaw"]
                call(SCENE + "remove_from_scene", actor=a)
    if origin is None:
        origin, yaw = spot(DATA["where"], DATA["extent"])
    forward, right = across(yaw)
    made, refs = [], []
    for o in DATA["objects"]:
        r, f, u = [v * 100 for v in o["at"]]
        at = [origin[0] + right[0] * r + forward[0] * f, origin[1] + right[1] * r + forward[1] * f, origin[2] + u]
        # On hilly land every object stands on its own piece of ground; parts of one thing stay together.
        if DATA.get("land") and u == 0:
            at[2] = ground(at[0], at[1], origin[2])
        kind = KINDS.get(o.get("kind"))
        turn = yaw + o.get("turn", 0)
        one = o["parts"][0] if not kind and len(o["parts"]) == 1 else None
        if one:
            # A single shape is an ordinary actor of the editor, with its handle in the middle.
            w, d, h = one["size"]
            at[2] += h * 50
            a = call(SCENE + "add_to_scene_from_asset", asset_path=MESH[one["shape"]], name=o["name"], xform=xform(at, yaw=turn, scale=(d, w, h)))
            paint(call(ACTOR + "get_root_component", actor=a), paths[one["material"]])
        else:
            # A camera and a player look the way the user looks.
            a = call(SCENE + "add_to_scene_from_class", actor_type=ref(kind or "/Script/Engine.StaticMeshActor"), name=o["name"], xform=xform(at, yaw=turn))
        call(ACTOR + "add_tag", actor=a, tag=TAG)
        if kind and o.get("kind") == "light":
            lamp = call(ACTOR + "get_root_component", actor=a)
            c = o.get("color") or [1, 0.85, 0.6]
            call(OBJECT + "set_properties", instance=lamp, values=json.dumps({"Intensity": 20, "IntensityUnits": "Candelas", "AttenuationRadius": 1500, "LightColor": {"r": int(c[0] * 255), "g": int(c[1] * 255), "b": int(c[2] * 255), "a": 255}}))
        if not kind and not one:
            build(a, o["parts"], paths)
        refs.append(a)
        made.append(told(a, o["name"]))
    if DATA.get("focus"):
        call(APP + "FocusOnActors", actors=refs)
    call(APP + "SelectActors", actors=refs)
    return {"made": made, "refs": refs, "origin": {"at": origin, "yaw": yaw}}

def bring():
    """A model file as one asset in a folder of its own, its materials with it, and one of it standing in the level."""
    n = 1
    while call(ASSET + "exists", path="%s/Models/%s_%d/SM_%s_%d" % (FOLDER, DATA["asset"], n, DATA["asset"], n)):
        n += 1
    folder, asset = "%s/Models/%s_%d" % (FOLDER, DATA["asset"], n), "SM_%s_%d" % (DATA["asset"], n)
    made = call(MODEL + "import_file", folder_path=folder, asset_name=asset, source_file=DATA["file"], import_materials=True, import_textures=True, combine_meshes=True)
    mesh = made[0]
    slots = call(MODEL + "get_material_slots", mesh=mesh)
    # Metal, glass and light do not survive the file format; the names of LAMH's Blender materials say what they were.
    for slot in slots:
        words = slot.replace("#", "").replace("_", " ").split()
        finish = {"metal": "metal", "gold": "metal", "glass": "glass", "emission": "glow"}.get(words[1]) if len(words) > 2 and words[0] == "NX" else None
        if finish and len(words[2]) >= 6:
            code = words[2][:6]
            lin = [int(code[i:i + 2], 16) / 255 for i in (0, 2, 4)]
            lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in lin]
            call(MODEL + "set_material", mesh=mesh, slot_name=slot, material=ref(material({"name": "%s_%s" % (code, finish), "color": lin, "finish": finish})))
    b = call(MODEL + "get_bounds", mesh=mesh)
    lo, hi = xyz(b["min"]), xyz(b["max"])
    # The front of a model made in Blender looks along -Y there, which the import turns into +Y.
    size = {"size": [(hi[0] - lo[0]) / 100, (hi[1] - lo[1]) / 100, (hi[2] - lo[2]) / 100], "front": -hi[1] / 100}
    at, yaw = spot(DATA["where"], size)
    at[2] -= lo[2]
    a = call(SCENE + "add_to_scene_from_asset", asset_path=mesh["refPath"], name=DATA["name"], xform=xform(at, yaw=yaw + 90 + DATA["turn"]))
    call(ACTOR + "add_tag", actor=a, tag=TAG)
    call(APP + "FocusOnActors", actors=[a])
    call(APP + "SelectActors", actors=[a])
    return {"made": [told(a, DATA["name"])], "refs": [a], "asset": mesh["refPath"], "slots": slots, "assets": len(made), "triangles": call(MODEL + "get_triangle_count", mesh=mesh, lod_index=0)}

def look():
    found = everything(name=DATA.get("name", ""))
    mine = {l for _, l in everything(tag=TAG)}
    found.sort(key=lambda h: h[1] not in mine)
    return {"level": call(SCENE + "get_current_level"), "count": len(found), "objects": [dict(told(a, l), **({"own": True} if l in mine else {})) for a, l in found[:60]]}

def change():
    hits = all_of(DATA["names"])
    before = []
    _, yaw = view()
    forward, right = across(yaw)
    path = material(DATA["material"]) if DATA.get("material") else None
    for a, l in hits:
        t = call(ACTOR + "get_actor_transform", actor=a)
        was = {"actor": a, "xform": json.loads(json.dumps(t)), "name": l}
        before.append(was)
        if "move" in DATA:
            r, f, u = [v * 100 for v in DATA["move"]]
            t["location"] = vec(t["location"]["x"] + right[0] * r + forward[0] * f, t["location"]["y"] + right[1] * r + forward[1] * f, t["location"]["z"] + u)
        if "turn" in DATA:
            t["rotation"]["yaw"] += DATA["turn"]
        if "scale" in DATA:
            t["scale"] = vec(*[v * DATA["scale"] for v in xyz(t["scale"])])
        if any(k in DATA for k in ("move", "turn", "scale")):
            floor = bounds(a)[0][2] + DATA.get("move", [0, 0, 0])[2] * 100
            call(ACTOR + "set_actor_transform", actor=a, xform=t, worldspace=True)
            if "scale" in DATA:
                # Bigger grows upwards, never into the ground.
                t["location"]["z"] += floor - bounds(a)[0][2]
                call(ACTOR + "set_actor_transform", actor=a, xform=t, worldspace=True)
        if path:
            was["props"] = []
            for c in call(ACTOR + "get_components", actor=a, component_type=ref("/Script/Engine.StaticMeshComponent")) or []:
                was["props"].append([c, call(OBJECT + "get_properties", instance=c, properties=["OverrideMaterials"])])
                paint(c, path)
        if "rename" in DATA and len(hits) == 1:
            call(ACTOR + "set_label", actor=a, label=DATA["rename"])
    return {"changed": [told(a, DATA.get("rename", l) if len(hits) == 1 else l) for a, l in hits], "before": before}

def restore():
    """Takes a change back exactly, whatever the user did to other things since."""
    for was in DATA["before"]:
        a = was["actor"]
        call(ACTOR + "set_actor_transform", actor=a, xform=was["xform"], worldspace=True)
        call(ACTOR + "set_label", actor=a, label=was["name"])
        for c, old in was.get("props", []):
            call(OBJECT + "set_properties", instance=c, values=old)
    return {"restored": [w["name"] for w in DATA["before"]]}

def remove():
    gone = []
    for a, l in all_of(DATA["names"]):
        if call(SCENE + "remove_from_scene", actor=a):
            gone.append(l)
    return {"removed": gone}

def sweep():
    """The very objects of one earlier run, by reference and not by name."""
    for a in DATA["refs"]:
        call(SCENE + "remove_from_scene", actor=a)
    return {"removed": len(DATA["refs"])}

def light():
    suns = [a for a, _ in everything() if "DirectionalLight" in a["refPath"].rsplit(".", 1)[-1]]
    new = not suns
    if new:
        suns = [call(SCENE + "add_to_scene_from_class", actor_type=ref("/Script/Engine.DirectionalLight"), name="Sun", xform=xform((0, 0, 1000)))]
        call(ACTOR + "add_tag", actor=suns[0], tag=TAG)
    sun = suns[0]
    lamp = call(ACTOR + "get_root_component", actor=sun)
    was = {"actor": sun, "xform": call(ACTOR + "get_actor_transform", actor=sun), "name": label(sun), "props": [[lamp, call(OBJECT + "get_properties", instance=lamp, properties=["Intensity", "LightColor"])]]}
    _, yaw = view()
    t = call(ACTOR + "get_actor_transform", actor=sun)
    t["rotation"] = {"pitch": DATA["pitch"], "yaw": yaw + DATA["from"], "roll": 0}
    call(ACTOR + "set_actor_transform", actor=sun, xform=t, worldspace=True)
    r, g, b = DATA["color"]
    call(OBJECT + "set_properties", instance=lamp, values=json.dumps({"Intensity": DATA["intensity"], "LightColor": {"r": r, "g": g, "b": b, "a": 255}}))
    now = call(ACTOR + "get_actor_transform", actor=sun)
    return {"sun": label(sun), "pitch": now["rotation"]["pitch"], "before": [] if new else [was], "refs": suns if new else []}

def run():
    return {"make": make, "bring": bring, "look": look, "change": change, "restore": restore, "remove": remove, "sweep": sweep, "light": light}[DATA["op"]]()
