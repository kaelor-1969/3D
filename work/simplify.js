const simplifyErrorLimit=.01;

function simplifyAttributes(mesh,fixedPoints){
 const {geometry}=mesh;
 const position=geometry.getAttribute('position');
 const uv=Object.entries(geometry.attributes).filter(([name])=>/^uv\d*$/.test(name));
 const attributes=[['normal',geometry.getAttribute('normal')],...uv,
   ['color',geometry.getAttribute('color')]].filter(([,attribute])=>attribute);
 const weights=attributes.flatMap(([name,attribute])=>
   Array(attribute.itemSize).fill(name==='normal'?.35:1));
 const positions=new Float32Array(position.count*3);
 const values=new Float32Array(position.count*weights.length);
 const locked=new Uint8Array(position.count);
 const byPosition=new Map();
 for(let i=0;i<position.count;i++){
   const p=[position.getX(i),position.getY(i),position.getZ(i)];
   positions.set(p,i*3);
   if(fixedPoints.size&&fixedPoints.has(new V(...p).applyMatrix4(mesh.matrixWorld).toArray().join(',')))
     locked[i]=1;
   let offset=i*weights.length;
   for(const [,attribute] of attributes)
     for(let j=0;j<attribute.itemSize;j++)values[offset++]=attribute.getComponent(i,j);
   if(!uv.length)continue;
   const key=p.join(',');
   const chart=uv.flatMap(([,attribute])=>[attribute.getX(i),attribute.getY(i)]).join(',');
   const others=byPosition.get(key);
   if(!others)byPosition.set(key,{chart,ids:[i],seam:false});
   else{
     if(others.chart!==chart&&!others.seam){
       for(const vertex of others.ids)locked[vertex]=1;
       others.seam=true;
     }
     if(others.seam)locked[i]=1;
     others.ids.push(i);
   }
 }
 return {positions,values,weights,locked};
}

function indexBoundary(indices){
 const counts=new Map();
 for(let i=0;i<indices.length;i+=3){
   const a=indices[i],b=indices[i+1],c=indices[i+2];
   for(const key of [edgeKey(a,b),edgeKey(b,c),edgeKey(c,a)])counts.set(key,(counts.get(key)??0)+1);
 }
 return new Set([...counts].filter(([,count])=>count===1).map(([key])=>key));
}

function simplifyPart(part,budget){
 const {indices,boundary,attributes}=part;
 if(part.fixed||budget*3>=indices.length)return indices;
 const {positions,values,weights}=attributes;
 const [result]=MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,values,
   weights.length,weights,part.locked,budget*3,simplifyErrorLimit,['LockBorder']);
 if(!result.length)return indices;
 // Check the actual index boundary, including split UV charts and material sections.
 const remaining=indexBoundary(result);
 return remaining.size===boundary.size&&[...boundary].every(edge=>remaining.has(edge))?result:indices;
}

function compactSimplifiedGeometry(geometry,parts){
 const used=new Map(), indices=[];
 const result=new T.BufferGeometry();
 result.name=geometry.name;
 result.userData=geometry.userData;
 for(const {simplified,materialIndex} of parts){
   const start=indices.length;
   for(const vertex of simplified){
     if(!used.has(vertex))used.set(vertex,used.size);
     indices.push(used.get(vertex));
   }
   result.addGroup(start,indices.length-start,materialIndex);
 }
 result.setIndex(indices);
 const compactAttribute=attribute=>{
   const interleaved=attribute.isInterleavedBufferAttribute;
   const array=interleaved?attribute.data.array:attribute.array;
   const stride=interleaved?attribute.data.stride:attribute.itemSize;
   const offset=interleaved?attribute.offset:0;
   const compact=new array.constructor(used.size*attribute.itemSize);
   for(const [from,to] of used){
     const start=from*stride+offset;
     compact.set(array.subarray(start,start+attribute.itemSize),to*attribute.itemSize);
   }
   const replacement=new T.BufferAttribute(compact,attribute.itemSize,attribute.normalized);
   replacement.name=attribute.name;
   return replacement;
 };
 for(const [name,attribute] of Object.entries(geometry.attributes))result.setAttribute(name,compactAttribute(attribute));
 for(const [name,targets] of Object.entries(geometry.morphAttributes))
   result.morphAttributes[name]=targets.map(compactAttribute);
 result.morphTargetsRelative=geometry.morphTargetsRelative;
 return result;
}

function hasUniformDeformation(mesh,indices){
 const {geometry}=mesh;
 const attributes=[];
 if(mesh.isSkinnedMesh){
   const joints=geometry.getAttribute('skinIndex'),weights=geometry.getAttribute('skinWeight');
   if(!joints||!weights)return false;
   attributes.push(joints,weights);
 }
 for(const [name,targets] of Object.entries(geometry.morphAttributes)){
   if(!targets.length)continue;
   if(name!=='position'||!geometry.morphTargetsRelative)return false;
   attributes.push(...targets);
 }
 if(!attributes.length)return true;
 const first=indices[0];
 const fields=attributes.map(attribute=>({attribute,values:Array.from({length:attribute.itemSize},
   (_,channel)=>attribute.getComponent(first,channel))}));
 for(const vertex of new Set(indices)){
   for(const {attribute,values} of fields){
     for(let channel=0;channel<values.length;channel++){
       if(attribute.getComponent(vertex,channel)!==values[channel])return false;
     }
   }
 }
 return true;
}

function simplificationParts(mesh,fixedPoints,allowVarying=false){
 const {geometry}=mesh,index=geometry.index;
 const count=index?.count??geometry.getAttribute('position').count;
 const groups=Array.isArray(mesh.material)?[...geometry.groups].sort((a,b)=>a.start-b.start):
   [{start:0,count,materialIndex:0}];
 let end=0;
 for(const group of groups){
   if(group.start!==end||group.count%3||!group.count)return null;
   end+=group.count;
 }
 if(end!==count)return null;
 let attributes;
 return groups.map(({start,count,materialIndex})=>{
   const indices=Uint32Array.from({length:count},(_,i)=>index?index.getX(start+i):start+i);
   // Uniform weights share an affine skin transform. A uniform relative position target is a translation.
   const varying=hasDeformation(mesh)&&!hasUniformDeformation(mesh,indices);
   if(varying&&!allowVarying)return {indices,materialIndex,fixed:true};
   attributes??=simplifyAttributes(mesh,fixedPoints);
   const boundary=indexBoundary(indices),locked=attributes.locked.slice();
   // Lock the indexed borders explicitly; geometric welding can join UV and material seams.
   for(const edge of boundary)for(const vertex of edge.split(','))locked[Number(vertex)]=1;
   const extrema=new Array(6).fill(indices[0]);
   for(const vertex of indices){
     for(let axis=0;axis<3;axis++){
       const value=attributes.positions[vertex*3+axis];
       if(value<attributes.positions[extrema[axis]*3+axis])extrema[axis]=vertex;
       if(value>attributes.positions[extrema[axis+3]*3+axis])extrema[axis+3]=vertex;
     }
   }
   for(const vertex of extrema)locked[vertex]=1;
   return {indices,boundary,materialIndex,attributes,locked,varying};
 });
}

function geometricEdgeKeys(edges,points){
 return new Set(edges.map(({a,b})=>[points[a],points[b]]
   .map(point=>point.toArray().join(',')).sort().join('|')));
}

function matchingGeometricEdges(before,after,name){
 const original=geometricEdgeKeys(before[name],before.points);
 const actual=geometricEdgeKeys(after[name],after.points);
 return original.size===actual.size&&[...original].every(key=>actual.has(key));
}

function simplifyGLBPlan(model,budget,attempt=0,protectedPoints=[]){
 const analysis=model.analysis;
 if(model.hinge)return {error:'کاهش مثلث برای مدل در حالت لولای فعال در دسترس نیست.'};
 if(analysis.duplicateCount||analysis.overlappingCount||analysis.degenerateFaces.length)
   return {error:'پیش از کاهش مثلث، وجه‌های تکراری، هم‌پوشان یا بدون مساحت را بررسی کنید.'};
 const fixedPoints=new Set(protectedPoints);
 for(const {a,b} of analysis.conflictEdges)
   for(const id of [a,b])fixedPoints.add(analysis.points[id].toArray().join(','));
 const meshParts=new Map(analysis.meshes.map(({mesh})=>[mesh,simplificationParts(mesh,fixedPoints,Boolean(model.animations?.length))]));
 if([...meshParts.values()].some(parts=>!parts))return {error:'گروه‌بندی متریال یا داده‌های تغییر شکل این مدل پشتیبانی نمی‌شود.'};
 const parts=[...meshParts.values()].flat();
 let minimum=0;
 for(const part of parts){
   part.minimum=simplifyPart(part,1);
   minimum+=part.minimum.length/3;
 }
 if(minimum===analysis.triangleCount)
   return {error:'با حفظ مرزها و محدودیت خطای شکل، کاهش بیشتری برای این مدل پیدا نشد.'};
 let extra=Math.max(0,budget-minimum),capacity=analysis.triangleCount-minimum;
 for(const part of parts){
   const floor=part.minimum.length/3, spread=part.indices.length/3-floor;
   const share=capacity?Math.round(extra*spread/capacity):0;
   part.simplified=share?simplifyPart(part,floor+share):part.minimum;
   extra-=share;
   capacity-=spread;
 }
 const changes=new Map();
 for(const [mesh,groups] of meshParts){
   if(groups.some(part=>part.simplified.length<part.indices.length))
     changes.set(mesh,compactSimplifiedGeometry(mesh.geometry,groups));
 }
 if(!changes.size)return {error:'کاهش معتبری برای بودجهٔ انتخاب‌شده پیدا نشد. بودجهٔ کمتری امتحان کنید.'};

 const root=analysis.meshes.some(owner=>owner.deformed)?meshSnapshotModel(captureMeshRepair(model)).root:model.root.clone(true);
 const clones=[];
 root.traverse(mesh=>{if(mesh.isMesh)clones.push(mesh)});
 analysis.meshes.forEach(({mesh},i)=>{
   if(changes.has(mesh))clones[i].geometry=changes.get(mesh);
 });
 const updated=analyzeGLB(root);
 const eulerSignature=report=>report.componentEuler.slice().sort((a,b)=>a-b).join(',');
 if(!matchingGeometricEdges(analysis,updated,'boundary')||updated.loops!==analysis.loops||
    eulerSignature(analysis)!==eulerSignature(updated)||updated.duplicateCount||
    updated.overlappingCount||!matchingGeometricEdges(analysis,updated,'conflictEdges')||updated.degenerateFaces.length){
   for(const geometry of changes.values())geometry.dispose();
   return {error:'نتیجه اتصال‌های مش را تغییر می‌داد. بودجهٔ بیشتری امتحان کنید.'};
 }
 const varying=analysis.meshes.flatMap(({mesh},i)=>
   changes.has(mesh)&&meshParts.get(mesh).some(part=>part.varying)?[i]:[]);
 let poseCheck=null;
 if(varying.length){
   const before=meshSnapshotModel(captureMeshRepair(model)).root;
   poseCheck=verifySimplifiedPoses(before,root,model.animations,varying);
   if(!poseCheck.ok){
     for(const geometry of changes.values())geometry.dispose();
     const conservative=Math.ceil((analysis.triangleCount+Math.max(budget,updated.triangleCount))/2);
     if(attempt<3&&conservative<analysis.triangleCount)return simplifyGLBPlan(model,conservative,attempt+1,protectedPoints);
     return {error:'کاهش مثلث در حالت‌های آزموده‌شدهٔ انیمیشن از حد مجاز تغییر سطح عبور کرد.'};
   }
 }
 const scene=new T.Scene();
 scene.add(root,...model.scene.children.filter(child=>child.isLight).map(light=>light.clone()));
 return {changes,budget,poseCheck,preview:{...model,root,scene,analysis:updated,hingeMesh:null}};
}

async function previewProtectedSimplification(model,budget){
 const protectedPoints=new Set(),originalPairs=new Set();
 function trackedFaces({points,triangles}){
   const keys=points.map(point=>point.toArray().join(','));
   const cache=new Map();
   const faceKey=id=>{
     if(!cache.has(id))cache.set(id,triangles[id].map(vertex=>keys[vertex]).sort().join('|'));
     return cache.get(id);
   };
   return {
     pair:(a,b)=>[faceKey(a),faceKey(b)].sort().join(' / '),
     protect:id=>triangles[id].forEach(vertex=>protectedPoints.add(keys[vertex]))
   };
 }
 const source=trackedFaces(model.analysis);
 await inspectMeshIntersections(model.analysis,undefined,Infinity,(a,b)=>{
   originalPairs.add(source.pair(a,b));
   source.protect(a);
   source.protect(b);
 });
 for(let pass=0;pass<3;pass++){
   const plan=simplifyGLBPlan(model,budget,0,protectedPoints);
   if(plan.error)return plan;
   const target=trackedFaces(plan.preview.analysis);
   let introduced=0;
   const previous=protectedPoints.size;
   await inspectMeshIntersections(plan.preview.analysis,undefined,Infinity,(a,b)=>{
     if(originalPairs.has(target.pair(a,b)))return;
     introduced++;
     target.protect(a);
     target.protect(b);
   });
   if(!introduced)return plan;
   for(const geometry of plan.changes.values())geometry.dispose();
   if(protectedPoints.size===previous)break;
 }
 return {error:'با این بودجه کاهشِ بدون تداخل تازه پیدا نشد.'};
}

function verifySimplifiedPoses(before,after,animations,meshIds){
 const select=root=>{
   const meshes=[];
   root.traverse(mesh=>{if(mesh.isMesh)meshes.push(mesh)});
   return meshIds.map(id=>meshes[id]);
 };
 const original=select(before),edited=select(after);
 const mixers=[before,after].map(root=>new T.AnimationMixer(root));
 const surface=mesh=>{
   const {geometry}=mesh,index=geometry.index,count=index?.count??geometry.attributes.position.count;
   const points=Array.from({length:geometry.attributes.position.count},(_,i)=>
     mesh.getVertexPosition(i,new V()).applyMatrix4(mesh.matrixWorld));
   const triangles=Array.from({length:count/3},(_,i)=>[0,1,2].map(j=>index?index.getX(3*i+j):3*i+j));
   return {points,triangles,index:triangleIndex(points,triangles)};
 };
 const scratch=new V(),query=new T.Box3(),triangle=new T.Triangle();
 const distance=(source,target,limit)=>{
   const extentSquared=limit**2;
   let maximum=0;
   const used=new Set(source.triangles.flat());
   function measure(point){
     let nearest=Infinity;
     query.min.copy(point).addScalar(-limit);
     query.max.copy(point).addScalar(limit);
     target.index.query(query,0,({corners})=>{
       triangle.set(...corners);
       triangle.closestPointToPoint(point,scratch);
       nearest=Math.min(nearest,scratch.distanceToSquared(point));
       return nearest===0;
     });
     maximum=Math.max(maximum,nearest);
     return nearest<=extentSquared;
   }
   for(const id of used)if(!measure(source.points[id]))return Infinity;
   for(const face of source.triangles){
     const [a,b,c]=face.map(id=>source.points[id]);
     if(!measure(a.clone().add(b).add(c).divideScalar(3)))return Infinity;
   }
   return Math.sqrt(maximum);
 };
 let maximum=0,poses=0;
 for(const clip of [null,...animations]){
   if(clip)mixers.forEach(mixer=>mixer.clipAction(clip).play());
   for(const fraction of clip?[.15,.5,.85]:[0]){
     if(clip)mixers.forEach(mixer=>mixer.setTime(clip.duration*fraction));
     before.updateMatrixWorld(true);after.updateMatrixWorld(true);
     poses++;
     for(const [i,mesh] of original.entries()){
       const source=surface(mesh),target=surface(edited[i]);
       const extent=source.index.limits.getSize(new V()).length();
       const limit=extent*simplifyErrorLimit;
       const error=Math.max(distance(source,target,limit),distance(target,source,limit));
       if(!Number.isFinite(error))return {ok:false,poses};
       maximum=Math.max(maximum,extent?error/extent:0);
     }
   }
   if(clip)mixers.forEach(mixer=>mixer.stopAllAction());
 }
 return {ok:true,poses,maximum};
}

function applySimplification(model,plan){
 const replaced=new Set();
 for(const [mesh,geometry] of plan.changes){
   replaced.add(mesh.geometry);
   mesh.geometry=geometry;
 }
 for(const {mesh} of model.analysis.meshes)replaced.delete(mesh.geometry);
 for(const geometry of replaced)geometry.dispose();
 const analysis=analyzeGLB(model.root);
 return {...model,analysis,hingeMesh:model.animations?.length?null:hingeSource(analysis)};
}
