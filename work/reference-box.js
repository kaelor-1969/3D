function referenceFaceTexture(image,points){
 const [a,b,c,d]=points;
 const cross=(p,q,r)=>(q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x);
 if(points.some((p,i)=>cross(p,points[(i+1)%4],points[(i+2)%4])<=0.0001)){
   throw new Error('گوشه‌های هر نما را از بالا چپ، به ترتیب ساعت‌گرد و روی یک وجه مستطیلی بزنید.');
 }
 const dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x;
 const dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y;
 const determinant=dx1*dy2-dx2*dy1;
 const g=(dx3*dy2-dx2*dy3)/determinant,j=(dx1*dy3-dx3*dy1)/determinant;
 const source=document.createElement('canvas');
 const scale=Math.min(1,2048/Math.max(image.naturalWidth,image.naturalHeight));
 source.width=Math.max(1,Math.round(image.naturalWidth*scale));
 source.height=Math.max(1,Math.round(image.naturalHeight*scale));
 const input=source.getContext('2d',{willReadFrequently:true});
 input.drawImage(image,0,0,source.width,source.height);
 const pixels=input.getImageData(0,0,source.width,source.height).data;
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=512;
 const context=canvas.getContext('2d');
 const output=context.createImageData(canvas.width,canvas.height);
 for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
   const u=(x+.5)/canvas.width,v=(y+.5)/canvas.height;
   const w=1+g*u+j*v;
   const px=(a.x+(b.x*(1+g)-a.x)*u+(d.x*(1+j)-a.x)*v)/w;
   const py=(a.y+(b.y*(1+g)-a.y)*u+(d.y*(1+j)-a.y)*v)/w;
   const sx=T.MathUtils.clamp(Math.floor(px*source.width),0,source.width-1);
   const sy=T.MathUtils.clamp(Math.floor(py*source.height),0,source.height-1);
   const offset=(sy*source.width+sx)*4,index=(y*canvas.width+x)*4;
   // A reference photo supplies color for an opaque face.
   for(let channel=0;channel<3;channel++){
     output.data[index+channel]=T.MathUtils.lerp(175,pixels[offset+channel],pixels[offset+3]/255);
   }
   output.data[index+3]=255;
 }
 context.putImageData(output,0,0);
 const texture=new T.CanvasTexture(canvas);
 texture.colorSpace=T.SRGBColorSpace;
 return texture;
}

function createReferenceBox(dimensions,front,right){
 const [width,height,depth]=dimensions;
 const frontMap=referenceFaceTexture(front.image,front.points);
 let rightMap;
 try{rightMap=referenceFaceTexture(right.image,right.points)}
 catch(error){frontMap.dispose();throw error}
 const plain=new T.MeshStandardMaterial({color:0x9b9b9b,roughness:.85});
 const photo=map=>new T.MeshStandardMaterial({map,roughness:.85});
 const mesh=new T.Mesh(new T.BoxGeometry(width,height,depth),[photo(rightMap),plain,plain,plain,photo(frontMap),plain]);
 mesh.name='ReferenceBox';
 mesh.position.y=height/2;
 const root=new T.Group();
 root.add(mesh);
 return createImportedModel('ReferenceBox.glb',root,[],null,false);
}

function ReferenceOutline({points,projection}){
 const ref=React.useRef(null);
 React.useEffect(()=>{
   const canvas=ref.current,context=canvas.getContext('2d');
   const size=canvas.width;
   context.clearRect(0,0,size,size);
   if(projection){
     const coords=projection.points.map(point=>projection.project(point).map(value=>value*size));
     const mask=context.createImageData(size,size);
     for(const [a,b,c] of projection.triangles){
       const [x,y]=coords[a],[bx,by]=coords[b],[cx,cy]=coords[c];
       const area=(bx-x)*(cy-y)-(by-y)*(cx-x);
       if(Math.abs(area)<.0001)continue;
       const left=Math.max(0,Math.floor(Math.min(x,bx,cx))),right=Math.min(size-1,Math.floor(Math.max(x,bx,cx)));
       const top=Math.max(0,Math.floor(Math.min(y,by,cy))),bottom=Math.min(size-1,Math.floor(Math.max(y,by,cy)));
       for(let py=top;py<=bottom;py++)for(let px=left;px<=right;px++){
         const u=((bx-x)*(py+.5-y)-(by-y)*(px+.5-x))/area;
         const v=((cx-bx)*(py+.5-by)-(cy-by)*(px+.5-bx))/area;
         const w=1-u-v;
         if(Math.min(u,v,w)>=-1e-6){
           const i=(py*size+px)*4;
           mask.data[i+1]=210;mask.data[i+2]=174;mask.data[i+3]=115;
         }
       }
     }
     context.putImageData(mask,0,0);
   }
   if(points.length>1){
     context.beginPath();
     for(const point of points)context.lineTo(point.x*size,point.y*size);
     if(points.length>2)context.closePath();
     context.strokeStyle='#ffe623';context.lineWidth=3;context.stroke();
   }
 },[points,projection]);
 return h('canvas',{ref,width:512,height:512,'aria-hidden':true,
   'data-projected-model':Boolean(projection)});
}

function ReferenceImage({label,value,setValue,disabled,contour=false,projection,onClear}){
 const [source,setSource]=React.useState(null),[failed,setFailed]=React.useState(false);
 const url=source?.file===value.file?source?.url:null;
 React.useEffect(()=>{
   setFailed(false);
   if(!value.file)return;
   const next=URL.createObjectURL(value.file);
   setSource({file:value.file,url:next});
     return ()=>URL.revokeObjectURL(next);
 },[value.file]);
 return h('fieldset',{disabled},
   h('legend',null,label),
   h('label',null,'فایل '+label,h('input',{type:'file',accept:'.png,.jpg,.jpeg,.webp',
     onChange:event=>{
       const file=event.target.files[0];
       event.target.value='';
       if(file)setValue({file,points:[],image:null});
     }})),
   url&&h('div',{className:'reference-image',dir:'ltr'},
     h('img',{src:url,alt:label,draggable:false,
       onLoad:event=>setValue({...value,image:event.currentTarget}),
       onError:()=>setFailed(true),
       onClick:event=>{
         if(disabled||!value.image||value.points.length===(contour?96:4))return;
         const box=event.currentTarget.getBoundingClientRect();
         const x=(event.clientX-box.left)/box.width,y=(event.clientY-box.top)/box.height;
         setValue({...value,points:[...value.points,{x,y}]});
       }}),
     contour&&h(ReferenceOutline,{points:value.points,projection}),
     value.points.map(({x,y},i)=>h('span',{key:i,'aria-hidden':true,
       style:{left:x*100+'%',top:y*100+'%'}},format(i+1)))),
   failed&&h('small',{role:'alert'},'تصویر باز نشد. یک تصویر PNG، JPEG یا WebP انتخاب کنید.'),
   contour&&value.points.length>0&&h('button',{type:'button',
     onClick:()=>setValue({...value,points:value.points.slice(0,-1)})},'حذف نقطهٔ آخر'),
   value.points.length>0&&h('button',{type:'button',onClick:()=>setValue({...value,points:[]})},'پاک‌کردن گوشه‌ها'),
   onClear&&h('button',{type:'button',onClick:onClear},'حذف '+label));
}

function ReferenceDimensions({disabled}){
 return h('div',{className:'reference-dimensions'},
   [['width','عرض'],['height','ارتفاع'],['depth','عمق']].map(([name,label])=>
     h('label',{key:name},label+' (متر)',h('input',{name,type:'number',dir:'ltr',min:.001,max:100,step:'any',required:true,disabled}))));
}

function ReferenceBoxForm({busy,preview,onPreview,onCancel,onAccept}){
 const [front,setFront]=React.useState({points:[]}),[right,setRight]=React.useState({points:[]});
 const [error,setError]=React.useState('');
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
   try{onPreview(createReferenceBox(sizes,front,right))}
   catch(error){setError(error.message||'پیش‌نمایش ساخته نشد.')}
 }
 return h('details',{className:'reference-box'},
   h('summary',null,'ساخت جعبه از دو نما'),
   h('form',{onSubmit:submit},
     h('small',null,'از جلو و راست جعبه عکس بدهید. در هر تصویر چهار گوشهٔ همان وجه را از بالا چپ به ترتیب ساعت‌گرد انتخاب کنید.'),
     h(ReferenceImage,{label:'نمای روبه‌رو',value:front,setValue:setFront,disabled}),
     h(ReferenceImage,{label:'نمای راست',value:right,setValue:setRight,disabled}),
     h(ReferenceDimensions,{disabled}),
     error&&h('p',{role:'alert'},error),
     preview?h(React.Fragment,null,
       h('small',{role:'status'},'پیش‌نمایش آماده است. تصویرها روی روبه‌رو و راست قرار گرفتند. چهار وجه دیگر خنثی‌اند.'),
       h('div',{className:'repair-actions'},
         h('button',{className:'primary',type:'button',onClick:onAccept},'تأیید مدل مرجع'),
         h('button',{type:'button',onClick:onCancel},'لغو مدل مرجع'))):
       h('button',{type:'submit',disabled:disabled||!front.image||!right.image||
         front.points.length!==4||right.points.length!==4},'پیش‌نمایش مدل مرجع')));
}
