"""Background render and export on a temporary copy of the scene, so the user's Blender never freezes.

blender -b --factory-startup copy.blend --python nexora_job.py -- '{"job":"render", ...}'
Prints one line per event:  NEXORA {"event":"progress"|"done"|"error", ...}
"""
import json
import os
import sys
import traceback

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nexora_model as model  # noqa: E402


def say(event, **data):
    print("NEXORA " + json.dumps({"event": event, **data}, ensure_ascii=True), flush=True)


def cycles_device(scene):
    """OptiX, then CUDA, then CPU. Returns the name of what will really be used."""
    preferences = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            preferences.compute_device_type = kind
            preferences.get_devices()
        except TypeError:
            continue
        cards = [d for d in preferences.devices if d.type == kind]
        if cards:
            for device in preferences.devices:
                device.use = device.type == kind
            scene.cycles.device = "GPU"
            return f"{kind} {cards[0].name}", kind
    # These are a handful of flat images: on the processor they are done before the graphics card has loaded its kernels.
    scene.cycles.device = "CPU"
    return "CPU", None


def render(job):
    scene = bpy.context.scene
    settings = scene.render
    settings.resolution_x, settings.resolution_y, settings.resolution_percentage = job["width"], job["height"], 100
    settings.use_persistent_data = False
    framed = None
    if scene.camera is None or job.get("frame"):
        camera = model.frame_camera(scene)
        framed = model.camera_sees(scene, camera)
    if not any(o.type == "LIGHT" for o in scene.objects) and not (scene.world and scene.world.node_tree and any(n.type == "TEX_ENVIRONMENT" for n in scene.world.node_tree.nodes)):
        model.apply_lighting(scene, "studio")
    if job["quality"] == "realistic":
        settings.engine = "CYCLES"
        device, kind = cycles_device(scene)
        cycles = scene.cycles
        cycles.samples = job.get("samples") or 256
        cycles.use_adaptive_sampling, cycles.adaptive_threshold = True, 0.02
        cycles.use_denoising = True
        # The denoiser runs on the CPU and tiles stay small: the 8 GB card is shared with speech recognition and Blender.
        cycles.denoiser, cycles.denoising_use_gpu = "OPENIMAGEDENOISE", False
        cycles.use_auto_tile, cycles.tile_size = True, 1024
        cycles.max_bounces, cycles.glossy_bounces, cycles.diffuse_bounces = 8, 4, 4
        settings.use_simplify, scene.render.simplify_subdivision_render = True, 3
        if kind is None:
            cycles.samples = min(cycles.samples, 96)
    else:
        settings.engine = "BLENDER_EEVEE"
        scene.eevee.taa_render_samples = job.get("samples") or 64
        device = "EEVEE"
    image = settings.image_settings
    image.media_type = "IMAGE"
    image.file_format, image.color_mode, image.color_depth = "PNG", "RGB", "8"
    settings.use_file_extension = False
    settings.filepath = job["output"]
    say("progress", stage="rendering", device=device)
    bpy.ops.render.render(write_still=True)
    if job.get("preview"):
        small = bpy.data.images.load(job["output"])
        scale = min(1.0, 960 / max(small.size))
        small.scale(max(1, round(small.size[0] * scale)), max(1, round(small.size[1] * scale)))
        small.file_format = "JPEG"
        small.filepath_raw = job["preview"]
        small.save()
    say("done", path=job["output"], bytes=os.path.getsize(job["output"]), device=device, engine=settings.engine, framed=framed)


def deselect():
    bpy.context.view_layer.update()  # drops entries of objects that were just removed
    for obj in list(bpy.context.view_layer.objects.selected):
        obj.select_set(False)


def exportable(scene):
    stage = model.stage_objects(scene)
    return [o for o in scene.objects if o not in stage and o.type in {"MESH", "CURVE", "FONT", "SURFACE", "EMPTY", "ARMATURE"} and o.visible_get()]


def apply_geometry(objects):
    """Turns modifiers, curves and text into plain meshes; the exporters and the texture baker need them."""
    deselect()
    solid = [o for o in objects if o.type in {"MESH", "CURVE", "FONT", "SURFACE"}]
    for obj in solid:
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        obj.select_set(True)
    if solid:
        bpy.context.view_layer.objects.active = solid[0]
        bpy.ops.object.convert(target="MESH")
    return [o for o in bpy.context.view_layer.objects.selected if o.type == "MESH" and len(o.data.polygons)]


def procedural(mat):
    if not mat or not mat.node_tree:
        return False
    return any(n.type.startswith("TEX_") and n.type != "TEX_IMAGE" for n in mat.node_tree.nodes)


def principled(mat):
    return next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)


def bake_textures(meshes, size):
    """File formats cannot carry procedural nodes, so colour, roughness and normals are baked into images.

    Objects sharing a material share one atlas: a table becomes two textured materials, not nine.
    """
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False
    by_material = {}
    for obj in meshes:
        mats = {s.material for s in obj.material_slots if s.material}
        if len(mats) == 1 and procedural(next(iter(mats))) and principled(next(iter(mats))):
            by_material.setdefault(next(iter(mats)), []).append(obj)
    done = 0
    for mat, objects in by_material.items():
        deselect()
        for obj in objects:
            layer = obj.data.uv_layers.get("LAMH UV") or obj.data.uv_layers.new(name="LAMH UV")
            obj.data.uv_layers.active = layer
            layer.active_render = True
            obj.select_set(True)
        bpy.context.view_layer.objects.active = objects[0]
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.004, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        tree = mat.node_tree
        # Every baked object costs a full scene sync, so parts sharing an atlas are baked once as a joined copy. That is
        # only exact when the material does not depend on each object's own coordinates.
        joined = None
        if len(objects) > 1 and not any(n.type == "TEX_COORD" for n in tree.nodes):
            copies = []
            for obj in objects:
                twin = obj.copy()
                twin.data = obj.data.copy()
                scene.collection.objects.link(twin)
                copies.append(twin)
                obj.select_set(False)
                obj.hide_render = True
            for twin in copies:
                twin.select_set(True)
            bpy.context.view_layer.objects.active = copies[0]
            bpy.ops.object.join()
            joined = bpy.context.view_layer.objects.active
        bsdf = principled(mat)
        out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
        safe = "".join(c if c.isalnum() else "_" for c in mat.name)
        images = {}
        targets = {"color": ("Base Color", "EMIT"), "rough": ("Roughness", "EMIT"), "normal": ("Normal", "NORMAL")}
        emit = tree.nodes.new("ShaderNodeEmission")
        for key, (socket, kind) in targets.items():
            source = bsdf.inputs[socket]
            if not source.is_linked:
                continue
            image = bpy.data.images.new(f"{safe}_{key}", size, size, alpha=False)
            if key != "color":
                image.colorspace_settings.name = "Non-Color"
            node = tree.nodes.new("ShaderNodeTexImage")
            node.image = image
            tree.nodes.active = node
            if kind == "EMIT":
                # Baking the socket itself through an emission shader gives its exact value, free of light and metalness.
                tree.links.new(source.links[0].from_socket, emit.inputs[0])
                tree.links.new(emit.outputs[0], out.inputs["Surface"])
            else:
                tree.links.new(bsdf.outputs[0], out.inputs["Surface"])
            bpy.ops.object.bake(type=kind, margin=6, use_clear=True, target="IMAGE_TEXTURES")
            image.pack()
            images[key] = node
        if joined:
            bpy.data.objects.remove(joined)
            for obj in objects:
                obj.hide_render = False
        tree.links.new(bsdf.outputs[0], out.inputs["Surface"])
        if "color" in images:
            tree.links.new(images["color"].outputs[0], bsdf.inputs["Base Color"])
        if "rough" in images:
            tree.links.new(images["rough"].outputs[0], bsdf.inputs["Roughness"])
        if "normal" in images:
            bend = tree.nodes.new("ShaderNodeNormalMap")
            tree.links.new(images["normal"].outputs[0], bend.inputs["Color"])
            tree.links.new(bend.outputs[0], bsdf.inputs["Normal"])
        for name in ("Emission Color", "Emission Strength"):
            for l in list(bsdf.inputs[name].links):
                tree.links.remove(l)
        keep = {out, bsdf, *images.values(), *(n for n in tree.nodes if n.type == "NORMAL_MAP")}
        for node in [n for n in tree.nodes if n not in keep]:
            tree.nodes.remove(node)
        done += 1
        say("progress", stage="baking", done=done, total=len(by_material))
    return done


def flatten(meshes):
    """For formats without textures: the material's own colour instead of the exporter's default white."""
    for mat in {s.material for o in meshes for s in o.material_slots if s.material}:
        bsdf = principled(mat) if mat.node_tree else None
        info = model.read_material(mat)
        if not bsdf or not info or not info.get("color"):
            continue
        for socket in ("Base Color", "Roughness", "Normal"):
            for l in list(bsdf.inputs[socket].links):
                mat.node_tree.links.remove(l)
        bsdf.inputs["Base Color"].default_value = (*model.hex_to_linear(info["color"]), 1)
        if info.get("roughness") is not None:
            bsdf.inputs["Roughness"].default_value = info["roughness"]


def export(job):
    scene = bpy.context.scene
    path, kind = job["output"], job["format"]
    say("progress", stage="preparing")
    objects = exportable(scene)
    meshes = apply_geometry(objects)
    if not meshes:
        raise RuntimeError("there is no geometry to export")
    baked = 0
    if kind in ("glb", "fbx"):
        try:
            baked = bake_textures(meshes, job.get("texture") or 1024)
        except RuntimeError as error:
            say("progress", stage="baking", failed=str(error))
            if bpy.context.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
    if not baked:
        flatten(meshes)
    deselect()
    for obj in objects:
        if obj.name in scene.objects:
            obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    say("progress", stage="exporting")
    if kind == "glb":
        bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_apply=True, export_animations=False, export_cameras=False, export_lights=False, export_attributes=False)
    elif kind == "fbx":
        # Unreal reads the numbers of the file as centimetres and ignores the unit that is written in it.
        bpy.ops.export_scene.fbx(filepath=path, use_selection=True, path_mode="COPY", embed_textures=True, apply_scale_options="FBX_SCALE_NONE" if job.get("unreal") else "FBX_SCALE_ALL", mesh_smooth_type="FACE", bake_anim=False, add_leaf_bones=False)
    elif kind == "obj":
        bpy.ops.wm.obj_export(filepath=path, export_selected_objects=True, export_materials=True, path_mode="COPY")
    elif kind == "stl":
        bpy.ops.wm.stl_export(filepath=path, export_selected_objects=True, use_scene_unit=True)
    triangles = sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons)
    say("done", path=path, bytes=os.path.getsize(path), meshes=len(meshes), triangles=triangles, baked=baked)


def main():
    job = json.loads(sys.argv[sys.argv.index("--") + 1])
    try:
        {"render": render, "export": export}[job["job"]](job)
    except BaseException as error:
        say("error", message=f"{type(error).__name__}: {error}", traceback=traceback.format_exc()[-3000:])
        sys.exit(1)


if __name__ == "__main__":
    main()
