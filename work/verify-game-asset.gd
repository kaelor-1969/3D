extends SceneTree

func _initialize() -> void:
	_run.call_deferred()

func _model_data(node: Node3D) -> Dictionary:
	var triangles := 0
	var textures := 0
	var uv_ok := true
	var meshes := node.find_children("*", "MeshInstance3D", true, false)
	for item in meshes:
		var part := item as MeshInstance3D
		for surface in part.mesh.get_surface_count():
			var arrays := part.mesh.surface_get_arrays(surface)
			var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
			var indices: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
			triangles += (indices.size() if indices.size() else vertices.size()) / 3
			var material := part.get_active_material(surface) as StandardMaterial3D
			if material and material.albedo_texture:
				textures += 1
				var uv: PackedVector2Array = arrays[Mesh.ARRAY_TEX_UV]
				uv_ok = uv_ok and uv.size() == vertices.size()
	return {"triangles": triangles, "textures": textures, "uv_ok": uv_ok, "meshes": meshes}

func _run() -> void:
	var passed := true
	for fixture in ["step", "bottle", "asymmetric"]:
		var folder := "res://%s/" % fixture
		var entry := load(folder + "asset.tscn") as PackedScene
		var packed_report := FileAccess.get_file_as_string(folder + "report.json")
		var report = JSON.parse_string(packed_report)
		if not entry or not report:
			push_error("Could not load game asset " + fixture)
			quit(1)
			return
		var asset := entry.instantiate()
		root.add_child(asset)
		await physics_frame
		await process_frame
		var near := _model_data(asset.get_node("Near"))
		var far := _model_data(asset.get_node("Far"))
		var collider := asset.get_node("Body/BoundsCollider") as CollisionShape3D
		var body := asset.get_node("Body") as StaticBody3D
		var shape := collider.shape as BoxShape3D
		var distance: float = report.switchDistance
		var range_ok := true
		for mesh in near.meshes:
			range_ok = range_ok and is_equal_approx(mesh.visibility_range_end, distance)
		for mesh in far.meshes:
			range_ok = range_ok and is_equal_approx(mesh.visibility_range_begin, distance)
		var p := collider.global_position
		var space := root.world_3d.direct_space_state
		var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(p + Vector3.UP * 2, p - Vector3.UP * 2))
		var outside := p + Vector3.RIGHT * 2
		var miss := space.intersect_ray(PhysicsRayQueryParameters3D.create(outside + Vector3.UP * 2, outside - Vector3.UP * 2))
		var collision_ok: bool = (not hit.is_empty() and hit.collider == body and miss.is_empty()
			and shape.size.distance_to(Vector3(1.2, 0.8, 0.6)) < 0.035)
		var ok: bool = (near.triangles == int(report.levels[0].triangles) and near.triangles <= 12000
			and far.triangles == int(report.levels[1].triangles) and far.triangles <= 5000
			and far.triangles < near.triangles and near.textures == 2 and far.textures == 2
			and near.uv_ok and far.uv_ok and range_ok and collision_ok)
		print("CUBE_GAME ", JSON.stringify({"fixture": fixture, "near": near.triangles, "far": far.triangles,
			"ranges_ok": range_ok, "collision_ok": collision_ok, "passed": ok}))
		passed = passed and ok
		asset.free()
		await physics_frame
	quit(0 if passed else 1)
