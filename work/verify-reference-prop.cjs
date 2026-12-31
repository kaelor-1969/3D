const assert=require('node:assert/strict');
const {mkdir,readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

// Independent dimensional reference for a standard M24 hex nut.
const size=[.036*2/Math.sqrt(3),.0215,.036];
const directions=[[0,0,1],[1,0,0],[0,1,0],[1,.62,-.78]];

function referenceRenderer(size,directions){
 const resolution=448,half=.033,center=new V(0,size[1]/2,0);
 const renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
 renderer.setSize(resolution,resolution,false);
 renderer.setClearColor(0,0);
 const scene=new T.Scene();
 scene.add(new T.HemisphereLight(0xf1f6ff,0xb5b0a0,1.75));
 const key=new T.DirectionalLight(0xfff4de,1.6);
 key.position.set(2,4,3);
 scene.add(key);
 const camera=new T.OrthographicCamera(-half,half,half,-half,.001,.5);
 function draw(root,index){
   scene.add(root);
   const direction=new V(...directions[index]).normalize();
   camera.up.set(0,index===2?0:1,index===2?-1:0);
   camera.position.copy(center).addScaledVector(direction,.12);
   camera.lookAt(center);
   renderer.render(scene,camera);
   const image=renderer.domElement.toDataURL('image/png').split(',')[1];
   scene.remove(root);
   return image;
 }
 const rings=[
   {radius:.0105,y:0,circle:true},
   {radius:size[0]/2-.002,y:0},
   {radius:size[0]/2,y:.002},
   {radius:size[0]/2,y:size[1]-.002},
   {radius:size[0]/2-.002,y:size[1]},
   {radius:.0105,y:size[1],circle:true},
 ];
 function reference(){
   const points=[],colors=[],faces=[];
   const segments=96;
   for(const ring of rings){
     for(let i=0;i<segments;i++){
       const angle=2*Math.PI*i/segments;
       const localAngle=angle%(Math.PI/3)-Math.PI/6;
       const radius=ring.circle?ring.radius:ring.radius*Math.cos(Math.PI/6)/Math.cos(localAngle);
       points.push(radius*Math.cos(angle),ring.y,radius*Math.sin(angle));
       const color=ring.circle?[.28,.30,.33]:[.44,.47,.51];
       colors.push(...color);
     }
   }
   for(let ring=0;ring<rings.length;ring++){
     for(let i=0;i<segments;i++){
       const j=(i+1)%segments,next=(ring+1)%rings.length;
       const a=ring*segments+i,b=ring*segments+j,c=next*segments+j,d=next*segments+i;
       faces.push(a,d,b,b,d,c);
     }
   }
   const geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
   geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
   geometry.setIndex(faces);
   const flat=geometry.toNonIndexed();
   flat.computeVertexNormals();
   return new T.Mesh(flat,new T.MeshStandardMaterial({vertexColors:true,roughness:.72,side:T.DoubleSide}));
 }
 return {draw,reference,dispose:()=>renderer.dispose()};
}

async function audit(page,bytes,reference,stage){
 const result=await page.evaluate(async({data,reference,size,directions,renderFunction,stage})=>{
   const makeRenderer=(0,eval)('('+renderFunction+')');
   const renderer=makeRenderer(size,directions);
   const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],stage+'.glb');
   const model=await loadGLB(file);
   const {analysis}=model;
   const scan=await inspectMeshIntersections(analysis);
   const bore=[[0,0],[.006,0],[-.006,0],[0,.006],[0,-.006],[.012,0],[-.012,0]].map(([x,z])=>{
     const ray=new T.Ray(new V(x,.08,z),new V(0,-1,0)),hit=new V();
     return !analysis.triangles.some(ids=>ray.intersectTriangle(...ids.map(i=>analysis.points[i]),false,hit));
   });
   const uv=analysis.meshes.map(({mesh})=>{
     const attr=mesh.geometry.getAttribute('uv');
     return Boolean(attr&&attr.count===mesh.geometry.getAttribute('position').count&&
       attr.array.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
   });
   const textures=analysis.meshes.filter(({mesh})=>mesh.material.map);
   const rendered=renderer.draw(model.root,3);
   renderer.dispose();
   async function pixels(base64){
     const image=new Image();
     image.src='data:image/png;base64,'+base64;
     await image.decode();
     const canvas=document.createElement('canvas');
     canvas.width=image.width;canvas.height=image.height;
     const context=canvas.getContext('2d',{willReadFrequently:true});
     context.drawImage(image,0,0);
     return context.getImageData(0,0,canvas.width,canvas.height).data;
   }
   const candidate=await pixels(rendered),expected=await pixels(reference);
   let common=0,combined=0;
   for(let i=3;i<candidate.length;i+=4){
     const a=candidate[i]>=128,b=expected[i]>=128;
     if(a&&b)common++;
     if(a||b)combined++;
   }
   const rings=new Map(),inner=[];
   for(const point of analysis.points){
     const r=Math.hypot(point.x,point.z);
     if(r<.012){inner.push(r);continue}
     const y=Math.round(point.y*1e6);
     rings.set(y,(rings.get(y)??0)+1);
   }
   return {rendered,diagonalIoU:common/combined,bore,triangles:analysis.triangleCount,
     exteriorRings:[...rings.entries()].sort((a,b)=>a[0]-b[0]),
     boreVertices:inner.length,boreRadiusSpread:Math.max(...inner)-Math.min(...inner),
     bounds:model.box.getSize(new V()).toArray(),floor:model.box.min.y,
     openEdges:analysis.boundary.length,contacts:scan.internal+scan.betweenParts,
     conflicts:analysis.conflictEdges.length,degenerate:analysis.degenerateFaces.length,
     components:analysis.componentEuler,validation:model.validation,uv,
     textures:textures.map(({mesh})=>[mesh.material.map.image.width,mesh.material.map.image.height])};
 },{data:bytes.toString('base64'),reference,size,directions,renderFunction:referenceRenderer.toString(),stage});
 const {rendered,...stats}=result;
 return {rendered,stats};
}

async function run(){
 const output=resolve(process.argv[3]??'outputs');
 const baseline=process.argv.includes('--baseline');
 const prism=process.argv.includes('--prism');
 await mkdir(output,{recursive:true});
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1366,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const references=await page.evaluate(({size,directions,code})=>{
     const renderer=(0,eval)('('+code+')')(size,directions);
     const reference=renderer.reference();
     const images=directions.map((_,i)=>renderer.draw(reference,i));
     renderer.dispose();
     return images;
   },{size,directions,code:referenceRenderer.toString()});
   const names=['front','right','top','unseen-reference'];
   for(const [i,name] of names.entries())
     await writeFile(resolve(output,name+'.png'),Buffer.from(references[i],'base64'));

   const panel=page.locator('details.reference-box').filter({hasText:'ساخت حجم از دورخط'});
   await panel.locator('summary').click();
   const labels=['نمای روبه‌رو','نمای راست','نمای بالا'];
   async function upload(i,image=references[i]){
     const label=labels[i];
     await panel.getByLabel('فایل '+label,{exact:true}).setInputFiles({
       name:names[i]+'.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')
     });
     await page.waitForFunction(label=>[...document.images].some(img=>img.alt===label&&img.naturalWidth),label);
   }
   await upload(0);await upload(1);
   for(const [i,label] of ['عرض','ارتفاع','عمق'].entries())
     await panel.getByLabel(label+' (متر)',{exact:true}).fill(String(size[i]));
   if(!baseline){
     await upload(2);
     await panel.getByRole('button',{name:'حذف نمای بالا',exact:true}).click();
     assert.equal(await panel.getByRole('img',{name:labels[2]}).count(),0);
     if(prism){
       await upload(2,references[0]);
       await panel.getByLabel('شکل مقطع').selectOption('prism');
       await panel.getByRole('button',{name:'پیش‌نمایش حجم دورخط',exact:true}).click();
       await panel.getByRole('alert').filter({hasText:'سازگار نیستند'}).waitFor();
     }
     await upload(2);
   }
   await panel.getByRole('button',{name:'پیش‌نمایش حجم دورخط',exact:true}).click();
   const preview=page.getByRole('heading',{name:'پیش‌نمایش حجم دورخط'});
   const previewError=panel.getByRole('alert');
   await preview.or(previewError).waitFor();
   assert.ok(await preview.isVisible(),await previewError.allTextContents());
   assert.equal(await panel.locator('canvas[data-projected-model="true"]').count(),baseline?2:3);
   assert.equal(await page.locator('.viewport').getByRole('alert').count(),0);
   await panel.getByRole('button',{name:'تأیید حجم دورخط',exact:true}).click();
   const previewName=baseline?'two-view':'master';
   async function download(button,name){
     const pending=page.waitForEvent('download',{timeout:120000});
     await button.click();
     await (await pending).saveAs(resolve(output,name));
   }
   await download(page.getByRole('button',{name:'خروجی GLB',exact:true}),previewName+'.glb');
   const files=[previewName];
   if(!baseline){
     const game=panel.locator('details.reference-game');
     await game.locator('summary').click();
     await game.getByRole('button',{name:'بررسی بودجهٔ بازی'}).click();
     const exportGame=game.getByRole('button',{name:'دانلود بستهٔ Godot'});
     await exportGame.or(game.getByRole('alert')).waitFor({timeout:120000});
     assert.ok(await exportGame.isVisible(),await game.innerText());
     await download(exportGame,'M24-Godot.zip');
     const zip=await readFile(resolve(output,'M24-Godot.zip'));
     const bundled=await readFile(resolve(__dirname,'package/examples/jsm/libs/fflate.module.js'));
     const {unzipSync}=await import('data:text/javascript;base64,'+bundled.toString('base64'));
     const packageFiles=unzipSync(zip);
     for(const name of ['near.glb','far.glb','asset.tscn','asset.gd','report.json','README.fa.md'])
       await writeFile(resolve(output,name),packageFiles[name]);
     files.push('near','far');
   }
   const results={};
   for(const name of files){
     const {rendered,stats}=await audit(page,await readFile(resolve(output,name+'.glb')),references[3],name);
     results[name]=stats;
     await writeFile(resolve(output,name+'-unseen.png'),Buffer.from(rendered,'base64'));
     console.log(name,JSON.stringify(stats));
     assert.ok(stats.bounds.every((value,i)=>Math.abs(value-size[i])<.002));
     assert.ok(Math.abs(stats.floor)<.001);
     for(const key of ['openEdges','contacts','conflicts','degenerate'])assert.equal(stats[key],0,key);
     assert.equal(stats.validation.errors,0);
     assert.ok(stats.uv.every(Boolean));
     assert.equal(stats.textures.length,baseline?2:3);
     assert.deepEqual(stats.components,[baseline?2:0]);
     assert.deepEqual(stats.bore,baseline?Array(7).fill(false):[true,true,true,true,true,false,false]);
     if(!baseline)assert.ok(stats.diagonalIoU>.80,JSON.stringify(stats));
     if(prism){
       assert.deepEqual(stats.exteriorRings.map(([,count])=>count),[6,6,6,6]);
       assert.ok(stats.boreVertices>=96&&stats.boreRadiusSpread<.000001);
       assert.ok(stats.diagonalIoU>.98&&stats.triangles<500,JSON.stringify(stats));
     }
   }
   if(!baseline){
     assert.ok(results.near.triangles<=12000&&results.far.triangles<=5000);
     assert.ok(results.far.triangles<results.near.triangles);
     // The nut is symmetric, so verify top-view orientation with an offset opening.
     const orientation=await page.evaluate(async()=>{
       async function view(notch){
         const canvas=document.createElement('canvas');
         canvas.width=canvas.height=128;
         const context=canvas.getContext('2d');
         context.fillRect(12,12,104,104);
         if(notch)context.clearRect(24,83,20,20);
         const image=new Image();
         image.src=canvas.toDataURL('image/png');
         await image.decode();
         return {image,points:[]};
       }
       const side=await view(false),top=await view(true);
       const {model}=createReferenceSilhouette([1,1,1],side,side,false,20,top);
       const {points,triangles}=model.analysis;
       const hit=new V();
       return [.28,-.28].map(z=>{
         const ray=new T.Ray(new V(-.28,2,z),new V(0,-1,0));
         return triangles.some(ids=>ray.intersectTriangle(...ids.map(id=>points[id]),false,hit));
       });
     });
     assert.deepEqual(orientation,[false,true]);
   }
   assert.deepEqual(errors,[]);
   await writeFile(resolve(output,'chrome-report.json'),JSON.stringify({size,results},null,2));
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
