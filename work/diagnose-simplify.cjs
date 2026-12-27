const fs=require('node:fs'),path=require('node:path'),url=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
 for(const name of process.argv.slice(2)){
   const file=path.resolve('work',name+'.glb');
   if(!fs.existsSync(file))continue;
   const buffer=fs.readFileSync(file);
   if(buffer.length!==buffer.readUInt32LE(8)){console.log(name,'incomplete',buffer.length,buffer.readUInt32LE(8));continue}
   const page=await browser.newPage({offline:true});
   await page.goto(url.pathToFileURL(path.resolve('outputs/Cube.html')).href);
   await page.evaluate(()=>{const load=loadGLB;loadGLB=async file=>window.diagModel=await load(file);});
   await page.locator('#model-file').setInputFiles(file);
   try{await page.waitForFunction(()=>window.diagModel,{},{timeout:8000})}
   catch{console.log(name,'load error');await page.close();continue}
   const result=await page.evaluate(async()=>{
     await MeshoptSimplifier.ready;
     const m=window.diagModel,a=m.analysis,target=Math.floor(a.triangleCount*.65);
     const p=simplifyGLBPlan(m,target), parts=a.meshes.flatMap(({mesh})=>simplificationParts(mesh,new Set())??[]);
     const detailed=parts.map(part=>{
       const {positions,values,weights,locked}=part.attributes;
       const [candidate,error]=MeshoptSimplifier.simplifyWithAttributes(part.indices,positions,3,values,weights.length,weights,locked,3,.01,['LockBorder']);
       return [part.indices.length/3,candidate.length/3,simplifyPart(part,1).length/3,part.boundary.size,indexBoundary(candidate).size,error];
     });
     return {count:a.triangleCount,loops:a.loops,degenerate:a.degenerateFaces.length,conflicts:a.conflictEdges.length,overlaps:a.overlappingCount,
       parts:detailed, plan:p.error??p.preview.analysis.triangleCount};
   });
   console.log(name,JSON.stringify(result));
   await page.close();
 }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1});
