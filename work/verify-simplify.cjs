const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {readFileSync,writeFileSync}=require('node:fs');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

function embeddedImages(path){
 const glb=readFileSync(path),length=glb.readUInt32LE(12);
 const json=JSON.parse(glb.subarray(20,20+length));
 return (json.images??[]).map(({mimeType,bufferView})=>{
   const {byteOffset=0,byteLength}=json.bufferViews[bufferView];
   const start=28+length+byteOffset;
   return {mimeType,data:glb.subarray(start,start+byteLength)};
 });
}

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   await page.evaluate(()=>{
     const analyze=analyzeGLB;
     analyzeGLB=root=>{
       const analysis=analyze(root);
       window.simplifyAudits??=new Map();
       const groups=analysis.meshes.flatMap(({mesh})=>{
         const {geometry}=mesh;
         const pos=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
         const count=geometry.index?.count??pos.count;
         const regions=Array.isArray(mesh.material)?geometry.groups:[{start:0,count,materialIndex:0}];
         return regions.map(({start,count,materialIndex})=>{
           const index=Uint32Array.from({length:count},(_,i)=>geometry.index?.getX(start+i)??start+i);
           const vertex=id=>new THREE.Vector3().fromBufferAttribute(pos,id).toArray()
             .concat(uv?[uv.getX(id),uv.getY(id)]:[]).join(',');
           const seam=[...indexBoundary(index)].map(edge=>edge.split(',').map(vertex).sort().join('|')).sort();
           const material=Array.isArray(mesh.material)?mesh.material[materialIndex]:mesh.material;
           return {seam,faces:count/3,vertices:new Set(index).size,material:material.name,baseColor:material.color.toArray(),
             textures:['map','normalMap','metalnessMap','roughnessMap','aoMap','emissiveMap'].filter(name=>material[name])};
         });
       });
       window.simplifyAudits.set(root.uuid,{groups,triangles:analysis.triangleCount,loops:analysis.loops,
         overlaps:analysis.overlappingCount,duplicates:analysis.duplicateCount,
         conflicts:analysis.conflictEdges.length,degenerate:analysis.degenerateFaces.length,
         bounds:bounds(analysis.points).min.toArray().concat(bounds(analysis.points).max.toArray())});
       window.simplifyLast=root.uuid;
       return analysis;
     };
   });
   const btn=name=>page.getByRole('button',{name,exact:true});
   async function open(path,name){
     const pending=page.waitForEvent('filechooser');
     await btn('وارد کردن GLB').click();
     await (await pending).setFiles(path);
     await page.getByText(name,{exact:true}).waitFor();
   }
   const audit=()=>page.evaluate(()=>window.simplifyAudits.get(window.simplifyLast));
   const filename=process.argv[2]??'ToyCar';
   const input=resolve('work',filename+'.glb');
   await open(input,filename+'.glb');
   const before=await audit();
   console.log('Original',JSON.stringify({...before,groups:before.groups.map(({seam,...group})=>({...group,seams:seam.length}))}));
   assert.ok(before.triangles>10000);
   const budget=page.getByLabel('بودجهٔ مثلث');
   const preview=btn('پیش‌نمایش کاهش مثلث');
   const commit=btn('تأیید کاهش مثلث');
   const undo=btn('واگرد آخرین اصلاح');
   const target=Number(process.argv[3]??70000);
   await budget.fill(String(target));
   await preview.click();
   if(await commit.isHidden()){
     await page.locator('.simplify-panel [role=alert], .simplify-panel .repair-actions').waitFor();
     console.log(await page.locator('.simplify-panel').innerText());
   }
   await commit.waitFor();
   const proposed=await audit();
   assert.ok(proposed.triangles<before.triangles);
   assert.ok(proposed.triangles<=target);
   const protection=({groups})=>groups.map(({seam,material,baseColor,textures})=>({seam,material,baseColor,textures}));
   assert.deepEqual(protection(proposed),protection(before));
   const total=(groups,key)=>groups.reduce((sum,group)=>sum+group[key],0);
   assert.ok(total(proposed.groups,'vertices')<total(before.groups,'vertices'));
   assert.deepEqual(proposed.bounds,before.bounds);
   const footer=page.locator('footer');
   const countText=number=>number.toLocaleString('fa-IR')+' مثلث';
   await footer.getByText(countText(proposed.triangles),{exact:true}).waitFor();
   assert.equal(await page.locator('[data-boundary]').count(),0);
   await page.setViewportSize({width:320,height:700});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.setViewportSize({width:1440,height:900});
   await page.screenshot({path:'work/simplify-after.png'});
   await btn('قبل').click();
   await footer.getByText(countText(before.triangles),{exact:true}).waitFor();
   await page.screenshot({path:'work/simplify-before.png'});
   await btn('بعد').click();
   await btn('لغو پیش‌نمایش').click();
   await footer.getByText(countText(before.triangles),{exact:true}).waitFor();
   assert.equal(await undo.isDisabled(),true);
   await preview.click();
   await commit.click();
   assert.deepEqual(await audit(),proposed);
   await undo.click();
   assert.deepEqual(await audit(),before);
   await preview.click();
   await commit.click();
   const downloading=page.waitForEvent('download');
   await btn('خروجی GLB').click();
   const outputName=filename+'-optimized.glb';
   const download=await downloading,output=resolve('work',outputName);
   assert.equal(await download.failure(),null);
   await download.saveAs(output);
   await page.getByText('خروجی GLB آماده شد.',{exact:true}).waitFor();
   await open(output,outputName);
   const restored=await audit();
   assert.ok(restored.bounds.every((value,i)=>Math.abs(value-proposed.bounds[i])<1e-12));
   assert.deepEqual({...restored,bounds:proposed.bounds},proposed);
   assert.deepEqual(errors,[]);
   const inputImages=embeddedImages(input), remainingImages=embeddedImages(output);
   assert.equal(remainingImages.length,inputImages.length);
   for(const {mimeType,data} of inputImages){
     const index=remainingImages.findIndex(image=>image.mimeType===mimeType&&image.data.equals(data));
     assert.ok(index>=0,'Expected an unchanged encoded image in the exported GLB');
     remainingImages.splice(index,1);
   }
   const stats={target,before:before.triangles,after:restored.triangles,
     beforeVertices:total(before.groups,'vertices'),afterVertices:total(restored.groups,'vertices'),
     seamEdges:restored.groups.reduce((sum,group)=>sum+group.seam.length,0),
     materialGroups:restored.groups.length,preservedImages:inputImages.length,
     inputBytes:readFileSync(input).length,outputBytes:readFileSync(output).length};
   writeFileSync('work/simplify-stats.json',JSON.stringify(stats,null,2));
   console.log(JSON.stringify(stats,null,2));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
