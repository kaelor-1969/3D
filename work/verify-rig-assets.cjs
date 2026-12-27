const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

function imageData(bytes){
 const length=bytes.readUInt32LE(12);
 const {images=[],bufferViews,asset}=JSON.parse(bytes.subarray(20,20+length));
 const start=28+length;
 return {copyright:asset.copyright,images:images.map(image=>{
   const {byteOffset=0,byteLength}=bufferViews[image.bufferView];
   return {mimeType:image.mimeType,bytes:bytes.subarray(start+byteOffset,start+byteOffset+byteLength)};
 })};
}

(async()=>{
 if(!process.argv[2])throw new Error('Usage: node work/verify-rig-assets.cjs <assets-directory> [Cube.html]');
 const directory=resolve(process.argv[2]);
 const html=resolve(process.argv[3]??'outputs/Cube.html');
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true});
   const pageErrors=[];
   page.on('pageerror',error=>pageErrors.push(error.message));
   await page.goto(pathToFileURL(html).href);
   const samples={};
   for(const name of ['Fox','CesiumMan','AnimatedMorphCube']){
     const input=await readFile(join(directory,name+'.glb'));
     const result=await page.evaluate(async({name,data})=>{
       const fromBytes=bytes=>loadGLB(new File([bytes],name+'.glb'));
       const original=await fromBytes(Uint8Array.from(atob(data),character=>character.charCodeAt(0)));
       const exported=await encodeGLB(original);
       const variants={original,exported:await fromBytes(exported.binary)};
       const bytes={exported:Array.from(new Uint8Array(exported.binary))};
       let fixedParts=0,blendedVertices=0,repair;
       for(const {mesh} of original.analysis.meshes){
         const weights=mesh.geometry.getAttribute('skinWeight');
         if(weights){
           for(let i=0;i<weights.count;i++){
             const nonzero=[0,1,2,3].filter(channel=>weights.getComponent(i,channel)>0);
             if(nonzero.length>1)blendedVertices++;
           }
           fixedParts+=simplificationParts(mesh,new Set()).filter(part=>part.fixed).length;
         }
       }
       if(blendedVertices){
         const {mesh}=variants.exported.analysis.meshes.find(({mesh})=>mesh.isSkinnedMesh);
         const cleanGeometry=mesh.geometry;
         const geometry=cleanGeometry.clone();
         const indices=geometry.index?.array??Array.from({length:geometry.attributes.position.count},(_,i)=>i);
         geometry.setIndex([...indices,...Array.from(indices).slice(0,3)]);
         mesh.geometry=geometry;
         const duplicate=await encodeGLB(variants.exported);
         mesh.geometry=cleanGeometry;
         const dirty=await fromBytes(duplicate.binary);
         const repaired=removeDuplicateTriangles(dirty);
         const clean=await encodeGLB(repaired);
         variants.repaired=await fromBytes(clean.binary);
         bytes.repaired=Array.from(new Uint8Array(clean.binary));
         repair={duplicateCounts:[dirty.analysis.duplicateCount,variants.repaired.analysis.duplicateCount]};
       }
       const statistics={},vertices={};
       const meshAttributes=model=>model.analysis.meshes.map(({mesh})=>{
         const attributes=['position','normal','uv','skinIndex','skinWeight'];
         const read=attribute=>Array.from({length:attribute.count*attribute.itemSize},(_,i)=>
           attribute.getComponent(Math.floor(i/attribute.itemSize),i%attribute.itemSize));
         return {attributes:attributes.map(key=>mesh.geometry.getAttribute(key)).map(attribute=>attribute?read(attribute):null),
           morph:Object.values(mesh.geometry.morphAttributes).map(list=>list.map(read)),
           names:mesh.skeleton?.bones.map(bone=>bone.name),
           inverse:mesh.skeleton?.boneInverses.map(matrix=>matrix.toArray())};
       });
       const baseline=meshAttributes(original);
       const maximumDifference=(left,right)=>{
         if(left.length!==right.length)throw new Error('Different array sizes');
         let maximum=0;
         for(let i=0;i<left.length;i++)maximum=Math.max(maximum,Math.abs(left[i]-right[i]));
         return maximum;
       };
       for(const [variant,model] of Object.entries(variants)){
         const list=meshAttributes(model);
         let attributesError=0,inverseBindError=0;
         for(const [i,mesh] of list.entries()){
           if(JSON.stringify(mesh.names)!==JSON.stringify(baseline[i].names))throw new Error('Joint order changed');
           if(JSON.stringify(mesh.attributes[3])!==JSON.stringify(baseline[i].attributes[3]))throw new Error('Joint indices changed');
           for(const [k,array] of mesh.attributes.entries()){
             if(Boolean(array)!==Boolean(baseline[i].attributes[k]))throw new Error('Missing vertex attribute');
             if(array)attributesError=Math.max(attributesError,maximumDifference(array,baseline[i].attributes[k]));
           }
           if(mesh.inverse)inverseBindError=Math.max(inverseBindError,maximumDifference(mesh.inverse.flat(),baseline[i].inverse.flat()));
           if(JSON.stringify(mesh.morph)!==JSON.stringify(baseline[i].morph))throw new Error('Morph targets changed');
         }
         if(list.length!==baseline.length)throw new Error('Mesh count changed');
         vertices[variant]=[];
         for(const clip of model.animations){
           const mixer=new THREE.AnimationMixer(model.root);
           mixer.clipAction(clip).play();
           for(const fraction of [.15,.45,.75]){
             const time=clip.duration*fraction;
             mixer.setTime(time);model.root.updateMatrixWorld(true);
             const position=model.analysis.meshes.flatMap(({mesh})=>
               Array.from({length:mesh.geometry.attributes.position.count},(_,id)=>
                 mesh.getVertexPosition(id,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).toArray()));
             vertices[variant].push({clip:clip.name,time,position});
           }
           mixer.stopAllAction();
         }
         statistics[variant]={attributesError,inverseBindError,triangles:model.analysis.triangleCount,
           validation:model.validation,vertices:list.reduce((sum,entry)=>sum+entry.attributes[0].length/3,0)};
       }
       for(const [variant,poses] of Object.entries(vertices)){
         if(poses.length!==vertices.original.length)throw new Error('Pose count changed');
         statistics[variant].poseError=Math.max(...poses.map((pose,i)=>{
           const before=vertices.original[i];
           if(before.clip!==pose.clip||Math.abs(before.time-pose.time)>1e-6)throw new Error('Clip timing changed');
           return maximumDifference(pose.position.flat(),before.position.flat());
         }));
       }
       return {bytes,vertices,statistics,repair,fixedParts,blendedVertices,extent:original.box.getSize(new THREE.Vector3()).length()};
     },{name,data:input.toString('base64')});
     assert.ok(result.blendedVertices>0||name==='AnimatedMorphCube');
     if(result.repair)assert.deepEqual(result.repair.duplicateCounts,[1,0]);
     const {statistics,vertices,extent,bytes,...summary}=result;
     for(const [variant,data] of Object.entries(bytes)){
       const binary=Buffer.from(data);
       const stat=statistics[variant];
       assert.deepEqual(imageData(binary),imageData(input));
       assert.equal(stat.triangles,statistics.original.triangles);
       assert.equal(stat.validation.errors,0);
       assert.deepEqual(stat.validation.codes,statistics.original.validation.codes);
       assert.ok(stat.attributesError<=1e-6);
       assert.ok(stat.inverseBindError<=1e-6);
       assert.ok(stat.poseError<=extent*1e-6);
       await writeFile(join(directory,name+'-Cube-'+variant+'.glb'),binary);
     }
     samples[name]={vertices,extent};
     console.log(JSON.stringify({name,...summary,extent,statistics,poses:vertices.original.length}));
   }
   assert.deepEqual(pageErrors,[]);
   await writeFile(join(directory,'poses.json'),JSON.stringify(samples));
 }finally{
   await browser.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
