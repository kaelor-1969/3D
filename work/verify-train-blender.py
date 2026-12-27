import json
import sys
from fractions import Fraction
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def subtract(a, b):
    return tuple(x - y for x, y in zip(a, b))


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def edge_plane_contacts(source, target):
    origin = target[0]
    normal = cross(subtract(target[1], origin), subtract(target[2], origin))
    distances = [dot(subtract(point, origin), normal) for point in source]
    if not any(distances):
        raise ValueError("Expected two noncoplanar faces")
    hits = set()
    for i, p in enumerate(source):
        j = (i + 1) % 3
        a, b = distances[i], distances[j]
        if a == b or a * b > 0:
            continue
        amount = a / (a - b)
        hit = tuple(x + amount * (y - x) for x, y in zip(p, source[j]))
        if all(
            dot(cross(subtract(target[(k + 1) % 3], corner), subtract(hit, corner)), normal) >= 0
            for k, corner in enumerate(target)
        ):
            hits.add(hit)
    return hits


def exact_point_contact(cube, pair):
    points = [tuple(map(Fraction, point)) for point in cube["points"]]
    a, b = [[points[vertex] for vertex in cube["triangles"][index]] for index in pair]
    hits = edge_plane_contacts(a, b) | edge_plane_contacts(b, a)
    assert len(hits) == 1 and not (set(a) & set(b))
    return tuple(map(float, hits.pop()))


def blender_pairs(path, cube):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    reference = [tuple(Vector(cube["points"][vertex]) for vertex in face) for face in cube["triangles"]]
    points, faces, face_ids, point_ids = [], [], [], {}
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        obj.data.calc_loop_triangles()
        for face in obj.data.loop_triangles:
            world = [obj.matrix_world @ obj.data.vertices[index].co for index in face.vertices]
            vertices = [Vector((point.x, point.z, -point.y)) for point in world]
            matches = [
                i for i, triangle in enumerate(reference)
                if all(any((point - corner).length < 1e-5 for corner in triangle) for point in vertices)
            ]
            if len(matches) != 1:
                raise ValueError(f"Could not map Blender triangle {face.index} to one GLB triangle")
            face_ids.append(matches[0])
            welded = []
            for point in vertices:
                key = tuple(point)
                if key not in point_ids:
                    point_ids[key] = len(points)
                    points.append(point)
                welded.append(point_ids[key])
            faces.append(welded)
    assert len(set(face_ids)) == len(reference) == len(faces)
    tree = BVHTree.FromPolygons(points, faces, all_triangles=True, epsilon=0)
    return {tuple(sorted((face_ids[a], face_ids[b]))) for a, b in tree.overlap(tree) if a != b}


def main():
    audit_path, model_path = map(Path, sys.argv[sys.argv.index("--") + 1:])
    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    for name, cube in audit.items():
        native = blender_pairs(model_path / f"{name}.glb", cube)
        reported = set(map(tuple, cube["pairs"]))
        missing = reported - native
        extra = native - reported
        assert not missing, missing
        assert extra == {(19, 64)}, extra
        contact = exact_point_contact(cube, (19, 64))
        zone_counts = [
            sum(a in zone["faces"] and b in zone["faces"] for a, b in native & reported)
            for zone in cube["zones"]
        ]
        assert zone_counts == [31, 10, 4], zone_counts
        print(json.dumps({
            "model": name,
            "blender_pairs": len(native),
            "common_pairs": len(reported),
            "zone_counts": zone_counts,
            "point_contact": {"faces": [19, 64], "position_gltf_axes": contact},
        }), flush=True)


if __name__ == "__main__":
    main()
