const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('./browser-test.cjs');

function textureImages(binary){
 const length=binary.readUInt32LE(12),json=JSON.parse(binary.subarray(20,20+length));
 return json.images.map(({bufferView,mimeType})=>{
   const {byteOffset=0,byteLength}=json.bufferViews[bufferView],start=28+length+byteOffset;
   return mimeType+':'+binary.subarray(start,start+byteLength).toString('base64');
 }).sort();
}

(async()=>{
 const sourcePath=resolve(process.argv[2]??'work/WoodenBucket-source.glb');
 const html=resolve(process.argv[3]??'outputs/Cube.html');
 const destination=resolve(process.argv[4]??'work/WoodenBucket-repaired-light.glb');
 assert.notEqual(sourcePath,destination);
 const source=await readFile(sourcePath);
 const browser=await chromium.launch({channel:'chrome'});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(html).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const injected=await page.evaluate(async data=>{
     const model=await loadGLB(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'WoodenBucket-source.glb'));
     const owner=model.analysis.meshes.find(({mesh})=>mesh.name==='wooden_bucket_01');
     const {mesh,firstTriangle}=owner,offset=9;
     const missing=repairLoopKey(model.analysis,model.analysis.triangles[firstTriangle+offset/3]);
     mesh.geometry=geometryWithoutTriangles(mesh.geometry,new Set([offset]));
     const analysis=analyzeGLB(model.root);
     const {binary}=await encodeGLB({...model,analysis});
     const damaged=await loadGLB(new File([binary],'WoodenBucket-test-damage.glb'));
     const {manualPatches,quadPatches,rigPatches}=damaged.analysis;
     const patch=[...manualPatches,...quadPatches,...rigPatches].findIndex(candidate=>
       repairLoopKey(damaged.analysis,candidate.loop)===missing&&texturedHolePatch(damaged.analysis,candidate.patch));
     if(patch<0)throw new Error('Textured test hole not found');
     return {bytes:Array.from(new Uint8Array(binary)),patch,missing};
   },source.toString('base64'));

   const button=name=>page.getByRole('button',{name,exact:true});
   async function open(name,bytes){
     const pending=page.waitForEvent('filechooser');
     await button('وارد کردن GLB').click();
     await (await pending).setFiles({name,mimeType:'model/gltf-binary',buffer:bytes});
     await page.getByText(name,{exact:true}).waitFor();
   }
   async function download(){
     const pending=page.waitForEvent('download');
     await button('خروجی GLB').click();
     const file=await pending;
     assert.equal(await file.failure(),null);
     return readFile(await file.path());
   }
   if(process.argv[5]){
     await open('WoodenBucket-source.glb',source);
     await page.locator('canvas').first().screenshot({path:resolve(process.argv[5],'before.png')});
   }
   const damaged=Buffer.from(injected.bytes);
   await open('WoodenBucket-test-damage.glb',damaged);
   await page.getByLabel('جلوگیری از تداخل تازه در کاهش مثلث').check();
   await page.getByText('فرمان فارسی آفلاین',{exact:true}).click();
   const panel=page.locator('details.local-commands').filter({hasText:'فرمان فارسی آفلاین'});
   const step=name=>panel.getByRole('button',{name,exact:true});
   const holeNumber=injected.patch+1;
   const repairStep=step('پیش‌نمایش ترمیم سوراخ '+holeNumber.toLocaleString('fa-IR'));
   const reduceStep=step('پیش‌نمایش کاهش مثلث');
   await page.getByLabel('فرمان مدل').fill(`تداخل مدل رو چک کن و بعد ترمیم سوراخ ${holeNumber} و بعد مش رو سبک‌تر کن`);
   await button('اجرای فرمان').click();
   await panel.getByRole('status').filter({hasText:'چند درصد از مثلث‌ها کم شود'}).waitFor();
   assert.equal(await panel.locator('ol').count(),0);
   assert.equal(await button('واگرد آخرین اصلاح').isDisabled(),true);
   await page.getByLabel('فرمان مدل').fill('۴٬۰۹۲ مثلث');
   await button('اجرای فرمان').click();
   assert.equal(await repairStep.isDisabled(),true);
   assert.equal(await reduceStep.isDisabled(),true);
   await step('بررسی تداخل').click();
   await repairStep.click();
   await page.getByText(/مثلث پیشنهادی · بافت سطح اطراف/).waitFor();
   await page.locator('footer').getByText('۵٬۱۱۵ مثلث',{exact:true}).waitFor();
   assert.equal(await reduceStep.isDisabled(),true);
   assert.equal(await button('واگرد آخرین اصلاح').isDisabled(),true);
   await button('بستن سوراخ انتخاب‌شده').click();
   await page.locator('footer').getByText('۵٬۱۱۶ مثلث',{exact:true}).waitFor();
   const repaired=await download();
   await reduceStep.click();
   await button('لغو پیش‌نمایش').click();
   await page.locator('footer').getByText('۵٬۱۱۶ مثلث',{exact:true}).waitFor();
   await reduceStep.click();
   await button('تأیید کاهش مثلث').click();
   await page.locator('footer').getByText('۴٬۰۹۲ مثلث',{exact:true}).waitFor();
   const output=await download();
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۵٬۱۱۶ مثلث',{exact:true}).waitFor();
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۵٬۱۱۵ مثلث',{exact:true}).waitFor();
   await open('WoodenBucket-repaired-light.glb',output);
   await page.locator('footer').getByText('۴٬۰۹۲ مثلث',{exact:true}).waitFor();
   if(process.argv[5])await page.locator('canvas').first().screenshot({path:resolve(process.argv[5],'after.png')});

   const report=await page.evaluate(async({bytes,missing})=>{
     const models=await Promise.all(bytes.map((data,i)=>loadGLB(new File(
       [Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'Bucket-stage-'+i+'.glb'))));
     const [original,damaged,repaired,output]=models;
     const body=model=>model.analysis.meshes.find(({mesh})=>mesh.name==='wooden_bucket_01');
     const box=new T.Box3().setFromObject(body(original).mesh),center=box.getCenter(new V()),size=box.getSize(new V());
     const mouthSamples=[];
     for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++)if(x*x+z*z<=4)
       mouthSamples.push([center.x+x*size.x*.12,center.z+z*size.z*.12]);
     const mouthHits=model=>{
       const {firstTriangle}=body(model),{points,triangles,meshes}=model.analysis;
       const end=meshes[meshes.indexOf(body(model))+1]?.firstTriangle??triangles.length;
       const faces=triangles.slice(firstTriangle,end).map(face=>face.map(id=>points[id]));
       return mouthSamples.map(([x,z])=>{
         const ray=new T.Ray(new V(x,box.max.y+size.y,z),new V(0,-1,0)),hit=new V();
         let highest=-Infinity;
         for(const triangle of faces)
           if(ray.intersectTriangle(...triangle,false,hit))highest=Math.max(highest,hit.y);
         if(!Number.isFinite(highest))throw new Error('Bucket bottom missing under a mouth sample');
         return highest;
       });
     };
     function audit({analysis,validation}){
       return {triangles:analysis.triangleCount,boundary:analysis.boundary.length,loops:analysis.loops,
         conflicts:analysis.conflictEdges.length,errors:validation.errors,warnings:validation.warnings};
     }
     const geometryKey=({points,triangles},id)=>triangles[id].map(v=>points[v].toArray().join(',')).sort().join('|');
     const hasFace=model=>model.analysis.triangles.some((_,id)=>geometryKey(model.analysis,id)===missing);
     const borders=model=>model.analysis.meshes.map(({mesh})=>{
       const {position,uv}=mesh.geometry.attributes;
       const vertex=id=>[position.getX(id),position.getY(id),position.getZ(id),uv.getX(id),uv.getY(id)].join(',');
       return [...indexBoundary(mesh.geometry.index.array)].map(edge=>edge.split(',').map(vertex).sort().join('|')).sort();
     });
     const materials=model=>model.analysis.meshes.map(({mesh:{material:m}})=>[m.name,m.color.toArray(),
       m.roughness,m.metalness,m.normalScale.toArray(),m.aoMapIntensity,
       ['map','normalMap','roughnessMap','metalnessMap','aoMap'].map(name=>[m[name]?.name,m[name]?.channel])]);
     const contacts=new Set();
     const contactKey=(analysis,a,b)=>[geometryKey(analysis,a),geometryKey(analysis,b)].sort().join(' / ');
     const before=await inspectMeshIntersections(original.analysis,undefined,Infinity,
       (a,b)=>contacts.add(contactKey(original.analysis,a,b)));
     let introduced=0;
     const final=await inspectMeshIntersections(output.analysis,undefined,Infinity,(a,b)=>{
       if(!contacts.has(contactKey(output.analysis,a,b)))introduced++;
     });
     const oldHits=mouthHits(original),newHits=mouthHits(output);
     return {stages:models.map(audit),hole:[hasFace(original),hasFace(damaged),hasFace(repaired)],
       mouth:{samples:mouthSamples.length,before:Math.max(...oldHits),after:Math.max(...newHits),
         rim:box.max.y,maximumDepthChange:Math.max(...oldHits.map((value,i)=>Math.abs(value-newHits[i])))},
       uvBordersEqual:JSON.stringify(borders(original))===JSON.stringify(borders(output)),
       materialsEqual:JSON.stringify(materials(original))===JSON.stringify(materials(output)),
       contacts:{before:[before.internal,before.betweenParts],after:[final.internal,final.betweenParts],introduced},
       shape:verifySimplifiedPoses(repaired.root,output.root,[],[0,1])};
   },{bytes:[source,damaged,repaired,output].map(bytes=>bytes.toString('base64')),missing:injected.missing});
   assert.deepEqual(report.hole,[true,false,true]);
   assert.deepEqual(report.stages.map(stage=>stage.triangles),[5116,5115,5116,4092]);
   assert.deepEqual(report.stages.map(stage=>stage.loops),[32,33,32,32]);
   assert.deepEqual(report.stages.map(stage=>stage.boundary),[580,583,580,580]);
   assert.equal(report.stages[3].errors+report.stages[3].conflicts,0);
   assert.equal(report.contacts.introduced,0);
   assert.deepEqual(report.contacts.after,report.contacts.before);
   assert.ok(report.mouth.after<report.mouth.rim*.4);
   assert.ok(report.mouth.maximumDepthChange<.005);
   assert.equal(report.uvBordersEqual,true);
   assert.equal(report.materialsEqual,true);
   assert.deepEqual(textureImages(source),textureImages(output));
   assert.deepEqual(errors,[]);
   await writeFile(destination,output);
   console.log(JSON.stringify({...report,imagesUnchanged:textureImages(output).length,
     bytes:{source:source.length,output:output.length}}));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
