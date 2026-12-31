function silhouetteMaskDistance(alpha,width,height,pixelWidth,pixelHeight){
 const stride=width+2,rows=height+2;
 const coverage=new Uint8Array(stride*rows);
 const distance=new Float32Array(coverage.length).fill(Infinity);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)
   coverage[(y+1)*stride+x+1]=alpha[(y*width+x)*4+3];
 // Seed each grid edge crossed by the alpha contour, including the image border.
 function seed(a,b,step){
   if((coverage[a]>=128)===(coverage[b]>=128))return;
   const fraction=(127.5-coverage[a])/(coverage[b]-coverage[a]);
   distance[a]=Math.min(distance[a],fraction*step);
   distance[b]=Math.min(distance[b],(1-fraction)*step);
 }
 for(let y=0;y<rows;y++)for(let x=0;x<stride;x++){
   const i=y*stride+x;
   if(x+1<stride)seed(i,i+1,pixelWidth);
   if(y+1<rows)seed(i,i+stride,pixelHeight);
 }
 // Two chamfer passes approximate distance to the contour in model units.
 const diagonal=Math.hypot(pixelWidth,pixelHeight);
 for(const step of [1,-1]){
   for(let row=0;row<rows;row++)for(let column=0;column<stride;column++){
     const y=step===1?row:rows-1-row,x=step===1?column:stride-1-column,i=y*stride+x;
     if(column>0)distance[i]=Math.min(distance[i],distance[i-step]+pixelWidth);
     if(row===0)continue;
     const above=i-step*stride;
     distance[i]=Math.min(distance[i],distance[above]+pixelHeight);
     if(x>0)distance[i]=Math.min(distance[i],distance[above-1]+diagonal);
     if(x+1<stride)distance[i]=Math.min(distance[i],distance[above+1]+diagonal);
   }
 }
 return (x,y)=>{
   const i=(y+1)*stride+x+1;
   return coverage[i]>=128?distance[i]:-distance[i];
 };
}

function silhouetteSource({image,points},dimensions){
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
 const distance=alpha&&dimensions&&silhouetteMaskDistance(alpha,width,height,
   dimensions[0]/(spanX*width),dimensions[1]/(spanY*height));
 function pixel(u,v){
   return [bounds.minX+u*spanX,bounds.minY+(1-v)*spanY];
 }
 function field(u,v,widthMeters,heightMeters,cell){
   const [x,y]=pixel(u,v);
   if(alpha){
     if(distance&&(u<0||u>1||v<0||v>1))
       return Math.min(u*widthMeters,(1-u)*widthMeters,v*heightMeters,(1-v)*heightMeters);
     const px=x*width-.5,py=y*height-.5,ix=Math.floor(px),iy=Math.floor(py);
     const at=distance||((i,j)=>i<0||j<0||i>=width||j>=height?0:alpha[(j*width+i)*4+3]/255);
     const blend=T.MathUtils.lerp;
     const sample=blend(blend(at(ix,iy),at(ix+1,iy),px-ix),blend(at(ix,iy+1),at(ix+1,iy+1),px-ix),py-iy);
     return Math.min(distance?sample:(sample-.5)*cell,u*widthMeters,(1-u)*widthMeters,v*heightMeters,(1-v)*heightMeters);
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
 return {canvas,field,pixel,fromAlpha:Boolean(alpha)};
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

function silhouetteGridDepth(values,start,stride,count,origin,cell){
 for(let i=count-2;i>=0;i--){
   const a=values[start+i*stride];
   if(a>0){
     const b=values[start+(i+1)*stride];
     return origin+cell*(i+a/(a-b));
   }
 }
 return NaN;
}

function referenceTextureSlot(normal,front,right,top){
 const x=Math.abs(normal.x),y=Math.abs(normal.y),z=Math.abs(normal.z);
 if(top&&(!front||y>=z)&&(!right||y>=x))return 2;
 if(front&&(!right||z>=x))return 0;
 if(right)return 1;
 return x>=y&&x>=z?3:y>=z?4:5;
}

function createReferenceSilhouette([width,height,depth],frontView,rightView,round,resolution=48,topView=null){
 const front=silhouetteSource(frontView,topView&&[width,height]);
 const right=silhouetteSource(rightView,topView&&[depth,height]);
 const top=topView?silhouetteSource(topView,[width,depth]):null;
 const cell=Math.max(width,height,depth)/resolution;
 if(Math.min(width,height,depth)<2*cell)throw new Error('یکی از ابعاد برای دقت این پیش‌نمایش بیش از حد باریک است.');
 const ox=-width/2-1.37*cell,oy=-1.37*cell,oz=-depth/2-1.37*cell;
 const nx=Math.ceil(width/cell)+4,ny=Math.ceil(height/cell)+4,nz=Math.ceil(depth/cell)+4,layer=nx*ny;
 const grid={nx,ny,nz,layer,offsets:[0,1,nx,nx+1,layer,layer+1,layer+nx,layer+nx+1],
   coordinate:i=>[ox+(i%nx)*cell,oy+(Math.floor(i/nx)%ny)*cell,oz+Math.floor(i/layer)*cell]};
 const values=new Float32Array(layer*nz),rows=[];
 const footprint=top&&Float32Array.from({length:nx*nz},(_,i)=>
   top.field(.5+(ox+(i%nx)*cell)/width,.5-(oz+Math.floor(i/nx)*cell)/depth,width,depth,cell));
 for(let y=0;y<ny;y++){
   const v=(oy+y*cell)/height;
   const a=Array.from({length:nx},(_,x)=>front.field(.5+(ox+x*cell)/width,v,width,height,cell));
   const b=Array.from({length:nz},(_,z)=>right.field(.5-(oz+z*cell)/depth,v,depth,height,cell));
   const xr=silhouetteRanges(a,ox,cell),zr=silhouetteRanges(b,oz,cell);
   if(round&&(xr.length>1||zr.length>1))throw new Error('مقطع بیضی به یک بازهٔ پیوسته در هر ارتفاع نیاز دارد. شکل «اشتراک نماها» را انتخاب کنید.');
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
     if(footprint)value=Math.min(value,footprint[x+z*nx]);
     values[x+y*nx+z*layer]=Math.abs(value)<cell*1e-6?-cell*1e-6:value;
   }
 }
 const {vertProperties,triVerts}=triangulateExteriorGrid(grid,values);
 if(!triVerts.length)throw new Error('از این دورخط‌ها حجم قابل استفاده ساخته نشد.');
 const geometry=new T.BufferGeometry();
 const sourcePositions=new T.BufferAttribute(vertProperties,3);
 geometry.setAttribute('position',sourcePositions);geometry.setIndex(new T.BufferAttribute(triVerts,1));
 geometry.computeVertexNormals();
 const groups=[[],[],[],[],[],[]];
 const a=new V(),b=new V(),c=new V(),normal=new V(),center=new V();
 const gridIndex=(coordinate,origin,count)=>T.MathUtils.clamp(Math.round((coordinate-origin)/cell),0,count-1);
 for(let i=0;i<triVerts.length;i+=3){
   const ids=triVerts.subarray(i,i+3);
   a.fromBufferAttribute(sourcePositions,ids[0]);b.fromBufferAttribute(sourcePositions,ids[1]);
   c.fromBufferAttribute(sourcePositions,ids[2]);
   center.copy(a).add(b).add(c).multiplyScalar(1/3);
   normal.copy(b).sub(a).cross(c.sub(a)).normalize();
   const y=gridIndex(center.y,oy,ny);
   const row=rows[y];
   let frontDepth=row.z,rightDepth=row.x;
   let topDepth;
   if(round&&row.rx&&row.rz){
     frontDepth=row.cz+row.rz*Math.sqrt(Math.max(0,1-((center.x-row.cx)/row.rx)**2));
     rightDepth=row.cx+row.rx*Math.sqrt(Math.max(0,1-((center.z-row.cz)/row.rz)**2));
   }
   if(top){
     // Use the first surface along each camera ray after carving the footprint.
     const x=gridIndex(center.x,ox,nx),z=gridIndex(center.z,oz,nz);
     frontDepth=silhouetteGridDepth(values,x+y*nx,layer,nz,oz,cell);
     rightDepth=silhouetteGridDepth(values,y*nx+z*layer,1,nx,ox,cell);
     topDepth=silhouetteGridDepth(values,x+z*layer,nx,ny,oy,cell);
   }
   const hasFront=normal.z>.25&&Math.abs(center.z-frontDepth)<2*cell;
   const hasRight=normal.x>.25&&Math.abs(center.x-rightDepth)<2*cell;
   const hasTop=normal.y>.25&&Math.abs(center.y-topDepth)<2*cell;
   groups[referenceTextureSlot(normal,hasFront,hasRight,hasTop)].push(...ids);
 }
 return finishReferenceSurface([width,height,depth],[front,right,top],geometry,groups);
}

function finishReferenceSurface([width,height,depth],sources,geometry,groups){
 const [front,right,top]=sources;
 const sourcePositions=geometry.getAttribute('position'),sourceNormals=geometry.getAttribute('normal');
 const a=new V(),normal=new V();
 const positions=[],normals=[],uv=[],indices=[],materials=[],remap=new Map();
 function photo(source){
   const map=new T.CanvasTexture(source.canvas);map.colorSpace=T.SRGBColorSpace;
   return new T.MeshStandardMaterial({map,roughness:.85});
 }
 let neutralGroup;
 for(const [slot,faces] of groups.entries()){
   if(!faces.length)continue;
   if(slot>=sources.length&&neutralGroup)neutralGroup.count+=faces.length;
   else{
     geometry.addGroup(indices.length,faces.length,materials.length);
     materials.push(sources[slot]?photo(sources[slot]):new T.MeshStandardMaterial({color:0x9b9b9b,roughness:.85}));
     if(slot>=sources.length)neutralGroup=geometry.groups.at(-1);
   }
   for(const id of faces){
     const key=id*groups.length+slot;
     if(!remap.has(key)){
       remap.set(key,positions.length/3);
       a.fromBufferAttribute(sourcePositions,id);normal.fromBufferAttribute(sourceNormals,id);
       positions.push(a.x,a.y,a.z);normals.push(normal.x,normal.y,normal.z);
       const x=.5+a.x/width,y=a.y/height,z=.5-a.z/depth;
       const coordinates=slot===0?front.pixel(x,y):slot===1?right.pixel(z,y):slot===2?top.pixel(x,z):
         slot===3?[z,1-y]:slot===4?[x,z]:[x,1-y];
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
 const {points,triangles}=model.analysis;
 const comparison=[
   {project:p=>front.pixel(.5+p.x/width,p.y/height),points,triangles},
   {project:p=>right.pixel(.5-p.z/depth,p.y/height),points,triangles},
 ];
 if(top)comparison.push({project:p=>top.pixel(.5+p.x/width,.5-p.z/depth),points,triangles});
 return {model,comparison};
}

function ReferenceSilhouetteForm({busy,preview,delivery,onPreview,onCancel,onAccept,onPreparing}){
 const [front,setFront]=React.useState({points:[]}),[right,setRight]=React.useState({points:[]});
 const [top,setTop]=React.useState({points:[]});
 const [shape,setShape]=React.useState('intersection');
 const [error,setError]=React.useState(''),[overlay,setOverlay]=React.useState(true);
 const disabled=busy||Boolean(preview);
 const activeShape=(top.file?shape==='round':shape==='prism')?'intersection':shape;
 function submit(event){
   event.preventDefault();
   if(disabled||!front.image||!right.image||(top.file&&!top.image))return;
   const values=new FormData(event.currentTarget);
   const sizes=['width','height','depth'].map(name=>Number(values.get(name)));
   if(!sizes.every(size=>Number.isFinite(size)&&size>=.001&&size<=100)){
     setError('هر اندازه را بین ۰٫۰۰۱ و ۱۰۰ متر وارد کنید.');return;
   }
   setError('');
   try{
     const build=activeShape==='prism'?referencePrismBuilder(sizes,[front,right,top]):
       level=>createReferenceSilhouette(sizes,front,right,activeShape==='round',level,top.image?top:null);
     onPreview({...build(48),build});
   }
   catch(error){setError(error.message||'پیش‌نمایش ساخته نشد.')}
 }
 return h('details',{className:'reference-box'},
   h('summary',null,'ساخت حجم از دورخط'),
   h('form',{onSubmit:submit},
     h('small',null,'نماهای مستقیم روبه‌رو و راست را بدهید. دور جسم به ترتیب کلیک کنید؛ آخرین نقطه به اول وصل می‌شود. برای تصویر شفاف نیازی به کلیک نیست. کف و بالای دورخط‌ها هم‌تراز می‌شوند.'),
     h(ReferenceImage,{label:'نمای روبه‌رو',value:front,setValue:setFront,disabled,
       contour:true,projection:overlay?preview?.[0]:null}),
     h(ReferenceImage,{label:'نمای راست',value:right,setValue:setRight,disabled,
       contour:true,projection:overlay?preview?.[1]:null}),
     h('small',null,'نمای بالا اختیاری است. لبهٔ جلوی جسم را پایین تصویر بگذارید. برای سوراخ سرتاسری، داخل سوراخ را هم در PNG شفاف کنید.'),
     h(ReferenceImage,{label:'نمای بالا',value:top,setValue:setTop,disabled,contour:true,
       onClear:top.file?()=>{setTop({points:[]});setError('')}:null,projection:overlay?preview?.[2]:null}),
     h(ReferenceDimensions,{disabled}),
     h('label',null,'شکل مقطع',h('select',{value:activeShape,disabled,
       onChange:event=>setShape(event.target.value)},
       h('option',{value:'intersection'},'اشتراک نماها'),
       h('option',{value:'round',disabled:Boolean(top.file)},'مقطع گرد یا بیضی'),
       h('option',{value:'prism',disabled:!top.file},'منشور پخ‌دار با سوراخ گرد'))),
     activeShape==='prism'&&h('small',null,
       'برای قطعه‌ای با پهلوهای تخت و یک سوراخ گرد در مرکز. هر سه PNG شفاف باشند و پخ‌ها در نماهای روبه‌رو و راست دیده شوند.'),
     error&&h('p',{role:'alert'},error),
     preview?h(React.Fragment,null,
       h('label',null,h('input',{type:'checkbox',checked:overlay,onChange:e=>setOverlay(e.target.checked)}),'نمایش حجم روی هر عکس'),
       h('small',{role:'status'},'پیش‌نمایش آماده است. بستهٔ Godot بعد از تأیید هم در همین بخش در دسترس است.')):
       h('button',{type:'submit',disabled:disabled||!front.image||!right.image||Boolean(top.file&&!top.image)},
         'پیش‌نمایش حجم دورخط')),
   delivery&&h(ReferenceGameDelivery,{key:delivery.model.root.uuid,model:delivery.model,build:delivery.build,
     disabled:!preview&&busy,onPreparing,onAccept:preview?onAccept:null,onCancel:preview?onCancel:null}));
}
