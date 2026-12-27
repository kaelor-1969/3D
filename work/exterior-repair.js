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
 return {index,nearest,sdf,toWorld:point=>point.applyQuaternion(inverse).add(origin)};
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
     channels:names.map(name=>({name,size:attributes[name].itemSize,values:[]})),indices:[],vertices:new Map()});
   const group=byMaterial.get(materialKey);
   triangle.set(...hit.corners);
   for(const [i,id] of ids.entries()){
     const point=vertices[id],key=id+':'+hit.id;
     if(!group.vertices.has(key)){
       const sample=field.nearest(point,cell*2);
       if(!sample.hit)return null;
       deviation.vertices=Math.max(deviation.vertices,Math.sqrt(sample.squared));
       triangle.closestPointToPoint(point,closest);
       triangle.getBarycoord(closest,weights);
       group.vertices.set(key,group.positions.length/3);
       group.positions.push(...field.toWorld(point.clone()).toArray());
       for(const {name,size,values} of group.channels)for(let component=0;component<size;component++){
         values.push(donor.indices.reduce((sum,vertex,j)=>
           sum+weights.getComponent(j)*attributes[name].getComponent(vertex,component),0));
       }
     }
     group.indices.push(group.vertices.get(key));
   }
 }
 const meshes=[...byMaterial.values()].map(({material,positions,channels,indices})=>{
   const geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
   for(const {name,size,values} of channels)geometry.setAttribute(name,new T.Float32BufferAttribute(values,size));
   geometry.setIndex(indices);
   geometry.computeVertexNormals();
   return new T.Mesh(geometry,material);
 });
 return {meshes,deviation};
}

// The same body diagonal in every grid cell gives matching faces on cell borders.
async function sampleExteriorGrid(field,cell){
 const extent=field.index.limits.clone().expandByScalar(cell*2);
 const size=extent.getSize(new V());
 const [nx,ny,nz]=size.toArray().map(length=>Math.ceil(length/cell)+1);
 const layer=nx*ny,values=new Float32Array(layer*nz);
 const coordinate=id=>[
   extent.min.x+(id%nx)*cell,
   extent.min.y+(Math.floor(id/nx)%ny)*cell,
   extent.min.z+Math.floor(id/layer)*cell
 ];
 for(let iz=0;iz<nz;iz++){
   const end=(iz+1)*layer;
   for(let id=iz*layer;id<end;id++){
     const value=field.sdf(coordinate(id))+cell*.06;
     values[id]=(value>0?1:-1)*Math.max(Math.abs(value),cell*.24);
   }
   if(iz%8===0)await new Promise(resolve=>setTimeout(resolve,0));
 }
 const tetrahedra=[[0,1,3,7],[0,1,5,7],[0,2,3,7],[0,2,6,7],[0,4,5,7],[0,4,6,7]];
 const offsets=[0,1,nx,nx+1,layer,layer+1,layer+nx,layer+nx+1];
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

async function previewExteriorRepair(model,before){
 const error={error:'بازسازی پوستهٔ بیرونی از آزمون اتصال، تداخل یا فاصلهٔ سطح عبور نکرد.'};
 if(!canRebuildExterior(model,before))return error;
 const diameter=bounds(model.analysis.points).getSize(new V()).length(),cell=diameter/100;
 const field=exteriorField(model.analysis,cell*2);
 const output=await sampleExteriorGrid(field,cell);
 if(!output.triVerts.length)return error;
 await MeshoptSimplifier.ready;
 if(MeshoptSimplifier.supported){
   const [reduced]=MeshoptSimplifier.simplify(output.triVerts,output.vertProperties,3,
     Math.floor(output.triVerts.length/12)*3,.0012);
   if(reduced.length<output.triVerts.length){
     const candidate=await checkedExterior(model,{...output,triVerts:reduced},field,cell,diameter);
     if(candidate)return candidate;
   }
 }
 return await checkedExterior(model,output,field,cell,diameter)??error;
}

async function checkedExterior(model,output,field,cell,diameter){
 const appearance=exteriorAppearance(model.analysis,output,field,cell);
 if(!appearance)return null;
 const snapshot=meshSnapshotModel(captureMeshRepair(model));
 const old=[];
 snapshot.root.traverse(node=>{if(node.isMesh)old.push(node)});
 for(const mesh of old)mesh.removeFromParent();
 const inverse=snapshot.root.matrixWorld.clone().invert();
 for(const [i,mesh] of appearance.meshes.entries()){
   mesh.name='CubeExterior_'+(i+1);
   mesh.applyMatrix4(inverse);
   snapshot.root.add(mesh);
 }
 const preview={...createImportedModel(model.name,snapshot.root,[],model.validation,false),copyright:model.copyright};
 const {analysis}=preview;
 const scan=await inspectMeshIntersections(analysis);
 const dispose=()=>appearance.meshes.forEach(mesh=>mesh.geometry.dispose());
 if(analysis.boundary.length||analysis.conflictEdges.length||analysis.degenerateFaces.length||
   analysis.duplicateCount||scan.internal||scan.betweenParts){
   dispose();
   return null;
 }
 try{await encodeGLB(preview)}
 catch{dispose();return null}
 return {preview,scan,exterior:true,errorRatio:Math.max(...Object.values(appearance.deviation))/diameter,dispose};
}
