const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('./browser-test.cjs');

function imageSignatures(binary){
 const length=binary.readUInt32LE(12),json=JSON.parse(binary.subarray(20,20+length));
 return json.images.map(({bufferView,mimeType})=>{
   const {byteOffset=0,byteLength}=json.bufferViews[bufferView],start=28+length+byteOffset;
   return mimeType+':'+binary.subarray(start,start+byteLength).toString('base64');
 }).sort();
}

(async()=>{
 const sourcePath=resolve(process.argv[2]??'work/WoodenBucket-repaired-light.glb');
 const html=resolve(process.argv[3]??'outputs/Cube.html');
 const destination=resolve(process.argv[4]??'work/WoodenBucket-watertight.glb');
 assert.notEqual(sourcePath,destination);
 const browser=await chromium.launch({channel:'chrome'});
 try{
   const page=await browser.newPage({offline:true});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(html).href);
   const button=name=>page.getByRole('button',{name,exact:true});
   const choose=page.waitForEvent('filechooser');
   await button('وارد کردن GLB').click();
   await (await choose).setFiles({name:'WoodenBucket-repaired-light.glb',mimeType:'model/gltf-binary',buffer:await readFile(sourcePath)});
   await page.getByText('WoodenBucket-repaired-light.glb',{exact:true}).waitFor();
   await button('بررسی تداخل سطوح').click();
   await button('پیش‌نمایش ضخیم‌کردن مش باز').click();
   await button('نمای قبل').click();
   await button('نمای بعد').click();
   await button('اعمال ضخیم‌کردن مش باز').click();
   const pending=page.waitForEvent('download');
   await button('خروجی GLB').click();
   const download=await pending;
   assert.equal(await download.failure(),null);
   const output=await readFile(await download.path());
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۴٬۰۹۲ مثلث',{exact:true}).waitFor();

   const source=await readFile(sourcePath);
   const report=await page.evaluate(async({before,after})=>{
     const load=(bytes,name)=>loadGLB(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name));
     const [original,repaired]=await Promise.all([load(before,'Working-bucket.glb'),load(after,'Solid-bucket.glb')]);
     const body=original.analysis.meshes.find(({mesh})=>mesh.name==='wooden_bucket_01');
     const box=new T.Box3().setFromObject(body.mesh),center=box.getCenter(new V()),size=box.getSize(new V());
     const start=box.max.y+size.y*.065, axis=new V(0,-1,0);
     const probes=[];
     for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++)if(x*x+z*z<=4)
       probes.push(new V(center.x+x*size.x*.12,start,center.z+z*size.z*.12));
     function floorHits({analysis}){
       const index=triangleIndex(analysis.points,analysis.triangles),point=new V();
       return probes.map(origin=>{
         const ray=new T.Ray(origin,axis);
         let y=-Infinity;
         index.query(bounds([origin,new V(origin.x,box.min.y-size.y,origin.z)]),1e-9,({corners})=>{
           if(ray.intersectTriangle(...corners,false,point)&&point.y>y)y=point.y;
           return false;
         });
         return Number.isFinite(y)?y:null;
       });
     }
     const initial=await inspectMeshIntersections(original.analysis);
     const final=await inspectMeshIntersections(repaired.analysis);
     const oldFloor=floorHits(original),newFloor=floorHits(repaired);
     return {triangles:[original.analysis.triangleCount,repaired.analysis.triangleCount],
       openEdges:[original.analysis.boundary.length,repaired.analysis.boundary.length],
       collisions:[initial.internal+initial.betweenParts,final.internal+final.betweenParts],
       components:repaired.analysis.components.length,euler:repaired.analysis.componentEuler,
       conflictEdges:repaired.analysis.conflictEdges.length,degenerate:repaired.analysis.degenerateFaces.length,
       validation:repaired.validation,mouth:{samples:probes.length,
         openRays:newFloor.filter(y=>y!==null&&y<box.min.y+size.y*.35).length,
         maxFloorShift:Math.max(...oldFloor.map((y,i)=>Math.abs(y-newFloor[i])))},
       dimensions:repaired.box.getSize(new V()).toArray()};
   },{before:source.toString('base64'),after:output.toString('base64')});
   assert.deepEqual(report.openEdges,[580,0]);
   assert.deepEqual(report.collisions,[2692,0]);
   assert.equal(report.components,1);
   assert.equal(report.conflictEdges+report.degenerate+report.validation.errors,0);
   assert.equal(report.mouth.openRays,report.mouth.samples);
   assert.ok(report.mouth.maxFloorShift<.02);
   assert.deepEqual(imageSignatures(output),imageSignatures(source));
   assert.deepEqual(errors,[]);
   await writeFile(destination,output);
   console.log(JSON.stringify({...report,imagesPreserved:imageSignatures(output).length}));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
