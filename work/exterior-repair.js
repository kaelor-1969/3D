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
   return {geometry,material,indices:[0,1,2].map(i=>geometry.index?.getX(start+i)??start+i),
     normalMatrix:output.referenceNormals&&new T.Matrix3().getNormalMatrix(mesh.matrixWorld)};
 });
 const vertices=Array.from({length:output.vertProperties.length/3},(_,i)=>new V().fromArray(output.vertProperties,i*3));
 const worldVertices=[],vertexDistances=[];
 const byMaterial=new Map(),triangle=new T.Triangle(),weights=new V(),closest=new V();
 const corners=[],mid=new V(),shadingNormal=new V();
 const deviation={vertices:0,centers:0};
 for(let start=0;start<output.triVerts.length;start+=3){
   const ids=output.triVerts.subarray(start,start+3);
   for(let i=0;i<3;i++)corners[i]=vertices[ids[i]];
   mid.copy(corners[0]).add(corners[1]).add(corners[2]).divideScalar(3);
   const {hit,squared}=output.sourceFaces?
     {hit:field.index.faces[output.sourceFaces[start/3]],squared:0}:field.nearest(mid,cell*2);
   if(!hit)return null;
   deviation.centers=Math.max(deviation.centers,Math.sqrt(squared));
   const donor=donors[hit.id];
   if(!donor.material)return null;
   const attributes=donor.geometry.attributes;
   const names=Object.keys(attributes).filter(name=>name!=='position'&&name!=='normal').sort();
   const materialKey=donor.material.uuid+'|'+names.map(name=>name+attributes[name].itemSize).join(',');
   if(!byMaterial.has(materialKey))byMaterial.set(materialKey,{material:donor.material,positions:[],
     channels:names.map(name=>({name,size:attributes[name].itemSize,values:[]})),indices:[],vertices:new Map(),
     donors:[],faces:[],normals:[]});
   const group=byMaterial.get(materialKey);
   if(output.anchored)group.faces.push(start/3);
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
       if(output.referenceNormals){
         const normal=attributes.normal;
         shadingNormal.set(0,0,0);
         if(normal){
           for(const [j,vertex] of donor.indices.entries()){
             const weight=weights.getComponent(j);
             shadingNormal.x+=weight*normal.getX(vertex);
             shadingNormal.y+=weight*normal.getY(vertex);
             shadingNormal.z+=weight*normal.getZ(vertex);
           }
           shadingNormal.applyNormalMatrix(donor.normalMatrix);
         }
         group.normals.push(shadingNormal.x,shadingNormal.y,shadingNormal.z);
       }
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
 const meshes=[...byMaterial.values()].map(({material,positions,channels,indices,donors,normals})=>{
   const geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
   for(const {name,size,values} of channels)geometry.setAttribute(name,new T.Float32BufferAttribute(values,size));
   geometry.setIndex(indices);
   geometry.computeVertexNormals();
   if(output.referenceNormals){
     const computed=geometry.attributes.normal,sample=new V();
     for(let i=0;i<computed.count;i++){
       shadingNormal.fromArray(normals,i*3);
       sample.fromBufferAttribute(computed,i);
       if(shadingNormal.dot(sample)>.9)computed.setXYZ(i,shadingNormal.x,shadingNormal.y,shadingNormal.z);
     }
   }
   charts.push(donors);
   return new T.Mesh(geometry,material);
 });
 return {meshes,charts,deviation,rawFaces:[...byMaterial.values()].flatMap(group=>group.faces)};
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

function exteriorSample(field,cell,coordinate,offset=cell*.06){
 const value=field.sdf(coordinate)+offset;
 return (value>0?1:-1)*Math.max(Math.abs(value),cell*.24);
}

async function sampleExteriorCpu(field,grid,cell,offset){
 const {nz,layer,coordinate}=grid,values=new Float32Array(layer*nz);
 for(let iz=0;iz<nz;iz++){
   const end=(iz+1)*layer;
   for(let id=iz*layer;id<end;id++)values[id]=exteriorSample(field,cell,coordinate(id),offset);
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

// A thin span can lie entirely between samples, leaving air where the input has solid.
// Recover those spans with a narrow band around the source faces and fill sealed air.
async function stabilizeExteriorSamples(field,grid,cell,radius){
 const {layer,nz,coordinate}=grid;
 const stabilized=new Float32Array(layer*nz);
 for(let z=0;z<nz;z++){
   const end=(z+1)*layer;
   for(let id=z*layer;id<end;id++){
     const distance=field.sdf(coordinate(id));
     const value=Math.max(distance+cell*.06,radius-Math.abs(distance));
     stabilized[id]=(value>0?1:-1)*Math.max(Math.abs(value),cell*.02);
   }
   if(z%8===0)await new Promise(resolve=>setTimeout(resolve,0));
 }
 fillEnclosedGridAir(stabilized,grid);
 return stabilized;
}

function sameExteriorTopology(a,b){
 const signature=analysis=>analysis.componentEuler.slice().sort((x,y)=>x-y).join(',');
 return signature(a)===signature(b);
}

// Closed edges are necessary but a closed mesh can still acquire a visible tunnel.
// Compare the first surface hit before and after repair, including oblique views.
async function exteriorCoverage(source,candidate,diameter){
 const indexes=[source,candidate].map(({points,triangles})=>triangleIndex(points,triangles));
 const box=indexes[0].limits,center=box.getCenter(new V()),corners=[];
 for(let i=0;i<8;i++)corners.push(new V(...[0,1,2].map(axis=>
   (i>>axis&1?box.max:box.min).getComponent(axis))).sub(center));
 const directions=[[1,0,0],[0,1,0],[0,0,1],[1,1,1],[-1,1,1]];
 const ray=new T.Ray(),hit=new V();
 const resolution=64,limit=diameter*.018;
 let rays=0;
 function depth(index,start,direction){
   ray.set(start,direction);
   let first=Infinity;
   index.queryRay(ray,face=>{
     if(ray.intersectTriangle(...face.corners,false,hit))
       first=Math.min(first,hit.distanceTo(start));
   });
   return first;
 }
 for(const [i,xyz] of directions.entries()){
   const axis=new V(...xyz).normalize();
   const right=i<3?new V().setComponent((i+1)%3,1):new V(0,1,0).cross(axis).normalize();
   const up=new V().crossVectors(axis,right);
   const horizontal=corners.map(p=>p.dot(right)),vertical=corners.map(p=>p.dot(up));
   const minX=Math.min(...horizontal),maxX=Math.max(...horizontal);
   const minY=Math.min(...vertical),maxY=Math.max(...vertical);
   const dx=(maxX-minX)/resolution,dy=(maxY-minY)/resolution;
   for(const sign of [-1,1]){
     const direction=axis.clone().multiplyScalar(sign),origin=center.clone().addScaledVector(direction,-diameter);
     const start=new V();
     for(let u=0;u<resolution;u++){
       for(let v=0;v<resolution;v++){
         start.copy(origin).addScaledVector(right,minX+(u+.5)*dx).addScaledVector(up,minY+(v+.5)*dy);
         const before=depth(indexes[0],start,direction);
         if(!Number.isFinite(before))continue;
         rays++;
         const after=depth(indexes[1],start,direction);
         if(after-before<=limit)continue;
         if(i>=3){
           // An oblique ray at the outline may move outside by a fraction of a cell.
           // Require that the source also covers both sides near the sample at a similar depth.
           if(![[-.35,0],[.35,0],[0,-.35],[0,.35]].every(([x,y])=>{
             const probe=start.clone().addScaledVector(right,x*dx).addScaledVector(up,y*dy);
             return Math.abs(depth(indexes[0],probe,direction)-before)<limit;
           }))continue;
         }
         return {valid:false,rays};
       }
       if(u%16===15)await new Promise(resolve=>setTimeout(resolve,0));
     }
   }
 }
 return {valid:rays>0,rays};
}

// Keep the stable mesh connectivity and keep undamaged faces parallel to the input planes.
// Fade the projection at creases and at the boundary of each intersecting region.
function alignExteriorPlanes(analysis,field,output,scan,cell,radius){
 const affected=new Set(scan.zones.flatMap(zone=>zone.faces));
 const planes=field.index.faces.map(({corners})=>new T.Triangle(...corners));
 const normals=planes.map(plane=>plane.getNormal(new V()));
 const edgeFaces=new Map();
 analysis.triangles.forEach((face,id)=>face.forEach((vertex,j)=>{
   const key=edgeKey(vertex,face[(j+1)%3]);
   if(!edgeFaces.has(key))edgeFaces.set(key,[]);
   edgeFaces.get(key).push(id);
 }));
 const limits=analysis.triangles.map((face,id)=>face.map((_,j)=>{
   const a=(j+1)%3,b=(j+2)%3;
   const adjacent=edgeFaces.get(edgeKey(face[a],face[b])).find(other=>other!==id);
   if(adjacent!==undefined&&!affected.has(adjacent)&&normals[id].dot(normals[adjacent])>.99995)return Infinity;
   const corners=field.index.faces[id].corners;
   return 2*planes[id].getArea()/corners[a].distanceTo(corners[b]);
 }));
 const points=output.vertProperties.slice();
 const point=new V(),projection=new V(),weights=new V();
 let anchored=0;
 for(let i=0;i<points.length;i+=3){
   point.fromArray(points,i);
   const {hit}=field.nearest(point,cell*1.5);
   if(!hit||affected.has(hit.id))continue;
   const {id}=hit,normal=normals[id],plane=planes[id];
   const distance=normal.dot(projection.copy(point).sub(plane.a));
   if(Math.abs(distance-radius)>cell*.25)continue;
   projection.copy(point).addScaledVector(normal,-distance);
   if(!plane.getBarycoord(projection,weights))continue;
   let margin=Infinity;
   for(let j=0;j<3;j++){
     const weight=weights.getComponent(j);
     if(weight<0){margin=0;break;}
     if(Number.isFinite(limits[id][j]))margin=Math.min(margin,weight*limits[id][j]);
   }
   const strength=T.MathUtils.smoothstep(margin,cell*.35,cell*2);
   if(!strength)continue;
   point.addScaledVector(normal,(radius-distance)*strength).toArray(points,i);
   if(strength===1)anchored++;
 }
 return anchored?{...output,vertProperties:points,anchored}:null;
}

function relaxExteriorSurface(field,output,cell,strength){
 const input=output.vertProperties,faces=output.triVerts;
 const neighbors=Array.from({length:input.length/3},()=>new Set());
 for(let i=0;i<faces.length;i+=3)for(let j=0;j<3;j++){
   const a=faces[i+j],b=faces[i+(j+1)%3];
   neighbors[a].add(b);neighbors[b].add(a);
 }
 const normals=field.index.faces.map(({corners})=>new T.Triangle(...corners).getNormal(new V()));
 const point=new V(),neighbor=new V(),delta=new V(),origin=new V(),weights=new V();
 const triangle=new T.Triangle();
 const guides=neighbors.map((_,id)=>{
   point.fromArray(input,id*3);
   const {hit}=field.nearest(point,cell*1.6);
   if(!hit)return null;
   triangle.set(...hit.corners);
   triangle.getBarycoord(point,weights);
   const margin=Math.min(weights.x,weights.y,weights.z);
   const normal=normals[hit.id];
   return {normal,fade:T.MathUtils.smoothstep(margin,.015,.08)};
 });
 let current=input;
 // Alternate small positive and negative passes to reduce shrinkage.
 for(const pass of [.48,-.46,.48,-.46,.48,-.46]){
   const next=current.slice();
   for(const [id,ring] of neighbors.entries()){
     if(!ring.size)continue;
     const index=id*3;
     point.fromArray(current,index);
     origin.fromArray(input,index);
     // Keep creases and chart boundaries stable; smooth within a source face.
     const guide=guides[id];
     if(!guide?.fade)continue;
     const {normal,fade}=guide;
     delta.set(0,0,0);
     let samples=0;
     for(const other of ring){
       neighbor.fromArray(current,other*3);
       const sample=guides[other];
       if(!sample||normal.dot(sample.normal)<.99)continue;
       delta.add(neighbor);samples++;
     }
     if(samples<3)continue;
     delta.divideScalar(samples).sub(point);
     point.addScaledVector(normal,delta.dot(normal)*pass*strength*fade);
     delta.copy(point).sub(origin).clampLength(0,cell*.35*strength);
     origin.add(delta).toArray(next,index);
   }
   current=next;
 }
 return {...output,vertProperties:current};
}

function exteriorSurfaceRoughness(analysis,field,cell){
 const points=analysis.points.map(point=>field.toLocal(point.clone()));
 const normal=new V(),normalB=new V(),center=new V(),edge=new V(),weight=new V();
 const triangle=new T.Triangle();
 let area=0,error=0;
 for(const [i,j,k] of analysis.triangles){
   const a=points[i],b=points[j],c=points[k];
   center.copy(a).add(b).add(c).divideScalar(3);
   const {hit}=field.nearest(center,cell*1.6);
   if(!hit)continue;
   triangle.set(...hit.corners);
   triangle.getBarycoord(center,weight);
   if(Math.min(weight.x,weight.y,weight.z)<.025)continue;
   const measure=normal.copy(b).sub(a).cross(edge.copy(c).sub(a)).length();
   if(!measure)continue;
   const cosine=normal.divideScalar(measure).dot(triangle.getNormal(normalB));
   area+=measure;
   error+=measure*(1-Math.max(0,cosine));
 }
 return area?error/area:Infinity;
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
 const error={error:'بازسازی مطمئن پیدا نشد. این اصلاح باید اتصال مش را نگه دارد و شکاف یا عقب‌رفتگی تازه ایجاد نکند.'};
 if(!canRebuildExterior(model,before))return error;
 const diameter=bounds(model.analysis.points).getSize(new V()).length(),cell=diameter/100;
 const field=exteriorField(model.analysis,cell*2);
 const planar=backend==='auto'&&await previewPlanarExterior(model,before,field,cell,diameter);
 if(planar)return planar;
 const grid=exteriorGrid(field,cell);
 if(backend!=='cpu'){
   try{
     const start=performance.now();
     const values=await sampleExteriorGpu(field,grid,cell);
     if(values){
       const gpuMs=performance.now()-start;
       const refinedSamples=refineExteriorGpuSamples(field,grid,cell,values);
       const timing={samplingMs:performance.now()-start,gpuMs,refinedSamples,totalSamples:values.length};
       const result=await finishExteriorRepair(model,before,field,cell,diameter,grid,values);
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
 const result=await finishExteriorRepair(model,before,field,cell,diameter,grid,values);
 return result?{...result,backend:'cpu',timing:{...timing,...result.timing}}:error;
}

// Split the input faces in their own planes, then keep only faces on the positive-volume boundary.
async function previewPlanarExterior(model,before,field,cell,diameter){
 const source=model.analysis;
 const count=before.internal+before.betweenParts;
 if(source.triangleCount>512||count>before.examples.length||before.coplanar)return null;
 const started=performance.now(),epsilon=diameter*2e-7;
 const cutters=source.triangles.map(()=>new Set());
 for(const [a,b] of before.examples){cutters[a].add(b);cutters[b].add(a)}
 const planes=field.index.faces.map(({corners})=>new T.Plane().setFromCoplanarPoints(...corners));
 function split(poly,plane){
   const d=poly.map(p=>plane.distanceToPoint(p));
   if(!d.some(value=>value>epsilon)||!d.some(value=>value< -epsilon))return [poly];
   const sides=[[],[]];
   for(let i=0;i<poly.length;i++){
     const j=(i+1)%poly.length,a=d[i],b=d[j];
     if(a>=-epsilon)sides[0].push(poly[i]);
     if(a<=epsilon)sides[1].push(poly[i]);
     if(Math.min(a,b)<-epsilon&&Math.max(a,b)>epsilon){
       const point=poly[i].clone().lerp(poly[j],a/(a-b));
       sides[0].push(point);sides[1].push(point);
     }
   }
   return sides;
 }
 const vertices=[],polygons=[],epsilonSq=epsilon**2;
 function weld(point){
   const index=vertices.findIndex(vertex=>vertex.distanceToSquared(point)<=epsilonSq);
   if(index>=0)return index;
   return vertices.push(point)-1;
 }
 const offset=epsilon;
 for(const {id,corners} of field.index.faces){
   let pieces=[corners];
   for(const cutter of cutters[id]){
     pieces=pieces.flatMap(poly=>split(poly,planes[cutter]));
     if(pieces.length>128)return null;
   }
   for(const poly of pieces){
     const center=poly.reduce((sum,p)=>sum.add(p),new V()).divideScalar(poly.length);
     const normal=planes[id].normal;
     const inside=sign=>field.sdf(center.clone().addScaledVector(normal,sign*offset).toArray())>0;
     const plus=inside(1),minus=inside(-1);
     if(plus===minus)continue;
     const ids=poly.map(weld).filter((vertex,i,all)=>vertex!==all[(i+all.length-1)%all.length]);
     if(ids.length<3)continue;
     polygons.push({id,center,ids:plus?ids.reverse():ids});
     if(vertices.length>2400||polygons.length>1200)return null;
   }
 }
 if(!polygons.length)return null;
 const sharedCount=vertices.length,faces=[],sourceFaces=[];
 for(const {id,center,ids} of polygons){
   const boundary=[];
   for(let i=0;i<ids.length;i++){
     const a=vertices[ids[i]],b=vertices[ids[(i+1)%ids.length]],delta=b.clone().sub(a),length=delta.lengthSq();
     const points=[],relative=new V(),nearest=new V();
     boundary.push(ids[i]);
     for(let vertex=0;vertex<sharedCount;vertex++){
       relative.copy(vertices[vertex]).sub(a);
       const t=relative.dot(delta)/length;
       if(t>0&&t<1&&t*t*length>epsilonSq&&(1-t)**2*length>epsilonSq&&
          nearest.copy(relative).addScaledVector(delta,-t).lengthSq()<=epsilonSq)points.push({vertex,t});
     }
     points.sort((p,q)=>p.t-q.t);
     boundary.push(...points.map(point=>point.vertex));
   }
   if(boundary.length===3){
     faces.push(...boundary);sourceFaces.push(id);
   }else{
     const middle=vertices.push(center)-1;
     for(let i=0;i<boundary.length;i++){
       faces.push(middle,boundary[i],boundary[(i+1)%boundary.length]);sourceFaces.push(id);
     }
   }
 }
 const output={vertProperties:Float32Array.from(vertices.flatMap(p=>p.toArray())),
   triVerts:Uint32Array.from(faces),sourceFaces,referenceNormals:true};
 const appearance=exteriorAppearance(source,output,field,cell);
 if(!appearance)return null;
 const preview=exteriorPreviewModel(model,appearance.meshes);
 const audit=await inspectExteriorCandidate(preview,undefined,source);
 const distance=audit.valid?exteriorDistanceToInput(preview.analysis,field,cell*2)/diameter:Infinity;
 const limit=diameter*.025;
 const reverse=audit.valid?exteriorDistanceToInput(source,exteriorField(preview.analysis,limit),limit)/diameter:Infinity;
 const coverage=Number.isFinite(distance)&&Number.isFinite(reverse)&&await exteriorCoverage(source,preview.analysis,diameter);
 if(!coverage?.valid||!await validateExteriorExport(preview)){
   disposeExterior(preview);
   return null;
 }
 return {preview,scan:audit.scan,exterior:true,planar:true,coverage,
   errorRatio:distance,inputErrorRatio:reverse,
   timing:{planarMs:performance.now()-started},dispose:()=>disposeExterior(preview)};
}

async function finishExteriorRepair(model,before,field,cell,diameter,grid,values){
 const {analysis:source}=model;
 const timing={triangulationMs:0,appearanceMs:0,validationMs:0,simplificationMs:0,stabilizationMs:0};
 function candidate(samples,referenceNormals=false){
   const start=performance.now();
   const output=triangulateExteriorGrid(grid,samples);
   timing.triangulationMs+=performance.now()-start;
   return buildCandidate({...output,referenceNormals});
 }
 function buildCandidate(output){
   if(!output.triVerts.length)return null;
   const start=performance.now();
   const appearance=exteriorAppearance(source,output,field,cell);
   const dense=appearance&&exteriorPreviewModel(model,appearance.meshes);
   timing.appearanceMs+=performance.now()-start;
   return dense&&{appearance,dense,output};
 }
 let selected=candidate(values),stabilizationRadius=0;
 if(source.components.length===1&&(!selected||!sameExteriorTopology(source,selected.dense.analysis))){
   if(selected)disposeExterior(selected.dense);
   selected=null;
   if(source.componentEuler[0]!==2)return null;
   // Use one continuous field on both sides of each crossing. Mixing an inflated
   // interior value with the uninflated exterior distance offsets planar cuts unevenly.
   for(const width of [.6,.8,1]){
     const radius=width*cell;
     const start=performance.now();
     const stabilized=await stabilizeExteriorSamples(field,grid,cell,radius);
     timing.stabilizationMs+=performance.now()-start;
     const stable=candidate(stabilized,true);
     if(!stable)continue;
     if(sameExteriorTopology(source,stable.dense.analysis)){
       selected=stable;
       stabilizationRadius=radius;
       break;
     }
     disposeExterior(stable.dense);
   }
 }
 if(!selected)return null;
 function inputError(preview){
   if(!stabilizationRadius)return 0;
   const limit=diameter*.02;
   return exteriorDistanceToInput(source,exteriorField(preview.analysis,limit),limit)/diameter;
 }
 let anchored=0;
 if(stabilizationRadius){
   const start=performance.now();
   const aligned=alignExteriorPlanes(source,field,selected.output,before,cell,stabilizationRadius);
   timing.stabilizationMs+=performance.now()-start;
   for(let attempt=0;aligned&&attempt<3;attempt++){
     const flat=buildCandidate(aligned);
     if(!flat)break;
     const validationStart=performance.now();
     const faces=flat.appearance.rawFaces.map(id=>({id,quality:true}));
     const audit=await inspectExteriorCandidate(flat.dense,faces,source);
     timing.validationMs+=performance.now()-validationStart;
     if(audit.valid&&Number.isFinite(inputError(flat.dense))){
       disposeExterior(selected.dense);
       selected=flat;
       anchored=aligned.anchored;
       break;
     }
     disposeExterior(flat.dense);
     if(!audit.restore.size)break;
     const vertices=new Set();
     for(const {id} of audit.restore)for(let j=0;j<3;j++)vertices.add(aligned.triVerts[id*3+j]);
     const original=selected.output.vertProperties,points=aligned.vertProperties;
     for(const vertex of vertices)for(let j=0;j<3;j++){
       const i=vertex*3+j;
       points[i]=(points[i]+original[i])*.5;
     }
   }
 }
 let surfaceRelaxation;
 if(stabilizationRadius){
   const before=exteriorSurfaceRoughness(selected.dense.analysis,field,cell);
   for(const strength of [1,.5]){
     const relaxed=buildCandidate(relaxExteriorSurface(field,selected.output,cell,strength));
     if(!relaxed)continue;
     const after=exteriorSurfaceRoughness(relaxed.dense.analysis,field,cell);
     const audit=after<before&&await inspectExteriorCandidate(relaxed.dense,undefined,source);
     if(audit?.valid&&Number.isFinite(inputError(relaxed.dense))&&
        (await exteriorCoverage(source,relaxed.dense.analysis,diameter)).valid){
       disposeExterior(selected.dense);
       selected=relaxed;
       surfaceRelaxation={before,after};
       break;
     }
     disposeExterior(relaxed.dense);
   }
 }
 const {appearance,dense}=selected;
 const denseTriangles=dense.analysis.triangleCount;
 let start;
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
     const inputErrorRatio=Number.isFinite(errorRatio)?inputError(preview):Infinity;
     const coverage=Number.isFinite(inputErrorRatio)&&sameExteriorTopology(source,preview.analysis)&&
       await exteriorCoverage(source,preview.analysis,diameter);
     const roughness=surfaceRelaxation&&exteriorSurfaceRoughness(preview.analysis,field,cell);
     const smoother=!surfaceRelaxation||roughness<surfaceRelaxation.before;
     const valid=coverage?.valid&&smoother&&await validateExteriorExport(preview);
     timing.validationMs+=performance.now()-start;
     if(valid){
       disposeExterior(dense);
       return {preview,scan:audit.scan,exterior:true,coverage,errorRatio,inputErrorRatio,stabilizationRadius,anchored,denseTriangles,timing,
         surfaceRelaxation:surfaceRelaxation&&{...surfaceRelaxation,after:roughness},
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
 const audit=await inspectExteriorCandidate(dense,undefined,source);
 const inputErrorRatio=audit.valid?inputError(dense):Infinity;
 const coverage=Number.isFinite(inputErrorRatio)&&await exteriorCoverage(source,dense.analysis,diameter);
 const valid=coverage?.valid&&await validateExteriorExport(dense);
 timing.validationMs+=performance.now()-start;
 if(!valid){disposeExterior(dense);return null}
 return {preview:dense,scan:audit.scan,exterior:true,coverage,inputErrorRatio,stabilizationRadius,anchored,denseTriangles,timing,surfaceRelaxation,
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
 const valid=!scan.internal&&!scan.betweenParts&&(!baseline||sameExteriorTopology(analysis,baseline));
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
