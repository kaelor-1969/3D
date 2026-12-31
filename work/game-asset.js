function closedGameMesh({analysis}){
 return !analysis.boundary.length&&!analysis.conflictEdges.length&&!analysis.degenerateFaces.length&&
   !analysis.duplicateCount&&!analysis.overlappingCount;
}

function gameSurfaceDistance(source,target,radius){
 const index=triangleIndex(target.points,target.triangles);
 const box=new T.Box3(),triangle=new T.Triangle(),closest=new V(),center=new V();
 let maximum=0;
 function sample(point){
   let squared=Infinity;
   box.min.copy(point).addScalar(-radius);box.max.copy(point).addScalar(radius);
   index.query(box,0,face=>{
     triangle.set(...face.corners).closestPointToPoint(point,closest);
     squared=Math.min(squared,closest.distanceToSquared(point));
     return false;
   });
   maximum=Math.max(maximum,Math.sqrt(squared));
 }
 const pointStride=Math.max(1,Math.floor(source.points.length/1800));
 for(let i=0;i<source.points.length;i+=pointStride)sample(source.points[i]);
 const faceStride=Math.max(1,Math.floor(source.triangles.length/1800));
 for(let i=0;i<source.triangles.length;i+=faceStride){
   const [a,b,c]=source.triangles[i].map(id=>source.points[id]);
   sample(center.copy(a).add(b).add(c).multiplyScalar(1/3));
 }
 return maximum;
}

function releaseReferenceModel(model){
 const materials=new Set(),textures=new Set();
 model.root.traverse(mesh=>{
   if(!mesh.isMesh)return;
   mesh.geometry.dispose();
   for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
     materials.add(material);
     if(material.map)textures.add(material.map);
   }
 });
 for(const material of materials)material.dispose();
 for(const texture of textures)texture.dispose();
}

async function prepareReferenceGameAsset(master,build,[nearBudget,farBudget],onProgress){
 const size=master.box.getSize(new V()),diameter=size.length();
 const topology=model=>model.analysis.componentEuler.slice().sort((a,b)=>a-b).join(',');
 const signature=topology(master);
 if(!closedGameMesh(master))throw new Error('پوستهٔ اصلی باید بسته و بدون وجه تکراری یا بدون مساحت باشد.');
 const initial=await inspectMeshIntersections(master.analysis);
 if(initial.internal||initial.betweenParts)throw new Error('پیش‌نمایش اصلی تقاطع سطح دارد.');
 const stages=[{file:'near.glb',budget:nearBudget,limit:.025},{file:'far.glb',budget:farBudget,limit:.045}];
 const available=[40,36,32,28,24,22,20,18,16,14,12,10,8];
 const switchDistance=diameter*7;
 const files={},reports=[];
 const nextFrame=()=>new Promise(resolve=>setTimeout(resolve,0));
 for(const [stage,{file,budget,limit}] of stages.entries()){
   const ceiling=stage===0?budget:Math.min(budget,reports[0].triangles-1);
   const resolution=Math.min(40,Math.ceil(48*Math.sqrt(ceiling/master.analysis.triangleCount))+6);
   for(const level of available.filter(value=>value<=resolution)){
     if(level*Math.min(size.x,size.y,size.z)/Math.max(size.x,size.y,size.z)<2)continue;
     onProgress(stage===0?'در حال بررسی مدل نزدیک…':'در حال بررسی مدل دور…');
     await nextFrame();
     const {model,comparison}=build(level);
     try{
       const {analysis}=model;
       if(analysis.triangleCount>ceiling||!closedGameMesh(model)||topology(model)!==signature)continue;
       const materialMaps=new Set(analysis.meshes.flatMap(({mesh})=>
         (Array.isArray(mesh.material)?mesh.material:[mesh.material]).map(material=>material.map).filter(Boolean)));
       if(materialMaps.size!==comparison.length)continue;
       const radius=diameter*limit;
       const distance=Math.max(gameSurfaceDistance(analysis,master.analysis,radius),gameSurfaceDistance(master.analysis,analysis,radius));
       if(!Number.isFinite(distance)||distance>radius)continue;
       const scan=await inspectMeshIntersections(analysis);
       if(scan.internal||scan.betweenParts)continue;
       const {binary,validation,missingUVs}=await encodeGLB(model);
       if(missingUVs||validation.errors)continue;
       files[file]=new Uint8Array(binary);
       reports.push({file,budget,triangles:analysis.triangleCount,resolution:level,textures:materialMaps.size,sampledDistance:distance/diameter,
         openEdges:0,contacts:0,validation});
       break;
     }finally{releaseReferenceModel(model)}
   }
   if(!files[file])throw new Error(stage===0?'مدل نزدیک در این بودجه با شکل قابل قبول پیدا نشد.':
     'مدل دور در این بودجه با شکل قابل قبول پیدا نشد.');
 }
 const encoder=new TextEncoder();
 const vector=value=>value.toArray().map(n=>Number(n.toFixed(9))).join(', ');
 const center=master.box.getCenter(new V());
 const scene=`[gd_scene load_steps=5 format=3]

[ext_resource type="PackedScene" path="near.glb" id="1"]
[ext_resource type="PackedScene" path="far.glb" id="2"]
[ext_resource type="Script" path="asset.gd" id="3"]

[sub_resource type="BoxShape3D" id="Box"]
size = Vector3(${vector(size)})

[node name="CubeGameAsset" type="Node3D"]
script = ExtResource("3")
switch_distance = ${switchDistance}

[node name="Near" parent="." instance=ExtResource("1")]

[node name="Far" parent="." instance=ExtResource("2")]

[node name="Body" type="StaticBody3D" parent="."]

[node name="BoundsCollider" type="CollisionShape3D" parent="Body"]
position = Vector3(${vector(center)})
shape = SubResource("Box")
`;
 const script=`extends Node3D

@export var switch_distance: float = 10.0

func _ready() -> void:
	for mesh in $Near.find_children("*", "MeshInstance3D", true, false):
		mesh.visibility_range_end = switch_distance
	for mesh in $Far.find_children("*", "MeshInstance3D", true, false):
		mesh.visibility_range_begin = switch_distance
`;
 const readme=`# دارایی ثابت مکعب برای Godot 4

فایل‌های این بسته را در یک پوشهٔ پروژهٔ Godot بگذارید. پس از ورود GLBها، صحنهٔ asset.tscn را باز کنید.
فاصلهٔ تعویض مدل نزدیک و دور در ویژگی Switch Distance ریشهٔ صحنه بر حسب متر قابل تغییر است.
شکل برخوردی جعبه‌ای کل کادر دارایی را می‌پوشاند و برای فضاهای خالی یا فرورفتگی‌ها برخورد دقیق ایجاد نمی‌کند.
report.json تعداد مثلث، بیشترین اختلاف مشاهده‌شده در نمونه‌برداری سطح و نتیجهٔ اعتبارسنجی را دارد.
`;
 files['asset.tscn']=encoder.encode(scene);files['asset.gd']=encoder.encode(script);
 files['README.fa.md']=encoder.encode(readme);
 files['report.json']=encoder.encode(JSON.stringify({sourceTriangles:master.analysis.triangleCount,
   levels:reports,switchDistance,collider:{type:'box',size:size.toArray(),center:center.toArray()}},null,2));
 return {archive:fflate.zipSync(files,{level:3}),reports};
}

function ReferenceGameDelivery({model,build,onAccept,onCancel,disabled=false,onPreparing}){
 const [near,setNear]=React.useState('12000'),[far,setFar]=React.useState('5000');
 const [working,setWorking]=React.useState(false),[status,setStatus]=React.useState('');
 const [delivery,setDelivery]=React.useState(null),[error,setError]=React.useState('');
 async function prepare(){
   if(disabled||working)return;
   const budgets=[Number(near),Number(far)];
   setDelivery(null);setError('');
   if(!budgets.every(value=>Number.isSafeInteger(value)&&value>=12)||budgets[0]<=budgets[1]){
     setError('بودجهٔ نزدیک و دور را به صورت عدد صحیح وارد کنید. بودجهٔ نزدیک باید بزرگ‌تر باشد.');return;
   }
   setWorking(true);onPreparing(true);setStatus('در حال بررسی پوستهٔ اصلی…');
   try{setDelivery(await prepareReferenceGameAsset(model,build,budgets,setStatus))}
   catch(error){setError(error.message||'آماده‌سازی بسته انجام نشد.')}
   finally{setWorking(false);onPreparing(false);setStatus('')}
 }
 function budgetInput(label,value,update){
   return h('label',null,label,h('input',{type:'number',min:12,step:1,dir:'ltr',value,disabled:disabled||working,
     onChange:event=>{update(event.target.value);setDelivery(null);setError('')}}));
 }
 return h(React.Fragment,null,
   onAccept&&h('div',{className:'repair-actions'},
     h('button',{className:'primary',type:'button',disabled:working,onClick:onAccept},'تأیید حجم دورخط'),
     h('button',{type:'button',disabled:working,onClick:onCancel},'لغو حجم دورخط')),
   h('details',{className:'reference-game'},
     h('summary',null,'بستهٔ مدل ثابت برای Godot'),
     h('small',null,'دو مدل با بودجهٔ متفاوت برای فاصلهٔ نزدیک و دور، همراه صحنه و برخورد جعبه‌ای.'),
     budgetInput('بودجهٔ مدل نزدیک',near,setNear),budgetInput('بودجهٔ مدل دور',far,setFar),
     h('button',{type:'button',onClick:prepare,disabled:disabled||working},'بررسی بودجهٔ بازی'),
     status&&h('small',{role:'status'},status),
     error&&h('small',{role:'alert'},error),
     delivery&&h(React.Fragment,null,
       h('ul',{role:'status'},delivery.reports.map((report,i)=>h('li',{key:report.file},
         (i===0?'نزدیک، ':'دور، ')+format(report.triangles)+' مثلث · اختلاف نمونهٔ سطح '+
           format(report.sampledDistance*100)+'٪ از قطر مدل'))),
       h('button',{type:'button',className:'primary',disabled,onClick:()=>
         downloadBlob(new Blob([delivery.archive],{type:'application/zip'}),'Cube-Godot-Asset.zip')},'دانلود بستهٔ Godot'))));
}
