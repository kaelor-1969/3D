// Commands take the current imported model and explicit operation parameters.
// Results describe a read-only inspection, a preview, a delivery, or an error.
function meshCommandError(error){return {kind:'error',error}}

const meshCommandUnavailable='این فرمان در وضعیت فعلی مدل قابل اجرا نیست.';

function runMeshCommand(command,{model,scan,zone,selectedHole,onProgress,internalModel}){
 if(command.action==='import')return {kind:'fileSelection'};
 if(command.action==='export'){
   const source=model??internalModel;
   if(!source)return meshCommandError('ابتدا یک مدل وارد کنید.');
   return downloadGLB(source).then(delivery=>({kind:'download',...delivery}));
 }
 if(!model)return meshCommandError('ابتدا یک مدل وارد کنید.');
 const {analysis}=model;
 if(command.action==='inspectAnimation'){
   const bones=new Set(),morphs=new Set();
   for(const {mesh} of analysis.meshes){
     for(const bone of mesh.skeleton?.bones??[])bones.add(bone);
     for(const name of Object.keys(mesh.morphTargetDictionary??{}))morphs.add(name);
   }
   return {kind:'animationReport',boneCount:bones.size,morphs:[...morphs],
     clips:(model.animations??[]).map(({name,duration,tracks})=>({name,duration,trackCount:tracks.length}))};
 }
 if(command.action==='scan'){
   if(model.hinge)return meshCommandError(meshCommandUnavailable);
   return inspectMeshIntersections(analysis,onProgress).then(report=>({kind:'report',report}));
 }
 if(command.action==='simplify'){
   if(model.hinge)return meshCommandError(meshCommandUnavailable);
   const {ratio,preserveContacts}=command;
   const budget=command.budget??(ratio>0&&ratio<1?Math.max(1,Math.floor(analysis.triangleCount*ratio)):undefined);
   if(budget===undefined)return meshCommandError('چند درصد از مثلث‌ها کم شود یا تعداد نهایی چند باشد؟');
   if(!Number.isSafeInteger(budget)||budget<1||budget>=analysis.triangleCount)
     return meshCommandError('تعداد هدف باید دست‌کم یک و کمتر از تعداد فعلی مثلث‌ها باشد.');
   if(preserveContacts&&analysis.meshes.some(owner=>owner.deformed))
     return meshCommandError('جلوگیری از تداخل تازه برای مش اسکلت‌دار یا دارای تغییر شکل رأسی در دسترس نیست.');
   return prepareMeshSimplification(model,budget,preserveContacts);
 }
 if(command.action==='repair')return prepareMeshRepairCommand(command,model,scan,zone,selectedHole);
 return meshCommandError('فرمان شناخته نشد.');
}

async function prepareMeshSimplification(model,budget,preserveContacts){
 await MeshoptSimplifier.ready;
 if(!MeshoptSimplifier.supported)return meshCommandError('پیش‌نمایش کاهش مثلث در این مرورگر در دسترس نیست.');
 const plan=preserveContacts?await previewProtectedSimplification(model,budget):simplifyGLBPlan(model,budget);
 return plan.error?meshCommandError(plan.error):{kind:'simplification',plan};
}

function prepareMeshRepairCommand(command,model,scan,zone,selectedHole){
 const {analysis}=model;
 const cleanable=analysis.removableDegenerate||analysis.windingFaces.length;
 switch(command.method){
   case 'automatic':
     return analysis.autoPatch||analysis.duplicateCount||cleanable?
       previewAutomaticMeshRepair(model):meshCommandError('اصلاح خودکار قابل اجرا پیدا نشد.');
   case 'duplicates':
     return analysis.duplicateCount?previewMeshCleanup(model,removeDuplicateTriangles):
       meshCommandError('مثلث تکراری پیدا نشد.');
   case 'cleanup':
     return cleanable?previewMeshCleanup(model,cleanMeshGeometry):meshCommandError(meshCommandUnavailable);
   case 'basic-hole':
     return analysis.patch&&!analysis.duplicateCount?previewMeshCleanup(model,repairGLB):meshCommandError(meshCommandUnavailable);
   case 'recommended':
     return !model.hinge&&command.selected.size?
       previewMeshRepairInWorker(model,command):
       meshCommandError(meshCommandUnavailable);
   case 'overlap':
     if(zone?.count!==1||!redundantOverlapPlan(analysis,zone.pair))return meshCommandError(meshCommandUnavailable);
     return previewMeshCleanup(model,candidate=>redundantOverlapPlan(candidate.analysis,zone.pair)(candidate));
   case 'hole':{
     const index=command.index??selectedHole;
     const candidate=[...analysis.manualPatches,...analysis.quadPatches,...analysis.rigPatches][index];
     if(!candidate||analysis.duplicateCount)return meshCommandError('کدام سوراخ ترمیم شود؟ یک سوراخ قابل ترمیم را از فهرست انتخاب کنید.');
     const proposal=candidate.rigChart?validateRigHole(model,candidate,command.refine):
       candidate.large?largeHolePlan(analysis,candidate.loop):candidate;
     return {kind:'hole',index,proposal};
   }
   case 'region':{
     const {faces,preserveCurve}=command;
     if(model.hinge||faces.length<2)return meshCommandError(meshCommandUnavailable);
     return {kind:'region',selection:faces,plan:regionRepairPlan(model,faces,preserveCurve)};
   }
   case 'side':{
     const proposal=zone&&intersectionRegionPlan(model,zone.pair,command.side,zone);
     return proposal?{kind:'region',...proposal}:
       meshCommandError('برای این سمت وصله‌ای با مرز معتبر و تغییر شکل محدود پیدا نشد.');
   }
   case 'exterior':
     if(!scan)return meshCommandError('ابتدا بررسی تداخل سطوح را اجرا کنید.');
     if(!canRebuildExterior(model,scan))return meshCommandError(meshCommandUnavailable);
     return meshSolidCandidate(previewExteriorRepair(model,scan,command.backend));
   case 'local':
   case 'union':
     if(!zone)return meshCommandError('کدام ناحیه ترمیم شود؟ پس از بررسی تداخل، یک ناحیه را انتخاب کنید.');
     return meshSolidCandidate(command.method==='local'?previewLocalIntersectionRepair(model,zone):
       previewSolidRepair(model,zone.pair,scan),model);
   case 'open-shell':
     if(!scan)return meshCommandError('ابتدا بررسی تداخل سطوح را اجرا کنید.');
     return canSolidifyOpenMesh(model)?meshSolidCandidate(previewOpenShell(model)):meshCommandError(meshCommandUnavailable);
   default:
     return meshCommandError('کدام بخش مدل باید ترمیم شود؟ یک سوراخ یا ناحیهٔ تداخل را مشخص کنید.');
 }
}

async function meshSolidCandidate(candidate,source){
 const plan=await candidate;
 if(plan.error)return meshCommandError(plan.error);
 if(source){
   const diameter=source.box.getSize(new V()).length();
   const coverage=await exteriorCoverage(source.analysis,plan.preview.analysis,diameter);
   if(!coverage.valid){
     if(plan.dispose)plan.dispose();else plan.geometry?.dispose();
     return meshCommandError('این پیش‌نمایش کنار گذاشته شد چون سطح در یک نما شکاف یا عقب‌رفتگی تازه پیدا کرد.');
   }
   return {kind:'repair',plan:{...plan,coverage}};
 }
 return {kind:'repair',plan};
}

async function repairInWorker(model,command){
 if(typeof Worker!=='function'||model.hinge||model.animations?.length||model.analysis.meshes.some(({deformed})=>deformed))return null;
 const source=['cube-engine','cube-logic'].map(id=>document.getElementById(id).textContent);
 const bootstrap=`
 const format=String;
 self.onmessage=({data})=>{
   try{
     const root=new T.ObjectLoader().parse(data.root);
     const input=createImportedModel('',root,[],null,false);
     const result=data.command?executeModelRepairPlan(input,data.command.tasks,data.command.selected):autoRepairGLB(input);
     self.postMessage({root:result.root.toJSON(),batchReport:result.batchReport});
   }catch(error){self.postMessage({error:String(error)});}
 };`;
 const url=URL.createObjectURL(new Blob([...source,'\n',bootstrap],{type:'text/javascript'}));
 let worker;
 try{
   const snapshot=meshSnapshotModel(captureMeshRepair(model)), materials=new Map(),workerMaterials=new Map();
   function prepareMaterial(material){
     if(workerMaterials.has(material))return workerMaterials.get(material);
     const copy=material.clone();copy.uuid=material.uuid;
     for(const [key,texture] of Object.entries(material))if(texture?.isTexture){
       const placeholder=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
       placeholder.channel=texture.channel;copy[key]=placeholder;
     }
     materials.set(material.uuid,material);workerMaterials.set(material,copy);
     return copy;
   }
   snapshot.root.traverse(mesh=>{
     if(mesh.isMesh)mesh.material=Array.isArray(mesh.material)?mesh.material.map(prepareMaterial):prepareMaterial(mesh.material);
   });
   worker=new Worker(url);
   const output=await new Promise((resolve,reject)=>{
     worker.onmessage=({data})=>data.root?resolve(data):reject(new Error(data.error));
     worker.onerror=reject;
     worker.onmessageerror=reject;
     worker.postMessage({root:snapshot.root.toJSON(),command});
   });
   const root=new T.ObjectLoader().parse(output.root);
   const original=material=>materials.get(material.uuid)??material;
   root.traverse(mesh=>{
     if(mesh.isMesh)mesh.material=Array.isArray(mesh.material)?mesh.material.map(original):original(mesh.material);
   });
   return {...model,...createImportedModel(model.name,root,[],model.validation,false),batchReport:output.batchReport};
 }catch{return null}
 finally{worker?.terminate();URL.revokeObjectURL(url)}
}

async function previewAutomaticMeshRepair(model){
 return previewMeshRepairInWorker(model);
}

async function previewMeshRepairInWorker(model,command){
 const preview=await repairInWorker(model,command);
 if(!preview)return previewMeshCleanup(model,command?candidate=>executeModelRepairPlan(candidate,command.tasks,command.selected):autoRepairGLB);
 const originals=new Set(model.analysis.meshes.flatMap(({mesh})=>[mesh.material].flat()));
 return {kind:'repair',plan:{preview,dispose:()=>{
   const materials=new Set();
   for(const {mesh} of preview.analysis.meshes){
     mesh.geometry.dispose();
     for(const material of [mesh.material].flat())materials.add(material);
   }
   for(const material of materials)if(!originals.has(material))material.dispose();
 }}};
}

function previewMeshCleanup(model,repair){
 const {root}=meshSnapshotModel(captureMeshRepair(model));
 const originals=new Map();
 const materials=new Set();
 root.traverse(mesh=>{
   if(!mesh.isMesh)return;
   for(const material of [mesh.material].flat())materials.add(material);
   if(!originals.has(mesh.geometry))originals.set(mesh.geometry,mesh.geometry.clone());
   mesh.geometry=originals.get(mesh.geometry);
 });
 const dispose=()=>{
   const geometries=new Set();
   root.traverse(mesh=>{
     if(!mesh.isMesh)return;
     geometries.add(mesh.geometry);
     for(const material of [mesh.material].flat())if(!materials.has(material))material.dispose();
   });
   for(const geometry of geometries)geometry.dispose();
 };
 try{
   const input={...model,...createImportedModel(model.name,root,model.animations,model.validation,Boolean(model.hinge))};
   const preview=repair(input);
   if(preview.analysis===input.analysis){dispose();return meshCommandError('اصلاح قابل اعمال پیدا نشد.');}
   return {kind:'repair',plan:{preview,dispose}};
 }catch(error){
   dispose();
   throw error;
 }
}
