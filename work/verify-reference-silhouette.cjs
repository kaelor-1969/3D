const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

const fixtures=[
 {name:'step',manual:true,front:[[.15,.85],[.15,.15],[.48,.15],[.48,.45],[.85,.45],[.85,.85]],
   right:[[.15,.85],[.15,.15],[.85,.15],[.85,.85]]},
 {name:'bottle',round:true,front:[[.18,.87],[.18,.39],[.37,.27],[.37,.13],[.63,.13],[.63,.27],[.82,.39],[.82,.87]],
   right:[[.19,.87],[.19,.39],[.39,.27],[.39,.13],[.61,.13],[.61,.27],[.81,.39],[.81,.87]]},
 {name:'asymmetric',front:[[.14,.85],[.14,.15],[.37,.15],[.37,.57],[.66,.57],[.66,.32],[.86,.32],[.86,.85]],
   right:[[.12,.85],[.12,.58],[.28,.58],[.28,.15],[.67,.15],[.67,.38],[.88,.38],[.88,.85]]}
];

async function audit(page,base64,fixture){
 return page.evaluate(async({base64,fixture})=>{
   const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
   const model=await loadGLB(new File([bytes],fixture.name+'.glb'));
   const {analysis}=model;
   const scan=await inspectMeshIntersections(analysis);
   const size=model.box.getSize(new V()).toArray();
   function highest(x,z){
     const ray=new T.Ray(new V(x,2,z),new V(0,-1,0)),hit=new V();
     let y=-1;
     for(const face of analysis.triangles){
       const [a,b,c]=face.map(i=>analysis.points[i]);
       if(ray.intersectTriangle(a,b,c,false,hit))y=Math.max(y,hit.y);
     }
     return y;
   }
   return {size,faces:analysis.triangleCount,boundary:analysis.boundary.length,
     contacts:scan.internal+scan.betweenParts,conflicts:analysis.conflictEdges.length,
     degenerate:analysis.degenerateFaces.length,errors:model.validation.errors,warnings:model.validation.warnings,
     maps:analysis.meshes.filter(({mesh})=>mesh.material.map&&mesh.geometry.getAttribute('uv')).length,
     samples:[highest(-.4,0),highest(.4,0),highest(.52,.25),highest(-.45,.22),highest(0,0),highest(.45,-.22)]};
 },{base64,fixture});
}

async function run(){
 const root=resolve(process.argv[3]??'outputs');
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   for(const fixture of fixtures){
     const page=await browser.newPage({offline:true,viewport:{width:1366,height:768}});
     const errors=[];
     page.on('pageerror',error=>errors.push(error.message));
     await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
     assert.equal(await page.evaluate(()=>navigator.onLine),false);
     const panel=page.locator('details.reference-box').filter({hasText:'ساخت حجم از دورخط دو نما'});
     await panel.locator('summary').click();
     const labels=['نمای روبه‌رو','نمای راست'];
     const shapes=[fixture.front,fixture.right];
     const images=await page.evaluate(({shapes,manual})=>shapes.map((points,i)=>{
       const canvas=document.createElement('canvas');canvas.width=canvas.height=320;
       const context=canvas.getContext('2d');
       if(manual){context.fillStyle='#dddddd';context.fillRect(0,0,320,320)}
       context.beginPath();
       for(const [x,y] of points)context.lineTo(x*320,y*320);
       context.closePath();context.fillStyle=i?'#155ece':'#be3218';context.fill();
       return canvas.toDataURL('image/png').split(',')[1];
     }),{shapes,manual:fixture.manual});
     for(const [i,side] of ['front','right'].entries())
       await writeFile(resolve(root,fixture.name+'-'+side+'.png'),Buffer.from(images[i],'base64'));
     async function upload(){
       for(const [i,label] of labels.entries()){
         await panel.getByLabel('فایل '+label).setInputFiles({
           name:'view-'+i+'.png',mimeType:'image/png',buffer:Buffer.from(images[i],'base64')
         });
         const image=panel.getByRole('img',{name:label});
         await image.waitFor();
         await page.waitForFunction(label=>[...document.images].some(img=>img.alt===label&&img.naturalWidth),label);
       }
     }
     await upload();
     for(const [label,value] of [['عرض','1.2'],['ارتفاع','0.8'],['عمق','0.6']])
       await panel.getByLabel(label+' (متر)',{exact:true}).fill(value);
     if(fixture.round)await panel.getByLabel('شکل مقطع').selectOption('round');
     const button=name=>panel.getByRole('button',{name,exact:true});
     if(fixture.manual){
       await button('پیش‌نمایش حجم دورخط').click();
       await panel.getByRole('alert').filter({hasText:'پس‌زمینهٔ شفاف'}).waitFor();
       for(const [i,label] of labels.entries()){
         const image=panel.getByRole('img',{name:label});
         const box=await image.boundingBox();
         for(const [x,y] of shapes[i])await image.click({position:{x:x*box.width,y:y*box.height}});
       }
     }
     await button('پیش‌نمایش حجم دورخط').click();
     await page.getByRole('heading',{name:'پیش‌نمایش حجم دورخط'}).waitFor();
     assert.equal(await page.locator('.viewport').getByRole('alert').count(),0);
     const overlay=panel.locator('canvas[data-projected-model="true"]');
     assert.equal(await overlay.count(),2);
     const iou=await overlay.evaluateAll((canvases,shapes)=>canvases.map((canvas,i)=>{
       const {width,height}=canvas;
       const rendered=canvas.getContext('2d').getImageData(0,0,width,height).data;
       const target=document.createElement('canvas');target.width=width;target.height=height;
       const context=target.getContext('2d');
       context.beginPath();
       for(const [x,y] of shapes[i])context.lineTo(x*width,y*height);
       context.closePath();context.fill();
       const expected=context.getImageData(0,0,width,height).data;
       let both=0,either=0;
       for(let p=0;p<rendered.length;p+=4){
         const a=rendered[p+3]>60&&rendered[p+1]>180&&rendered[p]<100,b=expected[p+3]>127;
         if(a&&b)both++;
         if(a||b)either++;
       }
       return both/either;
     }),shapes);
     if(fixture.manual){
       const toggle=panel.getByLabel('نمایش حجم روی هر عکس');
       await toggle.uncheck();assert.equal(await overlay.count(),0);
       await toggle.check();assert.equal(await overlay.count(),2);
       await button('لغو حجم دورخط').click();
       await page.getByRole('heading',{name:'نمای سه‌بعدی'}).waitFor();
       await button('پیش‌نمایش حجم دورخط').click();
     }
     let accepted=false;
     if(process.env.CUBE_VERIFY_GAME_ASSET){
       const game=panel.locator('details.reference-game');
       await game.locator('summary').click();
       if(fixture.manual){
         await game.getByLabel('بودجهٔ مدل نزدیک').fill('4000');
         await game.getByRole('button',{name:'بررسی بودجهٔ بازی'}).click();
         await game.getByRole('alert').filter({hasText:'بودجهٔ نزدیک باید بزرگ‌تر باشد'}).waitFor();
         await game.getByLabel('بودجهٔ مدل نزدیک').fill('13');
         await game.getByLabel('بودجهٔ مدل دور').fill('12');
         await game.getByRole('button',{name:'بررسی بودجهٔ بازی'}).click();
         await game.getByRole('alert').filter({hasText:'مدل نزدیک در این بودجه'}).waitFor();
         assert.equal(await game.getByRole('button',{name:'دانلود بستهٔ Godot'}).count(),0);
         await game.getByLabel('بودجهٔ مدل نزدیک').fill('12000');
         await game.getByLabel('بودجهٔ مدل دور').fill('5000');
         await button('تأیید حجم دورخط').click();
         accepted=true;
         assert.equal(await game.getByLabel('بودجهٔ مدل نزدیک').inputValue(),'12000');
       }
       await game.getByRole('button',{name:'بررسی بودجهٔ بازی'}).click();
       const exportGame=game.getByRole('button',{name:'دانلود بستهٔ Godot'});
       const outcome=exportGame.or(game.getByRole('alert'));
       await outcome.waitFor({timeout:120000});
       assert.equal(await exportGame.isVisible(),true,await game.innerText());
       if(!accepted){
         await button('تأیید حجم دورخط').click();
         accepted=true;
         assert.equal(await exportGame.isVisible(),true);
       }
       const pending=page.waitForEvent('download');
       await exportGame.click();
       const delivery=await pending;
       await delivery.saveAs(resolve(root,fixture.name+'-game.zip'));
     }
     if(!accepted)await button('تأیید حجم دورخط').click();
     const pending=page.waitForEvent('download',{timeout:90000});
     await page.getByRole('button',{name:'خروجی GLB',exact:true}).click();
     const download=await pending;
     const path=resolve(root,fixture.name+'.glb');
     await download.saveAs(path);
     const report=await audit(page,await readFile(path,'base64'),fixture);
     console.log(JSON.stringify({fixture:fixture.name,iou,...report}));
     assert.ok(iou.every(x=>x>.92));
     assert.ok(report.size.every((value,i)=>Math.abs(value-[1.2,.8,.6][i])<.035));
     assert.equal(report.boundary,0);
     assert.equal(report.contacts,0);
     assert.equal(report.conflicts,0);
     assert.equal(report.degenerate,0);
     assert.equal(report.errors,0);
     assert.equal(report.maps,2);
     const [left,right,corner,diagonal,middle,otherSide]=report.samples;
     if(fixture.name==='step')assert.ok(left>.77&&right>.41&&right<.50);
     if(fixture.name==='bottle')assert.ok(corner<0&&middle>.77&&left>.40&&left<.69);
     if(fixture.name==='asymmetric')assert.ok(diagonal>.26&&diagonal<.37&&middle>.26&&middle<.37&&
       right>.55&&right<.67&&otherSide>.48&&otherSide<.58);
     assert.deepEqual(errors,[]);
     await page.close();
   }
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
