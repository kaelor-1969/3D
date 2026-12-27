import argparse
import json
import sys
from pathlib import Path
from time import perf_counter

import bmesh
import bpy


def benchmark(source, destination):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    started = perf_counter()
    bpy.ops.import_scene.gltf(filepath=str(source.resolve()))
    input_faces = output_faces = boundary_before = boundary_after = 0
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        mesh = bmesh.new()
        try:
            mesh.from_mesh(obj.data)
            input_faces += len(mesh.faces)
            bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=1e-7)
            boundary = [edge for edge in mesh.edges if edge.is_boundary]
            boundary_before += len(boundary)
            fill = bmesh.ops.holes_fill(mesh, edges=boundary, sides=0)
            bmesh.ops.triangulate(mesh, faces=fill["faces"])
            boundary_after += sum(edge.is_boundary for edge in mesh.edges)
            output_faces += len(mesh.faces)
            mesh.to_mesh(obj.data)
        finally:
            mesh.free()
    bpy.ops.export_scene.gltf(filepath=str(destination.resolve()), export_format="GLB")
    return {
        "seconds": perf_counter() - started,
        "input_faces": input_faces,
        "output_faces": output_faces,
        "boundary_before": boundary_before,
        "boundary_after": boundary_after,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    if args.input.resolve() == args.output.resolve():
        parser.error("Choose a separate output GLB")
    print("BENCHMARK " + json.dumps(benchmark(args.input, args.output)), flush=True)
