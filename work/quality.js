// Geometry-only indicators inspired by visual-driven mesh repair and discrete surface geometry.
// These thresholds are initial heuristics, not calibrated probabilities of design intent.
const boundaryLabels={defect:'احتمال خرابی',review:'نیازمند بررسی',opening:'احتمال بازشوی عمدی'};

function confirmOpenRims(a,b,axis,analysis){
 const length=a.center.distanceTo(b.center);
 const {points,triangles,triangleComponents}=analysis;
 const epsilon=length*1e-7;
 const u=(Math.abs(axis.x)<.8?new V(1,0,0):new V(0,1,0)).cross(axis).normalize();
 const v=axis.clone().cross(u);
 const radius=Math.min(a.radius,b.radius);
 const directions=[u,v,u.clone().negate(),v.clone().negate(),
   u.clone().add(v).normalize(),u.clone().sub(v).normalize(),
   v.clone().sub(u).normalize(),u.clone().add(v).normalize().negate()];
 const nearSize=Math.abs(a.perimeter-b.perimeter)<=.1*Math.max(a.perimeter,b.perimeter);
 // Matching projected outlines cover chamfered rims. Tapered rims also need axial wall evidence.
 const outline=(record,direction)=>record.loop.reduce((max,id)=>
   Math.max(max,points[id].clone().sub(record.center).dot(direction)/record.radius),0);
 const matching=directions.every(direction=>Math.abs(outline(a,direction)-outline(b,direction))<.14);
 const facingWalls=a.axialWall[Number(axis.dot(a.normal)>0)]>=.65&&b.axialWall[Number(axis.dot(b.normal)<0)]>=.65;
 if(!matching||(!nearSize&&!facingWalls)||radius<.45*Math.max(a.radius,b.radius))return false;
 const index=triangleIndex(points,triangles);
 const ray=new T.Ray(new V(),axis);
 const hit=new V();
 return [new V(),...directions.slice(0,4)].every(direction=>{
   ray.origin.copy(a.center).addScaledVector(direction,radius*.35);
   const end=ray.at(length,new V());
   return !index.query(bounds([ray.origin,end]),epsilon,({id,corners})=>{
     if(triangleComponents[id]!==a.component||!ray.intersectTriangle(...corners,false,hit))return false;
     const depth=axis.dot(hit.clone().sub(ray.origin));
     return depth>epsilon&&depth<length-epsilon;
   });
 });
}

function assessMeshQuality(analysis,loops){
 const {points,triangles,boundary,triangleComponents,meshes}=analysis;
 const edgeMap=new Map(boundary.map(edge=>[edgeKey(edge.a,edge.b),edge]));
 const componentBoxes=new Map();
 let thinFaces=0;
 for(const [id,face] of triangles.entries()){
   const [a,b,c]=face.map(vertex=>points[vertex]);
   const ab=b.clone().sub(a),ac=c.clone().sub(a),bc=c.clone().sub(b);
   const area=ab.clone().cross(ac).length(),length=ab.lengthSq()+ac.lengthSq()+bc.lengthSq();
   if(area>0&&2*Math.sqrt(3)*area/length<.05)thinFaces++;
   const component=triangleComponents[id];
   if(!componentBoxes.has(component))componentBoxes.set(component,new T.Box3());
   const box=componentBoxes.get(component);
   for(const p of [a,b,c])box.expandByPoint(p);
 }
 const candidates=new Set([...analysis.manualPatches,...analysis.quadPatches].map(item=>item.loop[0]));
 const records=loops.map(loop=>{
   const center=loop.reduce((sum,id)=>sum.add(points[id]),new V()).divideScalar(loop.length);
   const offsets=loop.map(id=>points[id].clone().sub(center));
   const normal=new V();
   let perimeter=0;
   for(let i=0;i<loop.length;i++){
     const a=offsets[i],b=offsets[(i+1)%loop.length];
     normal.add(a.clone().cross(b));perimeter+=a.distanceTo(b);
   }
   const area=normal.length()/2;
   normal.normalize();
   const radius=offsets.reduce((maximum,p)=>Math.max(maximum,p.length()),0);
   const planar=radius>0?offsets.reduce((maximum,p)=>Math.max(maximum,Math.abs(p.dot(normal))),0)/radius:Infinity;
   let smooth=0,exterior=0,validEdges=0,wallPositive=0,wallNegative=0;
   for(let i=0;i<loop.length;i++){
     const a=loop[i],b=loop[(i+1)%loop.length],edge=edgeMap.get(edgeKey(a,b));
     if(!edge)continue;
     const face=triangles[edge.triangle],other=face.find(id=>id!==a&&id!==b);
     if(other===undefined)continue;
     const [p,q,r]=face.map(id=>points[id]);
     const dot=q.clone().sub(p).cross(r.clone().sub(p)).normalize().dot(normal);
     if(dot>.7)smooth++;
     const outward=points[other].clone().sub(points[a]);
     const depth=outward.dot(normal);
     const side=points[b].clone().sub(points[a]).cross(outward).dot(normal);
     if(dot<-.7&&side>0&&Math.abs(depth)<=radius*.03)exterior++;
     // A rim with a nearly perpendicular wall must be reviewed even when it admits a flat cap.
     if(Math.abs(dot)<.45&&Math.abs(depth)>Math.min(points[a].distanceTo(points[b])*.12,radius*.03)){
       if(depth>0)wallPositive++;
       else wallNegative++;
     }
     validEdges++;
   }
   const component=triangleComponents[edgeMap.get(edgeKey(loop[0],loop[1]))?.triangle];
   const extent=componentBoxes.get(component)?.getSize(new V()).length()||0;
   const record={loop,center,normal,radius,perimeter,planar,component,
     relativeSize:extent?radius*2/extent:1,circularity:perimeter?4*Math.PI*area/perimeter**2:0,
     smooth:validEdges?smooth/validEdges:0,exterior:validEdges?exterior/validEdges:0,
     axialWall:validEdges?[wallNegative/validEdges,wallPositive/validEdges]:[0,0],
     candidate:candidates.has(loop[0]),kind:'review',reason:'شواهد هندسی برای تشخیص قصد طراح کافی نیست.'};
   if(area>0&&planar<.03&&record.exterior>=.9){
     record.kind='opening';record.reason='مرز بیرونی سطح تخت و باز است.';
   }else if(planar<.03&&record.circularity>.65&&Math.max(...record.axialWall)>=.7){
     record.reason='دیوارهٔ پیوسته به این مرز می‌رسد. دهانه را پیش از وصله بازبینی کنید.';
   }else if(record.candidate&&area>0&&planar<.12&&record.smooth>=.75&&record.relativeSize<=.45){
     record.kind='defect';record.reason='مرز کوچک با امتداد هموار سطح اطراف سازگار است.';
   }
   if(analysis.collisionBlocked.has(loop[0]))record.reason='تداخل وصله با هندسهٔ موجود بررسی شد و تأیید نشد.';
   return record;
 });
 // Matching opposing rims on the same component are evidence of an intentionally open tube.
 const byComponent=new Map();
 for(const record of records){
   if(!byComponent.has(record.component))byComponent.set(record.component,[]);
   byComponent.get(record.component).push(record);
 }
 for(const group of byComponent.values()){
   const eligible=group.filter(r=>r.planar<.03&&r.circularity>.65&&r.perimeter>0);
   for(let i=0;i<eligible.length;i++)for(let j=i+1;j<eligible.length;j++){
     const a=eligible[i],b=eligible[j];
     const axis=b.center.clone().sub(a.center),distance=axis.length();
     if(distance<Math.max(a.radius,b.radius)*.5)continue;
     axis.normalize();
     if(a.normal.dot(b.normal)>-.9||Math.abs(axis.dot(a.normal))<.95||Math.abs(axis.dot(b.normal))<.95)continue;
     if(!confirmOpenRims(a,b,axis,analysis))continue;
     for(const record of [a,b]){
       record.kind='opening';record.reason='دو دهانهٔ هم‌محور و هم‌شکل، با مسیر باز در هندسهٔ همان قطعه دیده می‌شوند.';
     }
   }
 }
 const counts={defect:0,review:analysis.loops-records.length,opening:0};
 const byVertex=new Map();
 for(const record of records){
   counts[record.kind]++;
   for(const id of record.loop)byVertex.set(id,record);
 }
 let missingUV=0;
 for(const {mesh} of meshes){
   for(const material of [mesh.material].flat()){
     const channels=new Set(Object.values(material??{}).filter(value=>value?.isTexture).map(texture=>texture.channel??0));
     if([...channels].some(channel=>!mesh.geometry.getAttribute(channel?'uv'+channel:'uv')))missingUV++;
   }
 }
 return {records,counts,byVertex,thinFaces,missingUV,
   issues:analysis.duplicateCount+analysis.overlappingCount+analysis.degenerateFaces.length+analysis.conflictEdges.length};
}
