const assert=require('node:assert/strict');
const {writeFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {createInterface}=require('node:readline');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1280,height:900}});
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   await page.evaluate(()=>{
     const load=loadGLB;
     loadGLB=async file=>(window.scanModel=await load(file));
   });
   const commands=createInterface({input:process.stdin,crlfDelay:Infinity});
   const btn=name=>page.getByRole('button',{name,exact:true});
   let start,result;
   console.log('ready');
   for await(const command of commands){
     if(command==='open'){
       start=performance.now();
       const pending=page.waitForEvent('filechooser');
       await btn('وارد کردن GLB').click();
       await (await pending).setFiles(resolve('work','Stanford-Bunny-scan.glb'));
       await page.getByText('Stanford-Bunny-scan.glb',{exact:true}).waitFor();
       result=await page.evaluate(()=>{
         const {analysis}=window.scanModel, neighbors=new Map(), seen=new Set(), boundarySizes=[];
         for(const {a,b} of analysis.boundary){
           if(!neighbors.has(a))neighbors.set(a,[]);
           if(!neighbors.has(b))neighbors.set(b,[]);
           neighbors.get(a).push(b);
           neighbors.get(b).push(a);
         }
         for(const vertex of neighbors.keys()){
           if(seen.has(vertex))continue;
           const connected=new Set([vertex]);
           for(const id of connected)for(const next of neighbors.get(id))connected.add(next);
           for(const id of connected)seen.add(id);
           boundarySizes.push(connected.size);
         }
         return {triangles:analysis.triangleCount,openLoops:analysis.loops,conflicts:analysis.conflictEdges.length,
           duplicates:analysis.duplicateCount,boundarySizes:boundarySizes.sort((a,b)=>a-b)};
       });
       result.autoDisabled=await btn('اصلاح خودکار').isDisabled();
       result.manualChoices=await page.getByLabel('بررسی سوراخ').count();
       result.importAndReportMs=performance.now()-start;
       await page.getByLabel('نمای سه‌بعدی GLB').focus();
       for(let i=0;i<12;i++)await page.getByLabel('نمای سه‌بعدی GLB').press('ArrowUp');
       await page.screenshot({path:'work/bunny-editor-review.png'});
       console.log(JSON.stringify(result));
       console.log(await page.locator('.mesh-report').innerText());
     }else if(command==='finish'&&result){
       result.reviewElapsedMs=performance.now()-start;
       result.repairedOutput=false;
       writeFileSync('work/bunny-editor-timing.json',JSON.stringify(result,null,2));
       console.log(JSON.stringify(result));
       break;
     }
   }
   commands.close();
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
