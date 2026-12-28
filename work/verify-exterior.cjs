const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true});
   if(process.env.CUBE_TEST_DISABLE_WEBGPU){
     await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));
   }
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   const input=resolve('outputs/Train-Editor.glb');
   const button=name=>page.getByRole('button',{name,exact:true});
   const chooser=page.waitForEvent('filechooser');
   await button('وارد کردن GLB').click();
   await (await chooser).setFiles(input);
   await page.getByText('Train-Editor.glb',{exact:true}).waitFor();
   await page.getByText('فرمان فارسی آفلاین',{exact:true}).click();
   await page.getByLabel('فرمان مدل').fill('میشه اول خودتقاطع‌ها رو نشون بده، در آخر پوستهٔ بیرونی رو بازسازی کن؟');
   await button('اجرای فرمان').click();
   const commandPanel=page.locator('details.local-commands').filter({hasText:'فرمان فارسی آفلاین'});
   await commandPanel.getByRole('button',{name:'بررسی تداخل',exact:true}).click();
   const rebuild=commandPanel.getByRole('button',{name:'پیش‌نمایش بازسازی پوستهٔ بیرونی',exact:true});
   await page.getByRole('button',{name:'پیش‌نمایش بازسازی پوستهٔ بیرونی',exact:true}).nth(1).waitFor();
   await rebuild.click();
   if(process.env.CUBE_TEST_DISABLE_WEBGPU){
     await page.getByText(/مسیر نمونه‌برداری CPU/).waitFor();
   }else if(process.env.CUBE_TEST_REQUIRE_WEBGPU){
     await page.getByText(/مسیر نمونه‌برداری WebGPU/).waitFor();
   }
   await button('نمای قبل').click();
   await button('نمای بعد').click();
   await button('اعمال بازسازی پوستهٔ بیرونی').click();
   const pending=page.waitForEvent('download');
   await button('خروجی GLB').click();
   const binary=await readFile(await (await pending).path());
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۱۹۲ مثلث',{exact:true}).waitFor();
   const result=await page.evaluate(async({source,output,dense})=>{
     const load=(bytes,name)=>loadGLB(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name));
     const [a,b]=await Promise.all([load(source,'Train-Editor.glb'),load(output,'Train-offline.glb')]);
     const before=await inspectMeshIntersections(a.analysis),after=await inspectMeshIntersections(b.analysis);
     const field=exteriorField(a.analysis,1);
     const size=a.box.getSize(new V()).length();
     const inverse=new T.Quaternion().setFromEuler(new T.Euler(.271,.389,.173));
     const center=a.box.getCenter(new V());
     const samples=b.analysis.points.concat(b.analysis.triangles.map(face=>
       face.reduce((point,id)=>point.add(b.analysis.points[id]),new V()).divideScalar(3)));
     const maximum=samples.reduce((value,point)=>Math.max(value,
       Math.sqrt(field.nearest(point.clone().sub(center).applyQuaternion(inverse),size).squared)),0);
     const materialSignature=({analysis})=>[...new Set(analysis.meshes.flatMap(({mesh})=>[mesh.material].flat()
       .map(m=>JSON.stringify([m.name,m.color.toArray(),m.metalness,m.roughness]))))].sort();
     const borders=({analysis})=>analysis.meshes.map(({mesh})=>{
       const {geometry}=mesh,{position,uv}=geometry.attributes;
       const vertex=id=>[position.getX(id),position.getY(id),position.getZ(id),uv.getX(id),uv.getY(id)].join(',');
       return [...indexBoundary(geometry.index.array)].map(edge=>edge.split(',').map(Number).map(vertex).sort().join('|')).sort();
     });
     const reference=await load(dense,'Train-dense.glb');
     const sameChartBorders=JSON.stringify(borders(reference))===JSON.stringify(borders(b));
     return {before:before.internal+before.betweenParts,after:after.internal+after.betweenParts,
       triangles:b.analysis.triangleCount,boundary:b.analysis.boundary.length,conflicts:b.analysis.conflictEdges.length,
       maximum:maximum/size,uv:b.analysis.meshes.every(({mesh})=>mesh.geometry.hasAttribute('uv')),
       materials:JSON.stringify(materialSignature(a))===JSON.stringify(materialSignature(b)),validation:b.validation,
       denseTriangles:reference.analysis.triangleCount,sameChartBorders};
   },{source:await readFile(input,'base64'),output:binary.toString('base64'),
     dense:await readFile(resolve('work/Train-offline-exterior.glb'),'base64')});
   assert.equal(result.before,45);
   assert.equal(result.after,0);
   assert.equal(result.boundary+result.conflicts+result.validation.errors,0);
   assert.equal(result.uv,true);
   assert.equal(result.materials,true);
   assert.ok(result.triangles<result.denseTriangles*.6);
   assert.equal(result.sameChartBorders,true);
   assert.ok(result.maximum<.02);
   assert.deepEqual(errors,[]);
   if(process.argv[3])await writeFile(process.argv[3],binary);
   console.log(JSON.stringify(result));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
