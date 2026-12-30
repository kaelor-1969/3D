function silhouetteSource({image,points}){
 const canvas=document.createElement('canvas');
 const scale=Math.min(1,768/Math.max(image.naturalWidth,image.naturalHeight));
 canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
 canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
 const context=canvas.getContext('2d',{willReadFrequently:true});
 context.drawImage(image,0,0,canvas.width,canvas.height);
 const {width,height}=canvas;
 let alpha,bounds;
 if(points.length){
   if(points.length<3)throw new Error('برای دورخط دستی دست‌کم سه نقطه لازم است.');
   const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x));
   const minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
   bounds={minX,minY,maxX,maxY};
   let area=0;
   for(let i=0;i<points.length;i++){
     const a=points[i],b=points[(i+1)%points.length];
     area+=a.x*b.y-a.y*b.x;
     if(Math.hypot(a.x-b.x,a.y-b.y)<.001)throw new Error('دو نقطهٔ دورخط بیش از حد نزدیک‌اند.');
     for(let j=i+2;j<points.length;j++){
       if(i===0&&j===points.length-1)continue;
       const c=points[j],d=points[(j+1)%points.length];
       const cross=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
       const intersects=(p,q,r,s)=>{
         const v=cross(p,q,r),w=cross(p,q,s);
         return v===0||w===0||Math.sign(v)!==Math.sign(w);
       };
       const overlaps=(axis)=>Math.max(Math.min(a[axis],b[axis]),Math.min(c[axis],d[axis]))<=
         Math.min(Math.max(a[axis],b[axis]),Math.max(c[axis],d[axis]));
       if(overlaps('x')&&overlaps('y')&&intersects(a,b,c,d)&&intersects(c,d,a,b))
         throw new Error('خط دور جسم نباید از خودش عبور کند.');
     }
   }
   if(Math.abs(area)<.0001)throw new Error('دورخط مساحت قابل استفاده ندارد.');
 }else{
   alpha=context.getImageData(0,0,width,height).data;
   let left=width,right=-1,top=height,bottom=-1,transparent=false;
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
     if(alpha[(y*width+x)*4+3]<128){transparent=true;continue}
     left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
   }
   if(!transparent||right<=left||bottom<=top)
     throw new Error('در هر نما دورخط را مشخص کنید یا تصویری با پس‌زمینهٔ شفاف و جسم قابل مشاهده بدهید.');
   bounds={minX:left/width,maxX:(right+1)/width,minY:top/height,maxY:(bottom+1)/height};
 }
 const spanX=bounds.maxX-bounds.minX,spanY=bounds.maxY-bounds.minY;
 if(spanX<.005||spanY<.005)throw new Error('محدودهٔ جسم در تصویر خیلی کوچک است.');
 function pixel(u,v){
   return [bounds.minX+u*spanX,bounds.minY+(1-v)*spanY];
 }
 function field(u,v,widthMeters,heightMeters,cell){
   const [x,y]=pixel(u,v);
   if(alpha){
     const px=x*width-.5,py=y*height-.5,ix=Math.floor(px),iy=Math.floor(py);
     const at=(i,j)=>i<0||j<0||i>=width||j>=height?0:alpha[(j*width+i)*4+3]/255;
     const blend=T.MathUtils.lerp;
     const coverage=blend(blend(at(ix,iy),at(ix+1,iy),px-ix),blend(at(ix,iy+1),at(ix+1,iy+1),px-ix),py-iy);
     return Math.min((coverage-.5)*cell,.5*cell,u*widthMeters,(1-u)*widthMeters,v*heightMeters,(1-v)*heightMeters);
   }
   let inside=false,nearest=Infinity;
   const sx=widthMeters/spanX,sy=heightMeters/spanY;
   for(let i=0;i<points.length;i++){
     const a=points[i],b=points[(i+1)%points.length];
     if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside;
     const dx=(b.x-a.x)*sx,dy=(b.y-a.y)*sy,rx=(x-a.x)*sx,ry=(y-a.y)*sy;
     const t=T.MathUtils.clamp((rx*dx+ry*dy)/(dx*dx+dy*dy),0,1);
     nearest=Math.min(nearest,Math.hypot(rx-t*dx,ry-t*dy));
   }
   return inside?nearest:-nearest;
 }
 // The material has a solid fallback for transparent pixels near the edge.
 context.globalCompositeOperation='destination-over';
 context.fillStyle='#9b9b9b';
 context.fillRect(0,0,width,height);
 return {canvas,field,pixel};
}

function silhouetteRanges(samples,origin,cell){
 const ranges=[];
 for(let i=1;i<samples.length;i++){
   const a=samples[i-1],b=samples[i];
   if((a>0)===(b>0))continue;
   const at=origin+cell*(i-1+a/(a-b));
   if(b>0)ranges.push([at]);else ranges.at(-1).push(at);
 }
 return ranges;
}

function createReferenceSilhouette([width,height,depth],frontView,rightView,round,resolution=48){
 const front=silhouetteSource(frontView),right=silhouetteSource(rightView);
 const cell=Math.max(width,height,depth)/resolution;
 if(Math.min(width,height,depth)<2*cell)throw new Error('یکی از ابعاد برای دقت این پیش‌نمایش بیش از حد باریک است.');
 const ox=-width/2-1.37*cell,oy=-1.37*cell,oz=-depth/2-1.37*cell;
 const nx=Math.ceil(width/cell)+4,ny=Math.ceil(height/cell)+4,nz=Math.ceil(depth/cell)+4,layer=nx*ny;
 const grid={nx,ny,nz,layer,offsets:[0,1,nx,nx+1,layer,layer+1,layer+nx,layer+nx+1],
   coordinate:i=>[ox+(i%nx)*cell,oy+(Math.floor(i/nx)%ny)*cell,oz+Math.floor(i/layer)*cell]};
 const values=new Float32Array(layer*nz),rows=[];
 for(let y=0;y<ny;y++){
   const v=(oy+y*cell)/height;
   const a=Array.from({length:nx},(_,x)=>front.field(.5+(ox+x*cell)/width,v,width,height,cell));
   const b=Array.from({length:nz},(_,z)=>right.field(.5-(oz+z*cell)/depth,v,depth,height,cell));
   const xr=silhouetteRanges(a,ox,cell),zr=silhouetteRanges(b,oz,cell);
   if(round&&(xr.length>1||zr.length>1))throw new Error('مقطع بیضی به یک بازهٔ پیوسته در هر ارتفاع نیاز دارد. قالب «اشتراک دو نما» را انتخاب کنید.');
   const row={x:xr.at(-1)?.[1],z:zr.at(-1)?.[1]};
   if(round&&xr.length&&zr.length){
     const [x0,x1]=xr[0],[z0,z1]=zr[0];
     Object.assign(row,{cx:(x0+x1)/2,cz:(z0+z1)/2,rx:(x1-x0)/2,rz:(z1-z0)/2});
   }
   rows.push(row);
   for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
     let value=Math.min(a[x],b[z]);
     if(round&&row.rx&&row.rz){
       const distance=Math.hypot((ox+x*cell-row.cx)/row.rx,(oz+z*cell-row.cz)/row.rz);
       value=Math.min(value,(1-distance)*Math.min(row.rx,row.rz));
     }
     values[x+y*nx+z*layer]=Math.abs(value)<cell*1e-6?-cell*1e-6:value;
   }
 }
 const {vertProperties,triVerts}=triangulateExteriorGrid(grid,values);
 if(!triVerts.length)throw new Error('از این دو دورخط حجم قابل استفاده ساخته نشد.');
 const geometry=new T.BufferGeometry();
 const sourcePositions=new T.BufferAttribute(vertProperties,3);
 geometry.setAttribute('position',sourcePositions);geometry.setIndex(new T.BufferAttribute(triVerts,1));
 geometry.computeVertexNormals();
 const sourceNormals=geometry.getAttribute('normal');
 const groups=[[],[],[],[],[]];
 const a=new V(),b=new V(),c=new V(),normal=new V(),center=new V();
 for(let i=0;i<triVerts.length;i+=3){
   const ids=triVerts.subarray(i,i+3);
   a.fromBufferAttribute(sourcePositions,ids[0]);b.fromBufferAttribute(sourcePositions,ids[1]);
   c.fromBufferAttribute(sourcePositions,ids[2]);
   center.copy(a).add(b).add(c).multiplyScalar(1/3);
   normal.copy(b).sub(a).cross(c.sub(a)).normalize();
   const row=rows[T.MathUtils.clamp(Math.round((center.y-oy)/cell),0,ny-1)];
   let frontDepth=row.z,rightDepth=row.x;
   if(round&&row.rx&&row.rz){
     frontDepth=row.cz+row.rz*Math.sqrt(Math.max(0,1-((center.x-row.cx)/row.rx)**2));
     rightDepth=row.cx+row.rx*Math.sqrt(Math.max(0,1-((center.z-row.cz)/row.rz)**2));
   }
   const hasFront=normal.z>.25&&Math.abs(center.z-frontDepth)<2*cell;
   const hasRight=normal.x>.25&&Math.abs(center.x-rightDepth)<2*cell;
   const absX=Math.abs(normal.x),absY=Math.abs(normal.y),absZ=Math.abs(normal.z);
   const projectionAxis=absX>=absY&&absX>=absZ?2:absY>=absZ?3:4;
   const slot=hasFront&&(!hasRight||normal.z>=normal.x)?0:hasRight?1:projectionAxis;
   groups[slot].push(...ids);
 }
 const positions=[],normals=[],uv=[],indices=[],materials=[],remap=new Map();
 function photo(source){
   const map=new T.CanvasTexture(source.canvas);map.colorSpace=T.SRGBColorSpace;
   return new T.MeshStandardMaterial({map,roughness:.85});
 }
 let neutralGroup;
 for(const [slot,faces] of groups.entries()){
   if(!faces.length)continue;
   if(slot>=2&&neutralGroup)neutralGroup.count+=faces.length;
   else{
     geometry.addGroup(indices.length,faces.length,materials.length);
     materials.push(slot===0?photo(front):slot===1?photo(right):new T.MeshStandardMaterial({color:0x9b9b9b,roughness:.85}));
     if(slot>=2)neutralGroup=geometry.groups.at(-1);
   }
   for(const id of faces){
     const key=id*groups.length+slot;
     if(!remap.has(key)){
       remap.set(key,positions.length/3);
       a.fromBufferAttribute(sourcePositions,id);normal.fromBufferAttribute(sourceNormals,id);
       positions.push(a.x,a.y,a.z);normals.push(normal.x,normal.y,normal.z);
       const x=.5+a.x/width,y=a.y/height,z=.5-a.z/depth;
       const coordinates=slot===0?front.pixel(x,y):slot===1?right.pixel(z,y):
         slot===2?[z,1-y]:slot===3?[x,z]:[x,1-y];
       uv.push(T.MathUtils.clamp(coordinates[0],0,1),T.MathUtils.clamp(1-coordinates[1],0,1));
     }
     indices.push(remap.get(key));
   }
 }
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
 geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 geometry.setIndex(indices);
 const mesh=new T.Mesh(geometry,materials),root=new T.Group();
 mesh.name='ReferenceSilhouette';root.add(mesh);
 const model=createImportedModel('ReferenceSilhouette.glb',root,[],null,false);
 return {model,comparison:[{project:p=>front.pixel(.5+p.x/width,p.y/height),points:model.analysis.points,triangles:model.analysis.triangles},
   {project:p=>right.pixel(.5-p.z/depth,p.y/height),points:model.analysis.points,triangles:model.analysis.triangles}]};
}

function ReferenceSilhouetteForm({busy,preview,delivery,onPreview,onCancel,onAccept,onPreparing}){
 const [front,setFront]=React.useState({points:[]}),[right,setRight]=React.useState({points:[]});
 const [error,setError]=React.useState(''),[overlay,setOverlay]=React.useState(true);
 const disabled=busy||Boolean(preview);
 function submit(event){
   event.preventDefault();
   if(disabled)return;
   const values=new FormData(event.currentTarget);
   const sizes=['width','height','depth'].map(name=>Number(values.get(name)));
   if(!sizes.every(size=>Number.isFinite(size)&&size>=.001&&size<=100)){
     setError('هر اندازه را بین ۰٫۰۰۱ و ۱۰۰ متر وارد کنید.');return;
   }
   setError('');
   const round=values.get('shape')==='round';
   try{
     const build=level=>createReferenceSilhouette(sizes,front,right,round,level);
     onPreview({...build(48),build});
   }
   catch(error){setError(error.message||'پیش‌نمایش ساخته نشد.')}
 }
 return h('details',{className:'reference-box'},
   h('summary',null,'ساخت حجم از دورخط دو نما'),
   h('form',{onSubmit:submit},
     h('small',null,'نماهای مستقیم روبه‌رو و راست را بدهید. دور جسم به ترتیب کلیک کنید؛ آخرین نقطه به اول وصل می‌شود. برای تصویر شفاف نیازی به کلیک نیست. کف و بالای دورخط‌ها هم‌تراز می‌شوند.'),
     h(ReferenceImage,{label:'نمای روبه‌رو',value:front,setValue:setFront,disabled,
       contour:true,projection:overlay?preview?.[0]:null}),
     h(ReferenceImage,{label:'نمای راست',value:right,setValue:setRight,disabled,
       contour:true,projection:overlay?preview?.[1]:null}),
     h(ReferenceDimensions,{disabled}),
     h('label',null,'شکل مقطع',h('select',{name:'shape',disabled},
       h('option',{value:'intersection'},'اشتراک دو نما'),h('option',{value:'round'},'مقطع گرد یا بیضی'))),
     error&&h('p',{role:'alert'},error),
     preview?h(React.Fragment,null,
       h('label',null,h('input',{type:'checkbox',checked:overlay,onChange:e=>setOverlay(e.target.checked)}),'نمایش حجم روی هر عکس'),
       h('small',{role:'status'},'پیش‌نمایش آماده است. بستهٔ Godot بعد از تأیید هم در همین بخش در دسترس است.')):
       h('button',{type:'submit',disabled:disabled||!front.image||!right.image},'پیش‌نمایش حجم دورخط')),
   delivery&&h(ReferenceGameDelivery,{key:delivery.model.root.uuid,model:delivery.model,build:delivery.build,
     disabled:!preview&&busy,onPreparing,onAccept:preview?onAccept:null,onCancel:preview?onCancel:null}));
}
