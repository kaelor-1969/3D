function canSolidifyOpenMesh(model){
 const {analysis}=model;
 return analysis.boundary.length>0&&analysis.triangleCount<=12000&&!model.hinge&&!model.animations.length&&
   !analysis.degenerateFaces.length&&!analysis.duplicateCount&&analysis.meshes.every(({mesh,deformed})=>
     !deformed&&!mesh.children.length&&mesh.matrixWorld.determinant()>0&&
     Object.keys(mesh.geometry.attributes).every(name=>/^(position|normal|uv\d*|color)$/.test(name)));
}

function fillEnclosedGridAir(values,{nx,ny,nz,layer}){
 const exterior=new Uint8Array(values.length),queue=new Uint32Array(values.length);
 let head=0,tail=0;
 function visit(id){
   if(exterior[id]||values[id]>0)return;
   exterior[id]=1;
   queue[tail++]=id;
 }
 for(let id=0;id<values.length;id++){
   const x=id%nx,y=Math.floor(id/nx)%ny,z=Math.floor(id/layer);
   if(!x||x===nx-1||!y||y===ny-1||!z||z===nz-1)visit(id);
 }
 // Keep air reachable through an opening even when every wall around it is watertight.
 while(head<tail){
   const id=queue[head++],x=id%nx,y=Math.floor(id/nx)%ny,z=Math.floor(id/layer);
   if(x)visit(id-1);
   if(x+1<nx)visit(id+1);
   if(y)visit(id-nx);
   if(y+1<ny)visit(id+nx);
   if(z)visit(id-layer);
   if(z+1<nz)visit(id+layer);
 }
 let filled=0;
 for(let id=0;id<values.length;id++){
   if(values[id]>0||exterior[id])continue;
   values[id]=-values[id];
   filled++;
 }
 return filled;
}

async function previewOpenShell(model){
 const error={error:'پوستهٔ بسته از آزمون اتصال، تداخل یا فاصلهٔ سطح عبور نکرد.'};
 if(!canSolidifyOpenMesh(model))return error;
 const diameter=model.box.getSize(new V()).length(),cell=diameter/102;
 if(!Number.isFinite(cell)||cell<=0)return error;
 const radius=cell*1.15,field=exteriorField(model.analysis,cell*2);
 const grid=exteriorGrid(field,cell),point=new V();
 // The band around the input triangles joins overlapping surfaces in volume.
 const band={sdf:coordinate=>radius-Math.sqrt(field.nearest(point.fromArray(coordinate),cell*2).squared)};
 const start=performance.now(),values=await sampleExteriorCpu(band,grid,cell,0);
 const enclosedSamples=fillEnclosedGridAir(values,grid);
 const samplingMs=performance.now()-start;
 const output=triangulateExteriorGrid(grid,values);
 const appearance=exteriorAppearance(model.analysis,output,field,cell);
 if(!appearance?.meshes.length)return error;
 const preview=exteriorPreviewModel(model,appearance.meshes);
 const audit=await inspectExteriorCandidate(preview);
 if(!audit.valid||!await validateExteriorExport(preview)){
   disposeExterior(preview);
   return error;
 }
 return {preview,scan:audit.scan,exterior:true,openShell:true,radius,enclosedSamples,
   backend:'cpu',timing:{samplingMs},
   errorRatio:Math.max(...Object.values(appearance.deviation))/diameter,
   dispose:()=>disposeExterior(preview)};
}
