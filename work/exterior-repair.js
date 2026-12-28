function canRebuildExterior(model,scan){
 const {analysis}=model;
 return scan?.internal+scan?.betweenParts>0&&!model.hinge&&!model.animations.length&&
   analysis.triangleCount<=4000&&!analysis.boundary.length&&!analysis.conflictEdges.length&&
   !analysis.degenerateFaces.length&&!analysis.duplicateCount&&analysis.meshes.every(({mesh,deformed})=>
     !deformed&&!mesh.children.length&&mesh.matrixWorld.determinant()>0&&
     Object.keys(mesh.geometry.attributes).every(name=>/^(position|normal|uv\d*|color)$/.test(name)));
}

// Work in a rotated coordinate system to avoid casting rays along common mesh edges.
function exteriorField(analysis,distance){
 const rotation=new T.Quaternion().setFromEuler(new T.Euler(.271,.389,.173));
 const inverse=rotation.clone().invert();
 const origin=bounds(analysis.points).getCenter(new V());
 const points=analysis.points.map(point=>point.clone().sub(origin).applyQuaternion(rotation));
 const index=triangleIndex(points,analysis.triangles.map(face=>face.slice()));
 const prepared=index.faces.map(({corners:[a,b,c]})=>{
   const e=b.clone().sub(a),f=c.clone().sub(a),det=e.y*f.z-e.z*f.y;
   return {a,e,f,det};
 });
 const query=new T.Box3(),point=new V(),closest=new V(),triangle=new T.Triangle();
 function nearest(p,radius){
   let squared=radius**2,hit=null;
   query.min.copy(p).addScalar(-radius);
   query.max.copy(p).addScalar(radius);
   index.query(query,0,face=>{
     triangle.set(...face.corners).closestPointToPoint(p,closest);
     const candidate=closest.distanceToSquared(p);
     if(candidate<squared){squared=candidate;hit=face}
     return false;
   });
   return {squared,hit};
 }
 function sdf([x,y,z]){
   point.set(x,y,z);
   const {squared}=nearest(point,distance);
   if(x>=index.limits.max.x)return -Math.sqrt(squared);
   query.min.copy(point);
   query.max.set(index.limits.max.x,y,z);
   let winding=0;
   index.query(query,0,({id})=>{
     const {a,e,f,det}=prepared[id];
     if(!det)return false;
     const dy=y-a.y,dz=z-a.z;
     const u=(dy*f.z-dz*f.y)/det,v=(e.y*dz-e.z*dy)/det;
     if(u>=0&&v>=0&&u+v<1&&a.x+u*e.x+v*f.x>x)winding+=Math.sign(det);
     return false;
   });
   return (winding>0?1:-1)*Math.sqrt(squared);
 }
 return {index,nearest,sdf,toWorld:point=>point.applyQuaternion(inverse).add(origin),
   toLocal:point=>point.sub(origin).applyQuaternion(rotation)};
}

function exteriorAppearance(analysis,output,field,cell){
 const donors=analysis.triangles.map((_,id)=>{
   const {mesh,firstTriangle}=meshOwnerOfTriangle(analysis.meshes,id);
   const geometry=mesh.geometry,start=(id-firstTriangle)*3;
   const group=geometry.groups.find(group=>group.start<=start&&start<group.start+group.count);
   const material=Array.isArray(mesh.material)?mesh.material[group?.materialIndex]:mesh.material;
   return {geometry,material,indices:[0,1,2].map(i=>geometry.index?.getX(start+i)??start+i)};
 });
 const vertices=Array.from({length:output.vertProperties.length/3},(_,i)=>new V().fromArray(output.vertProperties,i*3));
 const worldVertices=[],vertexDistances=[];
 const byMaterial=new Map(),triangle=new T.Triangle(),weights=new V(),closest=new V();
 const corners=[],mid=new V();
 const deviation={vertices:0,centers:0};
 for(let start=0;start<output.triVerts.length;start+=3){
   const ids=output.triVerts.subarray(start,start+3);
   for(let i=0;i<3;i++)corners[i]=vertices[ids[i]];
   mid.copy(corners[0]).add(corners[1]).add(corners[2]).divideScalar(3);
   const {hit,squared}=field.nearest(mid,cell*2);
   if(!hit)return null;
   deviation.centers=Math.max(deviation.centers,Math.sqrt(squared));
   const donor=donors[hit.id];
   if(!donor.material)return null;
   const attributes=donor.geometry.attributes;
   const names=Object.keys(attributes).filter(name=>name!=='position'&&name!=='normal').sort();
   const materialKey=donor.material.uuid+'|'+names.map(name=>name+attributes[name].itemSize).join(',');
   if(!byMaterial.has(materialKey))byMaterial.set(materialKey,{material:donor.material,positions:[],
     channels:names.map(name=>({name,size:attributes[name].itemSize,values:[]})),indices:[],vertices:new Map(),donors:[]});
   const group=byMaterial.get(materialKey);
   triangle.set(...hit.corners);
   for(const [i,id] of ids.entries()){
     const point=vertices[id],key=id+':'+hit.id;
     if(!group.vertices.has(key)){
       if(vertexDistances[id]===undefined){
         const sample=field.nearest(point,cell*2);
         if(!sample.hit)return null;
         vertexDistances[id]=Math.sqrt(sample.squared);
         worldVertices[id]=field.toWorld(point.clone()).toArray();
         deviation.vertices=Math.max(deviation.vertices,vertexDistances[id]);
       }
       triangle.closestPointToPoint(point,closest);
       triangle.getBarycoord(closest,weights);
       group.vertices.set(key,group.positions.length/3);
       group.positions.push(...worldVertices[id]);
       group.donors.push(hit.id);
       for(const {name,size,values} of group.channels)for(let component=0;component<size;component++){
         values.push(donor.indices.reduce((sum,vertex,j)=>
           sum+weights.getComponent(j)*attributes[name].getComponent(vertex,component),0));
       }
     }
     group.indices.push(group.vertices.get(key));
   }
 }
 const charts=[];
 const meshes=[...byMaterial.values()].map(({material,positions,channels,indices,donors})=>{
   const geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
   for(const {name,size,values} of channels)geometry.setAttribute(name,new T.Float32BufferAttribute(values,size));
   geometry.setIndex(indices);
   geometry.computeVertexNormals();
   charts.push(donors);
   return new T.Mesh(geometry,material);
 });
 return {meshes,charts,deviation};
}

function exteriorGrid(field,cell){
 const extent=field.index.limits.clone().expandByScalar(cell*2);
 const [nx,ny,nz]=extent.getSize(new V()).toArray().map(length=>Math.ceil(length/cell)+1);
 const layer=nx*ny,origin=extent.min.toArray();
 const coordinate=id=>[
   origin[0]+(id%nx)*cell,
   origin[1]+(Math.floor(id/nx)%ny)*cell,
   origin[2]+Math.floor(id/layer)*cell
 ];
 return {nx,ny,nz,layer,origin,coordinate,offsets:[0,1,nx,nx+1,layer,layer+1,layer+nx,layer+nx+1]};
}

function exteriorSample(field,cell,coordinate){
 const value=field.sdf(coordinate)+cell*.06;
 return (value>0?1:-1)*Math.max(Math.abs(value),cell*.24);
}

async function sampleExteriorCpu(field,grid,cell){
 const {nz,layer,coordinate}=grid,values=new Float32Array(layer*nz);
 for(let iz=0;iz<nz;iz++){
   const end=(iz+1)*layer;
   for(let id=iz*layer;id<end;id++)values[id]=exteriorSample(field,cell,coordinate(id));
   if(iz%8===0)await new Promise(resolve=>setTimeout(resolve,0));
 }
 return values;
}

function refineExteriorGpuSamples(field,grid,cell,values){
 const {nx,ny,nz,layer,offsets,coordinate}=grid;
 const checked=new Uint8Array(values.length);
 let refined=0;
 const refine=id=>{
   values[id]=exteriorSample(field,cell,coordinate(id));
   checked[id]=1;
   refined++;
 };
 for(let id=0;id<values.length;id++){
   if(!Number.isFinite(values[id]))throw new Error('Invalid GPU grid value');
   if(values[id]===0)refine(id);
 }
 // Re-evaluate cells through which the surface passes before interpolating their edges.
 // Matching the CPU precision here keeps the source-face choice stable for UV projection.
 for(let z=0;z<nz-1;z++)for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){
   const base=z*layer+y*nx+x,inside=values[base]>0;
   if(offsets.every(offset=>(values[base+offset]>0)===inside))continue;
   for(const offset of offsets){
     const id=base+offset;
     if(checked[id])continue;
     const previous=values[id]>0;
     refine(id);
     if((values[id]>0)!==previous)throw new Error('GPU grid changed sign at a surface cell');
   }
 }
 return refined;
}

// The same body diagonal in every grid cell gives matching faces on cell borders.
function triangulateExteriorGrid(grid,values){
 const {nx,ny,nz,layer,coordinate,offsets}=grid;
 const tetrahedra=[[0,1,3,7],[0,1,5,7],[0,2,3,7],[0,2,6,7],[0,4,5,7],[0,4,6,7]];
 const crossing=new Map(),vertProperties=[],triVerts=[];
 function interpolate(a,b){
   const key=edgeKey(a,b);
   if(!crossing.has(key)){
     const start=coordinate(a),end=coordinate(b),fraction=values[a]/(values[a]-values[b]);
     crossing.set(key,vertProperties.length/3);
     for(let i=0;i<3;i++)vertProperties.push(start[i]+(end[i]-start[i])*fraction);
   }
   return crossing.get(key);
 }
 const a=new V(),b=new V(),c=new V(),n=new V();
 function emit(i,j,k,outward){
   a.fromArray(vertProperties,i*3);b.fromArray(vertProperties,j*3);c.fromArray(vertProperties,k*3);
   n.copy(b).sub(a).cross(c.sub(a));
   if(n.dot(outward)>0)triVerts.push(i,j,k);
   else triVerts.push(i,k,j);
 }
 for(let z=0;z<nz-1;z++)for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){
   const base=z*layer+y*nx+x;
   const corners=offsets.map(offset=>base+offset);
   if(corners.every(id=>(values[id]>0)===(values[base]>0)))continue;
   for(const tetrahedron of tetrahedra){
     const inside=[],outside=[];
     for(const corner of tetrahedron){
       const id=corners[corner];
       (values[id]>0?inside:outside).push(id);
     }
     if(!inside.length||!outside.length)continue;
     const outward=new V(...coordinate(outside[0])).sub(new V(...coordinate(inside[0])));
     if(inside.length===2){
       const [p,q]=inside,[r,s]=outside;
       const pr=interpolate(p,r),ps=interpolate(p,s),qr=interpolate(q,r),qs=interpolate(q,s);
       emit(pr,ps,qs,outward);emit(pr,qs,qr,outward);
     }else{
       const [single,many]=inside.length===1?[inside[0],outside]:[outside[0],inside];
       emit(...many.map(id=>interpolate(single,id)),outward);
     }
   }
 }
 return {vertProperties:new Float32Array(vertProperties),triVerts:new Uint32Array(triVerts)};
}

async function previewExteriorRepair(model,before,backend='auto'){
 const error={error:'بازسازی پوستهٔ بیرونی از آزمون اتصال، تداخل یا فاصلهٔ سطح عبور نکرد.'};
 if(!canRebuildExterior(model,before))return error;
 const diameter=bounds(model.analysis.points).getSize(new V()).length(),cell=diameter/100;
 const field=exteriorField(model.analysis,cell*2);
 const grid=exteriorGrid(field,cell);
 if(backend!=='cpu'){
   try{
     const start=performance.now();
     const values=await sampleExteriorGpu(field,grid,cell);
     if(values){
       const gpuMs=performance.now()-start;
       const refinedSamples=refineExteriorGpuSamples(field,grid,cell,values);
       const timing={samplingMs:performance.now()-start,gpuMs,refinedSamples,totalSamples:values.length};
       const result=await finishExteriorRepair(model,field,cell,diameter,grid,values);
       if(result)return {...result,backend:'gpu',timing:{...timing,...result.timing}};
     }
   }catch(failure){
     if(backend==='gpu')return {error:failure.message};
   }
   if(backend==='gpu')return {error:'نمونه‌برداری WebGPU در این محیط در دسترس یا قابل تأیید نیست.'};
 }
 const start=performance.now();
 const values=await sampleExteriorCpu(field,grid,cell);
 const timing={samplingMs:performance.now()-start,totalSamples:values.length};
 const result=await finishExteriorRepair(model,field,cell,diameter,grid,values);
 return result?{...result,backend:'cpu',timing:{...timing,...result.timing}}:error;
}

async function finishExteriorRepair(model,field,cell,diameter,grid,values){
 let start=performance.now();
 const output=triangulateExteriorGrid(grid,values);
 const timing={triangulationMs:performance.now()-start,validationMs:0,simplificationMs:0};
 if(!output.triVerts.length)return null;
 start=performance.now();
 const appearance=exteriorAppearance(model.analysis,output,field,cell);
 if(!appearance)return null;
 const dense=exteriorPreviewModel(model,appearance.meshes);
 timing.appearanceMs=performance.now()-start;
 const denseTriangles=dense.analysis.triangleCount;
 await MeshoptSimplifier.ready;
 if(MeshoptSimplifier.supported){
   start=performance.now();
   const plans=planExteriorSimplification(appearance,diameter);
   timing.simplificationMs+=performance.now()-start;
   for(let attempt=0;attempt<3&&plans.some(({sections})=>sections.some(section=>section.quality));attempt++){
     start=performance.now();
     const {meshes,faces,metrics}=buildExteriorSimplification(plans);
     const preview=exteriorPreviewModel(model,meshes);
     timing.simplificationMs+=performance.now()-start;
     start=performance.now();
     const audit=await inspectExteriorCandidate(preview,faces,dense.analysis);
     const errorRatio=audit.valid?exteriorDistanceToInput(preview.analysis,field,cell*2)/diameter:Infinity;
     const valid=Number.isFinite(errorRatio)&&await validateExteriorExport(preview);
     timing.validationMs+=performance.now()-start;
     if(valid){
       disposeExterior(dense);
       return {preview,scan:audit.scan,exterior:true,errorRatio,denseTriangles,timing,
         reduction:{surfaceRatio:metrics.distance/diameter,uv:metrics.uv},dispose:()=>disposeExterior(preview)};
     }
     disposeExterior(preview);
     if(!audit.restore.size)break;
     for(const section of audit.restore){
       section.simplified=section.original;
       section.quality=null;
     }
   }
 }
 start=performance.now();
 const audit=await inspectExteriorCandidate(dense);
 const valid=audit.valid&&await validateExteriorExport(dense);
 timing.validationMs+=performance.now()-start;
 if(!valid){disposeExterior(dense);return null}
 return {preview:dense,scan:audit.scan,exterior:true,denseTriangles,timing,
   errorRatio:Math.max(...Object.values(appearance.deviation))/diameter,dispose:()=>disposeExterior(dense)};
}

function exteriorPreviewModel(model,meshes){
 const snapshot=meshSnapshotModel(captureMeshRepair(model));
 const old=[];
 snapshot.root.traverse(node=>{if(node.isMesh)old.push(node)});
 for(const mesh of old)mesh.removeFromParent();
 const inverse=snapshot.root.matrixWorld.clone().invert();
 for(const [i,mesh] of meshes.entries()){
   mesh.name='CubeExterior_'+(i+1);
   mesh.applyMatrix4(inverse);
   snapshot.root.add(mesh);
 }
 return {...createImportedModel(model.name,snapshot.root,[],model.validation,false),copyright:model.copyright};
}

function disposeExterior(preview){
 for(const {mesh} of preview.analysis.meshes)mesh.geometry.dispose();
}

async function inspectExteriorCandidate(preview,chartByFace,baseline){
 const {analysis}=preview;
 const restore=new Set(),mark=id=>{
   const section=chartByFace?.[id];
   if(section?.quality)restore.add(section);
 };
 const {boundary,conflictEdges,degenerateFaces,duplicateCount,overlappingCount}=analysis;
 const invalidTopology=boundary.length||conflictEdges.length||degenerateFaces.length||duplicateCount||overlappingCount;
 if(invalidTopology){
   if(chartByFace){
     const edges=new Set([...boundary,...conflictEdges].map(({a,b})=>edgeKey(a,b)));
     const faces=new Set([...degenerateFaces,...analysis.duplicateFaces,...analysis.overlappingFaces.values()]);
     analysis.triangles.forEach((face,id)=>{
       if(faces.has(face)||face.some((vertex,i)=>edges.has(edgeKey(vertex,face[(i+1)%3]))))mark(id);
     });
   }
   return {valid:false,restore};
 }
 const scan=await inspectMeshIntersections(analysis,undefined,Infinity,(a,b)=>{mark(a);mark(b)});
 const euler=model=>model.componentEuler.slice().sort((a,b)=>a-b).join(',');
 const valid=!scan.internal&&!scan.betweenParts&&(!baseline||euler(analysis)===euler(baseline));
 return {valid,scan,restore};
}

function exteriorDistanceToInput({points,triangles},field,radius){
 const local=points.map(point=>field.toLocal(point.clone()));
 const mid=new V();
 let maximum=0;
 const check=point=>{
   const {squared,hit}=field.nearest(point,radius);
   maximum=Math.max(maximum,hit?squared:Infinity);
   return Number.isFinite(maximum);
 };
 if(!local.every(check))return Infinity;
 for(const [a,b,c] of triangles)
   if(!check(mid.copy(local[a]).add(local[b]).add(local[c]).divideScalar(3)))return Infinity;
 return Math.sqrt(maximum);
}

async function validateExteriorExport(preview){
 try{await encodeGLB(preview);return true}
 catch{return false}
}
