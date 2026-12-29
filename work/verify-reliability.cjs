const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true});
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   const checks=await page.evaluate(async()=>{
     const mat=new T.MeshStandardMaterial();
     const face=new T.BufferGeometry();
     face.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
     face.computeVertexNormals();
     const root=new T.Scene(),mirror=new T.Group();mirror.scale.x=-1;
     root.add(new T.Mesh(face,mat),mirror);mirror.add(new T.Mesh(face,mat));
     const mirrored=createImportedModel('mirror.glb',root);
     const {binary}=await encodeGLB(mirrored);
     const reloaded=await loadGLB(new File([binary],'mirror.glb'));
     const mirroredResult=autoRepairGLB(reloaded);

     const geometry=new T.PlaneGeometry(2,2,2,2).toNonIndexed();
     const p=geometry.attributes.position,a=new V().fromBufferAttribute(p,1),b=new V().fromBufferAttribute(p,2);
     p.setXYZ(1,b.x,b.y,b.z);p.setXYZ(2,a.x,a.y,a.z);geometry.computeVertexNormals();
     const plane=new T.Scene();plane.add(new T.Mesh(geometry,mat));
     const reversed=createImportedModel('reversed.glb',plane);
     const selected=modelRepairRecommendations(reversed.analysis).tasks.find(task=>task.id==='winding')?.selected;
     const fixed=cleanMeshGeometry(reversed);
     const fixedFile=await encodeGLB(fixed),round=await loadGLB(new File([fixedFile.binary],'fixed.glb'));
     const corrected=round.analysis.meshes[0].mesh.geometry.attributes.normal;
     const normalsAgree=Array.from({length:corrected.count},(_,i)=>corrected.getZ(i)).every(z=>z>.99);

     const normalBuffer=fixedFile.binary.slice(0),metadata=readGLBMetadata(normalBuffer);
     const def=metadata.json.accessors[metadata.json.meshes[0].primitives[0].attributes.NORMAL];
     const normalView=metadata.json.bufferViews[def.bufferView];
     const start=metadata.binaryStart+8+(normalView.byteOffset??0)+(def.byteOffset??0);
     new Uint8Array(normalBuffer,start,12).fill(0);
     const recovered=await loadGLB(new File([normalBuffer],'zero-normal.glb'));

     const segments=120,grid=new T.PlaneGeometry(12,12,segments,segments),indices=[];
     for(let y=0;y<segments;y++)for(let x=0;x<segments;x++){
       if(x%10===5&&y%10===5)continue;
       const offset=(y*segments+x)*6;
       for(let j=0;j<6;j++)indices.push(grid.index.getX(offset+j));
     }
     grid.setIndex(indices);
     const sheet=new T.Scene();sheet.add(new T.Mesh(grid,mat));
     const input=createImportedModel('sheet.glb',sheet);
     const started=performance.now(),output=await repairInWorker(input);
     const repairMs=Math.round(performance.now()-started);

     const sample=captureMeshRepair(round),states=Array.from({length:10},()=>sample);
     const compact=await encodeCubeProject(round,{undo:states,redo:[]},{});
     const reopened=await loadCubeProject(new File([compact],'compact.cube'));
     const legacyMeta=new TextEncoder().encode(JSON.stringify({version:1,cursor:0,
       steps:[{name:'old.glb',length:fixedFile.binary.byteLength}]}));
     const legacySize=new Uint8Array(4);new DataView(legacySize.buffer).setUint32(0,legacyMeta.length,true);
     const legacy=await loadCubeProject(new File(['CUBEPROJ',legacySize,legacyMeta,fixedFile.binary],'old.cube'));
     const lineCount=boundaryPaths({points:[new V(),new V(1,0,0)],boundary:Array(14700).fill({a:0,b:1}),
       duplicateCount:0,repairableBoundary:new Set()},point=>point.toArray().slice(0,2)).filter(Boolean).length;
     return {mirrored:[mirroredResult.analysis.conflictEdges.length,mirroredResult.analysis.windingFaces.length],selected,
       normalsAgree,normalsRecovered:recovered.validation.normalizedNormals,
       sheet:{input:input.analysis.triangleCount,output:output?.analysis.triangleCount,remaining:output?.analysis.quality.counts.defect,
         milliseconds:repairMs},compact:compact.size,uncompressed:fixedFile.binary.byteLength*11,
       undo:reopened.history.undo.length,legacy:legacy.model.analysis.triangleCount,lineCount};
   });
   assert.deepEqual(checks.mirrored,[0,0]);
   assert.equal(checks.selected,false);
   assert.equal(checks.normalsAgree,true);
   assert.equal(checks.normalsRecovered,1);
   assert.deepEqual([checks.sheet.input,checks.sheet.output,checks.sheet.remaining],[28512,28800,0]);
   assert.ok(checks.compact<checks.uncompressed*.3);
   assert.equal(checks.undo,10);
   assert.equal(checks.legacy,8);
   assert.equal(checks.lineCount,1);

   const button=name=>page.getByRole('button',{name,exact:true});
   const input=page.locator('#model-file');
   await button('بستن سوراخ').click();
   await button('واگرد آخرین اصلاح').click();
   await button('بازانجام اصلاح').click();
   const saving=page.waitForEvent('download');await button('ذخیرهٔ پروژه').click();
   const saved=await readFile(await (await saving).path());
   await input.setInputFiles({name:'builtin.cube',mimeType:'application/octet-stream',buffer:saved});
   await page.locator('footer').getByText('۱۲ مثلث',{exact:true}).waitFor();
   const exporting=page.waitForEvent('download');await button('خروجی GLB').click();
   const exported=await readFile(await (await exporting).path());
   assert.equal(exported.subarray(0,4).toString(),'glTF');

   await input.setInputFiles(resolve('outputs/Cube-duplicate.glb'));
   await page.getByText('Cube-duplicate.glb',{exact:true}).waitFor();
   await button('حذف مثلث‌های تکراری').click();await button('تأیید ترمیم').click();
   let dialog=page.waitForEvent('dialog');
   let action=button('بازگشت به مکعب').click();
   await (await dialog).dismiss();await action;
   await page.getByText('Cube-duplicate.glb',{exact:true}).waitFor();
   dialog=page.waitForEvent('dialog');action=input.setInputFiles(resolve('outputs/Cube-open.glb'));
   await (await dialog).dismiss();await action;
   await page.getByText('Cube-duplicate.glb',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
   const crash=await browser.newPage({offline:true});
   await crash.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   await crash.evaluate(()=>{GLBView=()=>{throw new Error('Intentional viewport test failure')};});
   await crash.locator('#model-file').setInputFiles(resolve('outputs/Cube-closed.glb'));
   await crash.getByRole('alert').filter({hasText:'نمای سه‌بعدی دچار خطا شد'}).waitFor();
   assert.equal(await crash.getByRole('button',{name:'ذخیرهٔ پروژه',exact:true}).isEnabled(),true);
   console.log(JSON.stringify(checks));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
