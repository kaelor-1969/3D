const projectSignature='CUBEPROJ';

function meshSnapshotModel({model,meshes}){
 const sourceToClone=new Map();
 const detachedChildren=new Map();
 for(const [mesh,{parent}] of meshes){
   if(parent&&mesh.parent!==parent){
     if(!detachedChildren.has(parent))detachedChildren.set(parent,[]);
     detachedChildren.get(parent).push(mesh);
   }
 }
 const cloneTree=source=>{
   const clone=source.clone(false);
   clone.uuid=source.uuid;
   sourceToClone.set(source,clone);
   const state=meshes.get(source);
   if(state){
     const {geometry,material,visible}=state;
     Object.assign(clone,{geometry,material,visible});
     if(source===model.hingeMesh)clone.visible=true;
   }
   for(const child of source.children){
     if(!child.isMesh||meshes.get(child)?.parent===source)clone.add(cloneTree(child));
   }
   for(const mesh of detachedChildren.get(source)??[])clone.add(cloneTree(mesh));
   return clone;
 };
 const root=cloneTree(model.root);
 for(const [source,clone] of sourceToClone){
   if(!source.isSkinnedMesh)continue;
   const bones=source.skeleton.bones.map(bone=>sourceToClone.get(bone));
   if(bones.some(bone=>!bone))throw fileError('یکی از استخوان‌ها خارج از صحنهٔ مدل است.');
   clone.skeleton=new T.Skeleton(bones,source.skeleton.boneInverses);
 }
 root.updateMatrixWorld(true);
 return {...model,root};
}

async function encodeCubeProject(model,history,view){
 const states=[...history.undo,captureMeshRepair(model),...history.redo.slice().reverse()];
 const binaries=[],steps=[];
 for(const state of states){
   const {binary}=await encodeGLB(meshSnapshotModel(state));
   binaries.push(binary);
   const hinge=state.hinge;
   steps.push({name:state.model.name,length:binary.byteLength,hinge:hinge?
     {part:hinge.part,start:hinge.start.toArray(),end:hinge.end.toArray()}:null});
 }
 const metadata=new TextEncoder().encode(JSON.stringify({version:1,cursor:history.undo.length,steps,view}));
 const size=new Uint8Array(4);
 new DataView(size.buffer).setUint32(0,metadata.length,true);
 return new Blob([projectSignature,size,metadata,...binaries],{type:'application/octet-stream'});
}

async function loadCubeProject(file){
 const header=new Uint8Array(await file.slice(0,12).arrayBuffer()), decoder=new TextDecoder();
 const invalid=()=>fileError('ساختار پروژهٔ مکعب معتبر نیست.');
 if(header.length!==12||decoder.decode(header.subarray(0,8))!==projectSignature)throw invalid();
 const metadataLength=new DataView(header.buffer).getUint32(8,true);
 if(!metadataLength||metadataLength>file.size-12)throw invalid();
 let metadata;
 try{metadata=JSON.parse(decoder.decode(await file.slice(12,12+metadataLength).arrayBuffer()))}
 catch{throw invalid()}
 const {version,cursor,steps,view}=metadata??{};
 if(version!==1||!Array.isArray(steps)||!Number.isInteger(cursor)||cursor<0||cursor>=steps.length)throw invalid();
 let offset=12+metadataLength;
 const models=[];
 for(const step of steps){
   if(!step||typeof step.name!=='string'||!Number.isSafeInteger(step.length)||step.length<20||
     step.length>file.size-offset)throw invalid();
   const model=await loadGLB(new File([file.slice(offset,offset+step.length)],step.name),false);
   offset+=step.length;
   let hinge=null;
   if(step.hinge){
     const {part,start,end}=step.hinge;
     const valid=point=>Array.isArray(point)&&point.length===3&&point.every(Number.isFinite);
     if(model.hingeMesh&&[0,1].includes(part)&&valid(start)&&valid(end)&&start.some((value,i)=>value!==end[i])){
       hinge={part,start:new V(...start),end:new V(...end)};
     }
   }
   models.push({model,hinge});
 }
 if(offset!==file.size)throw invalid();
 const snapshot=({model,hinge})=>({...captureMeshRepair(model),hinge});
 const selected=models[cursor];
 return {model:selected.hinge?restoreHinge(selected.model,selected.hinge):selected.model,
   history:{undo:models.slice(0,cursor).map(snapshot),redo:models.slice(cursor+1).reverse().map(snapshot)},view};
}
