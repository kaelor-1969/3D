const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('./browser-test.cjs');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   const button=name=>page.getByRole('button',{name,exact:true});
   async function choose(name,files){
     const pending=page.waitForEvent('filechooser');
     await button(name).click();
     await (await pending).setFiles(files);
   }
   await choose('وارد کردن GLB',resolve('outputs/Cube-duplicate.glb'));
   const duplicate=page.locator('.duplicates [role=status]');
   await duplicate.getByText('۲ مثلث تکراری',{exact:true}).waitFor();
   await page.getByText('فرمان فارسی آفلاین',{exact:true}).click();
   await page.getByLabel('فرمان مدل').fill('مدل رو برای رندر آماده کن');
   await button('اجرای فرمان').click();
   assert.equal(await page.getByLabel('کاربرد مدل').inputValue(),'render');
   await page.getByText('ظاهر متریال، بافت و سایهٔ وصله را در پیش‌نمایش بررسی کنید.',{exact:true}).waitFor();
   await page.getByLabel('فرمان مدل').fill('حذف مثلث‌های تکراری');
   await button('اجرای فرمان').click();
   await button('لغو ترمیم').click();
   assert.match(await duplicate.innerText(),/۲/);
   assert.equal(await button('واگرد آخرین اصلاح').isDisabled(),true);
   await button('اجرای فرمان').click();
   await button('تأیید ترمیم').click();
   assert.match(await duplicate.innerText(),/۰/);
   await button('نمای قبل از اصلاح').click();
   assert.match(await page.locator('.viewport footer').innerText(),/۱۴ مثلث/);
   await button('نمای بعد از اصلاح').click();
   await button('واگرد آخرین اصلاح').click();
   assert.match(await duplicate.innerText(),/۲/);
   const pending=page.waitForEvent('download');
   await button('ذخیرهٔ پروژه').click();
   const project=await pending;
   await choose('OBJ، FBX یا پروژه',{name:'roundtrip.cube',mimeType:'application/octet-stream',
     buffer:await readFile(await project.path())});
   await button('بازانجام اصلاح').waitFor();
   assert.match(await duplicate.innerText(),/۲/);
   await button('بازانجام اصلاح').click();
   assert.match(await duplicate.innerText(),/۰/);
   await button('واگرد آخرین اصلاح').click();
   assert.match(await duplicate.innerText(),/۲/);

   const addons=process.argv.slice(2).map(path=>resolve(path));
   await choose('اصلاح گروهی مدل‌ها',[resolve('outputs/Cube-duplicate.glb'),resolve('outputs/Train-damaged.glb'),...addons]);
   await page.getByText('نتایج اصلاح گروهی',{exact:true}).waitFor();
   assert.equal(await button('دریافت GLB').count(),2+(addons.length?2:0));
   const geometry=await page.evaluate(async()=>{
     const command=parseLocalMeshCommand('کاهش به ۵٬۰۰۰ مثلث');
     if(command?.action!=='simplify'||command.budget!==5000)throw new Error('Persian budget was not parsed');
     const g=new THREE.BufferGeometry();
     g.setAttribute('position',new THREE.Float32BufferAttribute([
       0,0,0,4,0,0,0,4,0,
       .5,.5,0,1,.5,0,.5,1,0,
       2,-1,-1,2,3,-1,2,1,1
     ],3));
     const model=createImportedModel('Overlap.glb',new THREE.Mesh(g,new THREE.MeshStandardMaterial()),[],null,false);
     const before=await inspectMeshIntersections(model.analysis);
     const repair=before.examples.map(pair=>redundantOverlapPlan(model.analysis,pair)).find(Boolean);
     if(!repair)throw new Error('Contained redundant face was not recognized');
     const after=await inspectMeshIntersections(repair(model).analysis);
     const root=new THREE.Group(),material=new THREE.MeshStandardMaterial();
     const fan=new THREE.BufferGeometry();
     fan.setAttribute('position',new THREE.Float32BufferAttribute([
       -2,0,-2,2,0,-2,2,0,2,-2,0,2,0,.6,0
     ],3));
     fan.setIndex([0,1,4,1,2,4,2,3,4,3,0,4]);
     const crossing=new THREE.BufferGeometry();
     crossing.setAttribute('position',new THREE.Float32BufferAttribute([
       -1.5,.3,-1.5,1.5,.3,-1.5,0,.3,1.7
     ],3));
     root.add(new THREE.Mesh(fan,material),new THREE.Mesh(crossing,material));
     const intersecting=createImportedModel('Crossing.glb',root,[],null,false);
     const scan=await inspectMeshIntersections(intersecting.analysis);
     assertIntersection(scan.betweenParts);
     const proposal=intersectionRegionPlan(intersecting,scan.examples[0],0);
     if(!proposal)throw new Error('Intersecting region did not produce a collision-free patch');
     const fixed=await inspectMeshIntersections(repairGLB(intersecting,proposal.plan).analysis);
     return [before.coplanar,after.coplanar,before.betweenParts,after.betweenParts,fixed.betweenParts];

     function assertIntersection(count){
       if(!count)throw new Error('Intersection fixture did not produce any contact');
     }
   });
   assert.deepEqual(geometry,[1,0,2,1,0]);
   assert.deepEqual(errors,[]);
   console.log('Offline project history, comparison, batch and redundant overlap passed.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
