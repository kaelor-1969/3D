const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
   const page=await browser.newPage({offline:true});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   const report=await page.evaluate(async data=>{
     const load=(bytes,name)=>loadGLB(new File([bytes],name));
     const model=await load(Uint8Array.from(atob(data),c=>c.charCodeAt(0)),'Train-Editor.glb');
     const before=await inspectMeshIntersections(model.analysis);
     const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
     if(!adapter||adapter.info.isFallbackAdapter)throw new Error('A hardware WebGPU adapter is required for the benchmark');
     const {vendor,architecture}=adapter.info,runs={cpu:[],gpu:[]},outputs={};
     const quality={};
     // Warm up the graphics driver and the shared JS mesh path before comparing medians.
     for(const backend of ['cpu','gpu','cpu','gpu','gpu','cpu','cpu','gpu']){
       const start=performance.now();
       const result=await previewExteriorRepair(model,before,backend);
       if(result.error)throw new Error(backend+': '+result.error);
       if(result.backend!==backend)throw new Error('Unexpected fallback: '+result.backend);
       const previewMs=performance.now()-start;
       const {binary}=await encodeGLB(result.preview);
       runs[backend].push({...result.timing,previewMs,totalMs:performance.now()-start});
       outputs[backend]=binary;
       quality[backend]={denseTriangles:result.denseTriangles,reduction:result.reduction};
       result.dispose();
     }
     runs.cpu.shift();
     runs.gpu.shift();
     const signatures={};
     const loaded={};
     for(const backend of ['cpu','gpu']){
       const output=await load(outputs[backend],backend+'.glb');
       const {analysis}=output,scan=await inspectMeshIntersections(analysis);
       const digest=await crypto.subtle.digest('SHA-256',outputs[backend]);
       const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
       signatures[backend]={sha256,triangles:analysis.triangleCount,pairs:scan.internal+scan.betweenParts,
         openEdges:analysis.boundary.length,conflicts:analysis.conflictEdges.length,validation:output.validation,
         uv:analysis.meshes.every(({mesh})=>mesh.geometry.hasAttribute('uv')),
         materials:analysis.meshes.map(({mesh:{material:m}})=>[m.name,m.color.getHex(),m.metalness,m.roughness])};
       loaded[backend]=output;
     }
     const positionAndUv=loaded.cpu.analysis.meshes.every(({mesh},i)=>{
       const other=loaded.gpu.analysis.meshes[i]?.mesh;
       const equal=(a,b)=>a?.length===b?.length&&a.every((value,j)=>value===b[j]);
       return other&&equal(mesh.geometry.index.array,other.geometry.index.array)&&['position','uv'].every(name=>
         equal(mesh.geometry.attributes[name].array,other.geometry.attributes[name].array));
     });
     const median=(items,key)=>items.map(run=>run[key]).sort((a,b)=>a-b)[1];
     const times=['samplingMs','triangulationMs','appearanceMs','simplificationMs','validationMs','previewMs','totalMs'];
     const seconds=Object.fromEntries(Object.entries(runs).map(([backend,items])=>[backend,
       Object.fromEntries(times.map(key=>[key,median(items,key)/1000]))]));
     return {before:before.internal+before.betweenParts,adapter:{vendor,architecture},runs,medianSeconds:seconds,
       speedup:Object.fromEntries(Object.keys(seconds.cpu).map(key=>[key,seconds.cpu[key]/seconds.gpu[key]])),
       signatures,positionAndUv,quality};
   },await readFile(resolve('outputs/Train-Editor.glb'),'base64'));
   console.log(JSON.stringify(report));
   assert.equal(report.before,45);
   for(const result of Object.values(report.signatures)){
     assert.equal(result.pairs+result.openEdges+result.conflicts+result.validation.errors,0);
     assert.equal(result.uv,true);
   }
   assert.deepEqual(report.signatures.cpu.materials,report.signatures.gpu.materials);
   assert.deepEqual(report.quality.cpu,report.quality.gpu);
   assert.ok(report.signatures.cpu.triangles<report.quality.cpu.denseTriangles*.6);
   assert.ok(report.quality.cpu.reduction.surfaceRatio<=.0025);
   assert.ok(report.quality.cpu.reduction.uv<=.0125);
   assert.equal(report.positionAndUv,true);
   assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
