function localIntersectionOwner(model,zone){
 if(!zone||model.hinge||model.animations.length||zone.faces.length>96)return null;
 const [a,b]=zone.pair;
 const {analysis}=model;
 if(analysis.triangleComponents[a]!==analysis.triangleComponents[b])return null;
 const owner=meshOwnerOfTriangle(analysis.meshes,a);
 return owner&&!owner.deformed&&zone.faces.every(id=>meshOwnerOfTriangle(analysis.meshes,id)===owner)?owner:null;
}

async function previewLocalIntersectionRepair(model,zone){
 const error={error:'برای این ناحیه جابه‌جایی موضعیِ بدون تداخل تازه پیدا نشد.'};
 const owner=localIntersectionOwner(model,zone);
 if(!owner)return error;
 const {analysis}=model,{points,triangles}=analysis;
 const {mesh,firstTriangle}=owner,{geometry:source,matrixWorld}=mesh;
 const position=source.getAttribute('position');
 if(!(position.array instanceof Float32Array)||!matrixWorld.determinant())return error;

 const target=new Set(zone.faces);
 const vertices=new Set(zone.faces.flatMap(id=>triangles[id]));
 const regionSize=bounds([...vertices].map(id=>points[id])).getSize(new V()).length();
 const pinned=new Set([...analysis.boundary,...analysis.conflictEdges].flatMap(({a,b})=>[a,b]));
 const incident=new Map([...vertices].map(id=>[id,[]]));
 triangles.forEach((face,id)=>face.forEach(vertex=>incident.get(vertex)?.push(id)));
 const component=analysis.triangleComponents[zone.pair[0]];
 const end=firstTriangle+(source.index?.count??position.count)/3;
 const movable=[...vertices].filter(vertex=>!pinned.has(vertex)&&incident.get(vertex).every(id=>
   id>=firstTriangle&&id<end&&analysis.triangleComponents[id]===component));
 if(!movable.length)return error;

 const before=new Set();
 await inspectMeshIntersections(analysis,undefined,Infinity,(a,b)=>before.add(edgeKey(a,b)));
 const snapshot=meshSnapshotModel(captureMeshRepair(model));
 const copies=[];
 snapshot.root.traverse(node=>{if(node.isMesh)copies.push(node)});
 const copy=copies[analysis.meshes.indexOf(owner)];
 const inverse=matrixWorld.clone().invert();
 const localIds=new Map(movable.map(id=>[id,new Set()]));
 for(let offset=0;offset<(end-firstTriangle)*3;offset++){
   const vertex=triangles[firstTriangle+Math.floor(offset/3)][offset%3];
   localIds.get(vertex)?.add(source.index?.getX(offset)??offset);
 }
 const means=new Map(movable.map(vertex=>{
   const neighbors=new Set(incident.get(vertex).flatMap(id=>triangles[id]));
   neighbors.delete(vertex);
   const mean=[...neighbors].reduce((sum,id)=>sum.add(points[id]),new V()).divideScalar(neighbors.size);
   return [vertex,mean];
 }));
 const ranked=movable.sort((a,b)=>points[b].distanceToSquared(means.get(b))-points[a].distanceToSquared(means.get(a)));
 const attempts=[...ranked.slice(0,16).map(id=>[id]),ranked];
 for(const ids of attempts){
   const geometry=source.clone(),attribute=geometry.getAttribute('position');
   let displacement=0;
   for(const id of ids){
     const delta=means.get(id).clone().sub(points[id]).clampLength(0,regionSize*.35);
     if(delta.lengthSq()<=regionSize**2*1e-14)continue;
     const local=points[id].clone().add(delta).applyMatrix4(inverse);
     local.set(Math.fround(local.x),Math.fround(local.y),Math.fround(local.z));
     const distance=points[id].distanceTo(local.clone().applyMatrix4(matrixWorld));
     displacement=Math.max(displacement,distance);
     for(const index of localIds.get(id))attribute.setXYZ(index,local.x,local.y,local.z);
   }
   if(!displacement||displacement>regionSize*.35001){geometry.dispose();continue}
   geometry.computeBoundingBox();
   geometry.computeBoundingSphere();
   copy.geometry=geometry;
   const updated=analyzeGLB(snapshot.root);
   const sameTopology=updated.points.length===points.length&&updated.triangles.every((face,i)=>
     face.every((vertex,j)=>vertex===triangles[i][j]))&&
     updated.boundary.length===analysis.boundary.length&&updated.conflictEdges.length===analysis.conflictEdges.length&&
     updated.degenerateFaces.length===analysis.degenerateFaces.length&&updated.duplicateCount===analysis.duplicateCount;
   if(!sameTopology){geometry.dispose();continue}
   let invalid=false;
   const scan=await inspectMeshIntersections(updated,undefined,Infinity,(a,b)=>{
     if(!before.has(edgeKey(a,b))||target.has(a)&&target.has(b))invalid=true;
   });
   if(invalid){geometry.dispose();continue}
   const preview={...snapshot,analysis:updated,box:bounds(updated.points),hingeMesh:hingeSource(updated)};
   try{await encodeGLB(preview)}
   catch{geometry.dispose();continue}
   const changed=updated.points.flatMap((point,id)=>point.equals(points[id])?[]:[id]);
   return {preview,scan,geometry,local:true,displacement,changedFaces:new Set(changed.flatMap(id=>incident.get(id))).size};
 }
 return error;
}

function solidRepairInputs(model,pair){
 const {analysis}=model;
 if(model.animations?.length||model.hinge||!pair)return null;
 const parts=pair.map(id=>analysis.triangleComponents[id]);
 if(parts[0]===parts[1])return null;
 const owners=pair.map(id=>meshOwnerOfTriangle(analysis.meshes,id));
 if(owners[0]===owners[1])return null;
 for(const [i,{mesh,deformed,firstTriangle}] of owners.entries()){
   const {geometry}=mesh, count=geometry.index?.count??geometry.attributes.position.count;
   if(deformed||mesh.children.length||mesh.matrixWorld.determinant()<=0||
     analysis.components[parts[i]].length!==count/3||
     analysis.triangleComponents.slice(firstTriangle,firstTriangle+count/3).some(part=>part!==parts[i])||
     [...analysis.boundary,...analysis.conflictEdges].some(edge=>analysis.triangleComponents[edge.triangle]===parts[i]))return null;
   if(Object.keys(geometry.attributes).some(name=>!/^(position|normal|uv\d*|color)$/.test(name)))return null;
 }
 const attributes=Object.values(owners[0].mesh.geometry.attributes);
 const fields=Object.keys(owners[0].mesh.geometry.attributes).filter(name=>name!=='position');
 const other=owners[1].mesh.geometry.attributes;
 if(Object.keys(other).length!==attributes.length||
   fields.some(name=>owners[0].mesh.geometry.attributes[name].itemSize!==other[name]?.itemSize))return null;
 return {owners,fields};
}

async function previewSolidRepair(model,pair,report){
 const input=solidRepairInputs(model,pair);
 if(!input)return {error:'ادغام حجمی به دو پوستهٔ بسته، مستقل و سازگار نیاز دارد.'};
 const {owners,fields}=input;
 const {Manifold,Mesh}=await loadManifold();
 const materials=new Map(),solids=[];
 try{
   for(const {mesh} of owners){
     const {geometry}=mesh,{attributes,index}=geometry;
     const count=index?.count??attributes.position.count;
     const groups=Array.isArray(mesh.material)?geometry.groups.slice().sort((a,b)=>a.start-b.start):
       [{start:0,count,materialIndex:0}];
     let end=0;
     for(const group of groups){
       if(group.start!==end||group.count%3||!(Array.isArray(mesh.material)?mesh.material[group.materialIndex]:mesh.material))
         return {error:'مرز گروه‌های متریال برای ادغام معتبر نیست.'};
       end+=group.count;
     }
     if(end!==count)return {error:'گروه‌های متریال همهٔ مثلث‌ها را پوشش نمی‌دهند.'};
     const base=Manifold.reserveIDs(groups.length);
     const runIndex=new Uint32Array(groups.length+1),runOriginalID=new Uint32Array(groups.length);
     const triVerts=new Uint32Array(count);
     const vertProperties=[],from=[],to=[],weld=new Map(),propertyIndices=new Map();
     const normalMatrix=new T.Matrix3().getNormalMatrix(mesh.matrixWorld);
     const numProp=3+fields.reduce((sum,name)=>sum+attributes[name].itemSize,0);
     for(let i=0;i<count;i++){
       const id=index?.getX(i)??i;
       if(!propertyIndices.has(id)){
         const position=new V().fromBufferAttribute(attributes.position,id).applyMatrix4(mesh.matrixWorld);
         const location=position.toArray().map(Math.fround);
         const key=location.join(','), next=propertyIndices.size;
         if(weld.has(key)){from.push(next);to.push(weld.get(key))}
         else weld.set(key,next);
         propertyIndices.set(id,next);
         vertProperties.push(...location);
         for(const field of fields){
           const attribute=attributes[field];
           if(field==='normal')vertProperties.push(...new V().fromBufferAttribute(attribute,id).applyNormalMatrix(normalMatrix).toArray());
           else for(let channel=0;channel<attribute.itemSize;channel++)vertProperties.push(attribute.getComponent(id,channel));
         }
       }
       triVerts[i]=propertyIndices.get(id);
     }
     groups.forEach(({start,materialIndex},i)=>{
       runIndex[i]=start;
       runOriginalID[i]=base+i;
       materials.set(base+i,Array.isArray(mesh.material)?mesh.material[materialIndex]:mesh.material);
     });
     runIndex[groups.length]=count;
     const solid=new Manifold(new Mesh({numProp,triVerts,vertProperties:new Float32Array(vertProperties),
       mergeFromVert:new Uint32Array(from),mergeToVert:new Uint32Array(to),runIndex,runOriginalID}));
     solids.push(solid);
     if(!(solid.volume()>0))return {error:'جهت یا حجم یکی از پوسته‌ها معتبر نیست.'};
   }
   const union=Manifold.union(solids);
   solids.push(union);
   if(union.isEmpty())return {error:'ادغام حجم معتبر تولید نکرد.'};
   const output=union.getMesh();
   const geometry=new T.BufferGeometry(),used=[];
   const positions=new Float32Array(output.numVert*3);
   const attributes=owners[0].mesh.geometry.attributes;
   let channel=3;
   const fieldData=fields.map(name=>{
     const size=attributes[name].itemSize,start=channel;
     channel+=size;
     return {name,size,start,values:new Float32Array(output.numVert*size)};
   });
   for(let id=0;id<output.numVert;id++){
     const offset=id*output.numProp;
     positions.set(output.vertProperties.subarray(offset,offset+3),id*3);
     for(const {name,size,start,values} of fieldData){
       const row=output.vertProperties.subarray(offset+start,offset+start+size);
       if(name==='normal')values.set(new V(...row).normalize().toArray(),id*size);
       else values.set(row,id*size);
     }
   }
   // Exact geometric welds can have separate UVs and normals.
   for(let i=0;i<output.mergeFromVert.length;i++){
     const from=output.mergeFromVert[i],to=output.mergeToVert[i];
     positions.set(positions.subarray(to*3,to*3+3),from*3);
   }
   geometry.setAttribute('position',new T.BufferAttribute(positions,3));
   for(const {name,size,values} of fieldData)geometry.setAttribute(name,new T.BufferAttribute(values,size));
   geometry.setIndex(new T.BufferAttribute(output.triVerts.slice(),1));
   for(const [i,id] of output.runOriginalID.entries()){
     const material=materials.get(id);
     if(!material)return {error:'متریال بخشی از سطح خروجی شناسایی نشد.'};
     if(!used.includes(material))used.push(material);
     geometry.addGroup(output.runIndex[i],output.runIndex[i+1]-output.runIndex[i],used.indexOf(material));
   }
   const snapshot=meshSnapshotModel(captureMeshRepair(model));
   const copies=[];
   snapshot.root.traverse(mesh=>{if(mesh.isMesh)copies.push(mesh)});
   for(const owner of owners)copies[model.analysis.meshes.indexOf(owner)].removeFromParent();
   const merged=new T.Mesh(geometry,used);
   merged.name=owners.map(({mesh})=>mesh.name).filter(Boolean).join(' + ')||'ادغام حجم';
   snapshot.root.add(merged);
   const preview={...createImportedModel(model.name,snapshot.root,[],model.validation,false),copyright:model.copyright};
   const {analysis}=preview;
   const mergedOwner=analysis.meshes.find(owner=>owner.mesh===merged);
   const scan=await inspectMeshIntersections(analysis,undefined,mergedOwner.firstTriangle);
   if(analysis.duplicateCount>model.analysis.duplicateCount||analysis.degenerateFaces.length>model.analysis.degenerateFaces.length||
     analysis.conflictEdges.length>model.analysis.conflictEdges.length||
     analysis.boundary.some(edge=>edge.triangle>=mergedOwner.firstTriangle)||
     scan.internal+scan.betweenParts>=report.internal+report.betweenParts||
     scan.focused){
     geometry.dispose();
     return {error:'خروجی ادغام آزمون تداخل و اتصال مش را نگذرانْد.'};
   }
   await encodeGLB(preview);
   return {preview,scan,geometry};
 }catch{
   return {error:'این دو پوسته در موتور ادغام، حجم معتبر نساختند.'};
 }finally{
   for(const solid of solids.reverse())solid.delete();
 }
}
