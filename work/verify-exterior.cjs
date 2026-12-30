const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('./browser-test.cjs');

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
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const input=resolve('outputs/Train-Editor.glb');
   const button=name=>page.getByRole('button',{name,exact:true});
   const chooser=page.waitForEvent('filechooser');
   await button('وارد کردن GLB').click();
   await (await chooser).setFiles(input);
   await page.getByText('Train-Editor.glb',{exact:true}).waitFor();
   const guide=page.getByRole('region',{name:'ترمیم مدل',exact:true});
   const stage=guide.locator('[aria-current=step]');
   const rebuild=guide.getByRole('button',{name:'پیش‌نمایش بازسازی پوستهٔ بیرونی',exact:true});
   assert.equal(await stage.innerText(),'بررسی');
   assert.equal(await rebuild.count(),0);
   await guide.getByRole('button',{name:'بررسی تداخل سطوح',exact:true}).click();
   await guide.getByText(/درون یک قطعه ۴۵ · بین قطعه‌ها ۰/).waitFor();
   assert.equal(await stage.innerText(),'پیش‌نمایش');
   assert.equal(await button('واگرد آخرین اصلاح').isDisabled(),true);
   await guide.getByText('تنظیمات بازسازی',{exact:true}).click();
   await guide.getByLabel('روش ساخت پوسته').selectOption('grid');
   await rebuild.click();
   await page.getByText(/اتصال پوستهٔ ورودی حفظ شد/).waitFor({timeout:90000});
   await page.getByText(/برجستگی‌های ریز روی سطح‌های تخت کمتر شدند/).waitFor();
   if(process.env.CUBE_TEST_DISABLE_WEBGPU){
     await page.getByText(/مسیر نمونه‌برداری CPU/).waitFor();
   }else if(process.env.CUBE_TEST_REQUIRE_WEBGPU){
     await page.getByText(/مسیر نمونه‌برداری WebGPU/).waitFor();
   }
   await button('نمای قبل').click();
   await page.locator('footer').getByText('۱۹۲ مثلث',{exact:true}).waitFor();
   assert.equal(await button('خروجی GLB').isDisabled(),true);
   await button('نمای بعد').click();
   await button('اعمال بازسازی پوستهٔ بیرونی').click();
   assert.equal(await stage.innerText(),'خروجی');
   const pending=page.waitForEvent('download');
   await guide.getByRole('button',{name:'دریافت GLB اصلاح‌شده',exact:true}).click();
   const binary=await readFile(await (await pending).path());
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۱۹۲ مثلث',{exact:true}).waitFor();
   const reopen=page.waitForEvent('filechooser');
   await button('وارد کردن GLB').click();
   await (await reopen).setFiles({name:'Train-command-reopened.glb',mimeType:'model/gltf-binary',buffer:binary});
   await page.getByText('Train-command-reopened.glb',{exact:true}).waitFor();
   await button('بررسی تداخل سطوح').click();
   await page.getByText(/درون یک قطعه ۰ · بین قطعه‌ها ۰/).waitFor();
   const result=await page.evaluate(async({source,output,previous})=>{
     const load=(bytes,name)=>loadGLB(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name));
     const [a,old,b]=await Promise.all([load(source,'Train-Editor.glb'),load(previous,'Train-previous.glb'),load(output,'Train-repaired.glb')]);
     const affected=new Set();
     const before=await inspectMeshIntersections(a.analysis,undefined,Infinity,(first,second)=>{
       affected.add(first);affected.add(second);
     });
     const after=await inspectMeshIntersections(b.analysis);
     const size=a.box.getSize(new V()).length();
     const limit=size*.02;
     const surfaceError=[exteriorDistanceToInput(b.analysis,exteriorField(a.analysis,limit),limit)/size,
       exteriorDistanceToInput(a.analysis,exteriorField(b.analysis,limit),limit)/size];
     const materialSignature=({analysis})=>[...new Set(analysis.meshes.flatMap(({mesh})=>[mesh.material].flat()
       .map(m=>JSON.stringify([m.name,m.color.toArray(),m.metalness,m.roughness]))))].sort();
     const indexes=[a,old,b].map(({analysis})=>triangleIndex(analysis.points,analysis.triangles));
     const coverage={rays:0,missed:[0,0],receded:[0,0]};
     const query=new T.Box3(),hit=new V(),resolution=64;
     // Probe both sides on all three axes. Through-holes and hits behind the front surface
     // can both look like visible gaps even when every mesh edge has two incident faces.
     for(const axis of [0,1,2])for(const sign of [-1,1]){
       const direction=new V().setComponent(axis,sign);
       for(let i=0;i<resolution;i++)for(let j=0;j<resolution;j++){
         const start=new V().setComponent(axis,(sign>0?a.box.min:a.box.max).getComponent(axis)-sign*size);
         for(const [k,id] of [[(axis+1)%3,i],[(axis+2)%3,j]]){
           const min=a.box.min.getComponent(k),max=a.box.max.getComponent(k);
           start.setComponent(k,min+(id+.5)*(max-min)/resolution);
         }
         query.setFromPoints([start,start.clone().addScaledVector(direction,size*3)]);
         const ray=new T.Ray(start,direction);
         const [original,...depths]=indexes.map(index=>{
           let depth=Infinity;
           index.query(query,0,({corners})=>{
             if(ray.intersectTriangle(...corners,false,hit))depth=Math.min(depth,hit.distanceTo(start));
             return false;
           });
           return depth;
         });
         if(!Number.isFinite(original))continue;
         coverage.rays++;
         for(const [k,depth] of depths.entries()){
           if(!Number.isFinite(depth))coverage.missed[k]++;
           else if(depth-original>size*.018)coverage.receded[k]++;
         }
       }
     }
     const angles=[],ranges=[],triangle=new T.Triangle(),creases=[],edges=new Map();
     const angle=(first,second)=>Math.acos(T.MathUtils.clamp(first.dot(second),-1,1))*180/Math.PI;
     function sampleSurface(point,normal){
       const start=point.clone().addScaledVector(normal,size*.025),direction=normal.clone().negate();
       const ray=new T.Ray(start,direction);
       query.setFromPoints([start,point.clone().addScaledVector(direction,size*.025)]);
       let depth=size*.05,planeNormal=null;
       indexes[2].query(query,0,({corners})=>{
         if(!ray.intersectTriangle(...corners,false,hit))return false;
         const candidate=hit.distanceTo(start);
         if(candidate<depth){
           depth=candidate;
           planeNormal=triangle.set(...corners).getNormal(new V());
         }
         return false;
       });
       return {depth,normal:planeNormal};
     }
     for(const [id,face] of a.analysis.triangles.entries()){
       if(affected.has(id))continue;
       const [p,q,r]=face.map(vertex=>a.analysis.points[vertex]);
       triangle.set(p,q,r);
       if(triangle.getArea()<size**2*.0002)continue;
       const normal=triangle.getNormal(new V()),depths=[];
       for(const [i,vertex] of face.entries()){
         const next=face[(i+1)%3],key=edgeKey(vertex,next);
         if(!edges.has(key))edges.set(key,{ends:[a.analysis.points[vertex],a.analysis.points[next]],sides:[]});
         const edge=edges.get(key);
         edge.sides.push({normal,opposite:a.analysis.points[face[(i+2)%3]],
           altitude:2*triangle.getArea()/edge.ends[0].distanceTo(edge.ends[1])});
       }
       for(let i=2;i<=8;i++)for(let j=2;j<=10-i;j++){
         const point=p.clone().multiplyScalar(i/12).addScaledVector(q,j/12).addScaledVector(r,1-(i+j)/12);
         const sample=sampleSurface(point,normal);
         depths.push(sample.depth/size);
         angles.push(sample.normal?angle(normal,sample.normal):180);
       }
       ranges.push(Math.max(...depths)-Math.min(...depths));
     }
     for(const {ends:[p,q],sides} of edges.values()){
       if(sides.length!==2||p.distanceTo(q)<size*.06||sides.some(side=>side.altitude<size*.05))continue;
       const original=angle(sides[0].normal,sides[1].normal);
       if(original<40||original>130)continue;
       for(const t of [.3,.5,.7]){
         const point=p.clone().lerp(q,t);
         const observed=sides.map(({normal,opposite})=>sampleSurface(point.clone().lerp(opposite,.2),normal).normal);
         creases.push(observed.some(normal=>!normal)?180:Math.abs(original-angle(...observed)));
       }
     }
     const percentile=(data,ratio)=>data.sort((x,y)=>x-y)[Math.floor((data.length-1)*ratio)];
     const planarity={samples:angles.length,medianAngle:percentile(angles,.5),p95Angle:percentile(angles,.95),
       p95DepthRange:percentile(ranges,.95),creaseSamples:creases.length,p95CreaseError:percentile(creases,.95)};
     return {before:before.internal+before.betweenParts,after:after.internal+after.betweenParts,
       triangles:b.analysis.triangleCount,boundary:b.analysis.boundary.length,conflicts:b.analysis.conflictEdges.length,
       surfaceError,coverage,planarity,topology:[a.analysis.componentEuler,old.analysis.componentEuler,b.analysis.componentEuler],
       uv:b.analysis.meshes.every(({mesh})=>mesh.geometry.hasAttribute('uv')),
       materials:JSON.stringify(materialSignature(a))===JSON.stringify(materialSignature(b)),validation:b.validation,
     };
   },{source:await readFile(input,'base64'),output:binary.toString('base64'),
     previous:await readFile(resolve('work/Train-lightweight-exterior.glb'),'base64')});
   assert.equal(result.before,45);
   assert.equal(result.after,0);
   assert.equal(result.boundary+result.conflicts+result.validation.errors,0);
   assert.equal(result.uv,true);
   assert.equal(result.materials,true);
   assert.deepEqual(result.topology[0],[2]);
   assert.ok(result.topology[1].length>1);
   assert.deepEqual(result.topology[2],result.topology[0]);
   assert.ok(result.surfaceError.every(ratio=>Number.isFinite(ratio)&&ratio<.02));
   assert.ok(result.coverage.missed[0]>0&&result.coverage.receded[0]>0);
   assert.equal(result.coverage.missed[1]+result.coverage.receded[1],0);
   assert.ok(result.planarity.samples>4000);
   assert.ok(result.planarity.medianAngle<.5&&result.planarity.p95Angle<7,JSON.stringify(result.planarity));
   assert.ok(result.planarity.p95DepthRange<.004);
   assert.ok(result.planarity.creaseSamples>=100&&result.planarity.p95CreaseError<6,JSON.stringify(result.planarity));
   assert.deepEqual(errors,[]);
   if(process.argv[3])await writeFile(process.argv[3],binary);
   console.log(JSON.stringify(result));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
