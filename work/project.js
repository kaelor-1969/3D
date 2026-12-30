const projectSignature='CUBEPROJ';
const builtinSignature='CUBEBUILTIN\n';

function builtinCubeModel(verts,faces){
 const indexed=new T.BufferGeometry();
 indexed.setAttribute('position',new T.Float32BufferAttribute(verts.flatMap(p=>p.toArray()),3));
 indexed.setIndex(faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]));
 const geometry=indexed.toNonIndexed();indexed.dispose();geometry.computeVertexNormals();
 const root=new T.Scene();root.add(new T.Mesh(geometry,new T.MeshStandardMaterial({color:0xb8bdc7})));
 return {root,name:'مکعب.glb'};
}

function encodeBuiltinCube(verts,faces,history,view){
 const state=({verts,faces})=>({verts:verts.map(v=>v.toArray()),faces});
 return new Blob([builtinSignature,JSON.stringify({...state({verts,faces}),view,
   history:{undo:history.undo.map(state),redo:history.redo.map(state)}})],{type:'application/octet-stream'});
}

async function loadBuiltinCube(file,invalid){
 function state(value){
   const {verts,faces}=value??{};
   if(!Array.isArray(verts)||verts.length!==8||!verts.every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||
     !Array.isArray(faces)||faces.length<5||faces.length>6||!faces.every(f=>Array.isArray(f)&&f.length===4&&
       new Set(f).size===4&&f.every(i=>Number.isInteger(i)&&i>=0&&i<8)))throw invalid();
   const points=verts.map(coord=>new V(...coord));
   if(size(points).some(n=>n<.000999999||n>100.000001))throw invalid();
   return {verts:points,faces};
 }
 try{
   const data=JSON.parse(await file.slice(builtinSignature.length).text());
   return {builtin:{...state(data),history:{undo:data.history.undo.map(state),redo:data.history.redo.map(state)}},view:data.view};
 }catch{throw invalid()}
}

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
   if(sourceGLTFNodeNames.has(source))sourceGLTFNodeNames.set(clone,sourceGLTFNodeNames.get(source));
   if(generatedGLTFPrimitives.has(source))generatedGLTFPrimitives.add(clone);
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
 const blocks=[],steps=[],lookup=new Map();
 function store(bytes){
   const key=[bytes.length,bytes[0],bytes[bytes.length>>1],bytes.at(-1)].join(',');
   const options=lookup.get(key)??[];
   const match=options.find(id=>blocks[id].every((value,i)=>value===bytes[i]));
   if(match!==undefined)return match;
   const id=blocks.length;
   blocks.push(bytes);options.push(id);lookup.set(key,options);
   return id;
 }
 for(const state of states){
   const {binary}=await encodeGLB(meshSnapshotModel(state));
   const {json,binaryStart}=readGLBMetadata(binary),bytes=new Uint8Array(binary);
   const offsets=[...new Set([0,binaryStart+8,...(json.bufferViews??[]).map(view=>binaryStart+8+(view.byteOffset??0)),binary.byteLength])]
     .filter(offset=>offset<=binary.byteLength).sort((a,b)=>a-b);
   const parts=offsets.slice(1).map((end,i)=>store(bytes.subarray(offsets[i],end)));
   const hinge=state.hinge;
   steps.push({name:state.model.name,length:binary.byteLength,parts,hinge:hinge?
     {part:hinge.part,start:hinge.start.toArray(),end:hinge.end.toArray()}:null});
 }
 const metadata=new TextEncoder().encode(JSON.stringify({version:2,cursor:history.undo.length,steps,view,
   blocks:blocks.map(bytes=>bytes.length)}));
 const size=new Uint8Array(4);
 new DataView(size.buffer).setUint32(0,metadata.length,true);
 return new Blob([projectSignature,size,metadata,...blocks],{type:'application/octet-stream'});
}

async function loadCubeProject(file){
 const header=new Uint8Array(await file.slice(0,12).arrayBuffer()), decoder=new TextDecoder();
 const invalid=()=>fileError('ساختار پروژهٔ مکعب معتبر نیست.');
 if(decoder.decode(header)===builtinSignature)return loadBuiltinCube(file,invalid);
 if(header.length!==12||decoder.decode(header.subarray(0,8))!==projectSignature)throw invalid();
 const metadataLength=new DataView(header.buffer).getUint32(8,true);
 if(!metadataLength||metadataLength>file.size-12)throw invalid();
 let metadata;
 try{metadata=JSON.parse(decoder.decode(await file.slice(12,12+metadataLength).arrayBuffer()))}
 catch{throw invalid()}
 const {version,cursor,steps,view}=metadata??{};
 if(![1,2].includes(version)||!Array.isArray(steps)||!Number.isInteger(cursor)||cursor<0||cursor>=steps.length)throw invalid();
 let offset=12+metadataLength;
 const blocks=[];
 if(version===2){
   if(!Array.isArray(metadata.blocks))throw invalid();
   for(const length of metadata.blocks){
     if(!Number.isSafeInteger(length)||length<1||length>file.size-offset)throw invalid();
     blocks.push(file.slice(offset,offset+length));offset+=length;
   }
 }
 const models=[];
 for(const step of steps){
   if(!step||typeof step.name!=='string'||!Number.isSafeInteger(step.length)||step.length<20)throw invalid();
   let parts;
   if(version===1){
     if(step.length>file.size-offset)throw invalid();
     parts=[file.slice(offset,offset+step.length)];offset+=step.length;
   }else{
     if(!Array.isArray(step.parts)||step.parts.some(id=>!Number.isInteger(id)||!blocks[id]))throw invalid();
     parts=step.parts.map(id=>blocks[id]);
     if(parts.reduce((length,block)=>length+block.size,0)!==step.length)throw invalid();
   }
   const model=await loadGLB(new File(parts,step.name),false);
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
