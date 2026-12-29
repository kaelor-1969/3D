const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
const {chromium}=require('./browser-test.cjs');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1200,height:850}});
   page.setDefaultTimeout(10000);
   const errors=[],requests=[];
   page.on('pageerror',error=>errors.push(error.message));
   page.on('request',request=>{if(/^https?:/.test(request.url()))requests.push(request.url())});
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   await page.evaluate(()=>{
     const draw=GLBView;
     GLBView=props=>{
       window.chairModel=props.model;
       return h(draw,props);
     };
     window.readChairSnapshot=()=>{
       const result=window.chairModel.analysis,geometry=result.meshes[0].mesh.geometry;
       return {
         attributes:Object.fromEntries(Object.entries(geometry.attributes).map(([name,attr])=>
           [name,Array.from(attr.array)])),
         indices:Array.from(geometry.index.array),
         bounds:bounds(result.points).min.toArray().concat(bounds(result.points).max.toArray()),
         primitiveCount:result.meshes.length,
         triangles:result.meshes.flatMap(({mesh})=>{
           const {geometry}=mesh,index=geometry.index;
           const position=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
           const normal=geometry.getAttribute('normal');
           const count=index?.count??position.count;
           return Array.from({length:count/3},(_,triangle)=>[0,1,2].map(corner=>{
             const offset=triangle*3+corner,id=index?index.getX(offset):offset;
             return {
               position:new THREE.Vector3().fromBufferAttribute(position,id).applyMatrix4(mesh.matrixWorld).toArray(),
               uv:[uv.getX(id),uv.getY(id)],
               normal:[normal.getX(id),normal.getY(id),normal.getZ(id)]
             };
           }));
         })
       };
     };
   });
   const duplicateStatus=page.locator('.duplicates [role=status]');
   const loopStatus=page.locator('.repair [role=status]');
   const remove=page.getByRole('button',{name:'حذف مثلث‌های تکراری'});
   const patch=page.getByRole('button',{name:'بستن سوراخ',exact:true});
   const auto=page.getByRole('button',{name:'اصلاح خودکار'});
   const undo=page.getByRole('button',{name:'واگرد آخرین اصلاح',exact:true});
   const confirm=page.getByRole('button',{name:'تأیید ترمیم',exact:true});
   async function open(name,directory='outputs'){
     const selection=page.waitForEvent('filechooser');
     await page.getByRole('button',{name:'وارد کردن GLB'}).click();
     await (await selection).setFiles(resolve(directory,name));
     await page.getByText(name,{exact:true}).waitFor();
   }
   const snapshot=()=>page.evaluate(()=>window.readChairSnapshot());
   const screenshot=()=>page.locator('canvas').screenshot();
   await open('Chair-closed.glb');
   assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
   assert.equal(await loopStatus.innerText(),'۰ حلقهٔ باز');
   assert.equal(await auto.isDisabled(),true);
   const reference=await snapshot();
   await open('Chair-damaged.glb');
   assert.equal(await duplicateStatus.innerText(),'۲ مثلث تکراری');
   assert.equal(await loopStatus.innerText(),'۱ حلقهٔ باز');
   assert.equal(await page.locator('[data-boundary]').count(),4);
   assert.equal(await patch.isDisabled(),true);
   const before=await snapshot();
   await remove.click();
   await confirm.click();
   await undo.click();
   assert.equal(await duplicateStatus.innerText(),'۲ مثلث تکراری');
   assert.deepEqual(await snapshot(),before);
   await remove.click();
   await confirm.click();
   assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
   assert.equal(await loopStatus.innerText(),'۱ حلقهٔ باز');
   const afterDuplicates=await snapshot();
   assert.equal(await patch.isDisabled(),true);
   await page.getByText('جزئیات کیفیت مش',{exact:true}).click();
   assert.match(await page.locator('.quality-report').innerText(),/وصلهٔ ردشده در بررسی تداخل\s*۱/);
   await undo.click();
   assert.equal(await loopStatus.innerText(),'۱ حلقهٔ باز');
   assert.deepEqual(await snapshot(),before);
   await auto.click();
   await confirm.click();
   await page.getByText('قبل از اصلاح: ۱ حلقهٔ باز، ۲ مثلث تکراری',{exact:true}).waitFor();
   await page.getByText('بعد از اصلاح: ۱ حلقهٔ باز، ۰ مثلث تکراری',{exact:true}).waitFor();
   assert.equal(await loopStatus.innerText(),'۱ حلقهٔ باز');
   assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
   assert.equal(await page.locator('[data-boundary]').count(),4);
   assert.equal(await auto.isDisabled(),true);
   await undo.click();
   assert.equal(await duplicateStatus.innerText(),'۲ مثلث تکراری');
   assert.equal(await loopStatus.innerText(),'۱ حلقهٔ باز');
   assert.deepEqual(await snapshot(),before);
   assert.equal(await undo.isDisabled(),true);
   await auto.click();
   await confirm.click();
   assert.equal(await patch.isDisabled(),true);
   const after=await snapshot();
   assert.deepEqual(after,afterDuplicates);
   const cleanCount=reference.indices.length;
   const intactIndices=reference.indices.slice(0,78).concat(reference.indices.slice(84));
   assert.equal(before.indices.length,cleanCount);
   assert.equal(after.indices.length,cleanCount-6);
   assert.deepEqual(before.indices.slice(0,-6),intactIndices);
   assert.deepEqual(afterDuplicates.indices,intactIndices);
   assert.deepEqual(afterDuplicates.attributes,before.attributes);
   assert.deepEqual(after.indices,intactIndices);
   assert.deepEqual(after.bounds,reference.bounds);
   for(const [name,values] of Object.entries(before.attributes)){
     assert.deepEqual(after.attributes[name].slice(0,values.length),values);
     assert.deepEqual(after.attributes[name].slice(0,reference.attributes[name].length),reference.attributes[name]);
   }
   const finalView=await screenshot();
   const compareViews=(first,second)=>page.evaluate(async sources=>{
     const pixels=await Promise.all(sources.map(async src=>{
       const image=new Image();
       image.src='data:image/png;base64,'+src;
       await image.decode();
       const canvas=document.createElement('canvas');
       canvas.width=image.width;canvas.height=image.height;
       const ctx=canvas.getContext('2d');
       ctx.drawImage(image,0,0);
       return ctx.getImageData(200,100,520,530).data;
     }));
     let count=0;
     for(let i=0;i<pixels[0].length;i+=4){
       if([0,1,2].some(channel=>Math.abs(pixels[0][i+channel]-pixels[1][i+channel])>2))count++;
     }
     return count;
   },[first.toString('base64'),second.toString('base64')]);
   await page.screenshot({path:'work/chair-collision-blocked.png'});
   const downloadEvent=page.waitForEvent('download');
   await page.getByRole('button',{name:'خروجی GLB',exact:true}).click();
   const download=await downloadEvent;
   assert.equal(download.suggestedFilename(),'Chair-damaged-export.glb');
   assert.equal(await download.failure(),null);
   await download.saveAs(resolve('work','Chair-collision-blocked.glb'));
   await page.getByText('خروجی GLB آماده شد.').waitFor();
   await open('Chair-collision-blocked.glb','work');
   assert.equal(await loopStatus.innerText(),'۱ حلقهٔ باز');
   assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
   assert.equal(await page.locator('[data-boundary]').count(),4);
   assert.equal(await page.locator('[data-duplicate]').count(),0);
   assert.equal(await remove.isDisabled(),true);
   assert.equal(await patch.isDisabled(),true);
   assert.equal(await auto.isDisabled(),true);
   assert.equal(await page.locator('.repair-result').innerText(),'');
   const restored=await snapshot();
   assert.equal(restored.primitiveCount,1);
   assert.equal(restored.triangles.length,170);
   assert.deepEqual(restored.bounds,after.bounds);
   assert.deepEqual(restored.triangles,after.triangles);
   const roundTripDifference=await compareViews(finalView,await screenshot());
   assert.ok(roundTripDifference<20,`Unexpected round-trip render difference: ${roundTripDifference} pixels`);
   await page.screenshot({path:'work/chair-round-trip.png'});
   assert.deepEqual(errors,[]);
   assert.deepEqual(requests,[]);
   console.log(JSON.stringify({triangles:[before.indices.length/3,afterDuplicates.indices.length/3,after.indices.length/3],
     collisionBlocked:true,roundTrip:{triangles:restored.triangles.length,holes:1,duplicates:0,
       positionsNormalsAndUVMatch:true,roundTripDifference}},null,2));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
