const curvedRegionTolerance=.005;

function curvedRegionPatch(loop,points,faces,outsideEdges){
 const origin=points[loop[0]];
 const scale=bounds(loop.map(id=>points[id])).getSize(new V()).length();
 const offsets=loop.map(id=>points[id].clone().sub(origin).divideScalar(scale));
 const normal=new V();
 for(let i=1;i<offsets.length-1;i++)normal.add(offsets[i].clone().cross(offsets[i+1]));
 if(normal.lengthSq()<=1e-16)return null;
 normal.normalize();
 const x=offsets[1].clone().addScaledVector(normal,-offsets[1].dot(normal)).normalize();
 const y=normal.clone().cross(x);
 const vertices=new Map([...new Set(faces.flat())].map(id=>{
   const p=points[id].clone().sub(origin).divideScalar(scale);
   return [id,{x:p.dot(x),y:p.dot(y),z:p.dot(normal)}];
 }));
 const contour=loop.map(id=>new T.Vector2(vertices.get(id).x,vertices.get(id).y));
 // A consistent projection of a disk with a simple rim has a single height at each point.
 if(!triangulateContour(contour)||faces.some(face=>turn2D(...face.map(id=>vertices.get(id)))<=1e-8))
   return null;

 const rim=new Set(loop), rimEdges=new Set(loop.map((id,i)=>edgeKey(id,loop[(i+1)%loop.length])));
 let deviation=0;
 for(const id of vertices.keys()){
   if(rim.has(id))continue;
   const fan=faces.filter(face=>face.includes(id));
   const neighbors=vertexFanRim(id,fan);
   if(!neighbors)continue;
   const outline=neighbors.map(id=>new T.Vector2(vertices.get(id).x,vertices.get(id).y));
   const fill=triangulateContour(outline)?.map(face=>face.map(i=>neighbors[i]));
   if(!fill||fill.some(face=>face.some((from,i)=>{
     const key=edgeKey(from,face[(i+1)%3]);
     return outsideEdges.has(key)&&!rimEdges.has(key);
   })))continue;
   const localDeviation=fanDeviation(vertices.get(id),neighbors.map(id=>vertices.get(id)),
     fill.map(face=>face.map(vertex=>vertices.get(vertex))));
   if(deviation+localDeviation>curvedRegionTolerance)continue;
   // Each local bound adds to the bound relative to the original surface.
   deviation+=localDeviation;
   faces=faces.filter(face=>!face.includes(id)).concat(fill);
 }
 const minX=Math.min(...contour.map(p=>p.x)),minY=Math.min(...contour.map(p=>p.y));
 const size=Math.max(Math.max(...contour.map(p=>p.x))-minX,Math.max(...contour.map(p=>p.y))-minY);
 const patch=faces.flat();
 const uv=new Map([...new Set(patch)].map(id=>{
   const {x,y}=vertices.get(id);
   return [id,[(x-minX)/size,(y-minY)/size]];
 }));
 return {patch,uv,deviation};
}

function vertexFanRim(center,faces){
 if(faces.length<3)return null;
 const next=new Map(faces.map(face=>{
   const i=face.indexOf(center);
   return [face[(i+1)%3],face[(i+2)%3]];
 }));
 if(next.size!==faces.length)return null;
 const start=next.keys().next().value, rim=[], seen=new Set();
 for(let id=start;id!==undefined&&!seen.has(id);id=next.get(id)){
   rim.push(id);
   seen.add(id);
 }
 return rim.length===faces.length&&next.get(rim.at(-1))===start?rim:null;
}

function fanDeviation(center,neighbors,fill){
 // The height difference is linear within each overlap of old and new triangles.
 // Its maximum is at the old center, a spoke crossing, or an unchanged rim vertex.
 let max=0, covered=false;
 for(const [a,b,c] of fill){
   const area=turn2D(a,b,c);
   const w=[turn2D(b,c,center)/area,turn2D(c,a,center)/area,turn2D(a,b,center)/area];
   if(w.every(value=>value>=-1e-9)){
     covered=true;
     max=Math.max(max,Math.abs(center.z-(a.z*w[0]+b.z*w[1]+c.z*w[2])));
   }
   for(const neighbor of neighbors){
     for(const [p,q] of [[a,b],[b,c],[c,a]]){
       const sx=neighbor.x-center.x,sy=neighbor.y-center.y;
       const ex=q.x-p.x,ey=q.y-p.y;
       const dx=p.x-center.x,dy=p.y-center.y;
       const det=sx*ey-sy*ex;
       if(Math.abs(det)<1e-12)continue;
       const t=(dx*ey-dy*ex)/det,u=(dx*sy-dy*sx)/det;
       if(t<0||t>1||u<0||u>1)continue;
       const oldZ=center.z+t*(neighbor.z-center.z),newZ=p.z+u*(q.z-p.z);
       max=Math.max(max,Math.abs(oldZ-newZ));
     }
   }
 }
 return covered?max:Infinity;
}
