const largeHoleLimit=256;

// Local swaps improve the worst dihedral angle without moving the rim.
function improveHoleTriangulation(faces,loop,points,projection,occupied,boundary,triangles,scale){
 let displacement=0;
 let swaps=0;
 const displacementLimit=scale*.005;
 const unitNormal=([a,b,c])=>points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a])).normalize();
 const quality=([a,b,c])=>{
   const x=points[b].clone().sub(points[a]),y=points[c].clone().sub(points[a]);
   return 2*Math.sqrt(3)*x.clone().cross(y).length()/(x.lengthSq()+y.lengthSq()+x.sub(y).lengthSq());
 };
 const ring=new Set(loop.map((id,i)=>edgeKey(id,loop[(i+1)%loop.length])));
 const walls=new Map(boundary.filter(({a,b})=>ring.has(edgeKey(a,b)))
   .map(({a,b,triangle})=>[edgeKey(a,b),unitNormal(triangles[triangle])]));
 const next=faces.map(face=>face.slice());
 const normals=next.map(unitNormal);
 const sides=face=>face.map((id,i)=>edgeKey(id,face[(i+1)%3]));
 const edges=new Map();
 const attach=(face,id)=>sides(face).forEach(key=>{
   if(!edges.has(key))edges.set(key,new Set());
   edges.get(key).add(id);
 });
 next.forEach(attach);
 const minimumAlignment=(a,b,faceA,faceB,normalA,normalB)=>{
   let alignment=normalA.dot(normalB);
   for(const [face,normal] of [[faceA,normalA],[faceB,normalB]]){
     for(const key of sides(face)){
       const adjacent=[...edges.get(key)??[]].find(id=>id!==a&&id!==b);
       const outside=adjacent===undefined?walls.get(key):normals[adjacent];
       if(outside)alignment=Math.min(alignment,normal.dot(outside));
     }
   }
   return alignment;
 };
 for(let pass=0;pass<3;pass++){
   const previous=swaps;
   for(const key of [...edges.keys()]){
     const pair=edges.get(key);
     if(pair.size!==2)continue;
     const [first,second]=pair;
     const face=next[first],other=next[second];
     const i=sides(face).indexOf(key);
     const [u,v,p]=[face[i],face[(i+1)%3],face[(i+2)%3]];
     const q=other.find(id=>id!==u&&id!==v);
     const diagonal=edgeKey(p,q);
     if(p===q||occupied.has(diagonal)||edges.get(diagonal)?.size)continue;
     const a=[p,u,q],b=[p,q,v];
     if([a,b].some(face=>turn2D(...face.map(id=>projection.get(id)))<=1e-8))continue;
     const normalA=unitNormal(a),normalB=unitNormal(b);
     const before=minimumAlignment(first,second,face,other,normals[first],normals[second]);
     const after=minimumAlignment(first,second,a,b,normalA,normalB);
     const beforeQuality=Math.min(quality(face),quality(other));
     const afterQuality=Math.min(quality(a),quality(b));
     if(afterQuality<Math.min(beforeQuality,.05)||
       (after<=before+1e-5&&(after<before-1e-8||afterQuality<=beforeQuality+1e-5)))continue;
     // The only interior extremum of the difference between two triangulations is where their diagonals cross.
     const [x,y,s,t]=[u,v,p,q].map(id=>projection.get(id));
     const r=y.clone().sub(x),w=t.clone().sub(s),offset=s.clone().sub(x);
     const determinant=r.cross(w);
     if(Math.abs(determinant)<=1e-12)continue;
     const old=points[u].clone().lerp(points[v],offset.cross(w)/determinant);
     const replacement=points[p].clone().lerp(points[q],offset.cross(r)/determinant);
     const change=old.distanceTo(replacement);
     if(displacement+change>displacementLimit)continue;
     sides(face).forEach(edge=>edges.get(edge).delete(first));
     sides(other).forEach(edge=>edges.get(edge).delete(second));
     next[first]=a;next[second]=b;
     normals[first]=normalA;normals[second]=normalB;
     attach(a,first);attach(b,second);
     displacement+=change;
     swaps++;
   }
   if(swaps===previous)break;
 }
 return {patch:next.flat(),swaps,displacement};
}

function largeHolePlan(analysis,loop,{attachment:target,accept=()=>true}={}){
 const {points,triangles,meshes}=analysis;
 const origin=points[loop[0]];
 const extent=bounds(loop.map(id=>points[id]));
 const length=extent.getSize(new V()).length();
 if(!length)return null;
 const vertices=loop.map(id=>points[id].clone().sub(origin).divideScalar(length));
 const normal=new V();
 for(let i=1;i<vertices.length-1;i++)normal.add(vertices[i].clone().cross(vertices[i+1]));
 if(normal.lengthSq()<1e-16)return null;
 normal.normalize();
 const axes=[new V(1,0,0),new V(0,1,0),new V(0,0,1)];
 const directions=[normal,...axes.map(axis=>axis.multiplyScalar(axis.dot(normal)<0?-1:1))];
 for(const axis of axes)directions.push(normal.clone().addScaledVector(axis,.45).normalize());
 const alternates=Array.from({length:96},(_,i)=>{
   const z=1-(2*i+1)/96,a=i*Math.PI*(3-Math.sqrt(5)),r=Math.sqrt(1-z*z);
   return new V(r*Math.cos(a),r*Math.sin(a),z);
 });
 directions.push(...alternates.filter(v=>v.dot(normal)>.05).sort((a,b)=>b.dot(normal)-a.dot(normal)));

 const rim=new Set(loop), ringEdges=new Set(loop.map((id,i)=>edgeKey(id,loop[(i+1)%loop.length])));
 const occupied=new Set();
 const padding=length*1e-7;
 triangleIndex(points,triangles).query(extent,padding,({vertices:triangle})=>{
   for(let i=0;i<3;i++){
     const a=triangle[i],b=triangle[(i+1)%3];
     if(rim.has(a)&&rim.has(b))occupied.add(edgeKey(a,b));
   }
   return false;
 });
 for(const direction of directions){
   const axis=Math.abs(direction.x)<.8?new V(1,0,0):new V(0,1,0);
   const x=axis.cross(direction).normalize(),y=direction.clone().cross(x);
   const contour=vertices.map(p=>new T.Vector2(p.dot(x),p.dot(y)));
   if(T.ShapeUtils.area(contour)<=1e-8)continue;
   for(const shift of [0,Math.floor(loop.length/3),Math.floor(loop.length*2/3)]){
     const order=loop.map((_,i)=>(i+shift)%loop.length);
     const faces=triangulateContour(order.map(i=>contour[i]));
     if(!faces)break;
     const indexed=faces.map(face=>face.map(i=>loop[order[i]]));
     if(indexed.some(face=>face.some((from,i)=>{
       const key=edgeKey(from,face[(i+1)%3]);
       return occupied.has(key)&&!ringEdges.has(key);
     })))continue;
     const patch=indexed.flat();
     if(regionIntersectsModel(patch,loop,points,triangles,new Set()))continue;
     const attachment=target??capAttachment(patch,points,meshes);
     if(!attachment)continue;
     const projection=new Map(loop.map((id,i)=>[id,contour[i]]));
     const improved=improveHoleTriangulation(indexed,loop,points,projection,occupied,analysis.boundary,triangles,length);
     if(improved.swaps&&!regionIntersectsModel(improved.patch,loop,points,triangles,new Set())){
       const refinedAttachment=target??capAttachment(improved.patch,points,meshes);
       if(refinedAttachment&&accept(improved.patch))return {loop,patch:improved.patch,attachment:refinedAttachment,large:true,
         refinement:{swaps:improved.swaps,displacement:improved.displacement}};
     }
     if(accept(patch))return {loop,patch,attachment,large:true};
   }
 }
 return null;
}
