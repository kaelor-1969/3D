const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   const fixture=await page.evaluate(async()=>{
     const root=new THREE.Scene();
     const a=new THREE.Mesh(new THREE.BoxGeometry(2,2,2),new THREE.MeshStandardMaterial({color:0xcd3030}));
     const b=new THREE.Mesh(new THREE.BoxGeometry(2,2,2),new THREE.MeshStandardMaterial({color:0x3344cc}));
     a.name='Left';b.name='Right';b.position.set(.8,.25,.4);
     root.add(a,b);
     const model=createImportedModel('Closed-pair.glb',root,[],null,false);
     const source=await encodeGLB(model);
     const original=await loadGLB(new File([source.binary],'Closed-pair.glb'));
     const scan=await inspectMeshIntersections(original.analysis);
     const result=await previewSolidRepair(original,scan.zones[0].pair,scan);
     if(!result.preview)throw new Error(result.error);
     const {binary,validation}=await encodeGLB(result.preview);
     const after=await loadGLB(new File([binary],'Merged.glb'));
     return {data:Array.from(new Uint8Array(source.binary)),before:scan.betweenParts,after:result.scan.betweenParts,
       triangles:after.analysis.triangleCount,boundaries:after.analysis.boundary.length,
       uv:after.analysis.meshes.every(({mesh})=>mesh.geometry.hasAttribute('uv')),
       materials:after.analysis.meshes.map(({mesh})=>mesh.material.color.getHex()).sort((a,b)=>a-b),validation};
   });
   assert.equal(fixture.before,15);
   assert.equal(fixture.after,0);
   assert.equal(fixture.boundaries,0);
   assert.equal(fixture.uv,true);
   assert.deepEqual(fixture.materials,[0x3344cc,0xcd3030]);
   assert.equal(fixture.validation.errors,0);
   const button=name=>page.getByRole('button',{name,exact:true});
   const chooser=page.waitForEvent('filechooser');
   await button('وارد کردن GLB').click();
   await (await chooser).setFiles({name:'Closed-pair.glb',mimeType:'model/gltf-binary',buffer:Buffer.from(fixture.data)});
   await page.getByText('Closed-pair.glb',{exact:true}).waitFor();
   await page.getByText('فرمان فارسی آفلاین',{exact:true}).click();
   await page.getByLabel('فرمان مدل').fill('تداخل مدل رو چک کن و بعد مثلث‌ها رو نصف کن');
   await button('اجرای فرمان').click();
   await page.locator('details.local-commands').filter({hasText:'فرمان فارسی آفلاین'})
     .getByRole('button',{name:'پیش‌نمایش کاهش مثلث',exact:true}).waitFor();
   await page.getByRole('button',{name:'بررسی تداخل',exact:true}).click();
   await page.getByText('بازبینی ۱ ناحیهٔ تداخل',{exact:true}).click();
   await button('ناحیه ۱ · ۱۵ جفت').click();
   await button('پیش‌نمایش ادغام پوسته‌ها').click();
   await button('اعمال ادغام').click();
   await page.locator('footer').getByText('۳۶ مثلث',{exact:true}).waitFor();
   await button('واگرد آخرین اصلاح').click();
   await page.locator('footer').getByText('۲۴ مثلث',{exact:true}).waitFor();
   await page.getByLabel('فرمان مدل').fill('اول خودتقاطع‌ها رو نشون بده، بعدش مش رو سبک‌تر کن');
   await button('اجرای فرمان').click();
   await page.getByRole('status').filter({hasText:'چند درصد از مثلث‌ها کم شود'}).waitFor();
   await page.getByLabel('فرمان مدل').fill('این مش رو برای یونیتی آماده کن');
   await button('اجرای فرمان').click();
   assert.equal(await page.getByLabel('کاربرد مدل').inputValue(),'realtime');

   await page.getByText('ثبت زمان تحویل',{exact:true}).click();
   await page.getByLabel('نام سفارش یا آزمون').fill('آزمون کنترل‌شده');
   await page.getByLabel('معیار پذیرش خروجی').fill('ادغام مش بسته');
   await button('شروع اندازه‌گیری').click();
   await button('وقفه').click();
   await button('ادامه').click();
   await button('پایان اندازه‌گیری').click();
   await page.getByLabel('اصلاح دستی باقی‌مانده').fill('بررسی ظاهر لبه‌ها');
   const pending=page.waitForEvent('download');
   await button('ثبت خروجی پذیرفته‌شده').click();
   const report=JSON.parse(await readFile(await (await pending).path(),'utf8'));
   assert.equal(report.accepted,true);
   assert.equal(report.modelName,'Closed-pair.glb');
   assert.ok(report.elapsedSeconds>=report.activeSeconds);
   assert.ok(report.activeSeconds>0);
   assert.equal(report.breaks.length,1);
   assert.equal(report.pausedSeconds,report.breaks[0].seconds);
   assert.equal(report.remainingManualWork,'بررسی ظاهر لبه‌ها');

   const controlled=await page.evaluate(async()=>{
     const root=new THREE.Scene(),geometry=new THREE.PlaneGeometry(6,6,6,6);
     const position=geometry.attributes.position;
     const center=24;
     position.setXYZ(center,1.1,.08,0);
     const panel=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x156080}));
     const inside=new THREE.Mesh(new THREE.BoxGeometry(.4,.4,.4),new THREE.MeshStandardMaterial({color:0x775511}));
     inside.position.z=-.6;
     root.add(panel,inside);
     const source=createImportedModel('Known-fold.glb',root,[],null,false);
     const {binary}=await encodeGLB(source);
     const original=await loadGLB(new File([binary],'Known-fold.glb'));
     const initial=await inspectMeshIntersections(original.analysis);
     const repair=await previewLocalIntersectionRepair(original,initial.zones[0]);
     if(!repair.preview)throw new Error(repair.error+JSON.stringify(initial.zones));
     const repairedOutput=await encodeGLB(repair.preview);
     const result=await loadGLB(new File([repairedOutput.binary],'Known-fold-repaired.glb'));
     const scan=await inspectMeshIntersections(result.analysis);
     const preserved=original.analysis.meshes.every(({mesh},i)=>{
       const output=result.analysis.meshes[i].mesh;
       return mesh.material.color.equals(output.material.color)&&
         ['position','normal','uv'].every(name=>mesh.geometry.attributes[name].array.every((value,j)=>
           (i===0&&name==='position'&&Math.floor(j/3)===center)||output.geometry.attributes[name].array[j]===value));
     });
     const restored=result.analysis.meshes[0].mesh.geometry.attributes.position;
     const originalLocation=new THREE.Vector3().fromBufferAttribute(restored,center).length();
     return {source:Array.from(new Uint8Array(binary)),before:initial.internal,after:scan.internal+scan.betweenParts,
       boundaries:[original.analysis.boundary.length,result.analysis.boundary.length],
       preserved,originalLocation,errors:result.validation.errors};
   });
   assert.ok(controlled.before>0);
   assert.equal(controlled.after,0);
   assert.deepEqual(controlled.boundaries,[24,24]);
   assert.equal(controlled.preserved,true);
   assert.ok(controlled.originalLocation<1e-6);
   assert.equal(controlled.errors,0);
   const folded=page.waitForEvent('filechooser');
   await button('وارد کردن GLB').click();
   await (await folded).setFiles({name:'Known-fold.glb',mimeType:'model/gltf-binary',buffer:Buffer.from(controlled.source)});
   await page.getByText('Known-fold.glb',{exact:true}).waitFor();
   await button('بررسی تداخل سطوح').click();
   await page.getByText(/بازبینی .*ناحیهٔ تداخل/).click();
   await page.getByRole('button',{name:/^ناحیه ۱ /}).click();
   await button('پیش‌نمایش ترمیم موضعی').click();
   await button('اعمال ترمیم موضعی').click();
   await button('واگرد آخرین اصلاح').click();
   await button('بررسی تداخل سطوح').click();
   await page.getByText(/بازبینی .*ناحیهٔ تداخل/).waitFor();

   const morph=await page.evaluate(async()=>{
     const root=new THREE.Scene(),geometry=new THREE.PlaneGeometry(2,2,8,8);
     const position=geometry.attributes.position;
     const count=position.count,weights=[],joints=[],deltas=[];
     for(let i=0;i<count;i++){
       const x=position.getX(i),y=position.getY(i);
       weights.push(.5-x*.3,.5+x*.3,0,0);
       joints.push(0,1,0,0);
       deltas.push(0,0,.1*(1+x)*(1+y));
     }
     geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
     geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(joints,4));
     geometry.morphAttributes.position=[new THREE.Float32BufferAttribute(deltas,3)];
     geometry.morphTargetsRelative=true;
     const mesh=new THREE.SkinnedMesh(geometry,new THREE.MeshStandardMaterial());
     mesh.name='MorphPanel';
     const base=new THREE.Bone(),tip=new THREE.Bone();
     tip.name='MovingTip';base.add(tip);mesh.add(base);root.add(mesh);
     mesh.bind(new THREE.Skeleton([base,tip]));
     const clip=new THREE.AnimationClip('Deform',1,[
       new THREE.VectorKeyframeTrack('MovingTip.position',[0,1],[0,0,0,0,0,.25]),
       new THREE.NumberKeyframeTrack('MorphPanel.morphTargetInfluences',[0,1],[0,1])
     ]);
     const original=await loadGLB(new File([await new GLTFExporter().parseAsync(root,{binary:true,animations:[clip]})],'MorphPanel.glb'));
     const panel=original.analysis.meshes[0].mesh;
     panel.geometry=geometryWithoutTriangles(panel.geometry,new Set([54,55,56].map(id=>id*3)));
     const damaged={...original,analysis:analyzeGLB(original.root)};
     const patch=damaged.analysis.rigPatches.map(candidate=>validateRigHole(damaged,candidate)).find(Boolean);
     if(!patch)throw new Error('Expected a multi-face morph and skin repair');
     const refinedPatch=damaged.analysis.rigPatches.map(candidate=>validateRigHole(damaged,candidate,true)).find(Boolean);
     if(!refinedPatch)throw new Error('Expected an interpolated vertex with both skin weights and morph deltas');
     const prepared=prepareGLBRepair(damaged.analysis,refinedPatch);
     const refinedGeometry=prepared.geometry;
     const newWeights=refinedGeometry.getAttribute('skinWeight');
     const last=newWeights.count-1;
     const newMorph=refinedGeometry.morphAttributes.position[0];
     const interpolatedWeights=[newWeights.getX(last),newWeights.getY(last)];
     const refined={faces:refinedPatch.patch.length/3,weights:interpolatedWeights,morph:newMorph.getZ(last)};
     disposeGLBRepair(prepared);
     const output=await encodeGLB(repairGLB(damaged,patch));
     const result=await loadGLB(new File([output.binary],'MorphPanel-repaired.glb'));
     const initial=await loadGLB(new File([await new GLTFExporter().parseAsync(root,{binary:true,animations:[clip]})],'MorphPanel.glb'));
     const attributes=model=>{
       const g=model.analysis.meshes[0].mesh.geometry;
       return JSON.stringify([...Object.values(g.attributes),...Object.values(g.morphAttributes).flat()].map(a=>Array.from(a.array)));
     };
     return {rim:patch.loop.length,poses:patch.poses,triangles:result.analysis.triangleCount,
       loops:[damaged.analysis.loops,result.analysis.loops],attributes:attributes(initial)===attributes(result),
       posed:verifySimplifiedPoses(initial.root,result.root,initial.animations,[0]),errors:result.validation.errors,refined};
   });
   assert.ok(morph.rim>=4);
   assert.equal(morph.poses,4);
   assert.equal(morph.triangles,128);
   assert.deepEqual(morph.loops,[2,1]);
   assert.equal(morph.attributes,true);
   assert.ok(morph.posed.ok&&morph.posed.maximum<1e-6);
   assert.equal(morph.errors,0);
   assert.equal(morph.refined.faces,5);
   assert.ok(morph.refined.weights.every(weight=>weight>0));
   assert.ok(Math.abs(morph.refined.weights.reduce((total,weight)=>total+weight)-1)<1e-6);
   assert.ok(morph.refined.morph>0);

   if(process.argv[3]){
     const data=(await readFile(process.argv[3])).toString('base64');
     const rig=await page.evaluate(async data=>{
       const input=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'CesiumMan.glb');
       const model=await loadGLB(input);
       await MeshoptSimplifier.ready;
       const before=model.analysis.triangleCount;
       const plan=simplifyGLBPlan(model,Math.floor(before*.8));
       if(plan.error)throw new Error(plan.error);
       const edited=applySimplification(model,plan);
       const {binary}=await encodeGLB(edited);
       const after=await loadGLB(new File([binary],'CesiumMan-reduced.glb'));
       const source=await loadGLB(input);
       const roundTrip=verifySimplifiedPoses(source.root,after.root,source.animations,[0]);
       const originalAttributes=source.analysis.meshes[0].mesh.geometry.attributes;
       const damagedMesh=source.analysis.meshes[0].mesh;
       damagedMesh.geometry=geometryWithoutTriangles(damagedMesh.geometry,new Set([6]));
       const damaged={...source,analysis:analyzeGLB(source.root)};
       const patch=damaged.analysis.rigPatches.map(candidate=>validateRigHole(damaged,candidate)).find(Boolean);
       if(!patch)throw new Error('CesiumMan hole did not pass the animation checks');
       const repaired=repairGLB(damaged,patch);
       const buffersEqual=['position','normal','uv','skinIndex','skinWeight'].every(name=>{
         const previous=originalAttributes[name].array,current=damagedMesh.geometry.attributes[name].array;
         return previous.length===current.length&&previous.every((value,i)=>value===current[i]);
       });
       const repairedGLB=await encodeGLB(repaired);
       const restored=await loadGLB(new File([repairedGLB.binary],'CesiumMan-rim.glb'));
       const larger=await loadGLB(input);
       const largerMesh=larger.analysis.meshes[0].mesh;
       largerMesh.geometry=geometryWithoutTriangles(largerMesh.geometry,new Set([2,1755,1754].map(id=>id*3)));
       const largerDamaged={...larger,analysis:analyzeGLB(larger.root)};
       const largerPatch=largerDamaged.analysis.rigPatches.map(candidate=>validateRigHole(largerDamaged,candidate)).find(Boolean);
       if(!largerPatch)throw new Error('CesiumMan five-vertex hole did not pass the animation checks');
       const largerExport=await encodeGLB(repairGLB(largerDamaged,largerPatch));
       const largerRestored=await loadGLB(new File([largerExport.binary],'CesiumMan-five-rim.glb'));
       const largerAttributes=largerRestored.analysis.meshes[0].mesh.geometry.attributes;
       const editBuffers=Object.entries(originalAttributes).every(([name,{array}])=>
         largerMesh.geometry.attributes[name]?.array.length===array.length&&
         array.every((value,i)=>value===largerMesh.geometry.attributes[name].array[i]));
       const roundTripAttributes=Object.fromEntries(Object.entries(originalAttributes).map(([name,{array}])=>{
         const output=largerAttributes[name]?.array;
         return [name,output?.length===array.length?
           array.reduce((max,value,i)=>Math.max(max,Math.abs(value-output[i])),0):null];
       }));
       const rimWeights=originalAttributes.skinWeight;
       const weightVariants=new Set(largerPatch.rigChart.indices.map(id=>
         [0,1,2,3].map(channel=>rimWeights.getComponent(id,channel)).join(','))).size;
       return {before,after:after.analysis.triangleCount,poseCheck:plan.poseCheck,validation:after.validation,
         roundTrip,animationCount:after.animations.length,skin:after.analysis.meshes.some(({mesh})=>mesh.isSkinnedMesh),
         hole:{loops:[damaged.analysis.loops,restored.analysis.loops],poses:patch.poses,buffersEqual,
           triangles:restored.analysis.triangleCount,errors:restored.validation.errors},
         larger:{rim:largerPatch.loop.length,loops:[largerDamaged.analysis.loops,largerRestored.analysis.loops],
           triangles:largerRestored.analysis.triangleCount,editBuffers,roundTripAttributes,weightVariants,
           poseCheck:verifySimplifiedPoses((await loadGLB(input)).root,largerRestored.root,largerRestored.animations,[0]),
           errors:largerRestored.validation.errors}};
     },data);
     assert.ok(rig.after<rig.before);
     assert.equal(rig.poseCheck.poses,4);
     assert.ok(rig.poseCheck.maximum<=.01);
     assert.ok(rig.roundTrip.ok&&rig.roundTrip.maximum<=.01);
     assert.equal(rig.validation.errors,0);
     assert.equal(rig.animationCount,1);
     assert.equal(rig.skin,true);
     assert.deepEqual(rig.hole,{loops:[1,0],poses:3,buffersEqual:true,triangles:4672,errors:0});
     assert.equal(rig.larger.rim,5);
     assert.deepEqual(rig.larger.loops,[1,0]);
     assert.equal(rig.larger.triangles,4672);
     assert.equal(rig.larger.editBuffers,true);
     assert.ok(Object.values(rig.larger.roundTripAttributes).every(value=>value!==null&&value<=1e-6),
       JSON.stringify(rig.larger.roundTripAttributes));
     assert.ok(rig.larger.weightVariants>1);
     assert.ok(rig.larger.poseCheck.ok&&rig.larger.poseCheck.maximum<=.01);
     assert.equal(rig.larger.errors,0);
     console.log(JSON.stringify({rig}));
   }
   if(process.argv[4]){
     const data=(await readFile(process.argv[4])).toString('base64');
     const exterior=await page.evaluate(async data=>{
       const model=await loadGLB(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'Train-exterior-candidate.glb'));
       const {analysis}=model,scan=await inspectMeshIntersections(analysis);
       return {triangles:analysis.triangleCount,openEdges:analysis.boundary.length,conflicts:analysis.conflictEdges.length,
         intersections:scan.internal+scan.betweenParts,validation:model.validation.errors};
     },data);
     assert.deepEqual(exterior,{triangles:288,openEdges:0,conflicts:0,intersections:0,validation:0});
     console.log(JSON.stringify({exterior}));
   }
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({solidPairs:[fixture.before,fixture.after],solidTriangles:fixture.triangles,
     validGLB:fixture.validation.errors===0,timingReport:true,commandPreview:true,undo:true,
     controlled:{...controlled,source:undefined},morph}));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
