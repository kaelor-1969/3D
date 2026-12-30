function collisionTriangle(points,epsilon){
 const [a,b,c]=points;
 const normal=b.clone().sub(a).cross(c.clone().sub(a));
 if(normal.length()<=epsilon*Math.max(a.distanceTo(b),a.distanceTo(c)))return null;
 normal.normalize();
 const inward=points.map((p,i)=>normal.clone().cross(points[(i+1)%3].clone().sub(p)).normalize());
 return {points,normal,inward,box:bounds(points)};
}

function collisionBoxesOverlap(a,b,epsilon){
 return [0,1,2].every(i=>a.min.getComponent(i)<=b.max.getComponent(i)+epsilon&&
   b.min.getComponent(i)<=a.max.getComponent(i)+epsilon);
}

const triangleIndexes=new WeakMap();

function triangleIndex(points,triangles){
 const cached=triangleIndexes.get(triangles);
 if(cached)return cached;
 const faces=[];
 const limits=new T.Box3();
 for(const [id,vertices] of triangles.entries()){
   const corners=vertices.map(vertex=>points[vertex]);
   const box=bounds(corners);
   limits.union(box);
   faces.push({id,vertices,corners,box,center:box.getCenter(new V())});
 }
 const build=items=>{
   const box=new T.Box3();
   for(const item of items)box.union(item.box);
   if(items.length<=12)return {box,items};
   const size=box.getSize(new V());
   const axis=size.x>=size.y&&size.x>=size.z?'x':size.y>=size.z?'y':'z';
   items.sort((a,b)=>a.center[axis]-b.center[axis]);
   const middle=items.length>>1;
   return {box,children:[build(items.slice(0,middle)),build(items.slice(middle))]};
 };
 const tree=build(faces.slice());
 const index={faces,limits,query(box,epsilon,visit){
   function search(node){
     if(!collisionBoxesOverlap(box,node.box,epsilon))return false;
     if(node.items)return node.items.some(item=>collisionBoxesOverlap(box,item.box,epsilon)&&visit(item));
     return node.children.some(search);
   }
   return search(tree);
 },queryRay(ray,visit){
   function search(node){
     if(!ray.intersectsBox(node.box))return;
     if(node.items){
       for(const face of node.items)if(ray.intersectsBox(face.box))visit(face);
       return;
     }
     for(const child of node.children)search(child);
   }
   search(tree);
 }};
 triangleIndexes.set(triangles,index);
 return index;
}

async function inspectMeshIntersections(analysis,onProgress=()=>{},focus=Infinity,onPair){
 const {points,triangles,triangleComponents}=analysis;
 const index=triangleIndex(points,triangles);
 const scale=index.limits.getSize(new V()).length();
 const coordinateScale=Math.max(...index.limits.min.toArray().map(Math.abs),...index.limits.max.toArray().map(Math.abs));
 const roundoff=coordinateScale*Number.EPSILON*8;
 const prepared=index.faces.map(item=>{
   const size=item.box.getSize(new V()).length();
   return {size,face:collisionTriangle(item.corners,Math.max(size*1e-9,roundoff))};
 });
 const examples=[];
 const contacts=new Map();
 let internal=0,betweenParts=0,coplanar=0,focused=0;
 for(const a of index.faces){
   const one=prepared[a.id];
   if(one.face)index.query(a.box,Math.max(scale*1e-9,roundoff),b=>{
     const two=prepared[b.id];
     if(a.id>=b.id||!two.face)return false;
     const shared=a.vertices.filter(vertex=>b.vertices.includes(vertex));
     if(shared.length===3)return false;
     const epsilon=Math.max(Math.min(one.size,two.size)*1e-9,roundoff);
     if(!collisionBoxesOverlap(a.box,b.box,epsilon))return false;
     const {face:first}=one,{face:second}=two;
     const planar=first.normal.clone().cross(second.normal).lengthSq()<1e-14;
     if(!planar&&shared.length===2)return false;
     const hits=triangleContacts(first,second,epsilon);
     if(planar){
       if(hits.length<3)return false;
       const area=new V();
       for(let i=1;i+1<hits.length;i++)area.add(hits[i].clone().sub(hits[0]).cross(hits[i+1].clone().sub(hits[0])));
       if(area.length()<=epsilon*Math.max(a.box.getSize(new V()).length(),b.box.getSize(new V()).length()))return false;
       coplanar++;
     }else{
       if(hits.length<2||hits[0].distanceToSquared(hits[1])<=16*epsilon**2)return false;
       // A line lying along both triangle boundaries is contact, not penetration.
       const middle=hits[0].clone().lerp(hits[1],.5);
       const interior=face=>face.inward.every((side,i)=>side.dot(middle.clone().sub(face.points[i]))>epsilon);
       if(!interior(first)&&!interior(second))return false;
     }
     if(triangleComponents[a.id]===triangleComponents[b.id])internal++;
     else betweenParts++;
     if(a.id>=focus||b.id>=focus)focused++;
     onPair?.(a.id,b.id);
     if(examples.length<100)examples.push([a.id,b.id]);
     const parts=[triangleComponents[a.id],triangleComponents[b.id]].sort((first,second)=>first-second);
     const key=parts.join(',');
     if(!contacts.has(key))contacts.set(key,new Map());
     recordIntersection(contacts.get(key),a.id,b.id,planar);
     return false;
   });
   if(a.id%1000===0){
     onProgress(a.id/triangles.length);
     await new Promise(resolve=>setTimeout(resolve,0));
   }
 }
 onProgress(1);
 const zones=[];
 for(const faces of contacts.values()){
   const seen=new Set();
   for(const record of faces.values()){
     const root=intersectionRoot(record);
     if(seen.has(root))continue;
     seen.add(root);
     zones.push(root);
   }
 }
 zones.sort((a,b)=>b.count-a.count||a.pair[0]-b.pair[0]||a.pair[1]-b.pair[1]);
 return {internal,betweenParts,coplanar,focused,examples,zoneCount:zones.length,
   zones:zones.slice(0,100).map(({faces,pair,count,planar})=>({faces:[...faces],pair,count,planar}))};
}

function intersectionRoot(node){
 while(node.parent){
   if(node.parent.parent)node.parent=node.parent.parent;
   node=node.parent;
 }
 return node;
}

function recordIntersection(map,a,b,planar){
 for(const id of [a,b]){
   if(!map.has(id))map.set(id,{faces:new Set([id]),pair:null,count:0,planar:0,parent:null});
 }
 let first=intersectionRoot(map.get(a)),second=intersectionRoot(map.get(b));
 if(first!==second){
   if(first.faces.size<second.faces.size)[first,second]=[second,first];
   second.parent=first;
   for(const id of second.faces)first.faces.add(id);
   first.count+=second.count;
   first.planar+=second.planar;
   first.pair??=second.pair;
   second.faces=null;
 }
 first.pair??=[a,b];
 first.count++;
 first.planar+=Number(planar);
}

function redundantOverlapPlan(analysis,pair){
 const {points,triangles,meshes}=analysis;
 const [first,second]=pair;
 const owner=meshOwnerOfTriangle(meshes,first);
 if(!owner||owner.deformed||owner!==meshOwnerOfTriangle(meshes,second))return null;
 const {mesh,firstTriangle}=owner,{geometry}=mesh;
 const index=geometry.index;
 const corners=id=>[0,1,2].map(i=>{
   const offset=(id-firstTriangle)*3+i;
   return index?index.getX(offset):offset;
 });
 const material=id=>Array.isArray(mesh.material)?geometry.groups.find(group=>{
   const offset=(id-firstTriangle)*3;
   return group.start<=offset&&offset<group.start+group.count;
 })?.materialIndex:0;
 if(material(first)===undefined||material(first)!==material(second))return null;
 const border=new Set(analysis.boundary.map(({a,b})=>edgeKey(a,b)));
 for(const [inner,outer] of [[first,second],[second,first]]){
   const face=triangles[inner],container=triangles[outer].map(id=>points[id]);
   if(face.some((id,i)=>!border.has(edgeKey(id,face[(i+1)%3]))))continue;
   const scale=bounds(container).getSize(new V()).length();
   const shell=collisionTriangle(container,scale*1e-8);
   const patch=collisionTriangle(face.map(id=>points[id]),scale*1e-8);
   if(!shell||!patch||shell.normal.dot(patch.normal)<1-1e-8)continue;
   const triangle=new T.Triangle(...container);
   const weights=patch.points.map(point=>triangle.getBarycoord(point,new V()));
   if(weights.some(weight=>!weight||weight.toArray().some(value=>value< -1e-7))||
     patch.points.some(point=>Math.abs(shell.normal.dot(point.clone().sub(container[0])))>scale*1e-8))continue;
   const source=corners(inner),target=corners(outer);
   const matches=Object.entries(geometry.attributes).every(([name,attribute])=>name==='position'||
     source.every((id,i)=>Array.from({length:attribute.itemSize},(_,channel)=>channel).every(channel=>{
       const value=target.reduce((sum,vertex,j)=>sum+weights[i].getComponent(j)*attribute.getComponent(vertex,channel),0);
       return Math.abs(value-attribute.getComponent(id,channel))<=1e-6;
     })));
   if(matches)return model=>rewriteMeshFaces(model,candidate=>({
     removed:candidate===owner?new Set([(inner-firstTriangle)*3]):new Set()
   }));
 }
 return null;
}

function edgeFaceContacts(p,q,face,epsilon){
 const {points,normal,inward}=face;
 const dp=normal.dot(p.clone().sub(points[0])),dq=normal.dot(q.clone().sub(points[0]));
 if(Math.abs(dp)<=epsilon&&Math.abs(dq)<=epsilon){
   // Clip an edge lying in the face's plane to the three triangle half-planes.
   let first=0,last=1;
   for(let i=0;i<3;i++){
     const a=inward[i].dot(p.clone().sub(points[i]));
     const b=inward[i].dot(q.clone().sub(points[i]));
     if(a < -epsilon&&b < -epsilon)return [];
     if(a < -epsilon)first=Math.max(first,a/(a-b));
     if(b < -epsilon)last=Math.min(last,a/(a-b));
     if(first>last)return [];
   }
   return [p.clone().lerp(q,first),p.clone().lerp(q,last)];
 }
 if((dp>epsilon&&dq>epsilon)||(dp < -epsilon&&dq < -epsilon))return [];
 const t=Math.abs(dp)<=epsilon?0:Math.abs(dq)<=epsilon?1:dp/(dp-dq);
 const hit=p.clone().lerp(q,t);
 return inward.every((side,i)=>side.dot(hit.clone().sub(points[i]))>=-epsilon)?[hit]:[];
}

function triangleContacts(a,b,epsilon){
 const hits=[];
 for(const [source,target] of [[a,b],[b,a]]){
   source.points.forEach((p,i)=>{
     for(const point of edgeFaceContacts(p,source.points[(i+1)%3],target,epsilon)){
       if(!hits.some(hit=>hit.distanceToSquared(point)<=epsilon**2))hits.push(point);
     }
   });
 }
 if(hits.length<3)return hits;
 const direction=a.normal.clone().cross(b.normal);
 if(direction.lengthSq()>1e-12){
   hits.sort((p,q)=>direction.dot(p.clone().sub(q)));
   return [hits[0],hits.at(-1)];
 }
 // Coplanar triangles can overlap in an area. Trace its perimeter.
 const center=hits.reduce((sum,p)=>sum.add(p),new V()).divideScalar(hits.length);
 const u=hits[0].clone().sub(center).normalize(),v=a.normal.clone().cross(u);
 const angle=p=>{
   const offset=p.clone().sub(center);
   return Math.atan2(v.dot(offset),u.dot(offset));
 };
 return hits.sort((p,q)=>angle(p)-angle(q));
}

function pointInsideShell(point,faces){
 // With no surface contact, the oriented solid angle distinguishes inside and outside.
 let sum=0;
 for(const {points} of faces){
   const [a,b,c]=points.map(p=>p.clone().sub(point));
   const la=a.length(),lb=b.length(),lc=c.length();
   sum+=2*Math.atan2(a.dot(b.clone().cross(c)),
     la*lb*lc+a.dot(b)*lc+b.dot(c)*la+c.dot(a)*lb);
 }
 return Math.abs(sum)>2*Math.PI;
}

function hingeContacts(analysis,hinge,angle,box){
 const epsilon=box.getSize(new V()).length()*1e-8;
 const transform=hingeTransform(hinge,angle);
 const faces=(part,moving)=>analysis.components[part].map(ids=>collisionTriangle(ids.map(id=>{
   const p=analysis.points[id];
   return moving?p.clone().applyMatrix4(transform):p;
 }),epsilon)).filter(Boolean);
 const body=faces(1-hinge.part,false),lid=faces(hinge.part,true);
 if(!body.length||!lid.length)return [];
 const bodyBox=body.reduce((acc,face)=>acc.union(face.box),new T.Box3());
 const lidBox=lid.reduce((acc,face)=>acc.union(face.box),new T.Box3());
 if(!collisionBoxesOverlap(bodyBox,lidBox,epsilon))return [];
 const contacts=[];
 for(const a of lid){
   for(const b of body){
     if(!collisionBoxesOverlap(a.box,b.box,epsilon))continue;
     const hit=triangleContacts(a,b,epsilon);
     if(hit.length)contacts.push(hit);
   }
 }
 if(contacts.length)return contacts;
 if(pointInsideShell(lid[0].points[0],body))return [[lid[0].points[0]]];
 if(pointInsideShell(body[0].points[0],lid))return [[body[0].points[0]]];
 return [];
}
