"""LAMH bridge for Blender 5.x.   blender --python nexora_bridge.py

Connects out to the LAMH app on 127.0.0.1 with a one-time secret and executes named operations. Messages are
newline-delimited JSON:

  Blender -> app   {"type":"hello", secret, pid, blender, state}
                   {"type":"reply", id, ok, data | error, cancelled?, traceback?, state}
                   {"type":"state", state}                    whenever the file or its unsaved state changes
                   {"type":"point", id, x, y}                 where the running operation works, in screen pixels
                   {"type":"closing", state}                  Blender is being closed normally (absent after a crash)
  app -> Blender   {"type":"op", id, epoch, op, args}
                   {"type":"cancel", epoch}                   everything older than this epoch vanishes
                   {"type":"cancel", ids:[...]}

bpy is touched on the main thread only (a persistent timer). The socket thread owns the queue, so a cancel takes effect
even while the main thread is busy.
"""
import contextlib
import ctypes
import io
import json
import math
import os
import re
import socket
import struct
import sys
import threading
import time
import traceback
import zlib
from collections import deque
from ctypes import wintypes

import bpy
from bpy_extras.view3d_utils import location_3d_to_region_2d
from mathutils import Euler, Matrix, Quaternion, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nexora_model as model  # noqa: E402

PROTOCOL = 1
FRAME = 1 / 60


class Cancelled(BaseException):
    """BaseException so that a script's own `except Exception` cannot swallow a stop."""


class BridgeError(Exception):
    def __init__(self, code, message, **data):
        super().__init__(message)
        self.code, self.data = code, data


# ───────────────────────────── connection (socket thread) ─────────────────────────────


class Link:
    def __init__(self, host, port, secret):
        self.lock = threading.RLock()
        self.send_lock = threading.Lock()
        self.queue = deque()
        self.min_epoch = 0
        self.current = None  # the op being executed, set by the main thread
        self.current_cancelled = False
        self.interruptible = False  # True only while user-approved Python runs
        self.alive = True
        self.main_thread = threading.main_thread().ident
        self.secret = secret
        self.sock = socket.create_connection((host, port), timeout=10)
        self.sock.settimeout(None)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

    def start(self):
        threading.Thread(target=self._read, name="nexora-bridge", daemon=True).start()

    def send(self, message):
        try:
            with self.send_lock:
                self.sock.sendall(json.dumps(message, ensure_ascii=False).encode() + b"\n")
        except OSError:
            self.alive = False

    def _read(self):
        try:
            with self.sock.makefile("r", encoding="utf-8", newline="\n") as stream:
                for line in stream:
                    if line.strip():
                        self._receive(json.loads(line))
        except (OSError, ValueError):
            pass
        # The app is gone. Blender stays open with the user's work; queued operations do not run without their owner.
        self.alive = False
        with self.lock:
            self.queue.clear()
            self._stop_current()

    def _receive(self, message):
        kind = message.get("type")
        dropped = []
        with self.lock:
            if kind == "op":
                if message["epoch"] < self.min_epoch:
                    dropped.append(message)
                else:
                    self.queue.append(message)
            elif kind == "cancel":
                ids = set(message.get("ids") or ())
                self.min_epoch = max(self.min_epoch, message.get("epoch") or 0)
                stale = lambda op: op["epoch"] < self.min_epoch or op["id"] in ids
                dropped = [op for op in self.queue if stale(op)]
                self.queue = deque(op for op in self.queue if not stale(op))
                if self.current and stale(self.current):
                    self._stop_current()
        for op in dropped:
            self.send({"type": "reply", "id": op["id"], "ok": False, "cancelled": True, "error": "cancelled before it started"})

    def _stop_current(self):
        if not self.current:
            return
        self.current_cancelled = True
        if self.interruptible:
            ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(self.main_thread), ctypes.py_object(Cancelled))

    def take(self):
        with self.lock:
            self.current = self.queue.popleft() if self.queue else None
            self.current_cancelled = False
            return self.current

    @contextlib.contextmanager
    def interruptible_section(self):
        with self.lock:
            if self.current_cancelled:
                raise Cancelled()
            self.interruptible = True
        try:
            yield
        finally:
            with self.lock:
                self.interruptible = False
                # A stop that raced with the end of the script must not fire later, inside Blender's own code.
                ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(self.main_thread), None)


link = None

# ───────────────────────────── viewport ─────────────────────────────


def view3d():
    """The largest 3D viewport as (window, area, region, space), or None."""
    best = None
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type == "VIEW_3D" and (best is None or area.width * area.height > best[1].width * best[1].height):
                region = next(r for r in area.regions if r.type == "WINDOW")
                best = (window, area, region, area.spaces.active)
    return best


@contextlib.contextmanager
def ui_context():
    """Operators need a window; timers have none."""
    found = view3d()
    if found:
        with bpy.context.temp_override(window=found[0], area=found[1], region=found[2]):
            yield
        return
    window = next(iter(bpy.context.window_manager.windows), None)
    if window is None:
        yield
        return
    with bpy.context.temp_override(window=window):
        yield


# ───────────────────────────── where the work happens, on the screen ─────────────────────────────

_user32 = ctypes.WinDLL("user32") if sys.platform == "win32" else None
if _user32:
    _user32.GetForegroundWindow.restype = wintypes.HWND
    _user32.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
    _user32.GetClientRect.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.RECT))
    _user32.ClientToScreen.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.POINT))

_pointed_at = 0.0


def screen_point(place):
    """The physical pixel that shows a place of the scene, or None while Blender is not the window in front."""
    found = view3d()
    if not _user32 or not found:
        return None
    window, _, region, space = found
    at = location_3d_to_region_2d(region, space.region_3d, place)
    if at is None or not (0 <= at.x < region.width and 0 <= at.y < region.height):
        return None
    hwnd, owner, client = _user32.GetForegroundWindow(), wintypes.DWORD(), wintypes.RECT()
    _user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
    if owner.value != os.getpid() or not _user32.GetClientRect(hwnd, ctypes.byref(client)):
        return None
    # Another window of Blender, such as its preferences, may be the one in front.
    if abs(client.right - window.width) > 2 or abs(client.bottom - window.height) > 2:
        return None
    # A pressed button means that the user is drawing or dragging.
    if any(_user32.GetAsyncKeyState(button) & 0x8000 for button in (1, 2, 4)):
        return None
    point = wintypes.POINT(int(region.x + at.x), int(window.height - (region.y + at.y)))
    return (point.x, point.y) if _user32.ClientToScreen(hwnd, ctypes.byref(point)) else None


def point_at(place, every=0.0):
    """Tells the app where the work is, so that the mouse travels there. A courtesy: it never fails an operation."""
    global _pointed_at
    now = time.monotonic()
    message = link.current if link else None
    if message is None or now - _pointed_at < every:
        return
    try:
        at = screen_point(place)
    except Exception:  # noqa: BLE001
        return
    if at:
        _pointed_at = now
        link.send({"type": "point", "id": message["id"], "x": at[0], "y": at[1]})


def point_at_objects(objects):
    box = model.bounds(objects)
    if box:
        point_at((box[0] + box[1]) / 2)


def redraw():
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            area.tag_redraw()


_placed_rotation = None  # the view we last set; when it differs, the user orbited and their angle is respected


def show_material(space):
    shading = space.shading
    if shading.type in {"WIREFRAME", "SOLID"}:
        shading.type = "MATERIAL"
    staged = bool(bpy.context.scene.world and bpy.context.scene.world.get("nx_preset"))
    shading.use_scene_lights = staged
    shading.use_scene_world = staged


def frame_view(objects, seconds=0.35, angle=None):
    """Glides the viewport onto the objects. Yields between frames."""
    global _placed_rotation
    found = view3d()
    box = model.bounds(objects)
    if not found or not box:
        return
    _, area, region, space = found
    show_material(space)
    r3d = space.region_3d
    if r3d.view_perspective == "CAMERA" and angle is None:
        r3d.view_perspective = "PERSP"
    low, high = box
    center = (low + high) / 2
    start = (r3d.view_location.copy(), r3d.view_distance, r3d.view_rotation.copy())
    ours = _placed_rotation is None or r3d.view_rotation.rotation_difference(_placed_rotation).angle < 0.02
    rotation = model.look_rotation(angle or "three_quarter") if ours or angle else start[2]
    aspect = max(region.width, 1) / max(region.height, 1)
    half = 36 / space.lens  # the viewport shows a 72 mm wide sensor
    tan_x, tan_y = (half, half / aspect) if aspect >= 1 else (half * aspect, half)
    inverse = rotation.inverted()
    distance = 0.05
    for x in (low.x, high.x):
        for y in (low.y, high.y):
            for z in (low.z, high.z):
                c = inverse @ (Vector((x, y, z)) - center)
                distance = max(distance, max(abs(c.x) / tan_x, abs(c.y) / tan_y) * 1.42 + c.z)
    _placed_rotation = rotation.copy()
    began = time.perf_counter()
    while True:
        t = min((time.perf_counter() - began) / seconds, 1) if seconds else 1
        e = 1 - (1 - t) ** 3
        r3d.view_location = start[0].lerp(center, e)
        r3d.view_distance = start[1] + (distance - start[1]) * e
        r3d.view_rotation = start[2].slerp(rotation, e)
        area.tag_redraw()
        if t >= 1:
            break
        yield FRAME


def snapshot(width=960, height=600):
    """PNG bytes of the 3D viewport, drawn off screen so that nothing in the file or the UI changes."""
    import gpu

    found = view3d()
    if not found:
        raise BridgeError("no_view", "there is no 3D viewport on screen")
    window, area, region, space = found
    height = max(200, round(width * region.height / max(region.width, 1))) if height is None else height
    r3d = space.region_3d
    projection = r3d.window_matrix.copy()
    ratio = (region.width / max(region.height, 1)) / (width / height)
    projection[0][0] *= ratio
    overlays = space.overlay.show_overlays
    offscreen = gpu.types.GPUOffScreen(width, height, format="RGBA8")
    try:
        space.overlay.show_overlays = False
        with bpy.context.temp_override(window=window, area=area, region=region):
            for _ in range(12):  # material preview converges over several samples
                offscreen.draw_view3d(bpy.context.scene, bpy.context.view_layer, space, region, r3d.view_matrix, projection, do_color_management=True)
            with offscreen.bind():
                pixels = gpu.state.active_framebuffer_get().read_color(0, 0, width, height, 4, 0, "UBYTE")
        pixels.dimensions = width * height * 4
        raw = bytes(pixels)
    finally:
        space.overlay.show_overlays = overlays
        offscreen.free()
    rows = bytearray()
    for y in range(height - 1, -1, -1):
        row = bytearray(raw[y * width * 4:(y + 1) * width * 4])
        row[3::4] = b"\xff" * width
        rows += b"\0" + row
    chunk = lambda tag, body: struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(bytes(rows), 4)) + chunk(b"IEND", b"")


# ───────────────────────────── state and undo ─────────────────────────────

_base_step = 0  # steps saved inside an opened file are not on this session's undo stack


def file_state():
    return {"dirty": bool(bpy.data.is_dirty), "file": bpy.data.filepath or None, "step": bpy.context.scene.get("nx_step", 0)}


def commit(label):
    scene = bpy.context.scene
    model.tidy(scene)
    scene["nx_step"] = scene.get("nx_step", 0) + 1
    scene["nx_step_label"] = label
    bpy.context.view_layer.update()
    with ui_context():
        bpy.ops.ed.undo_push(message=f"LAMH: {label}")
    redraw()


def object_mode():
    if bpy.context.mode != "OBJECT":
        with ui_context():
            bpy.ops.object.mode_set(mode="OBJECT")


def describe(obj):
    info = {"name": obj.name, "type": obj.type, "location": [round(v, 4) for v in obj.matrix_world.translation]}
    if obj.type not in {"EMPTY", "LIGHT", "CAMERA"}:
        box = model.bounds([obj])
        if box:
            info["size"] = [round(v, 4) for v in box[1] - box[0]]
        info["materials"] = [m for m in (model.read_material(s.material) for s in obj.material_slots) if m]
    if obj.get("nx_part"):
        info["part"] = obj["nx_part"]
    if obj.get("nx_text"):
        info["text"] = obj["nx_text"]
    return info


def describe_group(root):
    members = model.family(root)
    box = model.bounds(members)
    out = {"name": root.name, "parts": [describe(o) for o in members if o.type != "EMPTY"]}
    if box:
        out["size"] = [round(v, 4) for v in box[1] - box[0]]
        out["center"] = [round(v, 4) for v in (box[0] + box[1]) / 2]
        out["bottom"] = round(box[0].z, 4)
    return out


# ───────────────────────────── recovery copy ─────────────────────────────


class Keeper:
    """A copy of unsaved work, written shortly after each change. Blender's own autosave runs every two minutes, which
    is long enough to lose a whole conversation's work when the program or the graphics driver goes down."""

    IDLE = 1.0

    def __init__(self, path):
        self.path = path
        self.changed_at = None
        self.not_before = 0.0

    def changed(self, *_):
        self.changed_at = time.monotonic()

    def due(self):
        now = time.monotonic()
        return bool(self.path and self.changed_at and now - self.changed_at >= self.IDLE and now >= self.not_before and bpy.data.is_dirty)

    def write(self):
        began = time.monotonic()
        self.changed_at = None
        try:
            with ui_context():
                bpy.ops.wm.save_as_mainfile(filepath=self.path, copy=True, check_existing=False, compress=False)
        except RuntimeError:
            self.path = None  # nowhere to write: Blender's own autosave is still there
        # A heavy file is copied rarely, so that the copies never take more than a fortieth of the time.
        self.not_before = time.monotonic() + 40 * (time.monotonic() - began)


keeper = Keeper(None)


# ───────────────────────────── targets ─────────────────────────────

ROLES = {"top": "main", "main": "main", "seat": "main", "shade": "main", "legs": "accent", "leg": "accent", "accent": "accent", "frame": "accent", "stand": "accent", "base": "accent"}


def last_group():
    scene = bpy.context.scene
    root = bpy.data.objects.get(scene.get("nx_last", ""))
    if root and root.name in scene.objects:
        return root
    found = model.groups(scene)
    return found[-1] if found else None


def user_selection():
    stage = model.stage_objects(bpy.context.scene)
    return [o for o in bpy.context.view_layer.objects.selected if o not in stage]


def resolve(target, whole=False):
    """Objects a spoken target means. whole=True returns top-level objects to move, otherwise surfaces to paint."""
    scene = bpy.context.scene
    name = target.strip().lower()
    everything = model.content(scene)

    def surfaces(objects):
        out = []
        for obj in objects:
            for member in model.family(obj):
                if member in everything and member not in out:
                    out.append(member)
        return out

    def painted(objects):
        # Repainting a bed as a whole must not turn its sheets into wood; textiles and bulbs are named explicitly.
        main = [o for o in objects if o.get("nx_part") != "detail"]
        return main or objects

    def tops(objects):
        out = []
        for obj in objects:
            while obj.parent:
                obj = obj.parent
            if obj not in out:
                out.append(obj)
        return out

    if name == "all":
        return tops(everything) if whole else painted(everything)
    if name == "selected":
        chosen = user_selection()
        if chosen:
            return chosen if whole else surfaces(chosen)
        name = "last"
    last = last_group()
    if name == "last":
        if last:
            return [last] if whole else painted(surfaces([last]))
        return tops(everything[-1:]) if whole else everything[-1:]
    if name in ROLES:
        for root in ([last] if last else []) + [g for g in reversed(model.groups(scene)) if g != last]:
            parts = [o for o in surfaces([root]) if o.get("nx_part") == ROLES[name]]
            exact = [o for o in parts if o.get("nx_label") == name]
            if parts:
                return exact or parts
    # "the glass" is the tea glass: the newest whole thing with that word in its name comes before any part called so.
    words = set(re.split(r"[\s._]+", name))
    grouped = model.groups(scene)
    named = [o for o in grouped if o.name.lower() == name] or [o for o in grouped if words <= set(re.split(r"[\s._]+", o.name.lower()))][-1:]
    named = named or [o for o in scene.objects if o.name.lower() == name] or [o for o in scene.objects if o.get("nx_group") and o.name.lower().split(".")[0] == name][-1:]
    if not whole and named and all(o.get("nx_group") for o in named):
        return painted(surfaces(named))
    if not named and last:
        named = [o for o in surfaces([last]) if o.get("nx_label", "").split(" ")[0] == name.rstrip("s") or o.get("nx_label") == name]
    if not named:
        named = [o for o in everything if name in o.name.lower()]
    if named:
        return named if whole else surfaces(named)
    raise BridgeError("not_found", f"nothing in the scene matches '{target}'", available=sorted({o.name for o in scene.objects if o not in model.stage_objects(scene)})[:40])


# ───────────────────────────── operations ─────────────────────────────

OPS = {}


def op(fn):
    OPS[fn.__name__.removeprefix("op_")] = fn
    return fn


def pristine():
    """Blender's untouched start scene: default cube, camera and light, never saved."""
    scene = bpy.context.scene
    if bpy.data.filepath or bpy.data.is_dirty or scene.get("nx_step"):
        return False
    return {o.name for o in scene.objects} <= {"Cube", "Camera", "Light"}


def prepare_stage():
    """First creation in an untouched or empty scene: clear the default cube and light it well."""
    scene = bpy.context.scene
    removed = []
    if pristine():
        for obj in list(scene.objects):
            removed.append(obj.name)
            bpy.data.objects.remove(obj)
    fresh = not any(o.type in {"MESH", "LIGHT"} for o in scene.objects)
    return removed, fresh


def rollback(names, had_stage):
    for name in names:
        obj = bpy.data.objects.get(name)
        if obj:
            data = obj.data
            bpy.data.objects.remove(obj)
            if data and data.users == 0:
                bpy.data.batch_remove([data])
    if not had_stage:
        collection = bpy.data.collections.get(model.STAGE)
        if collection:
            for obj in list(collection.objects):
                bpy.data.objects.remove(obj)
            bpy.data.collections.remove(collection)
        world = bpy.context.scene.world
        if world and world.get("nx_preset"):
            bpy.data.worlds.remove(world)
    model.tidy(bpy.context.scene)
    redraw()


def reveal(root, seconds, whole=False):
    """Parts fly into place one after the other. Only names cross a yield: the user may undo or delete meanwhile."""
    parts = (not whole and [o for o in root.children if o.type == "MESH"]) or [root]
    parts.sort(key=lambda o: (o.get("nx_part") == "main", o.location.z))
    plan = []
    for i, obj in enumerate(parts):
        plan.append((obj.name, obj.location.copy(), obj.scale.copy(), i / max(len(parts), 1) * 0.55))
        obj.scale = obj.scale * 0.001
    began = time.perf_counter()
    try:
        while True:
            t = (time.perf_counter() - began) / seconds
            landing = None
            for name, location, scale, delay in plan:
                obj = bpy.data.objects.get(name)
                if obj is None:
                    continue
                k = min(max((t - delay) / 0.45, 0.0), 1.0)
                if 0 < k < 1:
                    landing = obj
                back = 1 + 2.0 * (k - 1) ** 3 + 1.0 * (k - 1) ** 2  # settles with a slight overshoot
                obj.scale = scale * max(back, 0.001)
                obj.location = location + Vector((0, 0, 0.16 * (1 - k) ** 2))
            if landing:
                point_at(landing.matrix_world.translation, every=0.3)
            redraw()
            if t >= 1:
                return
            yield FRAME
    finally:
        for name, location, scale, _ in plan:
            obj = bpy.data.objects.get(name)
            if obj:
                obj.location, obj.scale = location, scale


def create(label, args, builder, whole=False):
    """Shared path of everything that adds an object: stage, placement, animation, framing, undo, read-back."""
    object_mode()
    scene = bpy.context.scene
    had_stage = model.STAGE in bpy.data.collections
    names = []
    removed, fresh = [], False
    try:
        removed, fresh = prepare_stage()
        root = builder(scene, names)
        bpy.context.view_layer.update()
        if args.get("location"):
            x, y, z = args["location"]
            root.location = (x, y, z)
        else:
            box = model.bounds(model.family(root))
            root.location += model.free_spot(scene, box, {root})
        scene["nx_last"] = root.name
        for obj in bpy.context.view_layer.objects.selected:
            obj.select_set(False)
        bpy.context.view_layer.objects.active = root
        bpy.context.view_layer.update()
        if fresh:
            model.apply_lighting(scene, "studio")
            bpy.context.view_layer.update()
        busy = bool(link and link.queue)
        seconds = 0.0 if args.get("animate") is False else 0.3 if busy else 0.8
        members = model.family(root)
        yield from frame_view(members, 0.0 if not seconds else 0.12 if busy else 0.3)
        if seconds:
            yield from reveal(root, seconds, whole)
    except BaseException:
        rollback(names, had_stage)
        raise
    root = bpy.data.objects.get(names[0])
    if root is None:
        raise BridgeError("removed", "the new object was removed while it was being built")
    commit(label)
    return {"created": describe_group(root), "removedDefaults": removed, "lit": fresh}


def next_seed():
    return bpy.context.scene.get("nx_step", 0) * 17


@op
def op_create_table(args):
    return create("Create table", args, lambda s, n: model.create_table(s, n, args.get("shape") or "rectangular", args.get("size"), args.get("top"), args.get("legs"), next_seed()))


@op
def op_create_furniture(args):
    return create(f"Create {args['kind']}", args, lambda s, n: model.FURNITURE[args["kind"]](s, n, args.get("main"), args.get("accent"), next_seed()))


@op
def op_add_object(args):
    look = {k: args[k] for k in ("color", "material", "roughness") if args.get(k) is not None}
    return create(f"Add {args['kind']}", args, lambda s, n: model.create_primitive(s, n, args["kind"], args.get("name"), args.get("text"), args.get("scale"), look, next_seed()))


def bring(scene, names, file, collection=None, title=None):
    """Takes what another file holds into this one, with its textures, and returns the object that carries all of it."""
    with bpy.data.libraries.load(file, link=False) as (there, here):
        here.objects = list(there.objects)
    found = [o for o in here.objects if o and o.type not in {"CAMERA", "LIGHT"}]
    # Only the finest of several levels of detail.
    spare = [o for o in found if re.search(r"_LOD[1-9]", o.name)]
    if len(spare) < len(found):
        found = [o for o in found if o not in spare]
    for obj in [o for o in here.objects if o and o not in found]:
        bpy.data.objects.remove(obj)
    if not any(o.type == "MESH" for o in found):
        raise BridgeError("empty", "the file holds no model")
    home = bpy.data.collections.new(title or collection or "Model")
    home["nx_home"] = True
    scene.collection.children.link(home)
    for obj in found:
        home.objects.link(obj)
    tops = [o for o in found if o.parent not in found]
    if len(tops) == 1:
        root = tops[0]
    else:
        root = bpy.data.objects.new(home.name, None)
        home.objects.link(root)
        for obj in tops:
            obj.parent = root
    names.append(root.name)
    names.extend(o.name for o in found if o is not root)
    for obj in found:
        for slot in obj.material_slots:
            tree = slot.material and slot.material.node_tree
            for node in tree.nodes if tree else ():
                image = node.image if node.type == "TEX_IMAGE" else None
                if image and image.source == "FILE" and not image.packed_file and os.path.exists(bpy.path.abspath(image.filepath)):
                    image.pack()
        if obj.type == "ARMATURE":
            obj.hide_set(True)
    return root


@op
def op_bring(args):
    """A finished model from a file. With replace, it takes the place of the one that was brought before it."""
    old = bpy.data.objects.get(bpy.context.scene.get("nx_person") or "") if args.get("replace") else None
    if old:
        args = {**args, "location": list(old.location)}
        for name in [o.name for o in model.family(old)]:
            bpy.data.objects.remove(bpy.data.objects[name])
    made = []

    def build(scene, names):
        root = bring(scene, names, args["file"], args.get("collection"), args.get("title"))
        made.append(root.name)
        if args.get("person"):
            scene["nx_person"] = root.name
        return root

    result = yield from create(f"Bring {args.get('title') or 'model'}", args, build, whole=True)
    for spare in [c for c in bpy.data.collections if c.get("nx_home") and not c.all_objects]:
        bpy.data.collections.remove(spare)
    return {**result, "replaced": bool(old)}


@op
def op_compose(args):
    """One model out of many parts. Every part says where its middle is and how large it is, in metres."""
    def build(scene, names):
        root = bpy.data.objects.new(args.get("name") or "Model", None)
        scene.collection.objects.link(root)
        names.append(root.name)
        used = {}
        for i, part in enumerate(args["parts"]):
            for obj in model.create_part(scene, names, part, next_seed() + i, used):
                obj.parent = root
        root["nx_group"] = True
        bpy.context.view_layer.update()
        box = model.bounds(model.family(root))
        # It stands on the floor, whatever heights were given.
        for child in root.children:
            child.location.z -= box[0].z
        if args.get("height"):
            root.scale = [args["height"] / max(box[1].z - box[0].z, 1e-6)] * 3
        elif args.get("factor"):
            root.scale = [args["factor"]] * 3
        return root

    return create(f"Model {args.get('name') or 'object'}", args, build)


@op
def op_set_look(args):
    object_mode()
    objects = [o for o in resolve(args["target"]) if hasattr(o.data, "materials")]
    if not objects:
        raise BridgeError("not_found", f"'{args['target']}' has no surface to colour")
    point_at_objects(objects)
    made = {}
    for obj in objects:
        slot = obj.material_slots[obj.active_material_index] if obj.material_slots else None
        old = slot.material if slot else None
        now = model.read_material(old) or {}
        kind = args.get("material") or now.get("kind") or "plastic"
        same = kind == now.get("kind")
        color = args.get("color")
        kept = False
        if color is None and now.get("color"):
            # "make it metal" on a table the user painted black stays black; an untouched table takes the metal's own colour.
            kept = same or (bool(old and old.get("nx_chosen_color")) and kind not in ("gold", "glass"))
            color = now["color"] if kept else None
        rough = args.get("roughness")
        if rough is None and same:
            rough = now.get("roughness")
        own = "nx_grain" in obj.data.attributes if obj.type == "MESH" else False
        size = obj.dimensions
        axis = "XYZ"[max(range(3), key=lambda i: size[i])]
        glow = obj.get("nx_glow", 0.0)
        key = (kind, color, rough, own, None if own else axis, glow)
        if key not in made:
            made[key] = model.make_material(kind, color, rough, own, axis, glow, chosen=args.get("color") is not None or (kept and bool(old and old.get("nx_chosen_color"))))
        if obj.material_slots:
            for s in obj.material_slots:
                s.material = made[key]
        else:
            obj.data.materials.append(made[key])
    names = [o.name for o in objects]
    commit(f"Change look of {args['target']}")
    found = view3d()
    if found:
        show_material(found[3])
    roots = set()
    for obj in (bpy.data.objects[n] for n in names):
        while obj.parent:
            obj = obj.parent
        roots.add(obj.name)
    return {"changed": [describe(bpy.data.objects[n]) for n in names], "of": roots.pop() if len(roots) == 1 else None}


@op
def op_transform(args):
    object_mode()
    objects = resolve(args["target"], whole=True)
    before = {o.name: describe_group(o) for o in objects}
    point_at_objects([m for o in objects for m in model.family(o)])
    move, rotate, scale = args.get("move"), args.get("rotate"), args.get("scale")
    if isinstance(scale, (int, float)):
        scale = [scale] * 3
    stands = {}
    for obj in objects:
        box = model.bounds(model.family(obj))
        stands[obj.name] = box[0].z if box and abs(box[0].z) < 0.01 else None
        if scale:
            obj.scale = Vector(a * b for a, b in zip(obj.scale, scale))
        if rotate:
            turn = Euler([v * 3.141592653589793 / 180 for v in rotate]).to_matrix()
            obj.rotation_mode = "XYZ"
            obj.rotation_euler = (turn @ obj.rotation_euler.to_matrix()).to_euler()
        if move:
            obj.location += Vector(move)
    bpy.context.view_layer.update()
    for obj in objects:
        # Something standing on the floor keeps standing on it after being scaled or tilted.
        if (scale or rotate) and not obj.parent and stands[obj.name] is not None:
            box = model.bounds(model.family(obj))
            obj.location.z += stands[obj.name] - box[0].z + (move[2] if move else 0)
    bpy.context.view_layer.update()
    names = [o.name for o in objects]
    yield from frame_view([m for o in objects for m in model.family(o)], 0.25)
    point_at_objects([m for n in names if n in bpy.data.objects for m in model.family(bpy.data.objects[n])])
    commit(f"Transform {args['target']}")
    return {"changed": [{"before": before[n], "after": describe_group(bpy.data.objects[n])} for n in names if n in bpy.data.objects]}


@op
def op_remove(args):
    object_mode()
    objects = resolve(args["target"], whole=True)
    names = [o.name for o in objects]
    for obj in [m for o in objects for m in model.family(o)]:
        bpy.data.objects.remove(obj)
    scene = bpy.context.scene
    left = [o.name for o in model.groups(scene)]
    scene["nx_last"] = left[-1] if left else ""
    commit(f"Remove {args['target']}")
    return {"removed": names, "left": left, "gone": not any(n in bpy.data.objects for n in names)}


@op
def op_lighting(args):
    scene = bpy.context.scene
    model.apply_lighting(scene, args["preset"], args.get("strength") or 1.0)
    found = view3d()
    if found:
        show_material(found[3])
    lit = last_group()
    if lit:
        point_at_objects(model.family(lit))
    commit(f"Lighting {args['preset']}")
    return {"lighting": model.read_lighting(bpy.context.scene)}


@op
def op_camera(args):
    scene = bpy.context.scene
    camera = model.frame_camera(scene, args.get("angle") or "three_quarter", args.get("lens"))
    sees = model.camera_sees(scene, camera)
    found = view3d()
    if found:
        found[3].region_3d.view_perspective = "CAMERA"
        show_material(found[3])
        with ui_context():
            bpy.ops.view3d.view_center_camera()  # fits the camera frame to the viewport instead of leaving it small
    commit(f"Camera {args.get('angle') or 'three_quarter'}")
    camera = bpy.data.objects[model.CAMERA]
    return {"camera": {"name": camera.name, "location": [round(v, 3) for v in camera.location], "lens": round(camera.data.lens, 1), "framed": sees, "active": bpy.context.scene.camera == camera}}


@op
def op_inspect(args):
    scene = bpy.context.scene
    stage = model.stage_objects(scene)
    roots = [o for o in scene.objects if not o.parent and o not in stage and o.type not in {"CAMERA"}]
    limit = 60
    out = {
        "objects": [describe_group(o) if o.children else describe(o) for o in roots[:limit]],
        "objectCount": len(roots),
        "lights": [{"name": o.name, "kind": o.data.type, "energy": round(o.data.energy, 1)} for o in scene.objects if o.type == "LIGHT"],
        "lighting": model.read_lighting(scene)["preset"],
        "camera": scene.camera.name if scene.camera else None,
        "selected": [o.name for o in user_selection()],
        "last": (last_group() or roots[-1]).name if roots else None,
        "mode": bpy.context.mode,
        "engine": scene.render.engine,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "unsaved": bool(bpy.data.is_dirty),
        "file": bpy.data.filepath or None,
    }
    if args.get("image"):
        import base64

        try:
            out["image"] = base64.b64encode(snapshot(args.get("width") or 768, args.get("height"))).decode()
        except Exception as error:  # the scene report is still valuable without a picture
            out["imageError"] = str(error)
    return out


@op
def op_undo(args):
    object_mode()
    undone, foreign = [], 0
    for _ in range(args.get("steps") or 1):
        before = bpy.context.scene.get("nx_step", 0)
        if before <= _base_step:
            break
        label = bpy.context.scene.get("nx_step_label", "")
        for attempt in range(256):
            try:
                with ui_context():
                    result = bpy.ops.ed.undo()
            except RuntimeError:
                result = {"CANCELLED"}
            if "FINISHED" not in result:
                redraw()
                raise BridgeError("undo_exhausted", "Blender's undo history no longer reaches that change", undone=undone)
            if bpy.context.scene.get("nx_step", 0) < before:
                foreign += attempt
                break
        undone.append(label)
    if not undone:
        raise BridgeError("nothing_to_undo", "there is no LAMH change left to undo")
    redraw()
    scene = bpy.context.scene
    names = [o.name for o in model.content(scene)]
    yield from frame_view([bpy.data.objects[n] for n in names], 0.25)
    scene = bpy.context.scene
    return {"undone": undone, "userChangesUndone": foreign, "objects": [o.name for o in scene.objects if not o.parent and o not in model.stage_objects(scene)]}


@op
def op_save(args):
    path = args.get("path") or bpy.data.filepath
    if not path:
        raise BridgeError("no_path", "the project has never been saved")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with ui_context():
        bpy.ops.wm.save_as_mainfile(filepath=path, check_existing=False)
    yield 0.05  # Blender clears the unsaved mark after the operator has returned to the event loop
    return {"path": bpy.data.filepath, "bytes": os.path.getsize(path), "dirty": bool(bpy.data.is_dirty)}


@op
def op_quit(args):
    """Ends Blender without its question about saving: the copy of the unsaved work is written first."""
    if bpy.data.is_dirty:
        if not keeper.path:
            raise BridgeError("no_copy", "the unsaved work could not be copied")
        keeper.write()
        if not keeper.path:
            raise BridgeError("no_copy", "the unsaved work could not be copied")
    yield 0.0

    def leave():
        with ui_context():
            bpy.ops.wm.quit_blender()

    bpy.app.timers.register(leave, first_interval=0.2)
    return {"dirty": bool(bpy.data.is_dirty)}


@op
def op_copy(args):
    """Snapshot of the scene for a background job. The user's file, path and unsaved state stay as they are."""
    with ui_context():
        bpy.ops.wm.save_as_mainfile(filepath=args["path"], copy=True, check_existing=False, compress=False)
    scene = bpy.context.scene
    if not model.content(scene):
        raise BridgeError("empty", "there is nothing in the scene")
    return {"path": args["path"], "bytes": os.path.getsize(args["path"]), "camera": scene.camera.name if scene.camera else None}


def _refuse_dirty(args):
    if bpy.data.is_dirty and not args.get("discard"):
        raise BridgeError("unsaved", "the current scene has unsaved work")


@op
def op_new(args):
    global _placed_rotation, _base_step
    _refuse_dirty(args)
    with ui_context():
        bpy.ops.wm.read_homefile(use_empty=True)
    _placed_rotation, _base_step = None, 0
    return {"objects": len(bpy.context.scene.objects), "dirty": bool(bpy.data.is_dirty)}


@op
def op_open_file(args):
    global _placed_rotation, _base_step
    _refuse_dirty(args)
    with ui_context():
        bpy.ops.wm.open_mainfile(filepath=args["path"], load_ui=False)
    _placed_rotation = None
    _base_step = bpy.context.scene.get("nx_step", 0)
    same = os.path.normcase(os.path.abspath(bpy.data.filepath)) == os.path.normcase(os.path.abspath(args["path"]))
    return {"file": bpy.data.filepath, "opened": same, "objects": len(bpy.context.scene.objects)}


@op
def op_python(args):
    import math

    import bmesh
    import mathutils

    object_mode()
    before = {o.name for o in bpy.context.scene.objects}
    output = io.StringIO()
    space = {"__name__": "__nexora__", "bpy": bpy, "bmesh": bmesh, "mathutils": mathutils, "math": math, "Vector": Vector, "Matrix": Matrix}
    failure = None
    try:
        code = compile(args["code"], "<nexora>", "exec")
        with ui_context(), contextlib.redirect_stdout(output), link.interruptible_section():
            exec(code, space)
    except Cancelled:
        failure = "cancelled"
    except BaseException as error:  # SystemExit from a script must not close the user's Blender
        lines = traceback.format_exception(type(error), error, error.__traceback__)
        failure = "".join([lines[0], *[l for l in lines[1:] if "nexora_bridge.py" not in l]])
    if failure:
        # Whatever the script managed to change before failing goes away again.
        commit("Python (failed)")
        with ui_context():
            bpy.ops.ed.undo()
        redraw()
        if failure == "cancelled":
            raise Cancelled()
        raise BridgeError("script_failed", failure.strip().splitlines()[-1], traceback=failure[-4000:], output=output.getvalue()[-4000:])
    commit("Python")
    after = {o.name for o in bpy.context.scene.objects}
    return {"output": output.getvalue()[-8000:], "added": sorted(after - before)[:100], "removed": sorted(before - after)[:100], "objects": len(after)}


# ───────────────────────────── main-thread pump ─────────────────────────────


class Pump:
    def __init__(self):
        self.running = None  # generator of the op in progress
        self.deferred_since = None
        self.sent_state = None
        self.checked_at = 0.0

    def reply(self, message, **body):
        with link.lock:
            link.current = None
        self.running = None
        self.sent_state = file_state()
        link.send({"type": "reply", "id": message["id"], "state": self.sent_state, **body})

    def interacting(self):
        return bpy.app.is_job_running("RENDER") or any(len(w.modal_operators) for w in bpy.context.window_manager.windows)

    def user_is_busy(self):
        """Not in the middle of a drag, a stroke or a render the user started themselves; waits a few seconds at most."""
        if not self.interacting():
            self.deferred_since = None
            return False
        self.deferred_since = self.deferred_since or time.monotonic()
        return time.monotonic() - self.deferred_since < 8

    def finish(self, message, error):
        if isinstance(error, Cancelled):
            self.reply(message, ok=False, cancelled=True, error="cancelled")
        elif isinstance(error, BridgeError):
            self.reply(message, ok=False, code=error.code, error=str(error), data=error.data)
        else:
            self.reply(message, ok=False, code="failed", error=f"{type(error).__name__}: {error}", traceback="".join(traceback.format_exception(error))[-4000:])

    def advance(self, message, step):
        try:
            return next(step), None
        except StopIteration as done:
            return None, done.value

    def tick(self):
        message = link.current
        if message is None:
            if self.sent_state is not None and link.queue and self.user_is_busy():
                return 0.05
            message = link.take()
            if message is None:
                self.notify()
                if keeper.due() and not self.interacting():
                    keeper.write()
                return 0.02
            handler = OPS.get(message["op"])
            if handler is None:
                self.finish(message, BridgeError("unknown_op", f"unknown operation {message['op']}"))
                return FRAME
            try:
                result = handler(message.get("args") or {})
                if not hasattr(result, "send"):
                    self.reply(message, ok=True, data=result)
                    return 0.001
                self.running = result
            except BaseException as error:
                self.finish(message, error)
                return FRAME
        try:
            if link.current_cancelled:
                self.running.throw(Cancelled())
            delay, value = self.advance(message, self.running)
        except BaseException as error:
            self.finish(message, error)
            return FRAME
        if delay is None:
            self.reply(message, ok=True, data=value)
            return 0.001
        return delay

    def notify(self):
        now = time.monotonic()
        if now - self.checked_at < 0.25:
            return
        self.checked_at = now
        state = file_state()
        if state != self.sent_state:
            self.sent_state = state
            link.send({"type": "state", "state": state})


pump = Pump()


def tick():
    if not link.alive:
        if pump.running:
            pump.running.close()
            pump.running = None
        return None  # unregisters the timer; Blender itself keeps running
    try:
        return pump.tick()
    except Exception:
        traceback.print_exc()
        return 0.25


def quiet_splash():
    """The start-up splash would cover the first result. The user's own preference is put back right away."""
    preferences = bpy.context.preferences
    shown, dirty = preferences.view.show_splash, preferences.is_dirty
    if not shown:
        return
    preferences.view.show_splash = False

    def restore():
        preferences.view.show_splash = shown
        preferences.is_dirty = dirty
        return None

    bpy.app.timers.register(restore, first_interval=1.5, persistent=True)


def main():
    global link, keeper, _base_step
    # Taken out of the environment at once: scripts and programs started from Blender must not inherit the secret.
    port, secret = os.environ.pop("NEXORA_BRIDGE_PORT", None), os.environ.pop("NEXORA_BRIDGE_SECRET", None)
    keeper = Keeper(os.environ.pop("NEXORA_BRIDGE_KEEP", None))
    if not port or not secret:
        print("LAMH bridge: started without a connection, nothing to do")
        return
    quiet_splash()
    link = Link("127.0.0.1", int(port), secret)
    _base_step = bpy.context.scene.get("nx_step", 0)
    watch = bpy.app.handlers.persistent(lambda *_: keeper.changed())  # Blender takes plain functions only
    for events in (bpy.app.handlers.depsgraph_update_post, bpy.app.handlers.undo_post, bpy.app.handlers.redo_post):
        events.append(watch)
    if hasattr(bpy.app.handlers, "exit_pre"):
        bpy.app.handlers.exit_pre.append(bpy.app.handlers.persistent(lambda *_: link.alive and link.send({"type": "closing", "state": file_state()})))

    drawn = []
    handler = bpy.types.SpaceView3D.draw_handler_add(lambda: drawn.append(True), (), "WINDOW", "POST_PIXEL")
    began = time.monotonic()

    def hello():
        # Region sizes and view matrices are only real after the first draw; framing before that misses the object.
        if not drawn and time.monotonic() - began < 6:
            redraw()
            return 0.02
        bpy.types.SpaceView3D.draw_handler_remove(handler, "WINDOW")
        link.send({"type": "hello", "protocol": PROTOCOL, "secret": link.secret, "pid": os.getpid(), "blender": bpy.app.version_string, "temp": os.path.dirname(os.path.normpath(bpy.app.tempdir)), "state": file_state()})
        link.secret = None
        link.start()
        bpy.app.timers.register(tick, first_interval=0.0, persistent=True)
        return None

    bpy.app.timers.register(hello, first_interval=0.0, persistent=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Said at once: the app would otherwise wait two minutes for a hello that never comes.
        if link and link.secret:
            link.send({"type": "failed", "secret": link.secret, "error": f"{type(error).__name__}: {error}"})
        raise
