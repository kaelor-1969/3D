const T=THREE,V=T.Vector3;
const glyphs=['M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15','M9 9H15V15H9Z M3 12H9 M15 12H21 M12 3V9 M12 15V21','M5 19L19 5 M2 17H7V22H2Z M17 2H22V7H17Z','M3 6L16 3 21 17 8 21Z M5 10L15 5 M6 14L17 8 M8 18L19 12'];
const initial=()=>Array.from({length:8},(_,i)=>new V(...axes.map((_,j)=>(i>>j&1)-.5)));
const bounds=vs=>new T.Box3().setFromPoints(vs),size=vs=>bounds(vs).getSize(new V()).toArray();
const openCubeFaces=[[0,2,3,1],[4,5,7,6],[0,4,6,2],[1,3,7,5],[0,1,5,4]];
function meshEdges(faces){
 const edges=new Map();
 for(const face of faces){
   for(let i=0;i<face.length;i++){
     const a=face[i],b=face[(i+1)%face.length];
     const key=a<b?a+','+b:b+','+a;
     const edge=edges.get(key);
     if(edge)edge.count++;
     else edges.set(key,{a,b,count:1});
   }
 }
 return Array.from(edges.values());
}
function missingQuad(boundary){
 if(boundary.length!==4)return null;
 // Reverse the boundary direction so the new face shares opposing edge directions.
 const next=new Map(boundary.map(({a,b})=>[b,a]));
 const start=boundary[0].b, loop=[start];
 while(loop.length<4){
   const vertex=next.get(loop.at(-1));
   if(vertex===undefined||loop.includes(vertex))return null;
   loop.push(vertex);
 }
 return next.get(loop.at(-1))===start?loop:null;
}
function resized(vs,values){
 const box=bounds(vs),center=box.getCenter(new V()),ratio=new V(...values).divide(box.getSize(new V()));
 return vs.map(p=>p.clone().sub(center).multiply(ratio).add(center));
}
function useViewportFrame(){
 const ref=useRef(null),[[halfWidth,halfHeight],setFrame]=useState([450,355]);
 React.useLayoutEffect(()=>{
   function resize(){
     const {clientWidth:w,clientHeight:h}=ref.current;
     if(!w||!h)return;
     const scale=Math.min(w/900,h/710);
     const next=[w/(2*scale),h/(2*scale)];
     setFrame(previous=>previous.every((value,i)=>value===next[i])?previous:next);
   }
   const observer=new ResizeObserver(resize);
   observer.observe(ref.current);resize();
   return ()=>observer.disconnect();
 },[]);
 return {ref,halfWidth,halfHeight,viewBox:[-halfWidth,-halfHeight,2*halfWidth,2*halfHeight].join(' ')};
}

function addPreviewLights(scene){
 const key=new T.DirectionalLight(0xfffaf4,1.45);
 key.name='CubePreviewKey';
 scene.add(key,new T.HemisphereLight(0xf2f6ff,0xb6b6bd,.8));
}

let previewEnvironment;
function neutralPreviewEnvironment(){
 if(previewEnvironment)return previewEnvironment;
 const width=64,height=32,data=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const tone=Math.round(130+65*Math.sin(Math.PI*(y+.5)/height)+23*Math.cos(2*Math.PI*x/width));
   const offset=4*(y*width+x);
   data.set([tone,tone,tone,255],offset);
 }
 previewEnvironment=new T.DataTexture(data,width,height);
 previewEnvironment.colorSpace=T.SRGBColorSpace;
 previewEnvironment.mapping=T.EquirectangularReflectionMapping;
 previewEnvironment.needsUpdate=true;
 return previewEnvironment;
}

function Surface({model,camera,fallback,repairPreview}){
 const canvas=useRef(),renderer=useRef(),draw=useRef(null);
 draw.current=gl=>{
   model.scene.environment??=neutralPreviewEnvironment();
   const key=model.scene.children.find(light=>light.isDirectionalLight&&light.name==='CubePreviewKey');
   if(key)key.position.set(-.55,.8,1).applyQuaternion(camera.quaternion);
   const render=()=>gl.render(model.scene,camera);
   if(repairPreview)drawGLBRepair(repairPreview,render);
   else render();
 };
 React.useLayoutEffect(()=>{
   const el=canvas.current,context=el.getContext('webgl2',{alpha:true,antialias:true});
   if(!context){fallback(true);return}
   const gl=renderer.current=new T.WebGLRenderer({canvas:el,context,alpha:true,antialias:true});
   gl.setPixelRatio(Math.min(devicePixelRatio,2));
   const resize=()=>{
     const w=el.clientWidth,h=el.clientHeight;
     if(!w||!h)return;
     gl.setSize(w,h,false);
     draw.current(gl);
   };
   const observer=new ResizeObserver(resize);observer.observe(el);resize();
   return ()=>{observer.disconnect();gl.dispose();renderer.current=null}
 },[]);
 React.useLayoutEffect(()=>{if(renderer.current)draw.current(renderer.current)});
 return h('canvas',{ref:canvas});
}
function View({verts,faces,edges,update,mode,axis,dims,grid,measure,cam,setCam,setDims,locked,unit}){
 const drag=useRef(null),[angle,tilt,zoom,frame]=cam;
 const {ref,halfWidth,halfHeight,viewBox}=useViewportFrame();
 const [active,setActive]=useState(null),[selected,select]=useState([]),[hover,over]=useState([]),[fallback,setFallback]=useState(false);
 const [w,hgt]=[900,710],box=bounds(verts);
 const model=React.useMemo(()=>{
   const scene=new T.Scene(),geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(24),3));
   const material=new T.MeshStandardMaterial({color:0xb8bdc7,flatShading:true,side:T.DoubleSide,roughness:.86});
   const mesh=new T.Mesh(geometry,material);
   scene.add(mesh);addPreviewLights(scene);
   return {scene,mesh,geometry,material,camera:new T.OrthographicCamera()};
 },[]);
 React.useEffect(()=>()=>{model.geometry.dispose();model.material.dispose()},[]);
 const {geometry,mesh,camera}=model;
 React.useMemo(()=>geometry.setIndex(faces.flatMap(([a,b,c,d])=>[a,b,c,a,c,d])),[geometry,faces]);
 geometry.attributes.position.copyVector3sArray ? geometry.attributes.position.copyVector3sArray(verts) : verts.forEach((p,i)=>geometry.attributes.position.setXYZ(i,p.x,p.y,p.z));
 geometry.attributes.position.needsUpdate=true;geometry.computeBoundingSphere();geometry.computeVertexNormals();
 const c=Math.cos(angle),s=Math.sin(angle),u=Math.sin(tilt),v=Math.cos(tilt);
 const longest=Math.max(...dims);
 const scale=active?.scale??(frame?frame.scale*zoom:286*zoom*Math.max(.55,Math.min(1.07,longest**.3))/longest);
 const center=active?.center??frame?.center??box.getCenter(new V());
 Object.assign(camera,{left:-halfWidth/scale,right:halfWidth/scale,top:halfHeight/scale,bottom:-halfHeight/scale,near:.001,far:3000});
 const view=new V(s*v,u,c*v),right=new V(c,0,-s),up=new V(-s*u,v,-c*u);
 camera.position.copy(center).addScaledVector(view,300);camera.lookAt(center);camera.updateProjectionMatrix();camera.updateMatrixWorld();
 const project=p=>{const a=p.clone().project(camera);return [a.x*halfWidth,-a.y*halfHeight]};
 const pts=verts.map(project),ray=new T.Raycaster();
 function hit([x,y]){
   ray.setFromCamera({x:x/halfWidth,y:-y/halfHeight},camera);
   return ray.intersectObject(mesh,false)[0];
 }
 function visible(p){
   const r=hit(project(p));
   return !r||r.distance>=p.distanceTo(ray.ray.origin)-longest*.0001;
 }
 const xy=e=>{const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM().inverse());return [p.x,p.y]};
 function pick(e){
   if(mode===3){const r=hit(xy(e));return r?faces[Math.floor(r.faceIndex/2)]:[]}
   const ids=e.target.closest('[data-ids]')?.dataset.ids;
   return ids?ids.split(',').map(Number):[];
 }
 function start(e){
   if(drag.current||e.button!==0)return;
   const ids=pick(e);select(ids);over([]);
   const d={pointer:e.pointerId,start:verts,ids,center,scale,mouse:xy(e),angle,tilt};
   if(ids.length){
     if(mode===3&&axis<0){
       const [a,b,c,f]=ids.map(i=>verts[i]);
       d.dir=c.clone().sub(a).cross(f.clone().sub(b)).normalize();
     }else if(axis>=0)d.dir=new V().setComponent(axis,1);
     setActive(d);
   }
   drag.current=d;e.currentTarget.setPointerCapture(e.pointerId);
 }
 function stop(e){
   if(drag.current?.pointer===e.pointerId){
     const d=drag.current;
     if(d.ids.length)setCam([angle,tilt,zoom,mode===0?null:{center:d.center,scale:d.scale/zoom}]);
     drag.current=null;setActive(null)
   }
 }
 function move(e){
   const d=drag.current;
   if(!d){const ids=pick(e);if(String(ids)!==String(hover))over(ids);return}
   if(d.pointer!==e.pointerId)return;
   const [mx,my]=xy(e),dx=mx-d.mouse[0],dy=my-d.mouse[1];
   if(!d.ids.length){setCam([d.angle+dx*.007,Math.min(1.48,Math.max(-1.48,d.tilt+dy*.006)),zoom,frame]);return}
   const delta=right.clone().multiplyScalar(dx).addScaledVector(up,-dy).divideScalar(d.scale);
   if(d.dir){
     const x=d.dir.dot(right),y=-d.dir.dot(up),r=x*x+y*y;
     delta.copy(d.dir).multiplyScalar((r<.04?-dy:(dx*x+dy*y)/r)/d.scale);
   }
   let next;
   if(mode===0){
     const handle=d.start[d.ids[0]].clone().sub(d.center),old=size(d.start);
     const a=handle.dot(right),b=-handle.dot(up);
     const k=Math.max(.001/Math.min(...old),Math.min(100/Math.max(...old),1+(a*a+b*b>1e-10?(dx*a+dy*b)/(d.scale*(a*a+b*b)):-dy/160)));
     next=resized(d.start,old.map((n,i)=>locked?n*k:Math.max(.001,Math.min(100,n+2*Math.sign(handle.getComponent(i))*delta.getComponent(i)))));
   }else next=d.start.map((p,i)=>d.ids.includes(i)?p.clone().add(delta):p);
   if(size(next).every(n=>n>=.000999999&&n<=100.000001))update(next,d.start);
 }
 const line=([x1,y1],[x2,y2],stroke,strokeWidth=1,props={})=>h('line',{x1,y1,x2,y2,stroke,strokeWidth,...props});
 const gridLines=[],step=2**Math.round(Math.log2(52/scale));
 if(grid)for(let i=-32;i<=32;i++){
   const t=i*step,m=60*step,col=i%5?'#ffffff13':'#ffffff24';
   const floor=(x,z)=>project(new V(x+center.x,box.min.y,z+center.z));
   gridLines.push(line(floor(-m,t),floor(m,t),col),line(floor(t,-m),floor(t,m),col));
 }
 const highlight=hover.length?hover:selected;
 const targets=edges.filter(({a,b,count})=>count===1||visible(verts[a].clone().lerp(verts[b],.5)));
 const triangles=faces.flatMap(([a,b,c,d])=>[[a,b,c],[a,c,d]]).map(ids=>{
   const [a,b,c]=ids.map(i=>verts[i]),n=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
   const g=Math.round(119+90*n.y+38*n.z);
   return {ids,z:a.clone().add(b).add(c).dot(view),fill:'rgb('+g+','+(g+4)+','+(g+12)+')'};
 }).sort((a,b)=>a.z-b.z);
 function ruler(j){
   const end=box.max.clone(),start=box.min.clone();
   let best=-Infinity,p,q;
   for(let i=0;i<8;i++)if(!(i>>j&1)){
     let a=axes.map((_,k)=>(i>>k&1?end:start).getComponent(k));
     const b=a.slice();b[j]=end.getComponent(j);
     const A=project(new V(...a)),B=project(new V(...b));
     const score=j===1?-A[0]:A[1]+B[1];
     if(score>best){p=A;q=B;best=score}
   }
   const dx=q[0]-p[0],dy=q[1]-p[1],len=Math.hypot(dx,dy);if(len<74)return null;
   let x=-dy/len,y=dx/len;if(x*(p[0]+q[0])+y*(p[1]+q[1])<0){x=-x;y=-y}
   const offset=(a,k)=>[a[0]+x*k,a[1]+y*k],ink='#d5d9df';
   return h('g',{pointerEvents:'none',key:j},line(offset(p,24),offset(q,24),ink),...([p,q].map(a=>line(offset(a,18),offset(a,30),ink))),
    h('text',{x:(p[0]+q[0])/2+x*47,y:(p[1]+q[1])/2+y*47+5,fill:ink,fontSize:17,textAnchor:'middle'},format(dims[j]*units[unit])+' '+symbol[unit]));
 }
 const svg=(props,...children)=>h('svg',{className:'scene',viewBox,...props},...children);
 return h('div',{className:'view',ref},
   svg({style:{pointerEvents:'none'}},...gridLines),
   h(Surface,{model,camera,fallback:setFallback}),
   svg({tabIndex:0,'aria-label':'نمای سه‌بعدی مکعب',style:{cursor:hover.length||active?'move':'grab'},
    onPointerDown:start,onPointerMove:move,onPointerLeave:()=>over([]),onPointerUp:stop,onPointerCancel:stop,onLostPointerCapture:stop,
    onWheel:e=>!drag.current&&setCam([angle,tilt,Math.min(2.5,Math.max(.4,zoom*Math.exp(-e.deltaY*.001))),frame]),
    onKeyDown:e=>{if(e.key.startsWith('Arrow')&&!drag.current){e.preventDefault();setCam([angle+((e.key==='ArrowRight')-(e.key==='ArrowLeft'))*.12,Math.max(-1.48,Math.min(1.48,tilt+((e.key==='ArrowDown')-(e.key==='ArrowUp'))*.08)),zoom,frame])}}},
    ...(fallback?triangles.map(({ids,fill})=>h('polygon',{points:ids.map(i=>pts[i]).join(' '),fill,stroke:fill})):[]),
    mode===3&&highlight.length===4&&h('polygon',{points:highlight.map(i=>pts[i]).join(' '),fill:'#ffae145c'}),
    ...targets.map(({a,b,count})=>{
      const hot=highlight.includes(a)&&highlight.includes(b);
      if(count===1)return line(pts[a],pts[b],'#ff5364',4.5,{'data-boundary':true,pointerEvents:'none'});
      return line(pts[a],pts[b],hot?'#fff1ac':'#ffb21c',hot?5:2.3);
    }),
    ...(mode===2?targets.map(({a,b})=>line(pts[a],pts[b],'transparent',24,{'data-ids':[a,b].join(',')})):[]),
    ...(mode<2?pts.map(([cx,cy],i)=>visible(verts[i])&&h('g',{'data-ids':i,'data-corner':i},
      h('circle',{cx,cy,r:23,fill:'transparent'}),h('circle',{cx,cy,r:highlight.includes(i)?10:7,className:'handle'+(highlight.includes(i)?' active':'')}))):[]),
    ...(measure?[0,1,2].map(ruler):[])),
    h('svg',{width:100,height:100,style:{position:'absolute',left:6,top:6,pointerEvents:'none'}},
    ...axes.map((a,i)=>{const p=k=>[50+k*right.getComponent(i),50-k*up.getComponent(i)];return h('g',{key:a},line([50,50],p(31),colors[i],2.5),h('text',{x:p(42)[0],y:p(42)[1]+4,fill:colors[i],textAnchor:'middle',fontSize:13},a))})),
    h('div',{className:'hint'},['برای تغییر اندازه گوشه را بکشید','نقطه را بکشید','لبه را بکشید','سطح را بکشید'][mode]+' · برای چرخش فضای خالی را بکشید'));
}
