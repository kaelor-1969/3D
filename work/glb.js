function edgeKey(a,b){
 return a<b?a+','+b:b+','+a;
}

function quadTriangles(loop, points, edges, triangles) {
 const [a,b,c,d]=loop.map(i=>points[i]);
 const length=Math.max(...[b,c,d].map(p=>a.distanceTo(p)),b.distanceTo(d));
 const areaFloor=length**2*1e-8;
 const normal=c.clone().sub(a).cross(d.clone().sub(b));
 if(normal.length()<=areaFloor)return null;
 normal.normalize();
 if(Math.abs(b.clone().sub(a).dot(normal))>length*1e-4)return null;
 if(capOverlapsRim(loop,points,edges,triangles,normal,length))return null;
 const splits=[[[0,1,2],[0,2,3]],[[0,1,3],[1,2,3]]];
 const corners=[a,b,c,d];
 const diagonals=[[0,2],[1,3]];
 const split=splits.find((pair,index)=>{
   const [a,b]=diagonals[index].map(i=>loop[i]);
   return !edges.has(edgeKey(a,b))&&pair.every(([i,j,k])=>corners[j].clone().sub(corners[i])
     .cross(corners[k].clone().sub(corners[i])).dot(normal)>areaFloor);
 });
 return split?.flat().map(i=>loop[i])??null;
}

function capOverlapsRim(loop,points,edges,triangles,normal,length){
 // An outer boundary of a flat sheet can already have faces on the cap side.
 return loop.some((from,i)=>{
   const to=loop[(i+1)%loop.length];
   const adjacent=edges.get(edgeKey(from,to));
   if(!adjacent)return false;
   const face=triangles[adjacent.triangle];
   const corner=points[face.find(id=>id!==from&&id!==to)].clone().sub(points[from]);
   const edge=points[to].clone().sub(points[from]);
   return Math.abs(corner.dot(normal))<=length*1e-4&&edge.cross(corner).dot(normal)>length**2*1e-8;
 });
}

function polygonTriangles(loop,points,edges,triangles){
 const origin=points[loop[0]];
 const local=loop.map(id=>points[id].clone().sub(origin));
 const length=Math.max(...local.map(point=>point.length()));
 const normal=new V();
 for(let i=1;i<local.length-1;i++)normal.add(local[i].clone().cross(local[i+1]));
 if(normal.length()<=length**2*1e-8)return null;
 normal.normalize();
 if(local.some(point=>Math.abs(point.dot(normal))>length*1e-4)||
    capOverlapsRim(loop,points,edges,triangles,normal,length))return null;
 const x=local[1].clone().normalize();
 const y=normal.clone().cross(x).normalize();
 const contour=local.map(p=>new T.Vector2(p.dot(x)/length,p.dot(y)/length));
 const faces=triangulateContour(contour);
 if(!faces)return null;
 const rim=new Set(loop.map((id,i)=>edgeKey(id,loop[(i+1)%loop.length])));
 for(const face of faces){
   for(let i=0;i<3;i++){
     const edge=edgeKey(loop[face[i]],loop[face[(i+1)%3]]);
     if(edges.has(edge)&&!rim.has(edge))return null;
   }
 }
 return faces.flat().map(i=>loop[i]);
}

function turn2D(a,b,c){
 return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
}

function triangulateContour(contour){
 const tolerance=1e-8;
 const count=contour.length;
 for(let i=0;i<count;i++){
   const a=contour[i],b=contour[(i+1)%count];
   for(let j=i+2;j<count;j++){
     if(i===0&&j===count-1)continue;
     const c=contour[j],d=contour[(j+1)%count];
     const separated=['x','y'].some(axis=>
       Math.max(a[axis],b[axis])<Math.min(c[axis],d[axis])-tolerance||
       Math.max(c[axis],d[axis])<Math.min(a[axis],b[axis])-tolerance);
     const sameSide=(a,b,c,d)=>{
       const first=turn2D(a,b,c),second=turn2D(a,b,d);
       return Math.min(first,second)>tolerance||Math.max(first,second)<-tolerance;
     };
     if(!separated&&!sameSide(a,b,c,d)&&!sameSide(c,d,a,b))return null;
   }
 }
 const faces=T.ShapeUtils.triangulateShape(contour,[]);
 if(faces.length!==count-2)return null;
 for(const face of faces){
   const area=turn2D(...face.map(i=>contour[i]));
   if(Math.abs(area)<=tolerance)return null;
   if(area<0)face.reverse();
 }
 return faces;
}

function hasDeformation(mesh){
 return mesh.isSkinnedMesh||Object.values(mesh.geometry.morphAttributes).some(attributes=>attributes.length);
}

function analyzeGLB(root) {
 root.updateMatrixWorld(true);
 const points=[], positions=new Map(), edges=new Map(), meshes=[], triangles=[], parents=[], reflections=[];
 const duplicateFaces=new Set(), overlappingFaces=new Map(), degenerateFaces=[];
 const occupied=new Set();
 let duplicateCount=0, overlappingCount=0;
 function componentOf(i){
   while(parents[i]!==i){
     parents[i]=parents[parents[i]];
     i=parents[i];
   }
   return i;
 }
 root.traverse(mesh=>{
   if(!mesh.isMesh)return;
   const {geometry}=mesh, position=geometry.getAttribute('position'), index=geometry.index;
   if(!position || mesh.isInstancedMesh)
     throw new Error('Unsupported geometry');
   const count=index?.count??position.count;
   if(count%3)throw new Error('Invalid triangle count');
   const localIndices=new Map(), welded=[];
   for(let i=0;i<count;i++){
     const original=index?index.getX(i):i;
     if(welded[original]!==undefined)continue;
     const point=new V().fromBufferAttribute(position,original).applyMatrix4(mesh.matrixWorld);
     if(!point.toArray().every(Number.isFinite))throw new Error('Invalid position');
     const key=point.toArray().join(',');
     if(!positions.has(key)){
       positions.set(key,points.length);
       points.push(point);
     }
     const id=positions.get(key);
     welded[original]=id;
     if(!localIndices.has(id))localIndices.set(id,original);
   }
   const duplicateOffsets=new Set(), degenerateOffsets=new Set(), coincident=new Map();
   const attributes=[...Object.values(geometry.attributes),...Object.values(geometry.morphAttributes).flat()];
   const deformed=hasDeformation(mesh),mirrored=mesh.matrixWorld.determinant()<0;
   const materialSlots=new Int32Array(count/3);
   if(Array.isArray(mesh.material)){
     materialSlots.fill(-1);
     geometry.groups.forEach(({start,count,materialIndex})=>
       materialSlots.fill(materialIndex,start/3,(start+count)/3));
   }
   meshes.push({mesh,localIndices,firstTriangle:triangles.length,duplicateOffsets,degenerateOffsets,deformed,mirrored});
   for(let i=0;i<count;i+=3){
     const triangle=triangles.length;
     const corners=[i,i+1,i+2].map(j=>index?index.getX(j):j);
     const face=corners.map(j=>welded[j]);
     const [a,b,c]=face;
     triangles.push(face);
     reflections.push(mirrored);
     parents.push(triangle);
     if(a===b||b===c||c===a||
        points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a])).lengthSq()===0){
       degenerateFaces.push(face);
       if(!deformed)degenerateOffsets.add(i);
       continue;
     }
     const sorted=[...face].sort((a,b)=>a-b);
     const key=sorted.join(',');
     const variants=coincident.get(key);
     const start=face.indexOf(sorted[0]);
     const ordered=[0,1,2].map(j=>corners[(start+j)%3]);
     const direction=face[(start+1)%3]===sorted[1];
     const material=materialSlots[i/3];
     const original=variants?.find(other=>other.direction===direction&&other.material===material&&
       ordered.every((vertex,j)=>vertex===other.ordered[j]||attributes.every(attribute=>{
         for(let k=0;k<attribute.itemSize;k++){
           if(attribute.getComponent(vertex,k)!==attribute.getComponent(other.ordered[j],k))return false;
         }
         return true;
       })));
     if(original){
       duplicateOffsets.add(i);
       duplicateFaces.add(triangles[original.triangle]);
       duplicateCount++;
     }else{
       const record={triangle,ordered,direction,material};
       if(variants)variants.push(record);
       else coincident.set(key,[record]);
       if(occupied.has(key)){
         overlappingCount++;
         overlappingFaces.set(key,face);
       }else occupied.add(key);
     }
     for(const [from,to] of mirrored?[[b,a],[c,b],[a,c]]:[[a,b],[b,c],[c,a]]){
       const key=edgeKey(from,to);
       const edge=edges.get(key);
       if(!edge)edges.set(key,{a:from,b:to,count:1,forward:1,reverse:0,triangle});
       else{
         parents[componentOf(triangle)]=componentOf(edge.triangle);
         if(++edge.count>2||edge.a===from)edge.conflict=true;
         if(!original)edge[edge.a===from?'forward':'reverse']++;
       }
     }
   }
 });
 if(!triangles.length)throw new Error('No triangles');
 const componentIds=new Map(), components=[];
 const triangleComponents=triangles.map((triangle,i)=>{
   const parent=componentOf(i);
   if(!componentIds.has(parent)){
     componentIds.set(parent,components.length);
     components.push([]);
   }
   const id=componentIds.get(parent);
   components[id].push(triangle);
   return id;
 });
 const boundary=[], conflictEdges=[], unsafeParts=new Set();
 const edgeTotals=Array(components.length).fill(0),vertexSets=components.map(()=>new Set());
 for(const edge of edges.values()){
   const part=triangleComponents[edge.triangle];
   edgeTotals[part]++;
   vertexSets[part].add(edge.a).add(edge.b);
   if(edge.count===1)boundary.push(edge);
   if(edge.conflict){
     if(edge.forward>1||edge.reverse>1)conflictEdges.push(edge);
     unsafeParts.add(triangleComponents[edge.triangle]);
   }
 }
 const degenerateVertices=new Set(degenerateFaces.flat());
 const neighbors=new Map();
 for(const {a,b} of boundary){
   if(!neighbors.has(a))neighbors.set(a,[]);
   if(!neighbors.has(b))neighbors.set(b,[]);
   neighbors.get(a).push(b);
   neighbors.get(b).push(a);
 }
 const visited=new Set();
 let loops=0, patch=null, attachment=null, reviewBoundaries=0;
 const repairableBoundary=new Set(), manualPatches=[], quadPatches=[], rigPatches=[], boundaryLoops=[], collisionBlocked=new Set();
 const incoming=new Map(boundary.map(({a,b})=>[b,a]));
 const outgoing=new Map(boundary.map(edge=>[edge.a,edge]));
 for(const start of neighbors.keys()){
   if(visited.has(start))continue;
   const component=[start];
   visited.add(start);
   for(let i=0;i<component.length;i++){
     for(const next of neighbors.get(component[i])){
       if(visited.has(next))continue;
       visited.add(next);
       component.push(next);
     }
   }
   const closed=component.every(id=>neighbors.get(id).length===2);
   if(closed)loops++;
   if(closed){
     const ordered=[start],seen=new Set(ordered);
     while(ordered.length<component.length){
       const next=incoming.get(ordered.at(-1));
       if(next===undefined||seen.has(next))break;
       ordered.push(next);seen.add(next);
     }
     if(ordered.length===component.length&&incoming.get(ordered.at(-1))===start)boundaryLoops.push(ordered);
   }
   if(!closed||component.length>largeHoleLimit||component.some(id=>
     degenerateVertices.has(id)||unsafeParts.has(triangleComponents[outgoing.get(id)?.triangle]))){
     reviewBoundaries++;
     continue;
   }
   const loop=[start];
   while(loop.length<component.length){
     const next=incoming.get(loop.at(-1));
     if(next===undefined||loop.includes(next))break;
     loop.push(next);
   }
   const valid=loop.length===component.length&&incoming.get(loop.at(-1))===start;
   if(loop.some(id=>meshOwnerOfTriangle(meshes,outgoing.get(id)?.triangle)?.deformed)){
     const rigChart=valid&&loop.length<=32&&rigHoleChart(loop,triangles,meshes,outgoing);
     if(rigChart)rigPatches.push({loop,attachment:{owner:rigChart.owner},rigChart});
     reviewBoundaries++;
     continue;
   }
   if(valid&&loop.length>12){
     manualPatches.push({loop,large:true});
     continue;
   }
   const automatic=loop.length===4;
   const triangulate=automatic?quadTriangles:polygonTriangles;
   const candidate=valid&&triangulate(loop,points,edges,triangles);
   if(candidate&&regionIntersectsModel(candidate,loop,points,triangles,new Set())){
     collisionBlocked.add(loop[0]);
     reviewBoundaries++;
     continue;
   }
   const target=candidate&&capAttachment(candidate,points,meshes);
   if(!target){
     reviewBoundaries++;
     continue;
   }
   if(!automatic){
     manualPatches.push({loop,patch:candidate,attachment:target});
     continue;
   }
   for(const id of loop)repairableBoundary.add(id);
   quadPatches.push({loop,patch:candidate,attachment:target});
   if(!patch){patch=candidate;attachment=target}
 }
 const analysis={points,triangles,boundary,loops,patch,attachment,repairableBoundary,reviewBoundaries,manualPatches,quadPatches,rigPatches,collisionBlocked,
   triangleCount:triangles.length,meshes,components,triangleComponents,
   componentEuler:components.map((faces,i)=>vertexSets[i].size-edgeTotals[i]+faces.length),
   duplicateCount,duplicateFaces,overlappingCount,overlappingFaces,conflictEdges,degenerateFaces};
 analysis.removableDegenerate=meshes.reduce((total,{mesh,degenerateOffsets})=>{
   const count=mesh.geometry.index?.count??mesh.geometry.getAttribute('position').count;
   return total+(degenerateOffsets.size*3<count?degenerateOffsets.size:0);
 },0);
 analysis.windingFaces=consistentWindingFaces(analysis,reflections).filter(id=>!meshOwnerOfTriangle(meshes,id).deformed);
 analysis.quality=assessMeshQuality(analysis,boundaryLoops);
 const eligible=quadPatches.find(candidate=>analysis.quality.byVertex.get(candidate.loop[0])?.kind!=='opening');
 analysis.patch=eligible?.patch??null;
 analysis.attachment=eligible?.attachment??null;
 analysis.autoPatch=quadPatches.find(candidate=>analysis.quality.byVertex.get(candidate.loop[0])?.kind==='defect')??null;
 return analysis;
}

function meshOwnerOfTriangle(meshes,id){
 let low=0,high=meshes.length;
 while(low<high){
   const middle=(low+high)>>1;
   if(meshes[middle].firstTriangle<=id)low=middle+1;
   else high=middle;
 }
 return meshes[low-1];
}

function capAttachment(patch,points,meshes){
 const owner=meshes.find(({localIndices,deformed})=>!deformed&&patch.every(id=>localIndices.has(id)));
 if(owner)return {owner};
 // Across primitives, use a coordinate frame that preserves Float32 positions in world space.
 const ids=[...new Set(patch)];
 for(const {mesh,deformed} of meshes){
   if(deformed)continue;
   if(mesh.matrixWorld.determinant()===0)continue;
   const inverse=mesh.matrixWorld.clone().invert();
   const local=ids.map(id=>points[id].clone().applyMatrix4(inverse));
   for(const p of local)p.set(Math.fround(p.x),Math.fround(p.y),Math.fround(p.z));
   if(local.every((p,i)=>p.clone().applyMatrix4(mesh.matrixWorld).equals(points[ids[i]])))
     return {parent:mesh,local,indices:patch.map(id=>ids.indexOf(id))};
 }
 return null;
}

function consistentWindingFaces({triangles,triangleComponents,conflictEdges,duplicateCount,overlappingCount,degenerateFaces},reflections=[]){
 if(!conflictEdges.length||duplicateCount||overlappingCount||degenerateFaces.length)return [];
 const targets=new Set(conflictEdges.map(edge=>triangleComponents[edge.triangle]));
 const components=new Map([...targets].map(id=>[id,{edges:new Map(),faces:[]} ]));
 for(const [id,face] of triangles.entries()){
   const component=components.get(triangleComponents[id]);
   if(!component)continue;
   component.faces.push(id);
   for(let i=0;i<3;i++){
     const a=face[i],b=face[(i+1)%3],key=edgeKey(a,b);
     if(!component.edges.has(key))component.edges.set(key,[]);
     component.edges.get(key).push({face:id,forward:(a<b)!==Boolean(reflections[id])});
   }
 }
 const repairs=[];
 for(const {edges,faces} of components.values()){
   if([...edges.values()].some(list=>list.length>2))continue;
   const neighbors=new Map(faces.map(id=>[id,[]]));
   for(const list of edges.values())if(list.length===2){
     const [a,b]=list, opposite=a.forward===b.forward?1:0;
     neighbors.get(a.face).push([b.face,opposite]);
     neighbors.get(b.face).push([a.face,opposite]);
   }
   const parity=new Map([[faces[0],0]]);
   let consistent=true;
   for(const [id,value] of parity)for(const [next,opposite] of neighbors.get(id)){
     const expected=value^opposite;
     if(!parity.has(next))parity.set(next,expected);
     else if(parity.get(next)!==expected)consistent=false;
   }
   if(!consistent||parity.size!==faces.length)continue;
   const flipped=faces.filter(id=>parity.get(id)===1);
   // Preserve the majority orientation; an equal split has no reliable reference.
   if(flipped.length*2===faces.length)continue;
   for(const id of faces)if(parity.get(id)===(flipped.length*2<faces.length?1:0))repairs.push(id);
 }
 return repairs;
}

function geometryWithoutTriangles(previous,removed,flipped=new Set()){
 const oldIndex=previous.index, count=oldIndex?.count??previous.getAttribute('position').count;
 const indices=[], offsets=new Uint32Array(count/3+1);
 // Compact only the draw index. Keep all original vertex data intact.
 for(let i=0;i<count;i+=3){
   offsets[i/3]=indices.length;
   if(removed.has(i))continue;
   const order=flipped.has(i)?[i,i+2,i+1]:[i,i+1,i+2];
   for(const index of order)indices.push(oldIndex?oldIndex.getX(index):index);
 }
 offsets[count/3]=indices.length;
 const geometry=previous.clone();
 geometry.setIndex(indices);
 geometry.clearGroups();
 for(const group of previous.groups){
   const start=offsets[group.start/3],end=offsets[(group.start+group.count)/3];
   if(end>start)geometry.addGroup(start,end-start,group.materialIndex);
 }
 if(flipped.size){
   const touched=new Set();
   for(const offset of flipped)for(let i=0;i<3;i++)touched.add(oldIndex?oldIndex.getX(offset+i):offset+i);
   geometry.computeVertexNormals();
   const normal=geometry.attributes.normal,original=previous.attributes.normal;
   if(original)for(let i=0;i<normal.count;i++)if(!touched.has(i))
     normal.setXYZ(i,original.getX(i),original.getY(i),original.getZ(i));
   if(previous.hasAttribute('tangent')){
     geometry.deleteAttribute('tangent');
     if(geometry.hasAttribute('uv'))geometry.computeTangents();
   }
 }
 return geometry;
}

function removeDuplicateTriangles(model){
 return rewriteMeshFaces(model,({duplicateOffsets})=>({removed:duplicateOffsets}));
}

function rewriteMeshFaces(model,changes){
 const {root,analysis}=model;
 const oldGeometries=new Set();
 for(const owner of analysis.meshes){
   const {mesh}=owner,{removed,flipped}=changes(owner);
   if(!removed.size&&!flipped?.size)continue;
   const previous=mesh.geometry;
   mesh.geometry=geometryWithoutTriangles(previous,removed,flipped);
   oldGeometries.add(previous);
 }
 for(const {mesh} of analysis.meshes)oldGeometries.delete(mesh.geometry);
 for(const geometry of oldGeometries)geometry.dispose();
 const updated=analyzeGLB(root);
 const hingeMesh=model.animations?.length?null:hingeSource(updated),preset=presetHinge(hingeMesh,updated);
 const hinge=preset?prepareHinge(model.scene,updated,hingeMesh,preset):null;
 return {...model,analysis:updated,hingeMesh,hinge};
}

function cleanMeshGeometry(model,orient=true){
 if(model.analysis.removableDegenerate)model=rewriteMeshFaces(model,({mesh,degenerateOffsets})=>{
   const count=mesh.geometry.index?.count??mesh.geometry.getAttribute('position').count;
   return {removed:degenerateOffsets.size*3<count?degenerateOffsets:new Set()};
 });
 const {analysis}=model;
 if(!orient||!analysis.windingFaces.length)return model;
 const edits=new Map(analysis.meshes.map(owner=>[owner,new Set()]));
 for(const id of analysis.windingFaces){
   const owner=meshOwnerOfTriangle(analysis.meshes,id);
   edits.get(owner).add((id-owner.firstTriangle)*3);
 }
 return rewriteMeshFaces(model,owner=>({removed:new Set(),flipped:edits.get(owner)}));
}

function capMaterial(material,flatShading=true){
 const source=Array.isArray(material)?material[0]:material;
 return new T.MeshStandardMaterial({color:source?.color??0xb8bdc7,
   roughness:source?.roughness??1,metalness:source?.metalness??0,flatShading,side:T.DoubleSide});
}

function capChart(points,indices){
 const [a,b,c]=indices.slice(0,3).map(i=>points[i]);
 const horizontal=b.clone().sub(a).normalize();
 const normal=horizontal.clone().cross(c.clone().sub(a)).normalize();
 const vertical=normal.clone().cross(horizontal);
 const projected=points.map(p=>{
   const direction=p.clone().sub(a);
   return [direction.dot(horizontal),direction.dot(vertical)];
 });
 const min=[0,1].map(axis=>Math.min(...projected.map(p=>p[axis])));
 const max=[0,1].map(axis=>Math.max(...projected.map(p=>p[axis])));
 const extent=Math.max(max[0]-min[0],max[1]-min[1]);
 const uv=projected.map(p=>p.map((value,axis)=>(value-min[axis])/extent));
 return {normal,uv};
}

function appendCapVertices(geometry,parts){
 const position=geometry.getAttribute('position'), firstNew=position.count;
 const vertices=[],indices=[];
 for(const {sourceIds,triangles,chart} of parts){
   const local=sourceIds.map(i=>new V().fromBufferAttribute(position,i));
   const {normal,uv}=chart?{uv:chart}:capChart(local,triangles);
   const curvedNormals=chart&&surfaceNormals(local,triangles);
   for(const i of triangles)indices.push(firstNew+vertices.length+i);
   sourceIds.forEach((id,i)=>vertices.push({id,uv:uv[i],direction:curvedNormals?.[i]??normal}));
 }
 for(const [name,attribute] of Object.entries(geometry.attributes)){
   const {count,itemSize,normalized}=attribute;
   const interleaved=attribute.isInterleavedBufferAttribute;
   const source=interleaved?attribute.data.array:attribute.array;
   const data=new source.constructor((count+vertices.length)*itemSize);
   const stride=interleaved?attribute.data.stride:itemSize;
   const offset=interleaved?attribute.offset:0;
   function copy(target,vertex){
     const start=vertex*stride+offset;
     data.set(source.subarray(start,start+itemSize),target*itemSize);
   }
   if(interleaved){
     for(let i=0;i<count;i++)copy(i,i);
   }else data.set(source);
   const expanded=new T.BufferAttribute(data,itemSize,normalized);
   vertices.forEach(({id,uv,direction},i)=>{
     const target=count+i;
     copy(target,id);
     if(/^uv\d*$/.test(name))expanded.setXY(target,...uv);
     if(name==='normal')expanded.setXYZ(target,direction.x,direction.y,direction.z);
   });
   geometry.setAttribute(name,expanded);
 }
 return indices;
}

function surfaceNormals(points,indices){
 const normals=points.map(()=>new V());
 for(let i=0;i<indices.length;i+=3){
   const [a,b,c]=indices.slice(i,i+3);
   const normal=points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a]));
   for(const id of [a,b,c])normals[id].add(normal);
 }
 return normals.map(normal=>normal.normalize());
}

function texturedHolePatch(analysis,patch){
 const vertices=new Set(patch);
 const rim=analysis.boundary.filter(({a,b})=>vertices.has(a)&&vertices.has(b));
 if(!rim.length||rim.length!==vertices.size)return null;
 const ownerIndex=analysis.meshes.findLastIndex(({firstTriangle})=>firstTriangle<=rim[0].triangle);
 const owner=analysis.meshes[ownerIndex],{mesh,firstTriangle}=owner;
 const end=analysis.meshes[ownerIndex+1]?.firstTriangle??analysis.triangles.length;
 const {geometry,material}=mesh;
 const groupAt=offset=>geometry.groups.find(({start,count})=>offset>=start&&offset<start+count);
 const group=Array.isArray(material)?groupAt((rim[0].triangle-firstTriangle)*3):null;
 const surface=Array.isArray(material)?material[group?.materialIndex]:material;
 const textures=Object.values(surface??{}).filter(value=>value?.isTexture);
 if(!textures.length)return null;

 const edgeFrom=new Map();
 for(const {a,b,triangle} of rim){
   if(triangle<firstTriangle||triangle>=end)return null;
   const offset=(triangle-firstTriangle)*3;
   if(group&&groupAt(offset)?.materialIndex!==group.materialIndex)return null;
   const indices=[0,1,2].map(i=>geometry.index?geometry.index.getX(offset+i):offset+i);
   const face=analysis.triangles[triangle];
   edgeFrom.set(b,{from:b,to:a,start:indices[face.indexOf(b)],end:indices[face.indexOf(a)],indices,face});
 }
 const loop=[];
 let next=rim[0].b;
 for(let i=0;i<rim.length;i++){
   const side=edgeFrom.get(next);
   if(!side)return null;
   loop.push(side);
   next=side.to;
   if(next===rim[0].b&&i<rim.length-1)return null;
 }
 if(next!==rim[0].b)return null;
 const channels=new Set(textures.map(texture=>texture.channel??0));
 const uvs=[...channels].map(channel=>geometry.getAttribute(channel?'uv'+channel:'uv'));
 if(uvs.some(uv=>!uv))return null;
 const seams=[];
 for(const [i,side] of loop.entries()){
   if(side.start!==loop[(i+loop.length-1)%loop.length].end)seams.push(i);
 }
 if(!seams.length){
   const indices=holeChartIndices(loop,patch,uvs);
   return indices&&{owner,group,indices};
 }
 if(seams.length!==2)return null;
 const sides=[loop.slice(seams[0],seams[1]),loop.slice(seams[1]).concat(loop.slice(0,seams[0]))];
 const shortSide=sides.find(run=>run.length===1);
 if(shortSide){
   // A hard corner can place the chart break along a rim edge instead of through the fill.
   const [edge]=shortSide;
   const faceNormal=ids=>{
     const [a,b,c]=ids.map(id=>analysis.points[id]);
     return b.clone().sub(a).cross(c.clone().sub(a)).normalize();
   };
   const adjacent=patch.findIndex((_,i)=>i%3===0&&[edge.from,edge.to].every(id=>patch.slice(i,i+3).includes(id)));
   if(adjacent<0||faceNormal(edge.face).dot(faceNormal(patch.slice(adjacent,adjacent+3)))>.5)return null;
   const indices=holeChartIndices(sides.find(run=>run!==shortSide),patch,uvs);
   return indices&&{owner,group,indices,seam:true};
 }
 const contours=sides.map(run=>run.map(edge=>edge.from).concat(run.at(-1).to));
 const charts=contours.map(contour=>new Set(contour));
 const faces=[[],[]];
 for(let i=0;i<patch.length;i+=3){
   const triangle=patch.slice(i,i+3);
   const chart=charts.findIndex(vertices=>triangle.every(id=>vertices.has(id)));
   if(chart>=0)faces[chart].push(...triangle);
 }
 const split=faces[0].length+faces[1].length===patch.length?faces:splitPlanarHole(analysis,patch,contours);
 if(!split)return null;
 const indices=sides.map((run,i)=>split[i].length&&holeChartIndices(run,split[i],uvs));
 return indices.every(Boolean)?{owner,group,indices:indices.flat(),seam:true}:null;
}

function splitPlanarHole({points,triangles},patch,contours){
 const vertices=new Set(patch), edges=new Map();
 const anchor=points[patch[0]];
 const axis=points[patch[1]].clone().sub(anchor).cross(points[patch[2]].clone().sub(anchor)).normalize();
 const extent=Math.max(...[...vertices].map(id=>points[id].distanceTo(anchor)));
 if([...vertices].some(id=>Math.abs(points[id].clone().sub(anchor).dot(axis))>extent*1e-6))return null;
 for(const [triangle,face] of triangles.entries())for(let i=0;i<3;i++){
   const a=face[i],b=face[(i+1)%3];
   if(vertices.has(a)&&vertices.has(b))edges.set(edgeKey(a,b),{triangle});
 }
 if(edges.has(edgeKey(contours[0][0],contours[1][0])))return null;
 const split=contours.map(loop=>polygonTriangles(loop,points,edges,triangles));
 if(split.some(part=>!part))return null;
 const projectedArea=faces=>{
   let total=0;
   for(let i=0;i<faces.length;i+=3){
     const [a,b,c]=faces.slice(i,i+3).map(id=>points[id]);
     const area=b.clone().sub(a).cross(c.clone().sub(a)).dot(axis);
     if(area<=0)return NaN;
     total+=area;
   }
   return total;
 };
 const area=projectedArea(patch), divided=projectedArea(split.flat());
 return Math.abs(area-divided)<=area*1e-6?split:null;
}

function holeChartIndices(edges,patch,uvs){
 const corners=new Map(edges.map(edge=>[edge.from,edge.start]));
 corners.set(edges.at(-1).to,edges.at(-1).end);
 const indices=patch.map(id=>corners.get(id));
 const rim=[...corners.values()],neighbors=edges.map(edge=>edge.indices);
 return uvs.every(uv=>holeUVContinues(uv,rim,indices,neighbors))?indices:null;
}

function holeUVContinues(uv,rim,patch,neighbors){
 const vertex=id=>new T.Vector2(uv.getX(id),uv.getY(id));
 const origin=vertex(rim[0]);
 const contour=rim.map(id=>vertex(id).sub(origin));
 const extent=Math.max(...contour.map(point=>point.length()));
 if(!Number.isFinite(extent)||extent===0)return false;
 if(!triangulateContour(contour.map(point=>point.divideScalar(extent))))return false;
 const direction=Math.sign(T.ShapeUtils.area(contour));
 const followsChart=ids=>{
   const area=turn2D(...ids.map(vertex));
   return Number.isFinite(area)&&area*direction>extent**2*1e-8;
 };
 for(let i=0;i<patch.length;i+=3)if(!followsChart(patch.slice(i,i+3)))return false;
 return neighbors.every(followsChart);
}

function prepareGLBRepair(analysis,repair){
 const {patch,attachment,removed}=repair;
 const textured=repair.untextured?null:repair.rigChart??(removed?repair.regionChart:texturedHolePatch(analysis,patch));
 const {owner}=textured?.owner?textured:attachment;
 if(owner){
   const {mesh,localIndices}=owner;
   const previous=mesh.geometry;
   const geometry=removed?geometryWithoutTriangles(previous,removed):previous.clone();
   let material=mesh.material,ownedMaterial;
   const oldIndex=geometry.index;
   const count=oldIndex?.count??geometry.getAttribute('position').count;
   const indices=Array.from({length:count},(_,i)=>oldIndex?oldIndex.getX(i):i);
   if(textured?.sources&&!appendInterpolatedRigVertex(geometry,textured.sources)){
     geometry.dispose();
     throw new Error('Could not reproduce the validated rig patch');
   }
   if(textured){
     const {group}=textured;
     const cap=owner.mirrored&&!removed?reverseTriangleIndices(textured.indices):textured.indices;
     const destination=removed&&group?geometry.groups.find(item=>item.materialIndex===group.materialIndex&&
       item.start===group.start-[...removed].filter(offset=>offset<group.start).length*3):group;
     const start=group?.start??0;
     const end=destination?destination.start+destination.count:group?start:count;
     indices.splice(end,0,...cap);
     if(group)for(const current of geometry.groups){
       if(current.start===destination?.start)current.count+=cap.length;
       else if(current.start>=end)current.start+=cap.length;
     }
     if(group&&!destination)geometry.addGroup(end,cap.length,group.materialIndex);
   }else{
     // Separate cap corners preserve the original UVs when the patch needs its own chart.
     const parts=(repair.parts??[patch]).map(part=>{
       const source=part.map(id=>localIndices.get(id)),corners=[...new Set(source)];
       const order=owner.mirrored&&!removed?reverseTriangleIndices(source):source;
       return {sourceIds:corners,triangles:order.map(id=>corners.indexOf(id)),order,
         chart:repair.uv&&[...new Set(part)].map(id=>repair.uv.get(id))};
     });
     const cap=removed||geometry.hasAttribute('uv')?appendCapVertices(geometry,parts):parts.flatMap(part=>part.order);
     for(const id of cap)indices.push(id);
     const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
     if(!Array.isArray(mesh.material)){
       geometry.clearGroups();
       geometry.addGroup(0,count,0);
     }
     geometry.addGroup(count,cap.length,materials.length);
     ownedMaterial=capMaterial(repair.material??materials,!repair.uv);
     material=[...materials,ownedMaterial];
   }
   geometry.setIndex(indices);
   return {mesh,geometry,material,ownedMaterial,textured};
 }
 const {parent,local,indices}=attachment;
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(local.flatMap(point=>point.toArray()),3));
 geometry.setAttribute('uv',new T.Float32BufferAttribute(capChart(local,indices).uv.flat(),2));
 geometry.setIndex(parent.matrixWorld.determinant()<0?reverseTriangleIndices(indices):indices);
 geometry.computeVertexNormals();
 const material=capMaterial(parent.material);
 return {parent,mesh:new T.Mesh(geometry,material),geometry,material,ownedMaterial:material};
}

function reverseTriangleIndices(indices){
 return Array.from(indices,(_,i)=>indices[i%3===0?i:i%3===1?i+1:i-1]);
}

function drawGLBRepair({mesh,parent,geometry,material},draw){
 if(parent){
   parent.add(mesh);
   try{draw()}finally{mesh.removeFromParent()}
   return;
 }
 const originalGeometry=mesh.geometry, originalMaterial=mesh.material;
 mesh.geometry=geometry;
 mesh.material=material;
 try{draw()}finally{
   mesh.geometry=originalGeometry;
   mesh.material=originalMaterial;
 }
}

function disposeGLBRepair(prepared){
 if(!prepared||prepared.applied)return;
 prepared.geometry.dispose();
 prepared.ownedMaterial?.dispose();
}

function repairGLB(model,repair=model.analysis,prepared=prepareGLBRepair(model.analysis,repair)){
 const {root,analysis}=model;
 const {mesh,parent,geometry,material}=prepared;
 if(parent)parent.add(mesh);
 else{
   const previous=mesh.geometry;
   mesh.geometry=geometry;
   mesh.material=material;
   if(!analysis.meshes.some(item=>item.mesh!==mesh&&item.mesh.geometry===previous))previous.dispose();
 }
 prepared.applied=true;
 const updated=analyzeGLB(root);
 return {...model,analysis:updated,hingeMesh:model.animations?.length?null:repair.removed?hingeSource(updated):model.hingeMesh};
}

function autoRepairGLB(model){
 if(model.analysis.duplicateCount)model=removeDuplicateTriangles(model);
 model=cleanMeshGeometry(model);
 while(model.analysis.autoPatch){
   const {analysis}=model;
   const candidates=analysis.quadPatches.filter(candidate=>analysis.quality.byVertex.get(candidate.loop[0])?.kind==='defect');
   const result=repairIndependentHoles(model,candidates);
   model=result.applied.size?result.model:repairGLB(model,analysis.autoPatch);
 }
 return model;
}

function repairIndependentHoles(model,candidates){
 const {analysis}=model, groups=new Map(), capped=[], prepared=[],applied=new Set();
 for(const candidate of candidates){
   if(capped.length&&regionIntersectsModel(candidate.patch,candidate.loop,analysis.points,capped.slice(),new Set()))continue;
   const textured=texturedHolePatch(analysis,candidate.patch);
   const owner=textured?.owner??candidate.attachment.owner;
   const batch=owner&&groups.get(owner);
   if(batch&&Boolean(batch.textured)!==Boolean(textured))continue;
   if(owner){
     if(!batch)groups.set(owner,textured?{textured:[]}:{parts:[],attachment:candidate.attachment,untextured:true});
     if(textured)groups.get(owner).textured.push(textured);
     else groups.get(owner).parts.push(candidate.patch);
   }else{
     prepared.push(prepareGLBRepair(analysis,candidate));
   }
   for(let i=0;i<candidate.patch.length;i+=3)capped.push(candidate.patch.slice(i,i+3));
   applied.add(candidate);
 }
 for(const [owner,group] of groups)prepared.push(group.textured?
   prepareTexturedCaps(owner,group.textured):prepareGLBRepair(analysis,group));
 if(!prepared.length)return {model,applied};
 const replaced=new Set();
 for(const edit of prepared){
   if(edit.parent)edit.parent.add(edit.mesh);
   else{
     replaced.add(edit.mesh.geometry);
     edit.mesh.geometry=edit.geometry;
     edit.mesh.material=edit.material;
   }
 }
 for(const {mesh} of analysis.meshes)replaced.delete(mesh.geometry);
 for(const geometry of replaced)geometry.dispose();
 return {model:{...model,analysis:analyzeGLB(model.root)},applied};
}

function prepareTexturedCaps({mesh,mirrored},caps){
 const geometry=mesh.geometry.clone(),index=geometry.index,count=index?.count??geometry.attributes.position.count;
 const groups=new Map();
 for(const {group,indices} of caps){
   const start=group?.start??0;
   if(!groups.has(start))groups.set(start,[]);
   for(const id of mirrored?reverseTriangleIndices(indices):indices)groups.get(start).push(id);
 }
 const indices=[];
 function append(start,count){
   for(let i=start;i<start+count;i++)indices.push(index?index.getX(i):i);
   for(const id of groups.get(start)??[])indices.push(id);
 }
 if(!Array.isArray(mesh.material))append(0,count);
 else{
   let cursor=0;
   geometry.clearGroups();
   for(const {start,count,materialIndex} of mesh.geometry.groups.slice().sort((a,b)=>a.start-b.start)){
     for(;cursor<start;cursor++)indices.push(index?index.getX(cursor):cursor);
     const offset=indices.length;
     append(start,count);cursor=start+count;
     geometry.addGroup(offset,indices.length-offset,materialIndex);
   }
   for(;cursor<count;cursor++)indices.push(index?index.getX(cursor):cursor);
 }
 geometry.setIndex(indices);
 return {mesh,geometry,material:mesh.material};
}

function captureMeshRepair(model){
 // Repairs replace geometry and material references. Retain the original buffers.
 const meshes=new Map(model.analysis.meshes.map(({mesh})=>
   [mesh,{geometry:mesh.geometry,material:mesh.material,visible:mesh.visible,parent:mesh.parent}]));
 const hinge=model.hinge;
 return {model,meshes,hinge:hinge&&{part:hinge.part,start:hinge.start,end:hinge.end}};
}

function undoMeshRepair(current,{model,meshes,hinge}){
 if(current.hinge)restoreHinge(current,null);
 if(current.root!==model.root)return hinge?restoreHinge(model,hinge):{...model,hinge:null};
 const discardedGeometries=new Set(), discardedMaterials=new Set();
 const currentMeshes=[];
 current.root.traverse(mesh=>{if(mesh.isMesh)currentMeshes.push(mesh)});
 for(const mesh of currentMeshes){
   discardedGeometries.add(mesh.geometry);
   for(const material of [mesh.material].flat())discardedMaterials.add(material);
   if(!meshes.has(mesh))mesh.removeFromParent();
 }
 for(const [mesh,{parent,...state}] of meshes){
   if(parent&&mesh.parent!==parent)parent.add(mesh);
   Object.assign(mesh,state);
   discardedGeometries.delete(state.geometry);
   for(const material of [state.material].flat())discardedMaterials.delete(material);
 }
 for(const geometry of discardedGeometries)geometry.dispose();
 for(const material of discardedMaterials)material.dispose();
 const analysis=analyzeGLB(model.root);
 const restored={...model,analysis,hinge:null,box:bounds(analysis.points)};
 return restored.hingeMesh?restoreHinge(restored,hinge):restored;
}

function hingeSource(analysis){
 if(analysis.meshes.length!==1||analysis.components.length!==2||analysis.boundary.length||
    analysis.duplicateCount||analysis.overlappingCount||analysis.conflictEdges.length||
    analysis.degenerateFaces.length)return null;
 const [{mesh,deformed}]=analysis.meshes;
 return deformed||Array.isArray(mesh.material)?null:mesh;
}

function presetHinge(mesh,analysis){
 const spec=mesh?.userData.lidHinge;
 if(!spec||![0,1].includes(spec.part)||
    !Array.isArray(spec.edge)||spec.edge.length!==2||
    !spec.edge.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))return null;
 const [start,end]=spec.edge.map(p=>new V(...p).applyMatrix4(mesh.matrixWorld));
 if(start.equals(end))return null;
 const edgeOnLid=analysis.components[spec.part].some(triangle=>
   [start,end].every(point=>triangle.some(id=>analysis.points[id].equals(point))));
 return edgeOnLid?{part:spec.part,start,end}:null;
}

function hingeEdges(analysis,part){
 const edges=new Map();
 for(const [a,b,c] of analysis.components[part]){
   const [p,q,r]=[a,b,c].map(id=>analysis.points[id]);
   const normal=q.clone().sub(p).cross(r.clone().sub(p)).normalize();
   for(const [from,to] of [[a,b],[b,c],[c,a]]){
     const key=from<to?from+','+to:to+','+from;
     if(!edges.has(key))edges.set(key,{start:analysis.points[from],end:analysis.points[to],normals:[]});
     edges.get(key).normals.push(normal);
   }
 }
 return [...edges.values()].filter(({start,end,normals})=>
   normals.length===2&&normals[0].dot(normals[1])<.9999&&
   Math.abs(end.y-start.y)<start.distanceTo(end)*1e-6);
}

function prepareHinge(scene,analysis,mesh,{part,start,end}){
 const index=mesh.geometry.index, indices=[[],[]];
 analysis.triangleComponents.forEach((part,triangle)=>{
   for(let i=triangle*3;i<triangle*3+3;i++)indices[part].push(index?index.getX(i):i);
 });
 const pieces=indices.map(list=>{
   const geometry=new T.BufferGeometry();
   for(const [name,attribute] of Object.entries(mesh.geometry.attributes))geometry.setAttribute(name,attribute);
   geometry.setIndex(list);
   const piece=new T.Mesh(geometry,mesh.material);
   piece.matrixAutoUpdate=false;
   piece.matrix.copy(mesh.matrixWorld);
   return piece;
 });
 const pivot=new T.Group();
 pivot.matrixAutoUpdate=false;
 pivot.add(pieces[part]);
 scene.add(pieces[1-part],pivot);
 mesh.visible=false;
 return {start,end,axis:end.clone().sub(start).normalize(),part,pivot,pieces};
}

function restoreHinge(model,spec){
 const {hinge,scene,analysis,hingeMesh}=model;
 if(hinge){
   hinge.pivot.removeFromParent();
   hinge.pieces[1-hinge.part].removeFromParent();
   hinge.pieces.forEach(piece=>piece.geometry.dispose());
 }
 if(hingeMesh)hingeMesh.visible=true;
 return {...model,hinge:spec?prepareHinge(scene,analysis,hingeMesh,spec):null};
}

function replaceHinge(model,part,{start,end}){
 const {analysis}=model;
 // Orient the directed axis so a positive angle lifts the center of the chosen part.
 const ids=new Set(analysis.components[part].flat());
 const center=bounds([...ids].map(id=>analysis.points[id])).getCenter(new V());
 if(end.clone().sub(start).cross(center.sub(start)).y<0)[start,end]=[end,start];
 return restoreHinge(model,{part,start,end});
}

function hingeTransform({start,axis},degrees){
 const transform=new T.Matrix4().makeRotationAxis(axis,T.MathUtils.degToRad(degrees));
 return transform.setPosition(start.clone().sub(start.clone().applyMatrix4(transform)));
}

function setHingeAngle(hinge,degrees){
 hinge.pivot.matrix.copy(hingeTransform(hinge,degrees));
 hinge.pivot.matrixWorldNeedsUpdate=true;
}

// Three.js uses safe, unique aliases for animation bindings. Retain glTF's
// original names separately so applications outside Cube see the source names.
const sourceGLTFNodeNames=new WeakMap();
const generatedGLTFPrimitives=new WeakSet();

async function loadGLB(file,withHinge=true) {
 let data=await file.arrayBuffer();
 const metadata=readGLBMetadata(data),{json}=metadata;
 if([...(json.buffers??[]),...(json.images??[])].some(item=>item.uri&&!item.uri.startsWith('data:')))
   throw fileError('فایل به منابع خارجی نیاز دارد؛ GLB مستقل انتخاب کنید.');
 if(json.meshes?.some(mesh=>mesh.primitives.some(({attributes})=>attributes.JOINTS_1!==undefined||attributes.WEIGHTS_1!==undefined)))
   throw fileError('این مدل بیش از چهار وزن استخوان برای هر رأس دارد.');
 if(json.animations?.length&&json.scenes?.length>1)
   throw fileError('حفظ انیمیشن در فایل چندصحنه‌ای فعلاً پشتیبانی نمی‌شود.');
 let validation,normalError;
 try{validation=await validateGLB(data,file.name)}
 catch(error){
   const report=error.validation;
   if(report?.codes.join()==='ACCESSOR_WEIGHTS_NON_NORMALIZED'){
     const corrected=normalizeGLBSkinWeights(data,metadata);
     if(!corrected)throw error;
     validation={...(await validateGLB(corrected.data,file.name)),normalizedWeights:corrected.vertices,
       originalErrors:report.numErrors};
     data=corrected.data;
   }else if(repairableNormalValidation(report,json))normalError=error;
   else throw error;
 }
 const loader=new GLTFLoader();
 const {scene:loaded,animations,parser}=await loader.parseAsync(data,'');
 verifyAnimationInput(json,loaded,animations,parser.associations);
 loaded.traverse(node=>{
   const association=parser.associations.get(node);
   const index=association?.nodes;
   const sourceName=json.nodes?.[index]?.name;
   if(typeof sourceName==='string')sourceGLTFNodeNames.set(node,sourceName);
   if(index===undefined&&association?.primitives!==undefined)generatedGLTFPrimitives.add(node);
 });
 // GLTFLoader represents a glTF scene as a Group. Keep its children at scene level for export.
 const root=new T.Scene();
 root.name=loaded.name;
 root.userData=loaded.userData;
 if(loaded.children.length)root.add(...loaded.children.slice());
 const model={...createImportedModel(file.name,root,animations,validation,withHinge),copyright:json.asset.copyright};
 if(normalError){
   const normalizedNormals=repairImportedNormals(root);
   if(!normalizedNormals)throw normalError;
   model.validation={...(await encodeGLB(model)).validation,normalizedNormals,originalErrors:normalError.validation.numErrors};
 }
 return model;
}

function createImportedModel(name,root,animations=[],validation=null,withHinge=true){
 const analysis=analyzeGLB(root);
 const scene=new T.Scene(),camera=new T.OrthographicCamera();
 const sun=new T.DirectionalLight(0xfffaf4,2.55);
 sun.position.set(-2,6,4);
 scene.add(root,sun,new T.HemisphereLight(0xf2f6ff,0x828aa0,1.22));
 const hingeMesh=animations.length||analysis.meshes.some(owner=>owner.deformed)?null:hingeSource(analysis);
 const preset=withHinge?presetHinge(hingeMesh,analysis):null;
 const hinge=preset?prepareHinge(scene,analysis,hingeMesh,preset):null;
 return {name,root,scene,camera,analysis,box:bounds(analysis.points),hingeMesh,hinge,animations,validation};
}

async function encodeGLB({root,name,animations=[],copyright}){
 // Export the edited model tree. The preview scene also contains lights and hinge proxies.
 const exporter=new GLTFExporter();
 let exportedNodes,missingUVs=false;
 const usedNames=new Set();
 root.traverse(node=>usedNames.add(sourceGLTFNodeNames.get(node)??node.name));
 let nextPrimitive=1;
 exporter.register(writer=>({
   writeNode(node,definition){
     if(sourceGLTFNodeNames.has(node))definition.name=sourceGLTFNodeNames.get(node);
     else if(generatedGLTFPrimitives.has(node)){
       // Mesh pieces created by the loader must not consume a source skeleton's name suffixes.
       do{definition.name='CubePrimitive_'+nextPrimitive++;}while(usedNames.has(definition.name));
       usedNames.add(definition.name);
     }
   },
   afterParse(){
     if(typeof copyright==='string')writer.json.asset.copyright=copyright;
     exportedNodes=writer.nodeMap;
     missingUVs=writer.json.meshes?.some(({primitives})=>
       primitives.some(({attributes})=>attributes.TEXCOORD_0===undefined))??false;
   }
 }));
 const binary=await exporter.parseAsync(root,{binary:true,onlyVisible:false,animations});
 const validation=await validateGLB(binary,name);
 verifyAnimationOutput(binary,root,animations,exportedNodes);
 return {binary,validation,missingUVs};
}

function downloadBlob(blob,name){
 const url=URL.createObjectURL(blob);
 const link=document.createElement('a');
 link.href=url;
 link.download=name;
 document.body.append(link);
 try{link.click()}
 finally{
   link.remove();
   // Give the browser time to start consuming the download before releasing the Blob.
   setTimeout(()=>URL.revokeObjectURL(url),30000);
 }
}

async function downloadGLB(model){
 const {binary,validation,missingUVs}=await encodeGLB(model);
 downloadBlob(new Blob([binary],{type:'model/gltf-binary'}),model.name.replace(/\.(glb|obj|fbx)$/i,'')+'-export.glb');
 return {validation,missingUVs};
}

function PartHighlight({model,part}) {
 const {analysis}=model;
 const highlight=React.useMemo(()=>{
   const geometry=new T.BufferGeometry();
   const material=new T.MeshBasicMaterial({color:0xffb21c,side:T.DoubleSide,
     transparent:true,opacity:.55,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,
     polygonOffsetUnits:-2});
   const mesh=new T.Mesh(geometry,material);
   mesh.visible=false;
   mesh.renderOrder=1;
   return mesh;
 },[]);
 React.useLayoutEffect(()=>{
   const parent=model.hinge&&part===model.hinge.part?model.hinge.pivot:model.scene;
   parent.add(highlight);
   return ()=>parent.remove(highlight);
 },[model.scene,model.hinge,highlight,part]);
 React.useLayoutEffect(()=>{
   return ()=>{
     highlight.geometry.dispose();
     highlight.material.dispose();
   };
 },[highlight]);
 React.useLayoutEffect(()=>{
   highlight.visible=part!==null;
   if(!highlight.visible)return;
   const center=model.box.getCenter(new V());
   const triangles=analysis.components[part];
   const positions=new Float32Array(triangles.length*9);
   let i=0;
   for(const triangle of triangles)for(const id of triangle){
     const p=analysis.points[id];
     positions[i++]=p.x-center.x;
     positions[i++]=p.y-center.y;
     positions[i++]=p.z-center.z;
   }
   highlight.geometry.dispose();
   highlight.geometry=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions,3));
   highlight.position.copy(center);
 },[analysis,highlight,model.box,part]);
 return null;
}

function boundaryPaths(analysis,project){
 const projected=new Map(),segments=[[],[]];
 const at=id=>{
   if(!projected.has(id))projected.set(id,project(analysis.points[id]).map(value=>value.toFixed(2)).join(','));
   return projected.get(id);
 };
 for(const {a,b} of analysis.boundary){
   const dashed=!analysis.duplicateCount&&!analysis.repairableBoundary.has(a);
   segments[Number(dashed)].push('M'+at(a)+'L'+at(b));
 }
 return segments.map((list,i)=>list.length>0&&h('path',{key:i,d:list.join(''),fill:'none',stroke:'#ff5364',
   strokeWidth:4.5,strokeDasharray:i?'6 4':undefined,'data-boundary':true,pointerEvents:'none'}));
}

function GLBView({model,cam,setCam,grid,selectedPart,selectPart,axisEdges,chooseAxis,contacts,
  manualPatch,holeAppearance,regionFaces,regionPreview,selectFace,comparing}) {
 const drag=useRef(null),[failed,fail]=useState(false);
 const [angle,tilt,zoom,frame]=cam,{camera,box,analysis,hinge}=model;
 const pickMeshes=React.useMemo(()=>hinge?.pieces??analysis.meshes.map(({mesh})=>mesh),[analysis,hinge]);
 const triangleStarts=React.useMemo(()=>new Map(analysis.meshes.map(({mesh,firstTriangle})=>
   [mesh,firstTriangle])),[analysis]);
 const center=frame?.center??box.getCenter(new V()), radius=box.getSize(new V()).length()||1;
 const scale=(frame?.scale??470/radius)*zoom;
 Object.assign(camera,{left:-450/scale,right:450/scale,top:355/scale,bottom:-355/scale,
   near:radius*.01,far:radius*10});
 camera.position.copy(center).addScaledVector(
   new V(Math.sin(angle)*Math.cos(tilt),Math.sin(tilt),Math.cos(angle)*Math.cos(tilt)),radius*3);
 camera.lookAt(center);camera.updateProjectionMatrix();camera.updateMatrixWorld();
 const project=p=>{const q=p.clone().project(camera);return [q.x*450,-q.y*355]};
 const line=(a,b,color,width,key,extra)=>h('line',{key,x1:a[0],y1:a[1],x2:b[0],y2:b[1],
   stroke:color,strokeWidth:width,...extra});
 const regionPolygon=(ids,key,preview)=>h('polygon',{key,
   points:ids.map(id=>project(analysis.points[id]).join(',')).join(' '),
   fill:preview?'#63e3d66b':'#f4e32b44',stroke:preview?'#63e3d6':'#f4e32b',strokeWidth:2.5,
   pointerEvents:'none',[preview?'data-region-preview':'data-region-face']:true});
 const step=2**Math.round(Math.log2(52/scale));
 const floor=(x,z)=>project(new V(center.x+x,box.min.y,center.z+z));
 const gridLines=grid?Array.from({length:49},(_,i)=>{
   const t=(i-24)*step,m=24*step;
   return [line(floor(-m,t),floor(m,t),'#ffffff18',1,'x'+i),line(floor(t,-m),floor(t,m),'#ffffff18',1,'z'+i)];
 }).flat():[];
 const orbit=(a,t)=>setCam([a,Math.max(-1.48,Math.min(1.48,t)),zoom,frame]);
 const stop=e=>{if(drag.current?.id===e.pointerId)drag.current=null};
 function pickPart(e){
   const d=drag.current;
   if(d?.id!==e.pointerId)return;
   stop(e);
   if(d.moved||axisEdges.length)return;
   const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM().inverse());
   const ray=new T.Raycaster();
   ray.setFromCamera({x:point.x/450,y:-point.y/355},camera);
   const [hit]=ray.intersectObjects(pickMeshes,false);
   if(regionFaces){
     if(hit)selectFace(triangleStarts.get(hit.object)+hit.faceIndex);
     return;
   }
   if(!hit)selectPart(null);
   else if(hinge)selectPart(hinge.pieces.indexOf(hit.object));
   else selectPart(analysis.triangleComponents[triangleStarts.get(hit.object)+hit.faceIndex]);
 }
 return h('div',{className:'view'},
   h('svg',{className:'scene',viewBox:'-450 -355 900 710','aria-hidden':true},gridLines),
   h(PartHighlight,{model,part:selectedPart}),
   h(Surface,{model,camera,fallback:fail,repairPreview:holeAppearance}),
   h('svg',{className:'scene',viewBox:'-450 -355 900 710',tabIndex:0,'aria-label':'نمای سه‌بعدی GLB',
     onPointerDown:e=>{
       if(e.button!==0||drag.current)return;
       drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,angle,tilt};
       e.currentTarget.setPointerCapture(e.pointerId);
     },
     onPointerMove:e=>{
       const d=drag.current;
       if(d?.id!==e.pointerId)return;
       const dx=e.clientX-d.x,dy=e.clientY-d.y;
       if(!d.moved&&Math.hypot(dx,dy)<4)return;
       d.moved=true;
       orbit(d.angle+dx*.008,d.tilt+dy*.006);
     },
     onPointerUp:pickPart,onLostPointerCapture:stop,onPointerCancel:stop,
     onWheel:e=>!drag.current&&setCam([angle,tilt,Math.min(3,Math.max(.35,zoom*Math.exp(-e.deltaY*.001))),frame]),
     onKeyDown:e=>{
       if(!e.key.startsWith('Arrow'))return;
       e.preventDefault();
       orbit(angle+((e.key==='ArrowRight')-(e.key==='ArrowLeft'))*.12,
         tilt+((e.key==='ArrowDown')-(e.key==='ArrowUp'))*.08);
     }
   },manualPatch&&h('g',{'data-cap-preview':true,'data-cap-triangles':manualPatch.patch.length/3,
     'data-cap-appearance':Boolean(holeAppearance)}),
   regionPreview?Array.from({length:regionPreview.patch.length/3},(_,i)=>
     regionPolygon(regionPreview.patch.slice(i*3,i*3+3),'preview'+i,true)):
     regionFaces?.map(id=>regionPolygon(analysis.triangles[id],'selected'+id,false)),
   !comparing&&!holeAppearance&&h(React.Fragment,null,
   analysis.boundary.length>512?boundaryPaths(analysis,project):analysis.boundary.map(({a,b})=>line(project(analysis.points[a]),project(analysis.points[b]),
     '#ff5364',4.5,a+','+b,{'data-boundary':true,pointerEvents:'none',
       strokeDasharray:analysis.repairableBoundary.has(a)||analysis.duplicateCount?undefined:'6 4'})),
     Array.from(analysis.duplicateFaces,ids=>h('polygon',{key:'duplicate'+ids.join(','),
       points:ids.map(id=>project(analysis.points[id]).join(',')).join(' '),
       fill:'#ffb21c44',stroke:'#ffb21c',strokeWidth:2.5,pointerEvents:'none','data-duplicate':true})),
     Array.from(analysis.overlappingFaces,([key,ids])=>h('polygon',{key:'overlap'+key,
       points:ids.map(id=>project(analysis.points[id]).join(',')).join(' '),
       fill:'#cf9bff55',stroke:'#cf9bff',strokeWidth:2.5,pointerEvents:'none','data-review':true})),
     analysis.conflictEdges.map(({a,b})=>line(project(analysis.points[a]),project(analysis.points[b]),
       '#cf9bff',3,'conflict'+edgeKey(a,b),{pointerEvents:'none','data-review':true})),
     analysis.degenerateFaces.map((ids,i)=>{
       const points=ids.map(id=>project(analysis.points[id]));
       const [[cx,cy]]=points;
       return h('g',{key:'degenerate'+i,pointerEvents:'none','data-review':true},
         h('polygon',{points:points.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#cf9bff',strokeWidth:3}),
         h('circle',{cx,cy,r:4,fill:'#cf9bff'}));
     })),
     hinge&&!axisEdges.length&&line(project(hinge.start),project(hinge.end),'#63e3d6',3,'hinge',
       {'aria-label':'محور لولا',strokeDasharray:'7 4',pointerEvents:'none'}),
     axisEdges.map((edge,i)=>line(project(edge.start),project(edge.end),'#63e3d6',5,'axis'+i,{
       className:'axis-choice',role:'button',tabIndex:0,'aria-label':'لبهٔ '+format(i+1),
       onPointerDown:e=>e.stopPropagation(),
       onClick:()=>chooseAxis(edge),
       onKeyDown:e=>{
         if(e.key==='Enter'||e.key===' '){e.preventDefault();chooseAxis(edge)}
       }
     })),
     contacts.map((contact,i)=>{
       const points=contact.map(project);
       const [[x,y]]=points;
       if(points.length===1)return h('circle',{key:i,cx:x,cy:y,r:4,fill:'#ff5364',
         'data-contact':true,pointerEvents:'none'});
       return h(points.length===2?'polyline':'polygon',{key:i,points:points.map(p=>p.join(',')).join(' '),
         fill:points.length===2?'none':'#ff536455',stroke:'#ff5364',strokeWidth:3.5,strokeLinecap:'round',
         strokeLinejoin:'round','data-contact':true,pointerEvents:'none'});
     })),
   h('div',{className:'hint'},failed?'نمایش مدل به WebGL 2 نیاز دارد.':'برای انتخاب کلیک کنید · برای چرخش بکشید · برای بزرگ‌نمایی اسکرول کنید'));
}
