function fileError(message){
 const error=new Error(message);
 error.cubeMessage=message;
 return error;
}

function readGLBMetadata(data){
 const header=new DataView(data);
 if(data.byteLength<20||header.getUint32(0,true)!==0x46546c67||
   header.getUint32(4,true)!==2||header.getUint32(8,true)!==data.byteLength||
   header.getUint32(16,true)!==0x4e4f534a)throw fileError('ساختار GLB معتبر نیست.');
 const length=header.getUint32(12,true);
 if(length%4||length>data.byteLength-20)throw fileError('بخش اطلاعات GLB معتبر نیست.');
 const json=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,length)));
 return {json,binaryStart:28+length};
}

async function validateGLB(data,name){
 const report=await GLTFValidator.validateBytes(new Uint8Array(data),{format:'glb',uri:name,maxIssues:0});
 const {numErrors,numWarnings,messages}=report.issues;
 if(numErrors){
   const codes=[...new Set(messages.filter(message=>message.severity===0).map(message=>message.code))];
   const error=fileError('اعتبارسنجی GLB: '+format(numErrors)+' خطا · '+codes.slice(0,3).join('، '));
   error.validation={numErrors,codes,issues:messages.filter(message=>message.severity===0)};
   throw error;
 }
 return {errors:numErrors,warnings:numWarnings,
   codes:[...new Set(messages.filter(message=>message.severity===1).map(message=>message.code))]};
}

function repairImportedNormals(root){
 let corrected=0;
 const n=new V();
 root.traverse(mesh=>{
   const geometry=mesh.isMesh&&mesh.geometry,normal=geometry?.attributes?.normal;
   if(!normal)return;
   let replacement;
   for(let i=0;i<normal.count;i++){
     n.fromBufferAttribute(normal,i);
     const length=n.length();
     if(!Number.isFinite(length)||Math.abs(length-1)<1e-5)continue;
     if(length>1e-12)n.divideScalar(length);
     else{
       if(!replacement){const source=geometry.clone();source.computeVertexNormals();replacement=source.attributes.normal;source.dispose();}
       n.fromBufferAttribute(replacement,i);
       if(!n.lengthSq())n.set(0,0,1);
     }
     normal.setXYZ(i,n.x,n.y,n.z);corrected++;
   }
 });
 return corrected;
}

function repairableNormalValidation(report,json){
 if(!report?.codes.includes('ACCESSOR_VECTOR3_NON_UNIT'))return false;
 const normal=new Set(),other=new Set();
 for(const mesh of json.meshes??[])for(const primitive of mesh.primitives){
   for(const [name,id] of Object.entries(primitive.attributes)) (name==='NORMAL'?normal:other).add(id);
   for(const target of primitive.targets??[])for(const id of Object.values(target))other.add(id);
   other.add(primitive.indices);
 }
 for(const {samplers} of json.animations??[])for(const {input,output} of samplers)other.add(input).add(output);
 for(const skin of json.skins??[])other.add(skin.inverseBindMatrices);
 return report.issues.every(({code,pointer})=>{
   if(code==='ACCESSOR_VECTOR3_NON_UNIT'&&/^\/meshes\/\d+\/primitives\/\d+\/attributes\/NORMAL$/.test(pointer))return true;
   const id=Number(pointer?.match(/^\/accessors\/(\d+)(?:\/|$)/)?.[1]);
   return ['ACCESSOR_MIN_MISMATCH','ACCESSOR_MAX_MISMATCH','ACCESSOR_ELEMENT_OUT_OF_MIN_BOUND',
     'ACCESSOR_ELEMENT_OUT_OF_MAX_BOUND'].includes(code)&&normal.has(id)&&!other.has(id);
 });
}

function normalizeGLBSkinWeights(data,{json,binaryStart}){
 const source=new DataView(data);
 if(binaryStart>data.byteLength||source.getUint32(binaryStart-4,true)!==0x004e4942)return null;
 const binaryLength=source.getUint32(binaryStart-8,true);
 const ids=new Set((json.meshes??[]).flatMap(mesh=>mesh.primitives.map(primitive=>primitive.attributes.WEIGHTS_0))
   .filter(id=>id!==undefined));
 const normalized=data.slice(0),target=new DataView(normalized);
 let vertices=0;
 for(const id of ids){
   const a=json.accessors[id],bufferView=json.bufferViews[a.bufferView];
   if(a.type!=='VEC4'||a.componentType!==5126||a.sparse||a.normalized||a.min||a.max||
     !bufferView||bufferView.buffer!==0||bufferView.extensions||bufferView.byteStride||
     json.accessors.some((other,i)=>i!==id&&other.bufferView===a.bufferView))return null;
   const start=(bufferView.byteOffset??0)+(a.byteOffset??0),end=start+a.count*16;
   if(end>binaryLength||end>(bufferView.byteOffset??0)+bufferView.byteLength)return null;
   for(let offset=start;offset<end;offset+=16){
     const address=binaryStart+offset;
     const weights=[0,4,8,12].map(delta=>source.getFloat32(address+delta,true));
     const sum=weights.reduce((total,value)=>total+value,0);
     if(!Number.isFinite(sum)||sum<=0||weights.some(weight=>weight<0))return null;
     if(Math.abs(sum-1)>1e-7){
       weights.forEach((value,i)=>target.setFloat32(address+i*4,value/sum,true));
       vertices++;
     }
   }
 }
 return vertices?{data:normalized,vertices}:null;
}

function verifyAnimationInput(json,root,animations,associations){
 const definitions=json.animations??[];
 if(definitions.length!==animations.length)throw fileError('خواندن همهٔ انیمیشن‌ها ممکن نیست.');
 const nodes=new Map();
 root.traverse(object=>{
   const node=associations.get(object)?.nodes;
   if(node!==undefined)nodes.set(node,object);
 });
 for(const [i,definition] of definitions.entries()){
   if(definition.extensions||definition.channels.some(channel=>channel.extensions||channel.extras!==undefined||
     channel.target.extensions||channel.target.extras!==undefined||!['translation','rotation','scale','weights'].includes(channel.target.path))||
     definition.samplers.some(sampler=>sampler.extensions||sampler.extras!==undefined)||
     (definition.extras!==undefined&&(definition.extras===null||typeof definition.extras!=='object'||Array.isArray(definition.extras))))
     throw fileError('نوع انیمیشن این مدل در نسخهٔ فعلی پشتیبانی نمی‌شود.');
   let expected=0;
   for(const {target} of definition.channels){
     if(target.path!=='weights'){expected++;continue}
     nodes.get(target.node)?.traverse(object=>{
       if(object.morphTargetInfluences?.length)expected++;
     });
   }
   if(animations[i].tracks.length!==expected)
     throw fileError('خواندن همهٔ مسیرهای انیمیشن ممکن نیست.');
   for(const track of animations[i].tracks){
     const binding=T.PropertyBinding.parseTrackName(track.name);
     if(!T.PropertyBinding.findNode(root,binding.nodeName))
       throw fileError('یکی از هدف‌های انیمیشن در صحنهٔ انتخابی وجود ندارد.');
   }
 }
}

function verifyAnimationOutput(data,root,animations){
 const {json,binaryStart}=readGLBMetadata(data);
 const definitions=json.animations??[];
 const view=new DataView(data);
 const fail=()=>{throw fileError('حفظ کامل مسیرهای انیمیشن در خروجی تأیید نشد.')};
 if(definitions.length!==animations.length)fail();
 const readMatches=(accessorIndex,values)=>{
   const accessor=json.accessors?.[accessorIndex],bufferView=json.bufferViews?.[accessor?.bufferView];
   const size={SCALAR:1,VEC3:3,VEC4:4}[accessor?.type];
   if(!size||accessor.componentType!==5126||!bufferView||accessor.count*size!==values.length)return false;
   const start=binaryStart+(bufferView.byteOffset??0)+(accessor.byteOffset??0),stride=bufferView.byteStride??size*4;
   for(let i=0;i<values.length;i++){
     const offset=start+Math.floor(i/size)*stride+i%size*4;
     if(offset+4>data.byteLength||view.getFloat32(offset,true)!==Math.fround(values[i]))return false;
   }
   return true;
 };
 const paths={position:'translation',quaternion:'rotation',scale:'scale',morphTargetInfluences:'weights'};
 for(const [i,sourceClip] of animations.entries()){
   const clip=GLTFExporter.Utils.mergeMorphTargetTracks(sourceClip.clone(),root);
   const definition=definitions[i];
   if(definition.name!==clip.name||definition.channels.length!==clip.tracks.length||
     JSON.stringify(definition.extras??{})!==JSON.stringify(clip.userData??{}))fail();
   for(const [j,track] of clip.tracks.entries()){
     const channel=definition.channels[j],sampler=definition.samplers[channel.sampler];
     const binding=T.PropertyBinding.parseTrackName(track.name),node=T.PropertyBinding.findNode(root,binding.nodeName);
     const interpolation=track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline?'CUBICSPLINE':
       track.getInterpolation()===T.InterpolateDiscrete?'STEP':'LINEAR';
     if(!node||channel.target.path!==paths[binding.propertyName]||channel.target.node===undefined||
       (node.name&&json.nodes[channel.target.node]?.name!==node.name)||sampler.interpolation!==interpolation||
       !readMatches(sampler.input,track.times)||!readMatches(sampler.output,track.values))fail();
   }
 }
}
