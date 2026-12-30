extends SceneTree

func _initialize() -> void:
	_run.call_deferred()

func _run() -> void:
	var scene := load("res://GuidedHumanoid.glb") as PackedScene
	if not scene:
		push_error("GuidedHumanoid.glb did not import.")
		quit(1)
		return
	var model := scene.instantiate()
	root.add_child(model)
	var skeleton := model.find_children("*", "Skeleton3D", true, false).front() as Skeleton3D
	var player := model.find_children("*", "AnimationPlayer", true, false).front() as AnimationPlayer
	var mesh := model.find_children("*", "MeshInstance3D", true, false).front() as MeshInstance3D
	var elbow := skeleton.find_bone("Forearm_L")
	var knee := skeleton.find_bone("Shin_R")
	var hand := skeleton.find_bone("Hand_L")
	var foot := skeleton.find_bone("Foot_R")
	if elbow < 0 or knee < 0 or hand < 0 or foot < 0 or not player.has_animation("Rig_Check"):
		push_error("Missing guided rig bones or clip.")
		quit(1)
		return
	player.play("Rig_Check")
	player.seek(0.0, true)
	var hand_start := skeleton.get_bone_global_pose(hand).origin
	var foot_start := skeleton.get_bone_global_pose(foot).origin
	await create_timer(0.4).timeout
	var hand_motion := hand_start.distance_to(skeleton.get_bone_global_pose(hand).origin)
	var foot_motion := foot_start.distance_to(skeleton.get_bone_global_pose(foot).origin)
	var ok := (skeleton.get_bone_count() == 15 and mesh.skin != null and mesh.skin.get_bind_count() == 15
		and skeleton.get_bone_parent(hand) == elbow and skeleton.get_bone_parent(foot) == knee
		and player.is_playing() and player.current_animation_position > 0.2 and hand_motion > 0.06 and foot_motion > 0.035)
	print("CUBE_GUIDED_RIG ", JSON.stringify({"bones": skeleton.get_bone_count(), "bindings": mesh.skin.get_bind_count(),
		"hand_motion": hand_motion, "foot_motion": foot_motion, "playing": player.is_playing(), "passed": ok}))
	quit(0 if ok else 1)
