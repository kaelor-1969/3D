const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

function embeddedImages(buffer){
 const jsonLength=buffer.readUInt32LE(12);
 const json=JSON.parse(buffer.subarray(20,20+jsonLength));
 return (json.images??[]).map(({bufferView,mimeType})=>{
   const {byteOffset=0,byteLength}=json.bufferViews[bufferView];
   const start=28+jsonLength+byteOffset;
   return {mimeType,bytes:buffer.subarray(start,start+byteLength)};
 });
}

async function run(){
 const source=resolve(process.argv[2]);
 const destination=resolve(process.argv[3]);
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(source,'outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const button=name=>page.getByRole('button',{name,exact:true});
   const commands=page.locator('details.local-commands').first();
   await commands.getByText('فرمان فارسی آفلاین',{exact:true}).click();
   async function submit(text){
     await commands.getByLabel('فرمان مدل').fill(text);
     await button('اجرای فرمان').click();
   }
   async function input(filename){
     const selected=page.waitForEvent('filechooser');
     await submit('وارد کردن مدل');
     await (await selected).setFiles(resolve(source,'work',filename));
     await page.getByText(filename,{exact:true}).waitFor();
   }
   async function output(filename){
     const pending=page.waitForEvent('download');
     await commands.getByRole('button',{name:'خروجی GLB',exact:true}).click();
     const download=await pending;
     assert.equal(await download.failure(),null);
     const bytes=await readFile(await download.path());
     await writeFile(resolve(destination,filename),bytes);
     return bytes;
   }
   await input('WoodenBucket-source.glb');
   const count=text=>page.locator('footer').getByText(text,{exact:true}).waitFor();
   const question=commands.getByText(/چند درصد از مثلث‌ها کم شود.*۲۰٪.*۴۰۹۲/);
   await submit('بررسی تداخل و سپس مش رو سبک‌تر کن');
   await question.waitFor();
   await submit('۲۰٪');
   await commands.getByText('کاهش ۲۰٪',{exact:true}).waitFor();
   await commands.getByLabel('جلوگیری از تداخل تازه در فرمان کاهش').check();
   assert.equal(await page.getByLabel('جلوگیری از تداخل تازه در کاهش مثلث',{exact:true}).isChecked(),true);
   await submit('بررسی تداخل و سپس تعداد مثلث‌ها رو کم کن و سپس خروجی GLB');
   await question.waitFor();
   await commands.getByLabel('فرمان مدل').fill('۴');
   assert.equal(await question.isVisible(),true);
   await submit('۴۰۹۲');
   const exportStep=commands.getByRole('button',{name:'خروجی GLB',exact:true});
   const reduceStep=commands.getByRole('button',{name:'پیش‌نمایش کاهش مثلث',exact:true});
   assert.equal(await reduceStep.isDisabled(),true);
   assert.equal(await exportStep.isDisabled(),true);
   await commands.getByRole('button',{name:'بررسی تداخل',exact:true}).click();
   await commands.getByText(/بررسی انجام شد/).waitFor({timeout:60000});
   await count('۵٬۱۱۶ مثلث');
   await reduceStep.click();
   await commands.getByText('۵٬۱۱۶ مثلث ← ۴٬۰۹۲ مثلث',{exact:true}).waitFor({timeout:60000});
   await commands.getByRole('button',{name:'لغو پیش‌نمایش',exact:true}).click();
   await count('۵٬۱۱۶ مثلث');
   assert.equal(await exportStep.isDisabled(),true);
   await reduceStep.click();
   await commands.getByRole('button',{name:'تأیید کاهش مثلث',exact:true}).click({timeout:60000});
   await count('۴٬۰۹۲ مثلث');
   const bucket=await output('bucket-cube.glb');
   await commands.getByText(/خروجی GLB آماده شد/).waitFor();
   assert.equal(await page.getByText('Ensure Tangents',{exact:true}).count(),0);
   await submit('واگرد');
   await count('۵٬۱۱۶ مثلث');
   await input('RobotExpressive.glb');
   await submit('بررسی اسکلت و انیمیشن و سپس خروجی GLB');
   assert.equal(await exportStep.isDisabled(),true);
   await commands.getByRole('button',{name:'بررسی اسکلت و انیمیشن',exact:true}).click();
   await commands.getByText('۴۳ استخوان · ۱۴ کلیپ · ۳ کنترل تغییر شکل',{exact:true}).waitFor();
   await commands.getByText('نام و مدت کلیپ‌ها',{exact:true}).click();
   await commands.getByText('Walking',{exact:true}).waitFor();
   await commands.getByText('Dance',{exact:true}).waitFor();
   const robot=await output('robot-cube.glb');
   await commands.getByText('Ensure Tangents',{exact:true}).waitFor();
   const bucketSource=await readFile(resolve(source,'work/WoodenBucket-source.glb'));
   const report=await page.evaluate(async({bucket,robot})=>{
     const unpack=data=>Uint8Array.from(atob(data),char=>char.charCodeAt(0));
     const read=async(data,name)=>{
       const bytes=unpack(data),model=await loadGLB(new File([bytes],name));
       return {model,bytes};
     };
     const [before,after,base,character]=await Promise.all([
       read(bucket.before,'bucket-source.glb'),read(bucket.after,'bucket-cube.glb'),
       read(robot.before,'robot-source.glb'),read(robot.after,'robot-cube.glb')]);
     function geometryKey(analysis,face){return analysis.triangles[face].map(id=>analysis.points[id].toArray().join(',')).sort().join('|')}
     const contactKey=(analysis,a,b)=>[geometryKey(analysis,a),geometryKey(analysis,b)].sort().join(' / ');
     const contacts=new Set();let introduced=0;
     const originalScan=await inspectMeshIntersections(before.model.analysis,undefined,Infinity,
       (a,b)=>contacts.add(contactKey(before.model.analysis,a,b)));
     const currentScan=await inspectMeshIntersections(after.model.analysis,undefined,Infinity,
       (a,b)=>{if(!contacts.has(contactKey(after.model.analysis,a,b)))introduced++});
     const uvBorders=({analysis})=>analysis.meshes.map(({mesh:{geometry}})=>{
       const {position,uv}=geometry.attributes;
       const vertex=id=>[position.getX(id),position.getY(id),position.getZ(id),uv.getX(id),uv.getY(id)].join(',');
       return [...indexBoundary(geometry.index.array)].map(edge=>edge.split(',').map(vertex).sort().join('|')).sort();
     });
     const clips=m=>m.animations.map(clip=>[clip.name,clip.duration,clip.tracks.length]);
     const skeletons=m=>m.analysis.meshes.filter(({mesh})=>mesh.isSkinnedMesh).map(({mesh})=>mesh.skeleton.bones.map(bone=>bone.name));
     const body=model=>model.analysis.meshes.find(({mesh})=>mesh.name==='wooden_bucket_01');
     const box=new T.Box3().setFromObject(body(before.model).mesh);
     const size=box.getSize(new V()),center=box.getCenter(new V());
     const mouthSamples=[];
     for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++)if(x*x+z*z<=4)
       mouthSamples.push([center.x+x*size.x*.12,center.z+z*size.z*.12]);
     function mouthHits(model){
       const {points,triangles,meshes}=model.analysis;
       const owner=body(model);
       const end=meshes[meshes.indexOf(owner)+1]?.firstTriangle??triangles.length;
       const faces=triangles.slice(owner.firstTriangle,end);
       return mouthSamples.map(([x,z])=>{
         const ray=new T.Ray(new V(x,box.max.y+size.y,z),new V(0,-1,0));
         const hit=new V();
         let highest=-Infinity;
         for(const [a,b,c] of faces)
           if(ray.intersectTriangle(points[a],points[b],points[c],false,hit))highest=Math.max(highest,hit.y);
         return Number.isFinite(highest)&&highest<box.min.y+size.y*.4?highest:null;
       });
     }
     const oldHits=mouthHits(before.model),newHits=mouthHits(after.model);
     return {bucket:{triangles:[before.model.analysis.triangleCount,after.model.analysis.triangleCount],
       openEdges:[before.model.analysis.boundary.length,after.model.analysis.boundary.length],introduced,
       contacts:[originalScan.internal+originalScan.betweenParts,currentScan.internal+currentScan.betweenParts],
       clearMouthSamples:[oldHits,newHits].map(hits=>hits.filter(y=>y!==null).length),
       mouthMaxHeightChange:Math.max(...oldHits.map((value,i)=>Math.abs(value-newHits[i]))),
       uvBordersEqual:JSON.stringify(uvBorders(before.model))===JSON.stringify(uvBorders(after.model)),
       validation:after.model.validation},robot:{
       clips:clips(character.model),sameClips:JSON.stringify(clips(base.model))===JSON.stringify(clips(character.model)),
       sameBones:JSON.stringify(skeletons(base.model))===JSON.stringify(skeletons(character.model)),
       skinMeshes:skeletons(character.model).length,correctedWeights:base.model.validation.normalizedWeights,
       originalErrors:base.model.validation.originalErrors,validation:character.model.validation}};
   },{bucket:{before:bucketSource.toString('base64'),after:bucket.toString('base64')},
     robot:{before:await readFile(resolve(source,'work/RobotExpressive.glb'),'base64'),after:robot.toString('base64')}});
   const originalImages=embeddedImages(bucketSource),editedImages=embeddedImages(bucket);
   report.bucket.preservedImages=originalImages.filter(image=>editedImages.some(candidate=>
     candidate.mimeType===image.mimeType&&candidate.bytes.equals(image.bytes))).length;
   console.log(JSON.stringify(report));
   assert.deepEqual(report.bucket.triangles,[5116,4092]);
   assert.deepEqual(report.bucket.openEdges,[580,580]);
   assert.equal(report.bucket.introduced,0);
   assert.deepEqual(report.bucket.clearMouthSamples,[13,13]);
   assert.ok(report.bucket.mouthMaxHeightChange<0.001);
   assert.equal(report.bucket.uvBordersEqual,true);
   assert.equal(report.bucket.preservedImages,3);
   assert.equal(report.bucket.validation.errors,0);
   assert.equal(report.robot.clips.length,14);
   assert.equal(report.robot.sameClips,true);
   assert.equal(report.robot.sameBones,true);
   assert.ok(report.robot.skinMeshes>0);
   assert.equal(report.robot.validation.errors,0);
   assert.deepEqual(errors,[]);
   await writeFile(resolve(destination,'..','cube-results.json'),JSON.stringify(report,null,2)+'\n');
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
