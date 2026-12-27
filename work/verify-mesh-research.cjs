const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {basename,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true});
   await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
   const fixtures=await page.evaluate(async()=>{
     function sleeve(baffle=false){
       const count=16;
       const rings=[-1,0,1];
       const p=rings.flatMap(y=>Array.from({length:count},(_,i)=>{
         const angle=2*Math.PI*i/count;
         const radius=1+.2*y;
         return [radius*Math.cos(angle),y,radius*Math.sin(angle)];
       }).flat());
       const triangles=[];
       for(let band=0;band<rings.length-1;band++){
         for(let i=0;i<count;i++){
           const a=band*count+i,b=band*count+(i+1)%count;
           triangles.push(a,b,b+count,a,b+count,a+count);
         }
       }
       if(baffle){
         p.push(0,0,0);
         for(let i=0;i<count;i++)triangles.push(count+i,count+(i+1)%count,3*count);
       }
       const g=new THREE.BufferGeometry();
       g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
       g.setIndex(triangles);
       return analyzeGLB(new THREE.Mesh(g,new THREE.MeshStandardMaterial())).quality.counts;
     }
     const data=[
       0,0,0,4e-5,0,0,0,4e-5,0,
       2e-5,-1e-5,-1e-5,2e-5,3e-5,-1e-5,2e-5,1e-5,1e-5,
       5,-1,-1,5,3,-1,5,1,1,
       0,0,0,4,0,0,0,4,0,
       2,-1,-1,2,3,-1,2,1,1,
       1e6,0,0,2e6,0,0,1e6,1e6,0,
     ];
     // Keep the large and tiny crossing tests spatially independent.
     for(let i=27;i<45;i+=3)data[i+1]+=10;
     const g=new THREE.BufferGeometry();
     g.setAttribute('position',new THREE.Float32BufferAttribute(data,3));
     const result=await inspectMeshIntersections(analyzeGLB(new THREE.Mesh(g,new THREE.MeshStandardMaterial())));
     return {through:sleeve(),blocked:sleeve(true),pairs:result.examples,zones:result.zoneCount};
   });
   assert.equal(fixtures.through.opening,2);
   assert.equal(fixtures.blocked.opening,0);
   assert.deepEqual(fixtures.pairs,[[0,1],[3,4]]);
   assert.equal(fixtures.zones,2);
   console.log(JSON.stringify({fixtures}));

   for(const path of process.argv.slice(2)){
     const name=basename(path);
     const bytes=(await readFile(path)).toString('base64');
     const result=await page.evaluate(async({bytes,name})=>{
       let model=await loadGLB(new File([Uint8Array.from(atob(bytes),ch=>ch.charCodeAt(0))],name));
       const {internal,betweenParts,zoneCount,zones}=await inspectMeshIntersections(model.analysis);
       const openings=model.analysis.quality.counts.opening;
       let bunny;
       if(name==='Stanford-Bunny-scan.glb'){
         const patches=[];
         while(model.analysis.loops>0){
           const candidate=model.analysis.manualPatches.find(item=>item.large);
           const plan=candidate&&largeHolePlan(model.analysis,candidate.loop);
           if(!plan)throw new Error('Could not close Bunny rim');
           patches.push({rim:plan.loop.length,swaps:plan.refinement?.swaps??0,
             displacement:plan.refinement?.displacement??0});
           model=repairGLB(model,plan);
         }
         const after=await inspectMeshIntersections(model.analysis);
         const {validation}=await encodeGLB(model);
         bunny={patches,triangles:model.analysis.triangleCount,edges:model.analysis.boundary.length,
           pairs:after.internal+after.betweenParts,errors:validation.errors};
       }
       return {name,internal,betweenParts,zoneCount,largestZone:zones[0]?.count??0,openings,bunny};
     },{bytes,name});
     if(result.bunny){
       assert.equal(result.bunny.patches.length,5);
       assert.ok(result.bunny.patches.some(patch=>patch.swaps>0));
       assert.equal(result.bunny.triangles,69664);
       assert.equal(result.bunny.edges,0);
       assert.equal(result.bunny.pairs,0);
       assert.equal(result.bunny.errors,0);
     }
     if(name==='Lantern.glb')assert.equal(result.openings,2);
     assert.ok(result.zoneCount<=result.internal+result.betweenParts);
     console.log(JSON.stringify(result));
   }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
