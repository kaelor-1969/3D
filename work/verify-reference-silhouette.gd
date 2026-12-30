extends SceneTree

func _initialize() -> void:
	_run.call_deferred()

func _run() -> void:
	var passed := true
	for fixture in ["step", "bottle", "asymmetric"]:
		var asset := load("res://%s.glb" % fixture) as PackedScene
		if not asset:
			push_error("Could not import " + fixture)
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
					uv_ok = uv_ok and uv.size() == vertices.size()
		var ok := (not first and bounds.size.distance_to(Vector3(1.2, 0.8, 0.6)) < 0.035
			and absf(bounds.position.y) < 0.02 and triangles > 12 and textured == 2 and uv_ok)
		print("CUBE_SILHOUETTE ", JSON.stringify({"fixture": fixture, "dimensions": str(bounds.size),
			"bottom_y": bounds.position.y, "triangles": triangles, "textured_surfaces": textured,
			"uv_ok": uv_ok, "passed": ok}))
		passed = passed and ok
		model.queue_free()
	quit(0 if passed else 1)
