import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree


def vertex_cloud():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    bone_shapes = {
        bone.custom_shape
        for obj in bpy.context.scene.objects
        if obj.type == "ARMATURE"
        for bone in obj.pose.bones
        if bone.custom_shape is not None
    }
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or obj in bone_shapes:
            continue
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            for vertex in mesh.vertices:
                p = evaluated.matrix_world @ vertex.co
                points.append(Vector((p.x, p.z, -p.y)))
        finally:
            evaluated.to_mesh_clear()
    if not points:
        raise ValueError("No evaluated mesh vertices")
    return points


def animation_targets():
    targets = []
    for obj in bpy.context.scene.objects:
        keys = getattr(obj.data, "shape_keys", None)
        for data_block in (obj, keys):
            if data_block and data_block.animation_data:
                targets.append(data_block.animation_data)
    return targets


def pose_clouds(path, browser_poses):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    scene = bpy.context.scene
    targets = animation_targets()
    unique_clips = {pose["clip"] for pose in browser_poses}
    result = []
    active = None
    for pose in browser_poses:
        name = pose["clip"]
        if name != active:
            found = False
            for target in targets:
                target.use_nla = False
                matched = next((track for track in target.nla_tracks if track.name == name), None)
                if matched is None and len(unique_clips) == len(target.nla_tracks) == 1:
                    matched = target.nla_tracks[0]
                if matched:
                    strip = matched.strips[0]
                    target.action = strip.action
                    target.action_slot = strip.action_slot
                    found = True
            if not found:
                raise ValueError(f"Blender did not import animation {name} in {path.name}")
            active = name
        frame = pose["time"] * scene.render.fps / scene.render.fps_base
        integer = math.floor(frame)
        scene.frame_set(integer, subframe=frame - integer)
        result.append(vertex_cloud())
    return result


def symmetric_distance(a, b):
    def directed_distance(source, target):
        tree = KDTree(len(target))
        for i, point in enumerate(target):
            tree.insert(point, i)
        tree.balance()
        return max(tree.find(point)[2] for point in source)

    return max(directed_distance(a, b), directed_distance(b, a))


def main(directory):
    samples = json.loads((directory / "poses.json").read_text(encoding="utf-8"))
    for name, sample in samples.items():
        baseline = None
        for variant, poses in sample["vertices"].items():
            filename = f"{name}.glb" if variant == "original" else f"{name}-Cube-{variant}.glb"
            meshes = pose_clouds(directory / filename, poses)
            browser_distance = max(symmetric_distance(mesh, list(map(Vector, pose["position"])))
                                   for mesh, pose in zip(meshes, poses))
            if baseline is None:
                baseline = meshes
            roundtrip_distance = max(symmetric_distance(a, b) for a, b in zip(meshes, baseline))
            assert roundtrip_distance <= sample["extent"] * 1e-5, (name, variant, roundtrip_distance)
            assert browser_distance <= sample["extent"] * 2e-4, (name, variant, browser_distance)
            print("POSES", json.dumps({
                "model": name,
                "variant": variant,
                "poses": len(meshes),
                "blender_roundtrip_max": roundtrip_distance,
                "blender_vs_cube_max": browser_distance,
                "blender_vs_cube_relative": browser_distance / sample["extent"],
            }), flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[sys.argv.index("--") + 1]))
