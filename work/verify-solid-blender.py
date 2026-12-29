"""Independently check a static GLB and optionally write a millimetre-scale STL."""

import argparse
import json
import struct
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


def connected_vertices(mesh):
    unseen = set(mesh.verts)
    components = 0
    while unseen:
        components += 1
        stack = [unseen.pop()]
        while stack:
            vertex = stack.pop()
            for edge in vertex.link_edges:
                adjacent = edge.other_vert(vertex)
                if adjacent in unseen:
                    unseen.remove(adjacent)
                    stack.append(adjacent)
    return components


def write_stl(mesh, output, units_per_metre):
    triangle_record = struct.Struct("<12fH")
    data = bytearray(b"Cube verified solid mesh".ljust(80, b"\0"))
    data.extend(struct.pack("<I", len(mesh.faces)))
    for face in mesh.faces:
        points = [tuple(vertex.co * units_per_metre) for vertex in face.verts]
        data.extend(triangle_record.pack(*face.normal, *points[0], *points[1], *points[2], 0))
    edge_directions = {}
    for record in triangle_record.iter_unpack(memoryview(data)[84:]):
        a, b, c = record[3:6], record[6:9], record[9:12]
        if (Vector(b) - Vector(a)).cross(Vector(c) - Vector(a)).length_squared == 0:
            raise ValueError("STL quantization produced a degenerate face")
        for start, end in ((a, b), (b, c), (c, a)):
            edge = tuple(sorted((start, end)))
            direction = 1 if start < end else 2
            previous = edge_directions.get(edge, 0)
            if previous & direction:
                raise ValueError("STL contains a duplicate edge direction")
            edge_directions[edge] = previous | direction
    if any(directions != 3 for directions in edge_directions.values()):
        raise ValueError("STL has an open edge")
    with output.open("xb") as stream:
        stream.write(data)


def audit(source, stl, units_per_metre):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    mesh = bmesh.new()
    try:
        positions = {}
        for obj in bpy.context.scene.objects:
            if obj.type != "MESH":
                continue
            vertices = []
            for vertex in obj.data.vertices:
                point = obj.matrix_world @ vertex.co
                key = tuple(point)
                if key not in positions:
                    positions[key] = mesh.verts.new(point)
                vertices.append(positions[key])
            for face in obj.data.polygons:
                mesh.faces.new([vertices[i] for i in face.vertices])
        if not mesh.faces or any(len(face.verts) != 3 for face in mesh.faces):
            raise ValueError("Expected nonempty triangular geometry")
        mesh.normal_update()
        volume = mesh.calc_volume(signed=True)
        report = {
            "triangles": len(mesh.faces),
            "components": connected_vertices(mesh),
            "open_edges": sum(edge.is_boundary for edge in mesh.edges),
            "nonmanifold_edges": sum(not edge.is_manifold for edge in mesh.edges),
            "nonmanifold_vertices": sum(not vertex.is_manifold for vertex in mesh.verts),
            "inconsistent_edges": sum(not edge.is_contiguous for edge in mesh.edges),
            "degenerate_faces": sum(face.calc_area() <= 0 for face in mesh.faces),
            "volume_m3": volume,
        }
        checks = ("open_edges", "nonmanifold_edges", "nonmanifold_vertices", "inconsistent_edges", "degenerate_faces")
        if volume <= 0 or any(report[key] for key in checks):
            raise ValueError(json.dumps(report))
        if stl:
            write_stl(mesh, stl, units_per_metre)
            report["stl_units_per_metre"] = units_per_metre
        return report
    finally:
        mesh.free()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("--stl", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    print("SOLID " + json.dumps(audit(args.source.resolve(), args.stl, 1000)), flush=True)
