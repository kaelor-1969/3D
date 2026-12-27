const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {writeFileSync}=require('node:fs');
const {createInterface}=require('node:readline');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 const page=await browser.newPage({offline:true,viewport:{width:1280,height:900}});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 try{
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   await page.evaluate(()=>{
     const analyze=analyzeGLB;
     analyzeGLB=root=>{
       const analysis=analyze(root);
       window.meshAudit=analysis;
       return analysis;
     };
     window.faceKeys=()=>{
       const {triangles,points}=window.meshAudit;
       const positions=points.map(point=>point.toArray().join(','));
       return triangles.map(face=>{
         const keys=face.map(id=>positions[id]);
         const first=keys.indexOf(keys.reduce((a,b)=>a<b?a:b));
         return [keys[first],keys[(first+1)%3],keys[(first+2)%3]].join('|');
       });
     };
   });
   const btn=name=>page.getByRole('button',{name,exact:true});
   async function open(path,name){
     const chooser=page.waitForEvent('filechooser');
     await btn('وارد کردن GLB').click();
     await (await chooser).setFiles(path);
     await page.getByText(name,{exact:true}).waitFor();
   }
   const start=performance.now();
   await open(resolve('work','Stanford-Bunny-scan.glb'),'Stanford-Bunny-scan.glb');
   await page.evaluate(()=>{window.originalFaces=window.faceKeys()});
   const view=page.getByLabel('نمای سه‌بعدی GLB');
   await view.focus();
   for(let i=0;i<12;i++)await view.press('ArrowUp');
   const loopCount=()=>page.evaluate(()=>window.meshAudit.loops);
   const picker=page.getByLabel('بررسی سوراخ');
   const fill=btn('بستن سوراخ انتخاب‌شده');
   const preview=page.locator('[data-cap-preview]');
   assert.equal(await loopCount(),5);
   const sizes=[80,42,40,39,22];
   async function review(size,remaining){
     const label=await picker.locator('option').filter({hasText:new RegExp(size.toLocaleString('fa-IR')+' رأس')}).innerText();
     await picker.selectOption({label});
     assert.equal(await preview.getAttribute('data-cap-triangles'),String(size-2));
     assert.equal(await preview.getAttribute('data-cap-appearance'),'true');
     assert.equal(await loopCount(),remaining);
     assert.equal(await fill.isEnabled(),true);
   }
   for(const [i,size] of sizes.entries()){
     await review(size,5-i);
     if(i===0&&process.argv.includes('--interactive')){
       await page.screenshot({path:'work/bunny-large-hole-preview.png'});
       console.log('80-vertex preview ready');
       const commands=createInterface({input:process.stdin,crlfDelay:Infinity});
       for await(const command of commands){if(command==='confirm')break}
       commands.close();
     }
     await fill.click();
     assert.equal(await loopCount(),4-i);
   }
   const pending=page.waitForEvent('download');
   await btn('خروجی GLB').click();
   const download=await pending, output=resolve('work','Stanford-Bunny-Cube.glb');
   await download.saveAs(output);
   assert.equal(await download.failure(),null);
   const elapsedMs=performance.now()-start;

   async function audit(expected,loops){
     const result=await page.evaluate(()=>{
       const {originalFaces}=window;
       const faces=window.faceKeys(),keys=new Set(faces);
       const {triangleCount,boundary,duplicateCount,conflictEdges,degenerateFaces}=window.meshAudit;
       return {triangleCount,openEdges:boundary.length,duplicates:duplicateCount,conflicts:conflictEdges.length,
         degenerate:degenerateFaces.length,oldFacesPreserved:originalFaces.every(face=>keys.has(face))};
     });
     assert.equal(await loopCount(),loops);
     assert.equal(result.triangleCount,expected);
     assert.equal(result.oldFacesPreserved,true);
     assert.equal(result.duplicates+result.conflicts+result.degenerate,0);
     return result;
   }
   await audit(69664,0);
   await btn('واگرد آخرین اصلاح').click();
   await audit(69644,1);
   await open(output,'Stanford-Bunny-Cube.glb');
   const result=await audit(69664,0);
   assert.equal(result.openEdges,0);
   const intersections=await page.evaluate(async()=>{
     const scan=await inspectMeshIntersections(window.meshAudit);
     return scan.internal+scan.betweenParts;
   });
   assert.equal(intersections,0);
   assert.deepEqual(errors,[]);
   writeFileSync('work/bunny-large-hole-timing.json',JSON.stringify({elapsedMs,sizes,intersections,...result},null,2));
   console.log(JSON.stringify({elapsedMs,sizes,intersections,...result}));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
