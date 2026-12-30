const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('./browser-test.cjs');

async function run(){
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const checks=await page.evaluate(async()=>{
     function analysis(geometry){
       const mesh=new T.Mesh(geometry);
       mesh.updateMatrixWorld(true);
       return analyzeGLB(mesh);
     }
     const before=analysis(new T.BoxGeometry(1,1,1));
     const recessed=analysis(new T.BoxGeometry(1,1,.82));
     const torus=analysis(new T.TorusGeometry(.8,.25,16,32));
     return {
       sameTopology:sameExteriorTopology(before,recessed),
       detectsRecession:!(await exteriorCoverage(before,recessed,Math.sqrt(3))).valid,
       keepsOpening:(await exteriorCoverage(torus,torus,3)).valid
     };
   });
   assert.deepEqual(checks,{sameTopology:true,detectsRecession:true,keepsOpening:true});
   const source=resolve('outputs/Train-damaged.glb');
   await page.locator('#model-file').setInputFiles(source);
   await page.getByText('Train-damaged.glb',{exact:true}).waitFor();
   const button=name=>page.getByRole('button',{name,exact:true});
   await page.getByText('فرمان فارسی آفلاین',{exact:true}).click();
   await page.getByLabel('فرمان مدل').fill('ترمیم سوراخ ۱');
   await button('اجرای فرمان').click();
   await button('بستن سوراخ انتخاب‌شده').click();
   const closedDownload=page.waitForEvent('download');
   await button('خروجی GLB').click();
   const closedInput=await readFile(await (await closedDownload).path(),'base64');
   await button('بررسی تداخل سطوح').click();
   await page.getByText(/درون یک قطعه ۴۵ · بین قطعه‌ها ۰/).waitFor();
   await button('پیش‌نمایش بازسازی پوستهٔ بیرونی').click();
   await page.getByText(/در بررسی چندزاویه‌ای، شکاف یا عقب‌رفتگی تازه پیدا نشد/).waitFor({timeout:90000});
   assert.equal(await page.getByText(/تداخل‌ها با برش روی سطح‌های خود مدل رفع شدند/).count(),0);
   await button('نمای قبل').click();
   await page.locator('footer').getByText('۱۹۲ مثلث',{exact:true}).waitFor();
   await button('نمای بعد').click();
   await button('اعمال بازسازی پوستهٔ بیرونی').click();
   const pending=page.waitForEvent('download');
   await button('دریافت GLB اصلاح‌شده').click();
   const download=await pending;
   if(process.argv[3])await download.saveAs(resolve(process.argv[3]));
   const report=await page.evaluate(async({closedInput,output})=>{
     const read=(data,name)=>loadGLB(new File([Uint8Array.from(atob(data),v=>v.charCodeAt(0))],name));
     const a=await read(closedInput,'Train-closed.glb'),b=await read(output,'Train-surface.glb');
     const scan=await inspectMeshIntersections(b.analysis);
     const diameter=a.box.getSize(new V()).length();
     return {triangles:b.analysis.triangleCount,openEdges:b.analysis.boundary.length,contacts:scan.internal+scan.betweenParts,
       conflicts:b.analysis.conflictEdges.length,validation:b.validation,
       sameTopology:sameExteriorTopology(a.analysis,b.analysis),
       coverage:await exteriorCoverage(a.analysis,b.analysis,diameter)};
   },{closedInput,output:await readFile(await download.path(),'base64')});
   console.log(JSON.stringify(report));
   assert.equal(report.openEdges+report.contacts+report.conflicts+report.validation.errors,0);
   assert.equal(report.sameTopology,true);
   assert.equal(report.coverage.valid,true);
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۱۹۲ مثلث',{exact:true}).waitFor();
   assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
