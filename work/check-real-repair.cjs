const path=require('node:path'),url=require('node:url');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
try{const page=await browser.newPage({offline:true});
await page.goto(url.pathToFileURL(path.resolve('outputs/Cube.html')).href);
await page.evaluate(()=>{const load=loadGLB;loadGLB=async file=>window.active=await load(file)});
for(const name of process.argv.slice(2)){
 await page.locator('#model-file').setInputFiles(path.resolve('work',name+'.glb'));
 await page.getByText(name+'.glb',{exact:true}).waitFor();
 console.log(name,await page.evaluate(()=>{
  const a=window.active.analysis;
  return {faces:a.triangleCount,loops:a.loops,automatic:Boolean(a.patch),manual:a.manualPatches.map(p=>p.loop.length),
  duplicates:a.duplicateCount,review:a.reviewBoundaries,degenerate:a.degenerateFaces.length,conflicts:a.conflictEdges.length};
 }));
}
}finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1});
