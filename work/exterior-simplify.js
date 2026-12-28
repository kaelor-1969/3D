const exteriorSurfaceLimit=.0025;
const exteriorUvLimit=.0125;

function exteriorChartIndices(indices,donors){
 const charts=new Map();
 for(let i=0;i<indices.length;i+=3){
   const a=indices[i],b=indices[i+1],c=indices[i+2],donor=donors[a];
   if(donor!==donors[b]||donor!==donors[c])return null;
   if(!charts.has(donor))charts.set(donor,[]);
   charts.get(donor).push(a,b,c);
 }
 return charts;
}

function exteriorChartTopology(indices){
 const vertices=new Set(),edges=new Map();
 for(let i=0;i<indices.length;i+=3){
   const a=indices[i],b=indices[i+1],c=indices[i+2];
   if(a===b||a===c||b===c)return null;
   for(const [from,to] of [[a,b],[b,c],[c,a]]){
     vertices.add(from);
     const key=edgeKey(from,to),direction=from<to?1:2,previous=edges.get(key)??0;
     if(previous&direction)return null;
     edges.set(key,previous|direction);
   }
 }
 return {euler:vertices.size-edges.size+indices.length/3,
   border:new Set([...edges].filter(([,directions])=>directions!==3).map(([key])=>key))};
}

function measureExteriorChart(points,channels,original,reduced,limit){
 const surface=indices=>{
   const triangles=Array.from({length:indices.length/3},(_,i)=>indices.slice(i*3,i*3+3));
   return {triangles,index:triangleIndex(points,triangles)};
 };
 const before=surface(original),after=surface(reduced);
 const query=new T.Box3(),scratch=new V(),closest=new V(),triangle=new T.Triangle(),sample=new V();
 const weights=new V(),reference=new V(1/3,1/3,1/3);
 const maximum={distance:0,uv:0};
 const interpolate=(uv,ids,k,w)=>uv.getComponent(ids[0],k)*w.x+
   uv.getComponent(ids[1],k)*w.y+uv.getComponent(ids[2],k)*w.z;
 function check(point,sourceIds,sourceWeights,target){
   query.min.copy(point).addScalar(-limit);
   query.max.copy(point).addScalar(limit);
   let best=limit**2,hit;
   target.index.query(query,0,({vertices,corners})=>{
     triangle.set(...corners).closestPointToPoint(point,scratch);
     const distance=scratch.distanceToSquared(point);
     if(distance<=best){
       best=distance;
       closest.copy(scratch);
       hit=vertices;
     }
     return distance===0;
   });
   if(!hit)return false;
   maximum.distance=Math.max(maximum.distance,Math.sqrt(best));
   if(channels.length){
     triangle.set(points[hit[0]],points[hit[1]],points[hit[2]]);
     if(!triangle.getBarycoord(closest,weights))return false;
     for(const uv of channels)for(let k=0;k<uv.itemSize;k++)
       maximum.uv=Math.max(maximum.uv,Math.abs(interpolate(uv,sourceIds,k,sourceWeights)-interpolate(uv,hit,k,weights)));
   }
   return maximum.uv<=exteriorUvLimit;
 }
 const corner=new V(1,0,0);
 for(const [source,target] of [[before,after],[after,before]]){
   const used=new Set();
   for(const face of source.triangles){
     for(const id of face){
       if(used.has(id))continue;
       used.add(id);
       if(!check(points[id],[id,id,id],corner,target))return null;
     }
     sample.copy(points[face[0]]).add(points[face[1]]).add(points[face[2]]).divideScalar(3);
     if(!check(sample,face,reference,target))return null;
   }
 }
 return maximum;
}

function planExteriorSimplification(appearance,diameter){
 return appearance.meshes.map((mesh,i)=>{
   const {geometry}=mesh;
   const [part]=simplificationParts(mesh,new Set());
   const {indices,attributes,locked}=part;
   const {positions,values,weights}=attributes;
   const donors=appearance.charts[i];
   const originals=exteriorChartIndices(indices,donors);
   const [simplified]=MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,values,weights.length,
     weights,locked,Math.ceil(indices.length/15)*3,.003,['LockBorder','Regularize']);
   const reduced=exteriorChartIndices(simplified,donors);
   const points=Array.from({length:positions.length/3},(_,vertex)=>new V().fromArray(positions,vertex*3));
   const channels=Object.entries(geometry.attributes).filter(([name])=>/^uv\d*$/.test(name)).map(([,uv])=>uv);
   const sections=[...originals].map(([donor,original])=>{
     const section={donor,original,simplified:original,materialIndex:0};
     const candidate=reduced?.get(donor);
     if(!candidate?.length||candidate.length>=original.length)return section;
     const a=exteriorChartTopology(original),b=exteriorChartTopology(candidate);
     if(!a||!b||a.euler!==b.euler||a.border.size!==b.border.size||[...a.border].some(key=>!b.border.has(key)))return section;
     const quality=measureExteriorChart(points,channels,original,candidate,diameter*exteriorSurfaceLimit);
     return quality?{...section,simplified:candidate,quality}:section;
   });
   return {mesh,sections};
 });
}

function buildExteriorSimplification(plans){
 const faces=[],metrics={distance:0,uv:0};
 const meshes=plans.map(({mesh,sections})=>{
   for(const section of sections){
     if(section.quality){
       metrics.distance=Math.max(metrics.distance,section.quality.distance);
       metrics.uv=Math.max(metrics.uv,section.quality.uv);
     }
     for(let i=0;i<section.simplified.length;i+=3)faces.push(section);
   }
   // The chart boundaries are fixed even when all of a material's charts stay dense.
   return new T.Mesh(compactSimplifiedGeometry(mesh.geometry,sections),mesh.material);
 });
 return {meshes,faces,metrics};
}
