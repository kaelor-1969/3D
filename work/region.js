function rigHoleChart(loop,triangles,meshes,outgoing){
 const owner=meshOwnerOfTriangle(meshes,outgoing.get(loop[0])?.triangle);
 if(!owner?.deformed)return null;
 const {mesh,firstTriangle}=owner,{geometry,material}=mesh;
 const rim=new Set(loop),indices=new Map(),neighbors=[];
 const deformationAttributes=[geometry.getAttribute('skinIndex'),geometry.getAttribute('skinWeight'),
   ...(geometry.morphAttributes.position??[])].filter(Boolean);
 const equivalent=(attributes,a,b)=>attributes.every(attribute=>
   Array.from({length:attribute.itemSize},(_,i)=>i).every(i=>attribute.getComponent(a,i)===attribute.getComponent(b,i)));
 const mismatches=[];
 let materialGroup;
 for(const from of loop){
   const id=outgoing.get(from)?.triangle;
   if(meshOwnerOfTriangle(meshes,id)!==owner)return null;
   const offset=(id-firstTriangle)*3;
   if(Array.isArray(material)){
     const group=geometry.groups.find(group=>group.start<=offset&&offset<group.start+group.count);
     if(!group||(materialGroup&&materialGroup!==group))return null;
     materialGroup=group;
   }
   const face=triangles[id].map((_,corner)=>geometry.index?.getX(offset+corner)??offset+corner);
   neighbors.push(face);
   for(const [corner,vertex] of triangles[id].entries()){
     if(!rim.has(vertex))continue;
     const index=face[corner];
     if(indices.has(vertex)){
       if(indices.get(vertex)!==index)mismatches.push([indices.get(vertex),index]);
     }else indices.set(vertex,index);
   }
 }
 if(indices.size!==loop.length)return null;
 const activeMaterial=Array.isArray(material)?material[materialGroup?.materialIndex]:material;
 if(!activeMaterial)return null;
 const channels=new Set(Object.values(activeMaterial).filter(value=>value?.isTexture).map(texture=>texture.channel??0));
 const uvs=[...channels].map(channel=>geometry.getAttribute(channel?'uv'+channel:'uv'));
 if(uvs.some(uv=>!uv)||mismatches.some(([a,b])=>!equivalent([...deformationAttributes,...uvs],a,b)))return null;
 return {owner,indices,group:materialGroup,neighbors,uvs};
}

function appendInterpolatedRigVertex(geometry,sources){
 const index=geometry.getAttribute('skinIndex'),weight=geometry.getAttribute('skinWeight');
 const influences=new Map();
 if(index&&weight)for(const source of sources)for(let i=0;i<4;i++){
   const joint=index.getComponent(source,i),value=weight.getComponent(source,i)/sources.length;
   if(value>0)influences.set(joint,(influences.get(joint)??0)+value);
 }
 const ordered=[...influences].sort((a,b)=>b[1]-a[1]||a[0]-b[0]),kept=ordered.slice(0,4);
 const total=kept.reduce((sum,[,value])=>sum+value,0);
 if((index||weight)&&(!index||!weight||!total||ordered.slice(4).reduce((sum,[,value])=>sum+value,0)>.005))return false;
 if(Object.keys(geometry.attributes).some(name=>!/^(position|normal|uv\d*|color|skinIndex|skinWeight)$/.test(name)))return false;
 function expand(attribute,values){
   const interleaved=attribute.isInterleavedBufferAttribute;
   const {count,itemSize,normalized}=attribute;
   const original=interleaved?attribute.data.array:attribute.array;
   const data=new original.constructor((count+1)*itemSize);
   if(interleaved)for(let i=0;i<count;i++){
     const offset=i*attribute.data.stride+attribute.offset;
     data.set(original.subarray(offset,offset+itemSize),i*itemSize);
   }else data.set(original);
   const output=new T.BufferAttribute(data,itemSize,normalized);
   output.name=attribute.name;
   values.forEach((value,i)=>output.setComponent(count,i,value));
   return output;
 }
 function average(attribute){
   return Array.from({length:attribute.itemSize},(_,i)=>
     sources.reduce((sum,id)=>sum+attribute.getComponent(id,i),0)/sources.length);
 }
 for(const [name,attribute] of Object.entries(geometry.attributes)){
   let values=average(attribute);
   if(name==='normal')values=new V(...values).normalize().toArray();
   if(name==='skinIndex')values=Array.from({length:4},(_,i)=>kept[i]?.[0]??0);
   if(name==='skinWeight')values=Array.from({length:4},(_,i)=>(kept[i]?.[1]??0)/total);
   geometry.setAttribute(name,expand(attribute,values));
 }
 for(const [name,attributes] of Object.entries(geometry.morphAttributes))
   geometry.morphAttributes[name]=attributes.map(attribute=>expand(attribute,average(attribute)));
 return true;
}

function validateRigHole(model,candidate,refine=false){
 const {loop,rigChart,attachment}=candidate;
 if(model.analysis.quality.byVertex.get(loop[0])?.kind==='opening')return null;
 const snapshot=meshSnapshotModel(captureMeshRepair(model)),meshes=[];
 snapshot.root.traverse(mesh=>{if(mesh.isMesh)meshes.push(mesh)});
 const owner=model.analysis.meshes.indexOf(rigChart.owner);
 const mixer=new T.AnimationMixer(snapshot.root);
 function posedGeometry(extra){
     snapshot.root.updateMatrixWorld(true);
     const positions=[],triangles=[],welded=new Map();
     let rimIds;
     for(const [i,mesh] of meshes.entries()){
       const {geometry}=mesh,index=geometry.index;
       const ids=Array.from({length:geometry.attributes.position.count},(_,id)=>{
         const point=mesh.getVertexPosition(id,new V()).applyMatrix4(mesh.matrixWorld);
         const key=point.toArray().join(',');
         if(!welded.has(key)){
           welded.set(key,positions.length);
           positions.push(point);
         }
         return welded.get(key);
       });
       const count=index?.count??ids.length;
       for(let j=0;j<count;j+=3)triangles.push([0,1,2].map(k=>ids[index?.getX(j+k)??j+k]));
       if(i===owner){
         rimIds=new Map(loop.map(id=>[id,ids[rigChart.indices.get(id)]]));
         if(extra)rimIds.set(model.analysis.points.length,ids.at(-1));
       }
     }
     return {positions,triangles,rimIds};
 }
 const rim=loop.map(id=>rigChart.indices.get(id));
 const boundary=refine?null:posedGeometry();
 let tested=0,poses=0,refined;
 function checkPatch(patch,extra){
   function valid({positions,triangles,rimIds}){
     const border=loop.map(id=>rimIds.get(id));
     const cap=patch.map(id=>rimIds.get(id));
     if(extra){
       const expected=extra.face.reduce((center,id)=>center.add(positions[rimIds.get(id)]),new V()).divideScalar(3);
       const actual=positions[rimIds.get(model.analysis.points.length)];
       const diameter=bounds(border.map(id=>positions[id])).getSize(new V()).length();
       if(actual.distanceTo(expected)>diameter*.01)return false;
     }
     if(new Set(border).size!==loop.length||regionIntersectsModel(cap,border,positions,triangles,new Set()))return false;
     const faces=Array.from({length:cap.length/3},(_,i)=>cap.slice(i*3,i*3+3));
     return faces.every((face,i)=>!regionIntersectsModel(face,face,positions,faces,new Set([i])));
   }
   if(!valid(boundary??posedGeometry(extra)))return false;
   let sampled=0;
   for(const clip of model.animations){
     mixer.clipAction(clip).play();
     const complete=[.15,.5,.85].every(fraction=>{
       mixer.setTime(clip.duration*fraction);
       sampled++;
       return valid(posedGeometry(extra));
     });
     mixer.stopAllAction();
     if(!complete)return false;
   }
   const influences=meshes[owner].morphTargetInfluences;
   if(influences){
     const previous=influences.slice();
     for(let i=0;i<influences.length;i++){
       influences.fill(0);
       influences[i]=1;
       const safe=valid(posedGeometry(extra));
       influences.splice(0,influences.length,...previous);
       if(!safe)return false;
       sampled++;
     }
   }
   poses=sampled;
   return true;
 }
 function accepts(patch){
   const indices=patch.map(id=>rigChart.indices.get(id));
   if(!rigChart.uvs.every(uv=>holeUVContinues(uv,rim,indices,rigChart.neighbors)))return false;
   if(++tested>12)return false;
   if(!refine)return checkPatch(patch);
   const point=id=>model.analysis.points[id];
   let largest=0,area=0;
   for(let i=0;i<patch.length;i+=3){
     const face=new T.Triangle(...patch.slice(i,i+3).map(point)),size=face.getArea();
     if(size>area){area=size;largest=i}
   }
   const face=patch.slice(largest,largest+3),sources=face.map(id=>rigChart.indices.get(id));
   const geometry=meshes[owner].geometry,expanded=geometry.clone();
   const newIndex=geometry.attributes.position.count,newId=model.analysis.points.length;
   const [a,b,c]=face;
   const refinedPatch=patch.slice();
   refinedPatch.splice(largest,3,a,b,newId,b,c,newId,c,a,newId);
   try{
     if(!appendInterpolatedRigVertex(expanded,sources))return false;
     if(!geometry.index)expanded.setIndex(Array.from({length:newIndex},(_,i)=>i));
     meshes[owner].geometry=expanded;
     if(!checkPatch(refinedPatch,{face}))return false;
     refined={patch:refinedPatch,indices:refinedPatch.map(id=>id===newId?newIndex:rigChart.indices.get(id)),sources};
     return true;
   }finally{
     meshes[owner].geometry=geometry;
     expanded.dispose();
   }
 }
 const patch=loop.length===3?(accepts(loop)?loop:null):
   largeHolePlan(model.analysis,loop,{attachment,accept:accepts})?.patch;
 if(!patch)return null;
 return {...candidate,patch:refined?.patch??patch,poses,rigChart:{owner:rigChart.owner,group:rigChart.group,
   indices:refined?.indices??patch.map(id=>rigChart.indices.get(id)),sources:refined?.sources}};
}

function regionRepairPlan(model,selection,preserveCurve=false){
 const {points,triangles,meshes}=model.analysis;
 const selected=new Set(selection);
 const first=Math.min(...selected);
 const ownerIndex=meshes.findLastIndex(({firstTriangle})=>firstTriangle<=first);
 const owner=meshes[ownerIndex];
 const end=meshes[ownerIndex+1]?.firstTriangle??triangles.length;
 if(!owner||selected.size<2||[...selected].some(id=>id>=end))
   return {error:'دست‌کم دو وجه از یک مش انتخاب کنید.'};
 if(owner.deformed)return {error:'بازسازی در مش دارای اسکلت یا تغییر شکل رأسی در دسترس نیست.'};
 if(preserveCurve&&selected.size>256)
   return {error:'برای حفظ انحنا، حداکثر ۲۵۶ وجه در هر ناحیه انتخاب کنید.'};

 const regionEdges=new Map(), vertices=new Set();
 const neighbors=new Map([...selected].map(id=>[id,[]]));
 for(const id of selected){
   const [a,b,c]=triangles[id];
   if(a===b||b===c||c===a||!collisionTriangle([a,b,c].map(v=>points[v]),0))
     return {error:'این انتخاب وجه بدون مساحت دارد.'};
   for(const vertex of [a,b,c])vertices.add(vertex);
   for(const [from,to] of [[a,b],[b,c],[c,a]]){
     const key=edgeKey(from,to);
     const other=regionEdges.get(key);
     if(!other)regionEdges.set(key,{from,to,face:id,internal:false});
     else{
       if(other.internal||other.from===from)return {error:'اتصال وجه‌های انتخاب‌شده مبهم است.'};
       other.internal=true;
       neighbors.get(id).push(other.face);
       neighbors.get(other.face).push(id);
     }
   }
 }
 const reached=new Set([first]);
 for(const id of reached)for(const next of neighbors.get(id))reached.add(next);
 if(reached.size!==selected.size)return {error:'وجه‌ها باید از طریق لبه به هم وصل باشند.'};

 const rimEdges=[...regionEdges.values()].filter(edge=>!edge.internal);
 const nextVertex=new Map(rimEdges.map(({from,to})=>[from,to]));
 if(rimEdges.length<3||rimEdges.length>64||nextVertex.size!==rimEdges.length||
    vertices.size-regionEdges.size+selected.size!==1)
   return {error:'ناحیه باید یک مرز ساده با ۳ تا ۶۴ رأس داشته باشد.'};
 const start=rimEdges[0].from, loop=[], rim=new Set();
 for(let id=start;id!==undefined&&!rim.has(id);id=nextVertex.get(id)){
   loop.push(id);
   rim.add(id);
 }
 if(loop.length!==rimEdges.length||nextVertex.get(loop.at(-1))!==start)
   return {error:'ناحیه باید یک مرز بسته و بدون انشعاب داشته باشد.'};

 const outsideEdges=new Map();
 for(let id=0;id<triangles.length;id++){
   if(selected.has(id))continue;
   const [a,b,c]=triangles[id];
   if([a,b,c].some(v=>vertices.has(v)&&!rim.has(v)))
     return {error:'یکی از رأس‌های داخل ناحیه به وجهی بیرون از انتخاب متصل است.'};
   for(const [from,to] of [[a,b],[b,c],[c,a]]){
     if(!rim.has(from)||!rim.has(to))continue;
     const key=edgeKey(from,to);
     const edge=regionEdges.get(key);
     if(edge&&(edge.internal||edge.from===from||outsideEdges.has(key)))
       return {error:'مرز انتخاب با هندسهٔ اطراف اتصال معتبری ندارد.'};
     outsideEdges.set(key,{triangle:id});
   }
 }

 const curved=preserveCurve&&curvedRegionPatch(loop,points,[...selected].map(id=>triangles[id]),outsideEdges);
 const patch=preserveCurve?curved?.patch:polygonTriangles(loop,points,outsideEdges,triangles);
 if(!patch)return {error:preserveCurve?
   'این ناحیه برای حفظ انحنا بیش از حد تاخورده است. انتخاب را به بخش‌های کوچک‌تر تقسیم کنید.':
   'برای این مرز، سطح تقریباً تخت و بدون هم‌پوشانی پیدا نشد.'};
 if(regionIntersectsModel(patch,loop,points,triangles,selected))
   return {error:'سطح پیشنهادی با هندسهٔ بیرون از انتخاب تداخل دارد.'};
 const removed=new Set([...selected].map(id=>(id-owner.firstTriangle)*3));
 const {mesh}=owner,{geometry}=mesh;
 const groupAt=offset=>geometry.groups.find(group=>offset>=group.start&&offset<group.start+group.count);
 const group=Array.isArray(mesh.material)?groupAt((first-owner.firstTriangle)*3):null;
 const material=Array.isArray(mesh.material)?mesh.material[group?.materialIndex]:mesh.material;
 if(!material||[...removed].some(offset=>Array.isArray(mesh.material)&&groupAt(offset)!==group))
   return {error:'برای حفظ مرز متریال، وجه‌های یک گروه را جداگانه انتخاب کنید.'};
 const textures=Object.values(material).filter(value=>value?.isTexture);
 let regionChart;
 if(textures.length){
   const channels=[...new Set(textures.map(texture=>texture.channel??0))];
   const uvs=channels.map(channel=>geometry.getAttribute(channel?'uv'+channel:'uv'));
   const chart=new Map();
   const uvError={error:'بازسازی این انتخاب مرز UV را تغییر می‌دهد. یک بخش پیوسته از بافت را انتخاب کنید.'};
   if(uvs.some(uv=>!uv))return uvError;
   for(const id of selected){
     const offset=(id-owner.firstTriangle)*3;
     for(const [corner,vertex] of triangles[id].entries()){
       const index=geometry.index?.getX(offset+corner)??offset+corner;
       const prior=chart.get(vertex);
       if(prior!==undefined&&prior!==index)return uvError;
       chart.set(vertex,index);
     }
   }
   const indices=patch.map(id=>chart.get(id));
   const oldFaces=[...removed].map(offset=>[0,1,2].map(i=>geometry.index?.getX(offset+i)??offset+i));
   if(!uvs.every(uv=>holeUVContinues(uv,loop.map(id=>chart.get(id)),indices,oldFaces)))return uvError;
   regionChart={indices,group};
 }
 return {patch,loop,removed,attachment:{owner},material,regionChart,uv:curved?.uv,deviation:curved?.deviation};
}

function intersectionRegionPlan(model,pair,side,zone){
 const {analysis}=model,{triangles,meshes,points}=analysis;
 const seed=pair[side],other=pair[1-side];
 const owner=meshOwnerOfTriangle(meshes,seed);
 if(!owner||owner.deformed)return null;
 const end=meshes[meshes.indexOf(owner)+1]?.firstTriangle??triangles.length;
 const component=analysis.triangleComponents[seed],different=component!==analysis.triangleComponents[other];
 const affected=new Set(different&&zone?zone.faces.filter(id=>analysis.triangleComponents[id]===component):[seed]);
 if(affected.size>64||[...affected].some(id=>id<owner.firstTriangle||id>=end))return null;
 const incident=new Map(),neighbors=new Map();
 for(let id=owner.firstTriangle;id<end;id++){
   const face=triangles[id];
   for(let i=0;i<3;i++){
     const key=edgeKey(face[i],face[(i+1)%3]);
     if(!incident.has(key))incident.set(key,[]);
     incident.get(key).push(id);
   }
 }
 for(const linked of incident.values()){
   if(linked.length!==2)continue;
   const [a,b]=linked;
   if(!neighbors.has(a))neighbors.set(a,[]);
   if(!neighbors.has(b))neighbors.set(b,[]);
   neighbors.get(a).push(b);neighbors.get(b).push(a);
 }
 const original=new Set(affected);
 let frontier=[...affected];
 for(let ring=0;ring<4;ring++){
   if(original.size>64)break;
   const selection=[...original];
   for(const curved of [true,false]){
     const plan=regionRepairPlan(model,selection,curved);
     if(plan.error)continue;
     if(curved)return {plan,selection,covered:affected.size};
     const normal=collisionTriangle(plan.patch.slice(0,3).map(id=>points[id]),0);
     const selectedVertices=new Set(selection.flatMap(id=>triangles[id]));
     const extent=bounds([...selectedVertices].map(id=>points[id])).getSize(new V()).length();
     const origin=normal.points[0];
     let change=0;
     for(const id of selectedVertices)change=Math.max(change,Math.abs(normal.normal.dot(points[id].clone().sub(origin))));
     if(change<=extent*.15)return {plan:{...plan,deviation:change/extent},selection,covered:affected.size};
   }
   const next=[];
   for(const id of frontier)for(const adjacent of neighbors.get(id)??[]){
     if(adjacent===other||original.has(adjacent))continue;
     original.add(adjacent);next.push(adjacent);
   }
   if(!next.length)break;
   frontier=next;
 }
 return null;
}

function regionIntersectsModel(patch,loop,points,triangles,selected){
 const rimEdges=new Set(loop.map((id,i)=>edgeKey(id,loop[(i+1)%loop.length])));
 const patchBox=bounds([...new Set(patch)].map(id=>points[id]));
 const epsilon=patchBox.getSize(new V()).length()*1e-7;
 const caps=[];
 for(let i=0;i<patch.length;i+=3){
   const ids=patch.slice(i,i+3);
   const face=collisionTriangle(ids.map(id=>points[id]),epsilon);
   if(!face)return true;
   caps.push({ids,face});
 }
 return triangleIndex(points,triangles).query(patchBox,epsilon,({id,vertices:ids,corners})=>{
   if(selected.has(id))return false;
   const outside=collisionTriangle(corners,epsilon);
   if(!outside)return true;
   for(const {ids:capIds,face} of caps){
     if(!collisionBoxesOverlap(face.box,outside.box,epsilon))continue;
     const shared=capIds.filter(id=>ids.includes(id));
     const onRim=shared.length===2&&rimEdges.has(edgeKey(...shared));
     const edge=onRim?new T.Line3(...shared.map(id=>points[id])):null;
     const tolerance=16*epsilon**2;
     for(const hit of triangleContacts(face,outside,epsilon)){
       if(shared.some(id=>hit.distanceToSquared(points[id])<=tolerance))continue;
       if(edge&&hit.distanceToSquared(edge.closestPointToPoint(hit,true,new V()))<=tolerance)continue;
       return true;
     }
   }
   return false;
 });
}
