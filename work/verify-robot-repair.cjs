const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('./browser-test.cjs');

(async()=>{
 const robot=resolve(process.argv[2]??'work/RobotExpressive.glb');
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true});
   await page.goto(pathToFileURL(resolve(process.argv[3]??'outputs/Cube.html')).href);
   const {results,validation,cleaned,exported}=await page.evaluate(async({data,save})=>{
     const fromBytes=bytes=>loadGLB(new File([bytes],'RobotExpressive.glb'));
     const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)),original=await fromBytes(bytes);
     const results=[];
     for(const kind of ['skin','morph']){
       const model=await fromBytes(bytes);
       const owners=model.analysis.meshes.filter(({mesh})=>
         kind==='skin'?mesh.isSkinnedMesh:mesh.geometry.morphAttributes.position?.length);
       let choice;
       for(const owner of owners){
         const {mesh,firstTriangle}=owner,source=mesh.geometry;
         if(!source.index)continue;
         const end=firstTriangle+source.index.count/3,edges=new Map();
         for(let id=firstTriangle;id<end;id++){
           const face=model.analysis.triangles[id];
           for(let i=0;i<3;i++){
             const key=edgeKey(face[i],face[(i+1)%3]);
             if(!edges.has(key))edges.set(key,[]);
             edges.get(key).push(id);
           }
         }
         for(const faces of edges.values()){
           if(faces.length!==2)continue;
           const removed=new Set(faces.map(id=>(id-firstTriangle)*3));
           mesh.geometry=geometryWithoutTriangles(source,removed);
           const damaged={...model,analysis:analyzeGLB(model.root)};
           const proposals=damaged.analysis.rigPatches.filter(({loop,rigChart})=>loop.length===4&&rigChart.owner.mesh===mesh);
           const proposal=proposals.map(item=>validateRigHole(damaged,item,true)).find(Boolean);
           if(proposal){choice={source,damaged,proposal,mesh,removed:[...removed]};break}
           mesh.geometry.dispose();
           mesh.geometry=source;
         }
         if(choice)break;
       }
       if(!choice)throw new Error('No four-vertex '+kind+' repair passed the pose checks');
       const {source,damaged,proposal,mesh,removed}=choice;
       const index=damaged.analysis.meshes.findIndex(owner=>owner.mesh===mesh);
       const edited=repairGLB(damaged,proposal);
       const {binary}=await encodeGLB(edited),restored=await fromBytes(binary);
       const repaired=restored.analysis.meshes[index].mesh.geometry;
       function maximum(attributes,after){
         return Math.max(...Object.entries(attributes).map(([name,attribute])=>{
           const other=after[name];
           if(!other||other.count!==attribute.count+1)return Infinity;
           let max=0;
           for(let i=0;i<attribute.count;i++)for(let j=0;j<attribute.itemSize;j++)
             max=Math.max(max,Math.abs(attribute.getComponent(i,j)-other.getComponent(i,j)));
           return max;
         }));
       }
       const influence=edited.analysis.meshes[index].mesh.geometry.getAttribute('skinWeight');
       const newWeight=influence&&Array.from({length:4},(_,i)=>influence.getComponent(influence.count-1,i));
       const posed=verifySimplifiedPoses(original.root,restored.root,original.animations,[index]);
       results.push({kind,mesh:mesh.name,removed,faces:proposal.patch.length/3,poses:proposal.poses,
         attributes:maximum(source.attributes,repaired.attributes),
         morph:Math.max(0,...(source.morphAttributes.position??[]).map((attribute,i)=>
           maximum({position:attribute},{position:repaired.morphAttributes.position[i]}))),
         newWeight,posed,errors:restored.validation.errors});
     }
     const binary=(await encodeGLB(original)).binary;
     const reread=await fromBytes(binary);
     function jointNames(data){
       const {json}=readGLBMetadata(data);
       return [...new Set(json.skins.map(({joints})=>JSON.stringify(joints.map(index=>json.nodes[index].name))))].sort();
     }
     const originalNames=jointNames(bytes.buffer);
     const exactJointNames=JSON.stringify(jointNames(binary))===JSON.stringify(originalNames);
     const project=await encodeCubeProject(original,{undo:[],redo:[]},{});
     const restoredProject=await loadCubeProject(new File([project],'robot.cube'));
     const projectJointNames=JSON.stringify(jointNames((await encodeGLB(restoredProject.model)).binary))===JSON.stringify(originalNames);
     const cleaned=save?Array.from(new Uint8Array(binary)):null;
     return {results,validation:original.validation,cleaned,exported:{...reread.validation,clips:reread.animations.length,
       exactJointNames,projectJointNames}};
   },{data:await readFile(robot,'base64'),save:Boolean(process.argv[4])});
   assert.equal(validation.originalErrors,752);
   assert.equal(validation.errors,0);
   assert.ok(validation.normalizedWeights>0);
   assert.equal(exported.errors,0);
   assert.equal(exported.normalizedWeights,undefined);
   assert.equal(exported.clips,14);
   assert.equal(exported.exactJointNames,true);
   assert.equal(exported.projectJointNames,true);
   for(const result of results){
     assert.equal(result.faces,4);
     assert.ok(result.poses>=42);
     assert.ok(result.attributes<=1e-6&&result.morph<=1e-6);
     assert.ok(result.posed.ok&&result.posed.maximum<=.01);
     assert.equal(result.errors,0);
     if(result.newWeight)assert.ok(Math.abs(result.newWeight.reduce((a,b)=>a+b)-1)<1e-6);
   }
   if(cleaned)await writeFile(process.argv[4],Buffer.from(cleaned));
   console.log(JSON.stringify({validation,exported,results}));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
