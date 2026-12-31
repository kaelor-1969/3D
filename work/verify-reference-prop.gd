extends SceneTree

const EXPECTED_SIZE := Vector3(0.041569219, 0.0215, 0.036)
const METERS_TO_MM := 1000.0
const PROBES := [
	Vector2.ZERO, Vector2(6, 0), Vector2(-6, 0), Vector2(0, 6),
	Vector2(0, -6), Vector2(12, 0), Vector2(-12, 0)
]

func _initialize() -> void:
	_run.call_deferred()

func _audit(node: Node3D, prism: bool) -> Dictionary:
	var triangles := 0
	var textures := 0
	var uv_ok := true
	var bounds: AABB
	var first_vertex := true
	var open_bore := [true, true, true, true, true, true, true]
	var rings := {}
	var bore_min := INF
	var bore_max := 0.0
	for item in node.find_children("*", "MeshInstance3D", true, false):
		var part := item as MeshInstance3D
		for surface in part.mesh.get_surface_count():
			var arrays := part.mesh.surface_get_arrays(surface)
			var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
			var indices: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
			var uv: PackedVector2Array = arrays[Mesh.ARRAY_TEX_UV]
			var material := part.get_active_material(surface) as StandardMaterial3D
			if material and material.albedo_texture:
				textures += 1
				uv_ok = uv_ok and material.albedo_texture.get_size() == Vector2(448, 448)
			uv_ok = uv_ok and vertices.size() == uv.size()
			for value in uv:
				uv_ok = uv_ok and value.is_finite() and Rect2(0, 0, 1.000001, 1.000001).has_point(value)
			for i in vertices.size():
				vertices[i] = part.global_transform * vertices[i]
				bounds = AABB(vertices[i], Vector3.ZERO) if first_vertex else bounds.expand(vertices[i])
				first_vertex = false
				if prism:
					var vertex := vertices[i]
					var radial := Vector2(vertex.x, vertex.z)
					if radial.length() < 0.012:
						bore_min = minf(bore_min, radial.length())
						bore_max = maxf(bore_max, radial.length())
					else:
						var y := roundi(vertex.y * 100000.0)
						if not rings.has(y):
							rings[y] = []
						var corners: Array = rings[y]
						# The importer may quantize coincident vertices per surface.
						if not corners.any(func(corner: Vector2) -> bool: return corner.distance_to(radial) < 0.000005):
							corners.append(radial)
			var corners := indices.size() if indices.size() else vertices.size()
			triangles += int(corners / 3.0)
			for i in range(0, corners, 3):
				# Millimeter coordinates keep the tiny triangles above the ray test's epsilon.
				var a := vertices[indices[i] if indices.size() else i] * METERS_TO_MM
				var b := vertices[indices[i + 1] if indices.size() else i + 1] * METERS_TO_MM
				var c := vertices[indices[i + 2] if indices.size() else i + 2] * METERS_TO_MM
				for j in PROBES.size():
					var p: Vector2 = PROBES[j]
					if open_bore[j] and Geometry3D.segment_intersects_triangle(
						Vector3(p.x, 80, p.y), Vector3(p.x, -40, p.y), a, b, c
					) != null:
						open_bore[j] = false
	var ring_sizes := []
	for ring in rings.values():
		ring_sizes.append(ring.size())
	return {"triangles": triangles, "textures": textures, "uv_ok": uv_ok,
		"bbox_m": [bounds.size.x, bounds.size.y, bounds.size.z], "floor_m": bounds.position.y,
		"dimensions_ok": (bounds.size - EXPECTED_SIZE).abs().length() < 0.002 and absf(bounds.position.y) < 0.001,
		"bore": open_bore, "outer_ring_sizes": ring_sizes, "bore_radius_spread_m": bore_max - bore_min if prism else null}

func _run() -> void:
	var report = JSON.parse_string(FileAccess.get_file_as_string("res://report.json"))
	var scene := load("res://asset.tscn") as PackedScene
	var master_scene := load("res://master.glb") as PackedScene
	if not report or not scene or not master_scene:
		push_error("M24 test project files could not be loaded.")
		quit(1)
		return
	var asset := scene.instantiate()
	var master := master_scene.instantiate()
	root.add_child(asset)
	root.add_child(master)
	await physics_frame
	await process_frame
	var models := [master, asset.get_node("Near"), asset.get_node("Far")]
	var expected := [report.sourceTriangles, report.levels[0].triangles, report.levels[1].triangles]
	var audits := {}
	var passed := true
	var prism := OS.get_cmdline_user_args().has("--prism")
	for i in models.size():
		var result := _audit(models[i], prism)
		audits[["master", "near", "far"][i]] = result
		passed = passed and result.triangles == int(expected[i]) and result.textures == 3
		passed = passed and result.uv_ok and result.dimensions_ok
		passed = passed and result.bore == [true, true, true, true, true, false, false]
		if prism:
			passed = passed and result.outer_ring_sizes == [6, 6, 6, 6]
			passed = passed and absf(result.bore_radius_spread_m) < 0.000003 and result.triangles < 500
	var ranges_ok := true
	var switch_distance: float = report.switchDistance
	for near in models[1].find_children("*", "MeshInstance3D", true, false):
		ranges_ok = ranges_ok and is_equal_approx(near.visibility_range_end, switch_distance)
	for far in models[2].find_children("*", "MeshInstance3D", true, false):
		ranges_ok = ranges_ok and is_equal_approx(far.visibility_range_begin, switch_distance)
	var body := asset.get_node("Body") as StaticBody3D
	var collider := asset.get_node("Body/BoundsCollider") as CollisionShape3D
	var shape := collider.shape as BoxShape3D
	var space := root.world_3d.direct_space_state
	var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(Vector3.UP, Vector3.DOWN))
	var offset := Vector3.RIGHT * 0.1
	var miss := space.intersect_ray(PhysicsRayQueryParameters3D.create(offset + Vector3.UP, offset + Vector3.DOWN))
	var collision_ok: bool = (
		not hit.is_empty() and hit.collider == body and miss.is_empty()
		and shape.size.distance_to(EXPECTED_SIZE) < 0.002
	)
	passed = passed and ranges_ok and collision_ok
	print("CUBE_M24 ", JSON.stringify({"models": audits, "ranges_ok": ranges_ok,
		"collision_ok": collision_ok, "switch_distance_m": switch_distance, "passed": passed}))
	quit(0 if passed else 1)
