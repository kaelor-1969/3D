const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const files=['Train-damaged','Train-Editor','Train-Blender'];

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true});
   const pageErrors=[];
   page.on('pageerror',error=>pageErrors.push(error.message));
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   const inputs=await Promise.all(files.map(async name=>[name,await readFile(join('outputs',name+'.glb'),'base64')]));
   const results=await page.evaluate(async inputs=>{
     const meshes=new Map(),audit={};
     for(const [name,data] of inputs){
       const model=await loadGLB(new File([Uint8Array.from(atob(data),character=>character.charCodeAt(0))],name+'.glb'));
       meshes.set(name,model);
       const {points,triangles,loops}=model.analysis;
       const scan=await inspectMeshIntersections(model.analysis);
       audit[name]={points:points.map(point=>point.toArray()),triangles,pairs:scan.examples,loops,
         zones:scan.zones.map(({faces,count})=>({faces,count}))};
     }
     const original=meshes.get('Train-damaged'),target=0;
     const train=meshes.get('Train-Editor');
     const trainScan=await inspectMeshIntersections(train.analysis);
     const initialGeometry=train.analysis.meshes[0].mesh.geometry;
     const localResults=[];
     let current=train,currentScan=trainScan;
     for(const count of [31,10,4]){
       const zone=currentScan.zones.find(zone=>zone.count===count);
       const result=await previewLocalIntersectionRepair(current,zone);
       if(!result.preview){localResults.push({count,available:false});continue}
       localResults.push({count,available:true,faces:result.changedFaces,displacement:result.displacement});
       current=result.preview;
       currentScan=result.scan;
     }
     const edited=await encodeGLB(current);
     const reread=await loadGLB(new File([edited.binary],'Train-local.glb'));
     const localScan=await inspectMeshIntersections(reread.analysis);
     const rereadMesh=reread.analysis.meshes[0].mesh;
     const attributesEqual=Object.keys(initialGeometry.attributes).filter(name=>name!=='position').every(name=>{
       const values=initialGeometry.attributes[name].array,output=rereadMesh.geometry.attributes[name].array;
       return values.length===output.length&&values.every((value,i)=>value===output[i]);
     });
     const outside=new Set(localResults.filter(x=>x.available).flatMap(({count})=>
       trainScan.zones.find(zone=>zone.count===count).faces));
     const changedFaces=train.analysis.triangles.flatMap((face,i)=>face.every((id,j)=>
       train.analysis.points[id].equals(reread.analysis.points[reread.analysis.triangles[i][j]]))?[]:[i]);
     const affectedVertices=new Set([...outside].flatMap(id=>train.analysis.triangles[id]));
     const materials=model=>model.analysis.meshes.map(({mesh:{material:m}})=>
       [m.name,m.color.toArray(),m.metalness,m.roughness,m.side]);
     const local={localResults,remaining:localScan.examples,attributesEqual,
       sameMaterials:JSON.stringify(materials(train))===JSON.stringify(materials(reread)),
       outsideChanged:changedFaces.filter(id=>!train.analysis.triangles[id].some(v=>affectedVertices.has(v))).length,
       changedFaces:changedFaces.length,triangles:reread.analysis.triangleCount,open:reread.analysis.boundary.length,
       errors:reread.validation.errors};
     const {mesh}=original.analysis.meshes[0];
     const source=mesh.geometry,interpolation=[[.5,.25,.25],[.25,.5,.25],[.25,.25,.5]];
     const corners=[0,1,2].map(offset=>source.index.getX(target*3+offset));
     const limit=source.attributes.position.count,geometry=source.clone();
     for(const [name,attribute] of Object.entries(source.attributes)){
       const {array,itemSize,normalized}=attribute;
       const values=new array.constructor((limit+3)*itemSize);
       values.set(array);
       const expanded=new THREE.BufferAttribute(values,itemSize,normalized);
       for(const [vertex,weights] of interpolation.entries()){
         for(let channel=0;channel<itemSize;channel++){
           const value=weights.reduce((sum,weight,i)=>sum+weight*attribute.getComponent(corners[i],channel),0);
           expanded.setComponent(limit+vertex,channel,value);
         }
       }
       geometry.setAttribute(name,expanded);
     }
     geometry.setIndex([...source.index.array,limit,limit+1,limit+2]);

     function surface(model){
       return model.analysis.meshes.flatMap(({mesh:{geometry}})=>{
         const {index,attributes}=geometry;
         return Array.from({length:index.count/3},(_,i)=>{
           const face=[0,1,2].map(corner=>{
             const vertex=index.getX(i*3+corner);
             return ['position','normal','uv'].flatMap(key=>Array.from({length:attributes[key].itemSize},
               (_,channel)=>attributes[key].getComponent(vertex,channel)));
           });
           return JSON.stringify(face);
         });
       }).sort();
     }
     const baseline=surface(original);
     mesh.geometry=geometry;
     const defective=await encodeGLB({...original,name:'Train-controlled-overlap.glb'});
     mesh.geometry=source;
     const input=await loadGLB(new File([defective.binary],'Train-controlled-overlap.glb'));
     const scan=await inspectMeshIntersections(input.analysis);
     const expected=[target,original.analysis.triangleCount];
     const repair=redundantOverlapPlan(input.analysis,expected);
     if(!repair)throw new Error('The injected face must qualify for conservative overlap removal.');
     const output=await encodeGLB(repair(input));
     const reloaded=await loadGLB(new File([output.binary],'Train-controlled-repaired.glb'));
     const repaired=await inspectMeshIntersections(reloaded.analysis);
     return {audit,local,test:{expected,before:scan.examples,after:repaired.examples,
       coplanar:[scan.coplanar,repaired.coplanar],triangles:[input.analysis.triangleCount,reloaded.analysis.triangleCount],
       loops:[input.analysis.loops,reloaded.analysis.loops],
       sameSurface:JSON.stringify(baseline)===JSON.stringify(surface(reloaded)),validation:output.validation}};
   },inputs);
   const baseline=results.audit[files[0]];
   for(const [i,name] of files.entries()){
     const result=results.audit[name];
     assert.equal(result.triangles.length,i===0?190:192);
     assert.equal(result.loops,i===0?1:0);
     assert.deepEqual(result.zones.map(zone=>zone.count),[31,10,4]);
     assert.deepEqual(result.pairs,baseline.pairs);
   }
   const test=results.test,ordering=([a,b],[c,d])=>a-c||b-d;
   assert.deepEqual(test.before.slice().sort(ordering),[...baseline.pairs,test.expected].sort(ordering));
   assert.deepEqual(test.after,baseline.pairs);
   assert.deepEqual(test.coplanar,[1,0]);
   assert.deepEqual(test.triangles,[191,190]);
   assert.deepEqual(test.loops,[2,1]);
   assert.equal(test.sameSurface,true);
   assert.equal(test.validation.errors,0);
   const local=results.local;
   assert.deepEqual(local.localResults.map(x=>x.available),[false,true,true]);
   assert.ok(local.remaining.length>0);
   const originalPairs=new Set(baseline.pairs.map(pair=>pair.join(',')));
   assert.ok(local.remaining.every(pair=>originalPairs.has(pair.join(','))&&pair.every(id=>baseline.zones[0].faces.includes(id))));
   assert.equal(local.attributesEqual,true);
   assert.equal(local.sameMaterials,true);
   assert.equal(local.outsideChanged,0);
   assert.equal(local.triangles,192);
   assert.equal(local.open,0);
   assert.equal(local.errors,0);
   assert.deepEqual(pageErrors,[]);
   if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(results.audit),'utf8');
   console.log(JSON.stringify({zones:[31,10,4],injectedPair:test.expected,triangles:test.triangles,
     originalPairsPreserved:test.after.length,originalPositionNormalUVPreserved:test.sameSurface,validation:test.validation,local}));
 }finally{
   await browser.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
