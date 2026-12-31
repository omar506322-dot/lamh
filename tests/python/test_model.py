"""Geometry, material and framing checks inside the installed Blender (no window):

blender -b --factory-startup --python-exit-code 1 --python tests/python/test_model.py
"""
import os
import sys
import unittest

import bmesh
import bpy

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "integrations", "blender"))
import nexora_model as model  # noqa: E402

BUILDERS = {
    "table": lambda s, n: model.create_table(s, n),
    "square": lambda s, n: model.create_table(s, n, "square"),
    "round": lambda s, n: model.create_table(s, n, "round"),
    "coffee": lambda s, n: model.create_table(s, n, "rectangular", (1.1, 0.6, 0.4)),
    **{k: (lambda s, n, f=f: f(s, n)) for k, f in model.FURNITURE.items()},
}


class ModelTests(unittest.TestCase):
    def setUp(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.scene = bpy.context.scene

    def box(self, root):
        bpy.context.view_layer.update()
        return model.bounds(model.family(root))

    def test_colours_survive_the_round_trip(self):
        for value in ("#3b2314", "#000000", "#ffffff", "#7a1f2b", "#0a0b0c"):
            self.assertEqual(model.linear_to_hex(model.hex_to_linear(value)), value)

    def test_every_part_is_a_closed_solid_standing_on_the_floor(self):
        for name, build in BUILDERS.items():
            with self.subTest(name):
                root = build(self.scene, [])
                low, high = self.box(root)
                self.assertAlmostEqual(low.z, 0, delta=0.002, msg=name)
                for obj in root.children:
                    if obj.type != "MESH":
                        continue
                    bm = bmesh.new()
                    bm.from_mesh(obj.data)
                    open_edges = [e for e in bm.edges if not e.is_manifold]
                    self.assertEqual(len(open_edges), 0, f"{obj.name} is not closed")
                    self.assertGreater(bm.calc_volume(signed=True), 0, f"{obj.name} is inside out")
                    bm.free()
                    self.assertIn("nx_grain", obj.data.attributes)

    def test_requested_table_size_is_exact(self):
        low, high = self.box(model.create_table(self.scene, [], "rectangular", (2.0, 1.0, 0.8)))
        for got, want in zip(high - low, (2.0, 1.0, 0.8)):
            self.assertAlmostEqual(got, want, places=3)

    def test_repeated_creation_does_not_pile_up(self):
        boxes = []
        for name in ("table", "chair", "round", "bed", "lamp", "shelf", "table"):
            root = BUILDERS[name](self.scene, [])
            root.location += model.free_spot(self.scene, self.box(root), {root})
            boxes.append(self.box(root))
        for i, (al, ah) in enumerate(boxes):
            for bl, bh in boxes[i + 1:]:
                apart = al.x >= bh.x or bl.x >= ah.x or al.y >= bh.y or bl.y >= ah.y
                self.assertTrue(apart, f"object {i} overlaps another one")

    def test_all_materials_and_primitives(self):
        kinds = ("cube", "sphere", "cylinder", "cone", "torus", "plane", "monkey", "text")
        for i, material in enumerate(model.MATERIALS):
            obj = model.create_primitive(self.scene, [], kinds[i % len(kinds)], look={"material": material, "color": "#336699", "roughness": 0.3})
            seen = model.read_material(obj.material_slots[0].material)
            self.assertEqual((seen["kind"], seen["color"], seen["roughness"]), (material, "#336699", 0.3))

    def test_lighting_presets_replace_each_other(self):
        model.create_table(self.scene, [])
        for preset in model.PRESETS:
            model.apply_lighting(self.scene, preset)
            self.assertEqual(model.read_lighting(self.scene)["preset"], preset)
        stage = bpy.data.collections[model.STAGE]
        self.assertEqual(sum(o.type == "MESH" for o in stage.objects), 1)
        self.assertEqual(len([w for w in bpy.data.worlds if w.get("nx_preset")]), 1)

    def test_camera_frames_everything_from_every_angle(self):
        model.create_bed(self.scene, [])
        for angle in model.ANGLES:
            for lens in (24, 62, 135):
                camera = model.frame_camera(self.scene, angle, lens)
                self.assertEqual(model.camera_sees(self.scene, camera), 1.0, f"{angle} {lens}")

    def test_arabic_text_is_joined_and_in_visual_order(self):
        self.assertEqual(model.shape_arabic("Hello"), "Hello")
        self.assertEqual(model.shape_arabic("سلام"), "\ufee1\ufefc\ufeb3")
        self.assertEqual(model.shape_arabic("باب 25"), "25 \ufe8f\ufe8e\ufe91")


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(ModelTests))
    if not result.wasSuccessful():
        raise SystemExit(1)
