"""Extract the positive-volume boundary of a closed static GLB with Blender."""

import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


def winding_contains(point, triangles):
    angle = 0.0
    for triangle in triangles:
        a, b, c = (vertex - point for vertex in triangle)
        lengths = a.length, b.length, c.length
        x, y, z = lengths
        angle += 2 * math.atan2(a.dot(b.cross(c)), x * y * z + a.dot(b) * z + b.dot(c) * x + c.dot(a) * y)
    return angle > 2 * math.pi


def outside_boundary(source, output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    imported = list(bpy.context.scene.objects)
    objects = [obj for obj in imported if obj.type == "MESH"]
    if not objects or bpy.data.actions or any(obj.type not in {"MESH", "EMPTY"} for obj in imported):
        raise ValueError("Expected a static GLB containing only mesh objects")
    if any(obj.data.shape_keys for obj in objects):
        raise ValueError("Morph targets cannot be preserved by this operation")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        world = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = world
        obj.select_set(True)
    active = objects[0]
    bpy.context.view_layer.objects.active = active
    if len(objects) > 1:
        bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    mesh = bmesh.new()
    try:
        mesh.from_mesh(active.data)
        if not mesh.faces:
            raise ValueError("Source has no faces")
        low = Vector(tuple(min(vertex.co[i] for vertex in mesh.verts) for i in range(3)))
        high = Vector(tuple(max(vertex.co[i] for vertex in mesh.verts) for i in range(3)))
        extent = (high - low).length
        if not extent:
            raise ValueError("Source has no spatial extent")
        bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=extent * 1e-7)
        bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
        if any(not edge.is_manifold or not edge.is_contiguous for edge in mesh.edges):
            raise ValueError("Source must have consistently oriented closed topology")
        if mesh.calc_volume(signed=True) <= 0:
            raise ValueError("Source must have positive signed volume")
        source_triangles = [tuple(vertex.co.copy() for vertex in face.verts) for face in mesh.faces]
        mesh.to_mesh(active.data)
    finally:
        mesh.free()

    operand = bpy.data.collections.new("Cube Empty Boolean Operand")
    bpy.context.scene.collection.children.link(operand)
    modifier = active.modifiers.new("Split at self-intersections", "BOOLEAN")
    modifier.solver = "EXACT"
    modifier.operation = "UNION"
    modifier.operand_type = "COLLECTION"
    modifier.collection = operand
    modifier.use_self = True
    bpy.ops.object.modifier_apply(modifier=modifier.name)

    mesh = bmesh.new()
    try:
        mesh.from_mesh(active.data)
        bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
        mesh.normal_update()
        split_count = len(mesh.faces)
        discard, reverse = [], []
        for face in mesh.faces:
            midpoint = face.calc_center_median()
            directions = [face.normal * (extent * scale) for scale in (1e-7, 1e-6)]
            sides = [
                (winding_contains(midpoint + delta, source_triangles),
                 winding_contains(midpoint - delta, source_triangles))
                for delta in directions
            ]
            if sides[0] != sides[1]:
                raise ValueError("Volume classification changed with sampling offset")
            plus, minus = sides[0]
            if plus == minus:
                discard.append(face)
            elif plus:
                reverse.append(face)
        bmesh.ops.delete(mesh, geom=discard, context="FACES")
        bmesh.ops.reverse_faces(mesh, faces=reverse)
        if not mesh.faces or any(not edge.is_manifold or not edge.is_contiguous for edge in mesh.edges):
            raise ValueError("Candidate is not a consistently oriented closed shell")
        if mesh.calc_volume(signed=True) <= 0:
            raise ValueError("Candidate has no positive volume")
        report = {"source": len(source_triangles), "split": split_count, "result": len(mesh.faces),
                  "removed": len(discard), "reversed": len(reverse)}
        mesh.to_mesh(active.data)
    finally:
        mesh.free()
    bpy.ops.export_scene.gltf(filepath=str(output), export_format="GLB")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    source, output = args.source.resolve(), args.output.resolve()
    if source == output or output.exists():
        parser.error("Choose a new output path for the candidate")
    print("REPAIR " + json.dumps(outside_boundary(source, output)), flush=True)
