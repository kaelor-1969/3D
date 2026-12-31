function simplifyPrismArc(points,tolerance){
 const end=points.length-1,line=new T.Line3(points[0],points[end]),nearest=new V();
 let split=-1,maximum=tolerance;
 for(let i=1;i<end;i++){
   const distance=line.closestPointToPoint(points[i],true,nearest).distanceTo(points[i]);
   if(distance>maximum){maximum=distance;split=i}
 }
 if(split<0)return [points[0],points[end]];
 return simplifyPrismArc(points.slice(0,split+1),tolerance).slice(0,-1)
   .concat(simplifyPrismArc(points.slice(split),tolerance));
}

function fitPrismFootprint([width,,depth],top){
 const extent=Math.max(width,depth),diagonal=Math.hypot(width,depth);
 const directions=180,count=160,step=.53*diagonal/count;
 const perimeter=[],bore=[];
 for(let i=0;i<directions;i++){
   const angle=i*2*Math.PI/directions,x=Math.cos(angle),z=Math.sin(angle);
   const samples=Array.from({length:count+1},(_,j)=>
     top.field(.5+j*step*x/width,.5-j*step*z/depth,width,depth,step));
   if(samples[0]>=0||samples[count]>=0)return null;
   const bands=silhouetteRanges(samples,0,step);
   if(bands.length!==1||bands[0].length!==2)return null;
   const [inner,outer]=bands[0];
   bore.push(inner);
   perimeter.push(new V(x*outer,0,z*outer));
 }
 const radius=bore.reduce((sum,value)=>sum+value,0)/directions;
 if(radius<extent*.035||bore.some(value=>Math.abs(value-radius)>radius*.045))return null;
 const middle=directions/2,tolerance=extent*.005;
 const outline=simplifyPrismArc(perimeter.slice(0,middle+1),tolerance).slice(0,-1)
   .concat(simplifyPrismArc([...perimeter.slice(middle),perimeter[0]],tolerance).slice(0,-1));
 // Pixel coverage can place extra points along a straight side near a corner.
 for(let i=outline.length-1;i>=0&&outline.length>3;i--){
   const a=outline[(i+outline.length-1)%outline.length],b=outline[i],c=outline[(i+1)%outline.length];
   const before=b.clone().sub(a).normalize(),after=c.clone().sub(b).normalize();
   if(before.dot(after)>.997)outline.splice(i,1);
 }
 if(outline.length<3||outline.length>12)return null;
 for(let i=0;i<outline.length;i++){
   const a=outline[i],b=outline[(i+1)%outline.length],c=outline[(i+2)%outline.length];
   const edge=b.clone().sub(a),next=c.clone().sub(b);
   const turn=edge.x*next.z-edge.z*next.x;
   if(turn<edge.length()*next.length()*.08||edge.length()<extent*.045)return null;
 }
 const sides=outline.map((point,i)=>new T.Line3(point,outline[(i+1)%outline.length]));
 const nearest=new V();
 if(perimeter.some(point=>sides.every(side=>
   side.closestPointToPoint(point,true,nearest).distanceTo(point)>extent*.008)))return null;
 return {outline,radius};
}

function fitPrismBevel(profile){
 // Fit the taper through the narrow rows which precede the full-width wall.
 const points=profile.filter(({scale})=>scale<.987);
 if(!points.length)return {scale:1,end:0};
 if(points.length<3)return null;
 const meanY=points.reduce((sum,p)=>sum+p.y,0)/points.length;
 const meanScale=points.reduce((sum,p)=>sum+p.scale,0)/points.length;
 const slope=points.reduce((sum,p)=>sum+(p.y-meanY)*(p.scale-meanScale),0)/
   points.reduce((sum,p)=>sum+(p.y-meanY)**2,0);
 const scale=meanScale-slope*meanY,end=(1-scale)/slope;
 if(scale<.55||scale>.99||end<.02||end>.42)return null;
 return {scale,end};
}

function fitPrismProfile([width,height,depth],front,right){
 const rows=96,columns=128,offset=-.015,step=(1-2*offset)/columns;
 const profile=[];
 function widthAt(source,span,v){
   const samples=Array.from({length:columns+1},(_,i)=>
     source.field(offset+i*step,v,span,height,step*span));
   const ranges=silhouetteRanges(samples,offset,step);
   if(ranges.length!==1||ranges[0].length!==2)return null;
   const [left,right]=ranges[0];
   return Math.abs(left+right-1)<.018?right-left:null;
 }
 for(let i=0;i<rows;i++){
   const y=(i+.5)/rows,a=widthAt(front,width,y),b=widthAt(right,depth,y);
   if(a===null||b===null||Math.abs(a-b)>.022)return null;
   profile.push({y,scale:(a+b)/2});
 }
 const half=rows/2;
 const bottom=fitPrismBevel(profile.slice(0,half));
 const top=fitPrismBevel(profile.slice(half).map(({y,scale})=>({y:1-y,scale})));
 if(!bottom||!top)return null;
 function wallAt(y,bevel){return bevel.end?T.MathUtils.lerp(bevel.scale,1,Math.min(y/bevel.end,1)):1}
 if(profile.some(({y,scale})=>Math.abs(scale-Math.min(wallAt(y,bottom),wallAt(1-y,top)))>.017))return null;
 return {bottom,top};
}

function referencePrismBuilder(sizes,views){
 const [width,height,depth]=sizes;
 const sources=views.map((view,i)=>silhouetteSource(view,[[width,height],[depth,height],[width,depth]][i]));
 if(sources.some(source=>!source.fromAlpha))
   throw new Error('برای این شکل، هر سه تصویر را به صورت PNG شفاف و بدون دورخط دستی وارد کنید.');
 const footprint=fitPrismFootprint(sizes,sources[2]),profile=fitPrismProfile(sizes,sources[0],sources[1]);
 if(!footprint||!profile)
   throw new Error('نماها با منشورِ محدب، پخ یکنواخت و یک سوراخ گرد در مرکز سازگار نیستند. جهت نماها را بررسی کنید یا «اشتراک نماها» را انتخاب کنید.');
 const {outline,radius}=footprint,{bottom,top}=profile;
 const rings=[{scale:bottom.scale,y:0}];
 if(bottom.end)rings.push({scale:1,y:bottom.end*height});
 if(top.end)rings.push({scale:1,y:(1-top.end)*height});
 rings.push({scale:top.scale,y:height});
 const capScale=Math.min(bottom.scale,top.scale);
 const boreFits=outline.every((a,i)=>{
   const b=outline[(i+1)%outline.length];
   return (a.x*b.z-a.z*b.x)*capScale/a.distanceTo(b)>radius+Math.max(width,depth)*.003;
 });
 if(!boreFits)throw new Error('سوراخ با لبهٔ پخ برخورد می‌کند. نماهای مرجع را بررسی کنید.');
 return level=>buildReferencePrism(sizes,sources,outline,rings,radius,Math.max(12,level*2));
}

function buildReferencePrism(sizes,sources,outline,rings,radius,segments){
 const height=sizes[1],groups=[[],[],[],[],[],[]],positions=[],normals=[];
 const bore=Array.from({length:segments},(_,i)=>{
   const a=i*2*Math.PI/segments;
   return new V(radius*Math.cos(a),0,radius*Math.sin(a));
 });
 const ring=(points,y,scale=1)=>points.map(p=>new V(p.x*scale,y,p.z*scale));
 const exterior=rings.map(({y,scale})=>ring(outline,y,scale));
 const innerBottom=ring(bore,0),innerTop=ring(bore,height);
 function addFace(vertices,indices,{inward=false,up=0}={}){
   const normal=new V().subVectors(vertices[indices[1]],vertices[indices[0]])
     .cross(new V().subVectors(vertices[indices[2]],vertices[indices[0]])).normalize();
   const flip=up&&normal.y*up<0;
   if(flip)normal.negate();
   const slot=referenceTextureSlot(normal,!inward&&normal.z>.25,!inward&&normal.x>.25,normal.y>.25);
   const first=positions.length/3;
   for(const p of vertices){
     positions.push(p.x,p.y,p.z);
     normals.push(...(inward?new V(-p.x,0,-p.z).normalize():normal).toArray());
   }
   for(let i=0;i<indices.length;i+=3){
     const [a,b,c]=indices.slice(i,i+3);
     groups[slot].push(first+a,first+(flip?c:b),first+(flip?b:c));
   }
 }
 for(let y=1;y<exterior.length;y++){
   for(let i=0;i<outline.length;i++){
     const j=(i+1)%outline.length,lower=exterior[y-1],upper=exterior[y];
     addFace([lower[i],upper[i],lower[j],upper[j]],[0,1,2,2,1,3]);
   }
 }
 for(let i=0;i<bore.length;i++){
   const j=(i+1)%bore.length;
   addFace([innerBottom[i],innerBottom[j],innerTop[i],innerTop[j]],[0,1,2,2,1,3],{inward:true});
 }
 const flatten=points=>points.map(p=>new T.Vector2(p.x,p.z));
 for(const [outer,inner,up] of [[exterior[0],innerBottom,-1],[exterior.at(-1),innerTop,1]]){
   const indices=T.ShapeUtils.triangulateShape(flatten(outer),[flatten(inner)]).flat();
   addFace([...outer,...inner],indices,{up});
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
 return finishReferenceSurface(sizes,sources,geometry,groups);
}
