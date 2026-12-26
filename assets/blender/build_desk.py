"""
Builds the desk scene and bakes its light, so the browser never has to compute it:

  blender -b --factory-startup -P assets/blender/build_desk.py -- landscape [samples]
  blender -b --factory-startup -P assets/blender/build_desk.py -- portrait [samples]
  python3 assets/blender/pack_light.py

- Six lacquered blocks (boxes 1-5 and the mastered tray), each a step taller than the last, with an oak-lined
  well and a thumb notch. Written to src/scene/assets/desk.bin (format: see src/scene/deskMesh.ts).
- Skylight for each screen layout, path traced in Cycles: soft contact shadows plus the colour the lacquer
  bounces onto its neighbours and the desk. Written to assets/blender/out/*.npy; pack_light.py makes the WebPs.

Sizes, positions and colours come from src/scene/deskLayout.json, which the app reads too.
The scene is authored in three.js axes (y up); `bl` converts to Blender's (z up).
"""
import json
import math
import os
import struct
import sys

import bmesh
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(ROOT, "src/scene/assets"), exist_ok=True)
with open(os.path.join(ROOT, "src/scene/deskLayout.json")) as f:
    LAYOUT = json.load(f)
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
MODE = ARGS[0]
SAMPLES = int(ARGS[1]) if len(ARGS) > 1 else 1024

T = LAYOUT["tower"]
TOWER_LIGHT_SIZE = 1024
ROOM_LIGHT_SIZE = 512
# One wood tile covers this many units (matches WOOD_TILE in src/scene/deskMesh.ts).
WOOD_TILE = 5.0

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def bl(x, y, z):
    return (x, -z, y)


def linear(hex_color):
    def channel(i):
        c = int(hex_color[i : i + 2], 16) / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (channel(1), channel(3), channel(5), 1)


def material(name, color):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = 0.6
    bsdf.inputs["Specular IOR Level"].default_value = 0.0
    return mat


OAK = material("oak", (0.56, 0.41, 0.26, 1))
WALL = material("wall", (0.8, 0.8, 0.79, 1))
LACQUER = [material(f"lacquer{i + 1}", linear(c)) for i, c in enumerate(LAYOUT["colors"])]


def add_box(name, size, center, mat):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=bm.verts, vec=size)
    bmesh.ops.translate(bm, verts=bm.verts, vec=center)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


def add_notch_cutter(radius, height):
    """A half-round thumb cut through the front wall, like a card file's."""
    mesh = bpy.data.meshes.new("notch")
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=radius, radius2=radius, depth=T["wall"] * 3)
    bmesh.ops.rotate(bm, verts=bm.verts, matrix=__import__("mathutils").Matrix.Rotation(math.pi / 2, 3, "X"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=bl(0, height, T["depth"] / 2 - T["wall"] / 2))
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(OAK)
    obj = bpy.data.objects.new("notch", mesh)
    scene.collection.objects.link(obj)
    return obj


def cut(target, cutter):
    mod = target.modifiers.new("cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.material_mode = "TRANSFER"
    mod.object = cutter
    return cutter


def evaluate(obj):
    """Replaces an object's mesh with its modifier result."""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), preserve_all_data_layers=True, depsgraph=depsgraph)
    obj.modifiers.clear()
    obj.data = mesh


def build_tower(index):
    height = LAYOUT["heights"][index]
    tray = index == 5
    width, depth, wall = T["width"], T["depth"], T["wall"]
    well = T["tray"] if tray else T["well"]
    obj = add_box(f"tower{index + 1}", (width, depth, height), bl(0, height / 2, 0), LACQUER[index])
    cutters = [cut(obj, add_box("well", (width - wall * 2, depth - wall * 2, well * 2), bl(0, height, 0), OAK))]
    if not tray:
        cutters.append(cut(obj, add_notch_cutter(T["notch"], height)))
    evaluate(obj)
    for cutter in cutters:
        bpy.data.objects.remove(cutter)

    bevel = obj.modifiers.new("bevel", "BEVEL")
    bevel.width = T["bevel"]
    bevel.segments = 2
    bevel.limit_method = "ANGLE"
    bevel.angle_limit = math.radians(50)
    bevel.harden_normals = False
    bevel.use_clamp_overlap = True
    evaluate(obj)

    # The underside sits on the desk: drop it. Then make it triangles with smooth shading except at true corners.
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.9 and f.calc_center_median().z < 0.01], context="FACES")
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.shade_smooth()
    weighted = obj.modifiers.new("normals", "WEIGHTED_NORMAL")
    weighted.weight = 100
    weighted.keep_sharp = True
    evaluate(obj)
    return obj


def add_wood_uv(mesh):
    """World-scale box projection with the grain running along x, so every part shows wood at its real size."""
    uv = mesh.uv_layers.new(name="wood")
    for poly in mesh.polygons:
        n = poly.normal
        axis = max(range(3), key=lambda i: abs(n[i]))
        for li in poly.loop_indices:
            x, y, z = mesh.vertices[mesh.loops[li].vertex_index].co
            u, v = ((y, z), (x, z), (x, y))[axis]
            uv.data[li].uv = (u / WOOD_TILE + 0.5, v / WOOD_TILE + 0.5)


towers = [build_tower(i) for i in range(6)]
for tower in towers:
    add_wood_uv(tower.data)

# One light atlas shared by all six towers: unwrap them together.
bpy.ops.object.select_all(action="DESELECT")
for tower in towers:
    tower.data.uv_layers.new(name="light")
    tower.data.uv_layers.active = tower.data.uv_layers["light"]
    tower.select_set(True)
bpy.context.view_layer.objects.active = towers[0]
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0, scale_to_bounds=False)
bpy.ops.object.mode_set(mode="OBJECT")

for tower in towers:
    print("TOWER", tower.name, len(tower.data.vertices), "verts", len(tower.data.polygons), "faces")


# ---- Geometry for the browser ----
def write_geometry(path):
    """Per tower: unique vertices, quantised. Header and layout are documented in src/scene/deskMesh.ts."""
    chunks = []
    for tower in towers:
        mesh = tower.data
        mesh.calc_loop_triangles()
        wood, light = mesh.uv_layers["wood"].data, mesh.uv_layers["light"].data
        normals = mesh.corner_normals
        lookup, vertices, indices = {}, [], []
        for tri in mesh.loop_triangles:
            is_oak = 1 if mesh.materials[mesh.polygons[tri.polygon_index].material_index].name.startswith("oak") else 0
            for li in tri.loops:
                x, y, z = mesh.vertices[mesh.loops[li].vertex_index].co
                n = normals[li].vector
                key = (
                    round(x / 4 * 32767),
                    round(z / 4 * 32767),
                    round(-y / 4 * 32767),
                    round(n.x * 127),
                    round(n.z * 127),
                    round(-n.y * 127),
                    is_oak * 127,
                    round(min(max(wood[li].uv[0], 0), 1) * 65535),
                    round(min(max(wood[li].uv[1], 0), 1) * 65535),
                    round(min(max(light[li].uv[0], 0), 1) * 65535),
                    round(min(max(light[li].uv[1], 0), 1) * 65535),
                )
                if key not in lookup:
                    lookup[key] = len(vertices)
                    vertices.append(key)
                indices.append(lookup[key])
        chunks.append((vertices, indices))
    with open(path, "wb") as f:
        f.write(struct.pack("<I", len(chunks)))
        for vertices, indices in chunks:
            f.write(struct.pack("<II", len(vertices), len(indices)))
        for vertices, indices in chunks:
            data = np.array(vertices, dtype=np.int64)
            # Attribute by attribute, not interleaved: runs of similar numbers compress far better.
            padded = np.zeros((len(vertices), 4), dtype=np.int16)
            padded[:, :3] = data[:, 0:3]
            f.write(padded.tobytes())
            f.write(data[:, 7:11].astype(np.uint16).tobytes())
            f.write(data[:, 3:7].astype(np.int8).tobytes())
            f.write(np.array(indices, dtype=np.uint16).tobytes())
            if len(indices) % 2:
                f.write(b"\0\0")
        print("GEOMETRY", [(len(v), len(i) // 3) for v, i in chunks], f.tell(), "bytes")


write_geometry(os.path.join(ROOT, "src/scene/assets/desk.bin"))


# ---- Light ----
def add_room(name, spec):
    """Desk and wall as one mesh; its light map puts the wall in the top half and the desk in the bottom half."""
    w, wall_z, front, high = spec["halfWidth"], spec["wallZ"], spec["deskFront"], spec["wallHeight"]
    points = [bl(-w, 0, front), bl(w, 0, front), bl(w, 0, wall_z), bl(-w, 0, wall_z), bl(w, high, wall_z), bl(-w, high, wall_z)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], [(0, 1, 2, 3), (3, 2, 4, 5)])
    mesh.materials.append(OAK)
    mesh.materials.append(WALL)
    mesh.polygons[1].material_index = 1
    uv = mesh.uv_layers.new(name="light")
    for i, co in enumerate([(0, 0), (1, 0), (1, 0.5), (0, 0.5), (0, 0.5), (1, 0.5), (1, 1), (0, 1)]):
        uv.data[i].uv = co
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


world = bpy.data.worlds.new("sky")
scene.world = world
world.use_nodes = True
nodes, links = world.node_tree.nodes, world.node_tree.links
background = nodes["Background"]
background.inputs["Color"].default_value = (1, 1, 1, 1)
# A broad window to the upper left and front: brighter there, dimmer behind and to the right.
geometry = nodes.new("ShaderNodeTexCoord")
dot = nodes.new("ShaderNodeVectorMath")
dot.operation = "DOT_PRODUCT"
direction = np.array(bl(-0.62, 0.55, 0.56))
dot.inputs[1].default_value = tuple(direction / np.linalg.norm(direction))
ramp = nodes.new("ShaderNodeMapRange")
ramp.inputs["From Min"].default_value = -1
ramp.inputs["From Max"].default_value = 1
ramp.inputs["To Min"].default_value = 0.25
ramp.inputs["To Max"].default_value = 1.55
links.new(geometry.outputs["Generated"], dot.inputs[0])
links.new(dot.outputs["Value"], ramp.inputs["Value"])
links.new(ramp.outputs["Result"], background.inputs["Strength"])

scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for device in prefs.devices:
    device.use = device.type == "METAL"
scene.cycles.device = "GPU"
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = False
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 5
scene.cycles.sample_clamp_indirect = 10
scene.render.bake.use_pass_direct = True
scene.render.bake.use_pass_indirect = True
scene.render.bake.use_pass_color = False
scene.render.bake.margin = 6


def bake(objects, size, name):
    image = bpy.data.images.new(name, size, size, float_buffer=True, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    for mat in {slot.material for obj in objects for slot in obj.material_slots}:
        node = mat.node_tree.nodes.get("bake") or mat.node_tree.nodes.new("ShaderNodeTexImage")
        node.name = "bake"
        node.image = image
        mat.node_tree.nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.data.uv_layers.active = obj.data.uv_layers["light"]
        obj.data.uv_layers["light"].active_render = True
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.bake(type="DIFFUSE", use_clear=True)
    pixels = np.empty(size * size * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(size, size, 4)[::-1, :, :3]
    np.save(os.path.join(OUT, f"{name}.npy"), pixels)
    print("BAKED", name, "max", float(pixels.max()), "mean", float(pixels.mean()))


spec = LAYOUT[MODE]
for tower, (x, z) in zip(towers, spec["positions"]):
    tower.location = bl(x, 0, z)
room = add_room("room", spec)
bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, f"desk-{MODE}.blend"))
bake(towers, TOWER_LIGHT_SIZE, f"light-towers-{MODE}")
bake([room], ROOM_LIGHT_SIZE, f"light-room-{MODE}")
