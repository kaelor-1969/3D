from pathlib import Path
import bpy

work = Path.cwd() / 'work'
folder = work / 'bunny' / 'reconstruction'
for source in sorted(folder.glob('bun_zipper*.ply')):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.ply_import(filepath=str(source))
    bpy.ops.export_scene.gltf(
        filepath=str(work / (source.stem + '.glb')),
        export_format='GLB',
        export_animations=False,
    )
