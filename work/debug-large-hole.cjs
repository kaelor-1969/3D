function diagnose(f,s){
 if(f!=='large-hole')return s;
 return s.replace("const rim=new Set","const debug=loop.length===80;if(debug)console.log('normal',normal.toArray());const rim=new Set")
 .replace("if(!faces)break;","if(!faces){if(debug)console.log('projection');break;}")
 .replace("})))continue;","}))){if(debug)console.log('diagonal');continue;}")
 .replace("if(regionIntersectsModel(patch,loop,points,nearby,new Set()))continue;","if(regionIntersectsModel(patch,loop,points,nearby,new Set())){if(debug)console.log('collision');continue;}");
}const fs=require('node:fs'),vm=require('node:vm');
const T=require('./package/build/three.cjs');
const files=['editor','glb','collision','region','large-hole'];
const ctx={THREE:T,console};
vm.runInNewContext(files.map(f=>diagnose(f,fs.readFileSync('work/'+f+'.js','utf8'))).join('\n'),ctx);
const b=fs.readFileSync('work/Stanford-Bunny-scan.glb'),l=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+l));
const view=i=>{const v=j.bufferViews[i],o=28+l+(v.byteOffset??0);return Uint8Array.from(b.subarray(o,o+v.byteLength)).buffer};
const g=new T.BufferGeometry();
g.setAttribute('position',new T.BufferAttribute(new Float32Array(view(0)),3));
g.setIndex(new T.BufferAttribute(new Uint32Array(view(1)),1));
const m=new T.Mesh(g,new T.MeshStandardMaterial());
let model={root:m,analysis:ctx.analyzeGLB(m)};
while(model.analysis.manualPatches.length){
 const analysis=model.analysis;
 const results=analysis.manualPatches.map(({loop})=>[loop.length,ctx.largeHolePlan(analysis,loop)]);
 console.log('loops',analysis.loops,results.map(([n,plan])=>[n,plan?.patch.length/3||0]));
 const valid=results.find(([,plan])=>plan);
 if(!valid)break;
 model=ctx.repairGLB(model,valid[1]);
}
console.log('final',model.analysis.loops,model.analysis.boundary.length,model.analysis.conflictEdges.length,model.analysis.triangleCount);

