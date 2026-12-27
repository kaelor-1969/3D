const assert=require('node:assert/strict');
const {writeFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1280,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);

   const sample=await page.evaluate(async ()=>{
     const geometry=new THREE.BoxGeometry(1,1,1);
     const pos=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
     const normals=geometry.getAttribute('normal');
     const outside=[],rim=new Map();
     for(let i=0;i<geometry.index.count;i+=3){
       const ids=[0,1,2].map(offset=>geometry.index.getX(i+offset));
       if(ids.some(id=>pos.getY(id)!==.5)){outside.push(...ids);continue}
       for(let j=0;j<3;j++){
         const a=ids[j],b=ids[(j+1)%3],key=edgeKey(a,b);
         if(rim.has(key))rim.delete(key);
         else rim.set(key,[a,b]);
       }
     }
     geometry.clearGroups();
     geometry.setAttribute('position',new THREE.Float32BufferAttribute([...pos.array,0,.72,0],3));
     geometry.setAttribute('normal',new THREE.Float32BufferAttribute([...normals.array,0,1,0],3));
     geometry.setAttribute('uv',new THREE.Float32BufferAttribute([...uv.array,.5,.5],2));
     geometry.setIndex(outside.concat([...rim.values()].flatMap(([a,b])=>[a,b,pos.count])));
     const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x8dabbc}));
     const data=await new GLTFExporter().parseAsync(mesh,{binary:true});
     return Array.from(new Uint8Array(data));
   });
   const input=resolve('work','Region-damaged.glb');
   writeFileSync(input,Buffer.from(sample));

   await page.evaluate(()=>{
     const read=loadGLB,analyze=analyzeGLB;
     loadGLB=async file=>(window.regionTestModel=await read(file));
     analyzeGLB=root=>{
       const result=analyze(root);
       window.regionTestAnalysis=result;
       window.regionTestTriangles=result.meshes.flatMap(({mesh})=>{
         const {geometry}=mesh,index=geometry.index;
         const pos=geometry.getAttribute('position'),normal=geometry.getAttribute('normal'),uv=geometry.getAttribute('uv');
         return Array.from({length:(index?.count??pos.count)/3},(_,i)=>[0,1,2].map(corner=>{
           const offset=i*3+corner,id=index?.getX(offset)??offset;
           return {
             position:new THREE.Vector3().fromBufferAttribute(pos,id).applyMatrix4(mesh.matrixWorld).toArray(),
             normal:normal?new THREE.Vector3().fromBufferAttribute(normal,id).toArray():null,
             uv:uv?[uv.getX(id),uv.getY(id)]:null
           };
         }));
       });
       return result;
     };
   });
   const btn=name=>page.getByRole('button',{name,exact:true});
   const triangles=()=>page.evaluate(()=>window.regionTestTriangles);
   async function open(path,name){
     const pending=page.waitForEvent('filechooser');
     await btn('وارد کردن GLB').click();
     await (await pending).setFiles(path);
     await page.getByText(name,{exact:true}).waitFor();
   }
   await open(input,'Region-damaged.glb');
   const original=await triangles();
   assert.equal(original.length,14);
   const outside=original.slice(0,10);
   const intersectionError=await page.evaluate(()=>{
     const {regionTestAnalysis,regionTestTriangles}=window;
     const root=window.regionTestModel.root.clone(true);
     const crossing=new THREE.BufferGeometry();
     crossing.setAttribute('position',new THREE.Float32BufferAttribute([
       -.1,.4,-.1, .1,.6,-.1, 0,.6,.1
     ],3));
     root.add(new THREE.Mesh(crossing,new THREE.MeshStandardMaterial()));
     const {error}=regionRepairPlan({analysis:analyzeGLB(root)},[10,11,12,13]);
     Object.assign(window,{regionTestAnalysis,regionTestTriangles});
     return error;
   });
   assert.equal(intersectionError,'سطح پیشنهادی با هندسهٔ بیرون از انتخاب تداخل دارد.');
   const view=page.getByLabel('نمای سه‌بعدی GLB');
   await view.focus();
   for(let i=0;i<11;i++)await view.press('ArrowDown');
   await btn('انتخاب وجه‌ها').click();

   async function clickTriangle(id){
     const {x,y}=await view.evaluate((svg,id)=>{
       const analysis=window.regionTestAnalysis, camera=window.regionTestModel.camera;
       const center=analysis.triangles[id].reduce((sum,vertex)=>sum.add(analysis.points[vertex]),new THREE.Vector3());
       const p=center.divideScalar(3).project(camera);
       const screen=new DOMPoint(p.x*450,-p.y*355).matrixTransform(svg.getScreenCTM());
       return {x:screen.x,y:screen.y};
     },id);
     await page.mouse.click(x,y);
   }
   const preview=btn('پیش‌نمایش جایگزین'), confirm=btn('تأیید جایگزینی');
   const selected=page.locator('[data-region-face]'), proposed=page.locator('[data-region-preview]');
   await clickTriangle(10);
   assert.equal(await preview.isDisabled(),true);
   await clickTriangle(13);
   await preview.click();
   await page.getByText('وجه‌ها باید از طریق لبه به هم وصل باشند.',{exact:true}).waitFor();
   assert.equal(await confirm.count(),0);
   assert.deepEqual(await triangles(),original);
   await clickTriangle(13);
   assert.equal(await selected.count(),1);
   for(const id of [11,12,13])await clickTriangle(id);
   assert.equal(await selected.count(),4);
   await preview.click();
   await page.getByText('۲ مثلث پیشنهادی با رنگ فیروزه‌ای',{exact:true}).waitFor();
   assert.equal(await proposed.count(),2);
   assert.deepEqual(await triangles(),original);
   await page.screenshot({path:'work/region-preview.png'});
   await confirm.click();
   await page.getByText('۴ مثلث با ۲ مثلث جایگزین شد.',{exact:true}).waitFor();
   const repaired=await triangles();
   assert.equal(repaired.length,12);
   assert.deepEqual(repaired.slice(0,10),outside);
   assert.ok(repaired.slice(10).flat().every(corner=>corner.position[1]===.5));

   await btn('واگرد آخرین اصلاح').click();
   assert.deepEqual(await triangles(),original);
   assert.equal(await btn('واگرد آخرین اصلاح').isDisabled(),true);
   await btn('انتخاب وجه‌ها').click();
   for(const id of [10,11,12,13])await clickTriangle(id);
   await preview.click();
   await confirm.click();
   const downloaded=page.waitForEvent('download');
   await btn('خروجی GLB').click();
   const file=await downloaded,output=resolve('work','Region-repaired.glb');
   assert.equal(await file.failure(),null);
   await file.saveAs(output);
   await page.getByText('خروجی GLB آماده شد.',{exact:true}).waitFor();
   await open(output,'Region-repaired.glb');
   assert.equal(await page.locator('.repair [role=status]').innerText(),'۰ حلقهٔ باز');
   assert.equal(await page.locator('.duplicates [role=status]').innerText(),'۰ مثلث تکراری');
   assert.deepEqual(await triangles(),repaired);

   const curvedSample=await page.evaluate(async ()=>{
     const profile=[[-1,0],[-.5,.22],[0,.30],[.5,.22],[1,0],[1.5,-.28]];
     const positions=profile.flatMap(([x,y])=>[x,y,-.7,x,y,.7]);
     const uv=profile.flatMap(([x])=>[(x+1)/2.5,0,(x+1)/2.5,1]);
     const extra=positions.length/3;
     const noisy=[0,1,3].map(id=>new THREE.Vector3(...positions.slice(id*3,id*3+3)))
       .reduce((sum,p)=>sum.add(p),new THREE.Vector3()).divideScalar(3);
     noisy.y+=.0005;
     positions.push(...noisy.toArray());
     uv.push(.5,.5);
     const geometry=new THREE.BufferGeometry();
     geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
     geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
     geometry.setIndex([8,9,11,8,11,10,
       0,1,extra,1,3,extra,3,0,extra,0,3,2,
       2,3,5,2,5,4,4,5,7,4,7,6,6,7,9,6,9,8]);
     geometry.computeVertexNormals();
     const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x8dabbc}));
     return Array.from(new Uint8Array(await new GLTFExporter().parseAsync(mesh,{binary:true})));
   });
   const curvedInput=resolve('work','Region-curved.glb');
   writeFileSync(curvedInput,Buffer.from(curvedSample));
   await open(curvedInput,'Region-curved.glb');
   const curvedOriginal=await triangles();
   assert.equal(curvedOriginal.length,12);
   await view.focus();
   for(let i=0;i<11;i++)await view.press('ArrowDown');
   await btn('انتخاب وجه‌ها').click();
   for(let id=2;id<12;id++)await clickTriangle(id);
   assert.equal(await selected.count(),10);
   await preview.click();
   await page.getByText('برای این مرز، سطح تقریباً تخت و بدون هم‌پوشانی پیدا نشد.',{exact:true}).waitFor();
   await page.getByRole('checkbox',{name:'حفظ انحنا'}).check();
   await preview.click();
   await page.getByText('۸ مثلث پیشنهادی با رنگ فیروزه‌ای',{exact:true}).waitFor();
   await page.getByText(/حد بالای تغییر فرم/).waitFor();
   assert.equal(await proposed.count(),8);
   assert.deepEqual(await triangles(),curvedOriginal);
   await view.focus();
   for(let i=0;i<5;i++)await view.press('ArrowUp');
   await page.screenshot({path:'work/region-curved-preview.png'});
   await confirm.click();
   const curvedRepaired=await triangles();
   assert.equal(curvedRepaired.length,10);
   assert.deepEqual(curvedRepaired.slice(0,2),curvedOriginal.slice(0,2));
   const boundaryPoints=faces=>[...new Set(faces.flat().filter(({position})=>
     Math.abs(position[2])>.69).map(({position})=>position.join(',')))].sort();
   assert.deepEqual(boundaryPoints(curvedRepaired),boundaryPoints(curvedOriginal));
   const peak=Math.max(...curvedOriginal.flat().map(({position})=>position[1]));
   assert.equal(Math.max(...curvedRepaired.flat().map(({position})=>position[1])),peak);
   assert.ok(peak>.29);
   function heightAt(faces,x,z){
     for(const face of faces){
       const [a,b,c]=face.map(({position})=>position);
       const area=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);
       const u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/area;
       const v=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/area;
       if(Math.min(u,v,1-u-v)>=-1e-7)return a[1]*u+b[1]*v+c[1]*(1-u-v);
     }
     throw new Error('Expected a surface at the sample point');
   }
   let maxChange=0;
   for(let i=0;i<=80;i++){
     for(let j=0;j<=40;j++){
       const x=-1+i/40,z=(j/40-.5)*1.399;
       maxChange=Math.max(maxChange,Math.abs(heightAt(curvedOriginal,x,z)-heightAt(curvedRepaired,x,z)));
     }
   }
   assert.ok(maxChange>0&&maxChange<.005*Math.hypot(2,1.4,.3));
   const exportCurved=page.waitForEvent('download');
   await btn('خروجی GLB').click();
   const curvedOutput=resolve('work','Region-curved-repaired.glb');
   await (await exportCurved).saveAs(curvedOutput);
   await page.getByText('خروجی GLB آماده شد.',{exact:true}).waitFor();
   await btn('واگرد آخرین اصلاح').click();
   assert.deepEqual(await triangles(),curvedOriginal);
   await open(curvedOutput,'Region-curved-repaired.glb');
   assert.deepEqual(await triangles(),curvedRepaired);
   assert.equal(await page.locator('.repair [role=status]').innerText(),'۱ حلقهٔ باز');
   assert.equal(await page.locator('.duplicates [role=status]').innerText(),'۰ مثلث تکراری');
   assert.deepEqual(errors,[]);
   console.log('Flat and curved previews non-mutating; 4→2 and 10→8; outside data and curved rim exact; undo and GLB round trips passed.');
   console.log(`Curved profile sample maximum change: ${maxChange.toFixed(6)} model units.`);
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
