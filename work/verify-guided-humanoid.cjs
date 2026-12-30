const assert=require('node:assert/strict');
const {readFile,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

async function run(){
 const output=resolve(process.argv[3]??'outputs');
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1366,height:768}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   const source=await page.evaluate(async()=>{
     const {Manifold}=await loadManifold();
     const parts=[];
     function add(size,position){
       const box=Manifold.cube(size,true);
       parts.push(box,box.translate(position));
     }
     add([.52,.56,.26],[0,1.18,0]);
     add([.21,.27,.21],[0,1.59,0]);
     add([.29,.3,.27],[0,1.78,0]);
     for(const side of [1,-1]){
       add([.41,.15,.17],[side*.40,1.39,0]);
       add([.40,.125,.14],[side*.71,1.39,0]);
       add([.22,.54,.23],[side*.15,.75,0]);
       add([.19,.49,.20],[side*.18,.27,0]);
       add([.21,.13,.3],[side*.18,.08,.065]);
     }
     const union=Manifold.union(parts.filter((_,i)=>i%2===1));
     try{
       const mesh=union.getMesh(),positions=[];
       for(let i=0;i<mesh.vertProperties.length;i+=mesh.numProp)
         positions.push(...mesh.vertProperties.subarray(i,i+3));
       const geometry=new T.BufferGeometry();
       geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
       geometry.setIndex(new T.Uint32BufferAttribute(mesh.triVerts,1));
       geometry.computeVertexNormals();
       const uv=[];
       for(let i=0;i<positions.length;i+=3)uv.push(.5+positions[i]/2,positions[i+1]/2);
       geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
       const root=new T.Group();
       root.add(new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x1ba885})));
       const {binary}=await encodeGLB(createImportedModel('HumanoidReference.glb',root,[],null,false));
       return Array.from(new Uint8Array(binary));
     }finally{union.delete();for(const part of parts)part.delete()}
   });
   const sourcePath=resolve(output,'HumanoidReference.glb');
   await writeFile(sourcePath,Buffer.from(source));
   await page.locator('#model-file').setInputFiles(sourcePath);
   await page.getByText('HumanoidReference.glb',{exact:true}).waitFor();
   const rig=page.locator('.humanoid-rig');
   await rig.locator('summary').click();
   await rig.getByLabel('نقطهٔ راهنما').selectOption('4');
   const diagram=rig.getByRole('group',{name:'نقاط نمای روبه‌رو'});
   const bounds=await diagram.boundingBox();
   await diagram.click({position:{x:bounds.width*.8,y:bounds.height*.31}});
   await rig.getByRole('slider',{name:/پهنای گذار وزن مفصل/}).fill('32');
   await rig.getByRole('button',{name:'پیش‌نمایش خم آرنج و زانو',exact:true}).click();
   const viewport=page.getByRole('article',{name:'پیش‌نمایش خم آرنج و زانو'});
   const surface=viewport.locator('canvas');
   const bent=await surface.screenshot();
   const amount=rig.getByRole('slider',{name:/میزان خم‌شدن/});
   await amount.fill('0');
   const straight=await surface.screenshot();
   assert.equal(bent.equals(straight),false);
   assert.equal(await viewport.getByRole('alert').count(),0);
   await amount.fill('100');
   const pending=page.waitForEvent('download');
   await rig.getByRole('button',{name:'دانلود GLB اسکلت‌دار'}).click();
   const delivery=await pending;
   const path=resolve(output,'GuidedHumanoid.glb');
   await delivery.saveAs(path);
   assert.equal(await delivery.failure(),null);
   await rig.getByRole('button',{name:'بستن پیش‌نمایش خم‌شدن'}).click();
   await page.getByRole('heading',{name:'نمای سه‌بعدی',exact:true}).waitFor();
   const report=await page.evaluate(async({source,output})=>{
     const load=(bytes,name)=>loadGLB(new File([bytes],name),false);
     const original=await load(Uint8Array.from(source),'source.glb');
     const model=await load(Uint8Array.from(atob(output),value=>value.charCodeAt(0)),'rig.glb');
     const mesh=model.analysis.meshes[0].mesh;
     const {position,skinWeight,uv}=mesh.geometry.attributes;
     const pose=()=>Array.from({length:position.count},(_,i)=>mesh.getVertexPosition(i,new V()).toArray());
     const baseline=pose();
     const mixer=new T.AnimationMixer(model.root);
     mixer.clipAction(model.animations[0]).play();mixer.setTime(.6);
     model.root.updateMatrixWorld(true);mesh.skeleton.update();
     const maximum=Math.max(...pose().map((point,i)=>new V(...point).distanceTo(new V(...baseline[i]))));
     const totals=Array.from({length:position.count},(_,i)=>skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i));
     const originalUV=original.analysis.meshes[0].mesh.geometry.attributes.uv;
     return {bones:mesh.skeleton.bones.map(bone=>bone.name),tracks:model.animations[0].tracks.length,
       clip:model.animations[0].name,triangles:[original.analysis.triangleCount,model.analysis.triangleCount],maximum,
       identicalUVs:uv.array.every((value,i)=>value===originalUV.array[i]),sameCount:uv.count===originalUV.count,
       error:Math.max(...totals.map(total=>Math.abs(total-1))),validation:model.validation};
   },{source,output:await readFile(path,'base64')});
   console.log(JSON.stringify(report));
   assert.equal(report.bones.length,15);
   assert.ok(report.bones.includes('Forearm_L')&&report.bones.includes('Shin_R'));
   assert.equal(report.tracks,2);
   assert.equal(report.clip,'Rig_Check');
   assert.equal(report.triangles[0],report.triangles[1]);
   assert.ok(report.maximum>.12);
   assert.ok(report.error<1e-6);
   assert.equal(report.identicalUVs,true);
   assert.equal(report.sameCount,true);
   assert.equal(report.validation.errors,0);
   assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
