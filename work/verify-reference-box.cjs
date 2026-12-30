const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

async function run(){
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1366,height:768}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const panel=page.locator('details.reference-box').filter({hasText:'ساخت جعبه از دو نما'});
   await panel.locator('summary').click();
   const btn=name=>page.getByRole('button',{name,exact:true});
   const preview=btn('پیش‌نمایش مدل مرجع');
   assert.equal(await preview.isDisabled(),true);
   const colors=['#e02020','#2060e0'];
   const images=await page.evaluate(colors=>colors.map(color=>{
     const canvas=document.createElement('canvas');
     canvas.width=320;canvas.height=240;
     const context=canvas.getContext('2d');
     context.fillStyle='#ff00ff';
     context.fillRect(0,0,320,240);
     context.fillStyle=color;
     context.fillRect(38,29,244,182);
     context.fillStyle='#ffffff';
     context.fillRect(56,46,68,56);
     return canvas.toDataURL('image/png').split(',')[1];
   }),colors);
   const labels=['نمای روبه‌رو','نمای راست'];
   const corners=[[.15,.16],[.84,.13],[.86,.83],[.13,.86]];
   async function pick(label,points){
     const image=panel.getByRole('img',{name:label,exact:true});
     const box=await image.boundingBox();
     for(const [x,y] of points)await image.click({position:{x:x*box.width,y:y*box.height}});
   }
   for(const [i,label] of labels.entries()){
     await panel.getByLabel('فایل '+label).setInputFiles({
       name:i?'right.png':'front.png',mimeType:'image/png',buffer:Buffer.from(images[i],'base64')
     });
     await page.waitForFunction(label=>[...document.images].some(img=>img.alt===label&&img.naturalWidth),label);
     await pick(label,i?corners:[corners[0],corners[2],corners[1],corners[3]]);
   }
   for(const [label,value] of [['عرض','1.2'],['ارتفاع','0.8'],['عمق','0.6']])
     await panel.getByLabel(label+' (متر)',{exact:true}).fill(value);
   await preview.click();
   await page.getByText(/گوشه‌های هر نما را از بالا چپ/).waitFor();
   await page.getByRole('group',{name:labels[0],exact:true}).getByRole('button',{name:'پاک‌کردن گوشه‌ها'}).click();
   await pick(labels[0],corners);
   await preview.click();
   const heading=page.getByRole('heading',{name:'پیش‌نمایش جعبه'});
   await heading.waitFor();
   assert.equal(await page.locator('.viewport').getByRole('alert').count(),0);
   assert.equal(await btn('خروجی GLB').isDisabled(),true);
   await btn('لغو مدل مرجع').click();
   await heading.waitFor({state:'hidden'});
   await preview.click();
   await btn('تأیید مدل مرجع').click();
   await page.getByText('ReferenceBox.glb',{exact:true}).waitFor();
   const downloading=page.waitForEvent('download');
   await btn('خروجی GLB').click();
   const download=await downloading;
   const path=resolve(process.argv[3]??'outputs/ReferenceBox.glb');
   await download.saveAs(path);
   assert.equal(await download.failure(),null);
   const buffer=require('node:fs').readFileSync(path);
   const report=await page.evaluate(async base64=>{
     const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
     const model=await loadGLB(new File([bytes],'ReferenceBox.glb'));
     const {analysis}=model;
     const scan=await inspectMeshIntersections(analysis);
     const maps=analysis.meshes.flatMap(({mesh})=>{
       if(!mesh.material.map)return [];
       const {normal,position,uv}=mesh.geometry.attributes;
       const ids=[...new Set(mesh.geometry.index.array)];
       const first=ids[0];
       const topV=Math.max(...ids.filter(id=>position.getY(id)>0).map(id=>uv.getY(id)));
       const image=mesh.material.map.image;
       const canvas=document.createElement('canvas');
       canvas.width=image.width;canvas.height=image.height;
       const context=canvas.getContext('2d');
       context.drawImage(image,0,0);
       const pixel=(x,y)=>Array.from(context.getImageData(x,y,1,1).data);
       return [{normal:[normal.getX(first),normal.getY(first),normal.getZ(first)],
         marker:pixel(80,topV>.5?432:80),color:pixel(280,280)}];
     });
     return {dimensions:model.box.getSize(new V()).toArray(),triangles:analysis.triangleCount,
       openEdges:analysis.boundary.length,conflicts:analysis.conflictEdges.length,
       contacts:scan.internal+scan.betweenParts,maps,validation:model.validation};
   },buffer.toString('base64'));
   assert.deepEqual(report.dimensions.map(n=>+n.toFixed(5)),[1.2,.8,.6]);
   assert.equal(report.triangles,12);
   assert.equal(report.openEdges,0);
   assert.equal(report.conflicts,0);
   assert.equal(report.contacts,0);
   assert.equal(report.validation.errors,0);
   assert.deepEqual(report.maps,[
     {normal:[1,0,0],marker:[255,255,255,255],color:[32,96,224,255]},
     {normal:[0,0,1],marker:[255,255,255,255],color:[224,32,32,255]}
   ]);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify(report));
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
