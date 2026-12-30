extends SceneTree

func _initialize() -> void:
	_run.call_deferred()

func _run() -> void:
	var asset := load("res://ReferenceBox.glb") as PackedScene
	if not asset:
		push_error("ReferenceBox.glb did not import.")
		quit(1)
		return
	var model := asset.instantiate()
	root.add_child(model)
	var triangles := 0
	var textured := 0
	var bounds := AABB()
	var first := true
	var uv_ok := true
	for node in model.find_children("*", "MeshInstance3D", true, false):
		var part := node as MeshInstance3D
		var box := part.global_transform * part.get_aabb()
		bounds = box if first else bounds.merge(box)
		first = false
		for surface in part.mesh.get_surface_count():
			var arrays := part.mesh.surface_get_arrays(surface)
			var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
			var indices: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
			triangles += (indices.size() if indices.size() else vertices.size()) / 3
			var material := part.get_active_material(surface) as StandardMaterial3D
			if material and material.albedo_texture:
				textured += 1
				var uv: PackedVector2Array = arrays[Mesh.ARRAY_TEX_UV]
				uv_ok = (uv_ok and uv.size() == vertices.size()
					and material.albedo_texture.get_size() == Vector2(512, 512))
	var ok := (not first and bounds.size.distance_to(Vector3(1.2, 0.8, 0.6)) < 0.0001
		and is_zero_approx(bounds.position.y) and triangles == 12 and textured == 2 and uv_ok)
	print("CUBE_REFERENCE ", JSON.stringify({"godot": Engine.get_version_info().string,
		"dimensions": str(bounds.size), "bottom_y": bounds.position.y, "triangles": triangles,
		"textured_surfaces": textured, "uv_ok": uv_ok, "passed": ok}))
	quit(0 if ok else 1)
