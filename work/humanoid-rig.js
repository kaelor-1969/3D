const humanoidGuides=[
 ['hips','لگن',.5,.48,.5],['chest','سینه',.5,.72,.5],['head','سر',.5,.9,.5],
 ['shoulder','شانه',.64,.73,.5],['elbow','آرنج',.81,.72,.5],['wrist','مچ دست',.96,.72,.5],
 ['thigh','مفصل ران',.6,.46,.5],['knee','زانو',.62,.25,.5],['ankle','مچ پا',.63,.06,.5]
];
const noRigOutlinePoints=[];

function canGuideHumanoid(model){
 const {analysis}=model;
 const size=model.box.getSize(new V());
 return !model.hinge&&!model.animations.length&&analysis.meshes.length===1&&
   !analysis.meshes[0].deformed&&size.x>1e-6&&size.y>1e-6&&size.z>1e-6&&
   analysis.meshes[0].mesh.matrixWorld.determinant()>0;
}

function defaultHumanoidLandmarks(){
 return humanoidGuides.map(([, ,x,y,z])=>({x,y,z}));
}

function createGuidedHumanoid(model,landmarks,falloff=.27){
 if(!canGuideHumanoid(model))throw new Error('اسکلت‌گذاری به یک مش ثابت و بدون قرینگی اعمال‌نشده نیاز دارد.');
 if(!landmarks.every(point=>[point.x,point.y,point.z].every(value=>Number.isFinite(value)&&value>=0&&value<=1)))
   throw new Error('نقاط راهنما باید داخل محدودهٔ مدل باشند.');
 const [pelvis,chest,head,shoulder,elbow,wrist,thigh,knee,ankle]=landmarks;
 if(!(pelvis.y<chest.y&&chest.y<head.y&&ankle.y<knee.y&&knee.y<thigh.y&&
      shoulder.x>.5&&shoulder.x<elbow.x&&elbow.x<wrist.x&&Math.min(thigh.x,knee.x,ankle.x)>.5))
   throw new Error('ترتیب لگن، سینه و سر، شانه تا مچ و ران تا مچ پا را بررسی کنید.');
 const size=model.box.getSize(new V()),minimum=model.box.min;
 const bones=[],segments=[],children=new Map();
 const root=new T.Group();
 function add(name,parent,point,end,side=0){
   const bone=new T.Bone();
   bone.name=name;
   const start=minimum.clone().add(new V(point.x,point.y,point.z).multiply(size));
   const stop=minimum.clone().add(new V(end.x,end.y,end.z).multiply(size));
   const index=bones.length;
   if(start.distanceTo(stop)<size.length()*.004)throw new Error('دو نقطهٔ نزدیک به هم یک استخوان قابل استفاده نساختند.');
   bone.position.copy(start);
   if(parent===-1)root.add(bone);
   else{
     bone.position.sub(segments[parent].start);
     bones[parent].add(bone);
     if(!children.has(parent))children.set(parent,[]);
     children.get(parent).push(index);
   }
   bones.push(bone);
   segments.push({start,stop,parent,side});
   return index;
 }
 const hips=add('Hips',-1,pelvis,chest);
 const spine=add('Spine',hips,chest,head);
 add('Head',spine,head,{...head,y:Math.min(1,head.y+.08)});
 for(const direction of [1,-1]){
   const suffix=direction===1?'L':'R';
   const mirror=point=>({...point,x:.5+direction*(point.x-.5)});
   const arm=add('UpperArm_'+suffix,spine,mirror(shoulder),mirror(elbow),direction);
   const forearm=add('Forearm_'+suffix,arm,mirror(elbow),mirror(wrist),direction);
   add('Hand_'+suffix,forearm,mirror(wrist),mirror({...wrist,x:Math.min(1,wrist.x+.05)}),direction);
   const leg=add('Thigh_'+suffix,hips,mirror(thigh),mirror(knee),direction);
   const shin=add('Shin_'+suffix,leg,mirror(knee),mirror(ankle),direction);
   add('Foot_'+suffix,shin,mirror(ankle),mirror({...ankle,z:Math.min(1,ankle.z+.1)}),direction);
 }
 const source=model.analysis.meshes[0].mesh;
 const geometry=source.geometry.clone().applyMatrix4(source.matrixWorld);
 const positions=geometry.getAttribute('position'),indices=[],weights=[];
 const p=new V(),delta=new V(),projected=new V(),offset=new V();
 const centerX=minimum.x+size.x*.5;
 for(let vertex=0;vertex<positions.count;vertex++){
   p.fromBufferAttribute(positions,vertex);
   let best=Infinity,selected=0,t=0;
   for(const [i,segment] of segments.entries()){
     if(segment.side&&(p.x-centerX)*segment.side<-size.x*.015)continue;
     delta.copy(segment.stop).sub(segment.start);
     const fraction=T.MathUtils.clamp(offset.copy(p).sub(segment.start).dot(delta)/delta.lengthSq(),0,1);
     projected.copy(segment.start).addScaledVector(delta,fraction);
     const distance=p.distanceToSquared(projected);
     if(distance<best){best=distance;selected=i;t=fraction}
   }
   const {parent,side}=segments[selected];
   const next=children.get(selected);
   let adjacent=selected,share=0;
   if(t<falloff&&parent>=0&&segments[parent].side===side){
     adjacent=parent;share=.5*(1-t/falloff);
   }else if(t>1-falloff&&next?.length===1&&segments[next[0]].side===side){
     adjacent=next[0];share=.5*(t-(1-falloff))/falloff;
   }
   indices.push(selected,share>0?adjacent:0,0,0);
   weights.push(1-share,share,0,0);
 }
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));
 geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
 const mesh=new T.SkinnedMesh(geometry,source.material);
 mesh.name='GuidedHumanoid';
 root.add(mesh);root.updateMatrixWorld(true);
 mesh.bind(new T.Skeleton(bones));
 const ease=new T.Quaternion(),end=ease.clone();
 const tracks=['Forearm_L','Shin_R'].map((name,i)=>{
   const pose=new T.Quaternion().setFromAxisAngle(i===0?new V(0,0,1):new V(1,0,0),i===0?1.05:.65);
   return new T.QuaternionKeyframeTrack(name+'.quaternion',[0,.6,1.2],[...ease.toArray(),...pose.toArray(),...end.toArray()]);
 });
 const clip=new T.AnimationClip('Rig_Check',1.2,tracks);
 return {...createImportedModel('GuidedHumanoid.glb',root,[clip],null,false),copyright:model.copyright};
}

function HumanoidRigForm({model,busy,onPosePreview}){
 const [landmarks,setLandmarks]=React.useState(defaultHumanoidLandmarks);
 const [selected,setSelected]=React.useState(0),[working,setWorking]=React.useState(false);
 const [falloff,setFalloff]=React.useState(27);
 const [expanded,setExpanded]=React.useState(false);
 const [message,setMessage]=React.useState(null);
 const [previewOpen,setPreviewOpen]=React.useState(false),[bend,setBend]=React.useState(100);
 const [draft,setDraft]=React.useState(null);
 const eligible=canGuideHumanoid(model),disabled=busy||working;
 const compare=React.useMemo(()=>{
   if(!eligible||!expanded)return [];
   const size=model.box.getSize(new V()),min=model.box.min,{points,triangles}=model.analysis;
   return ['x','z'].map(axis=>({points,triangles,project:p=>[
     .05+.9*(p[axis]-min[axis])/size[axis],.95-.9*(p.y-min.y)/size.y
   ]}));
 },[model,eligible,expanded]);
 React.useEffect(()=>{
   if(!previewOpen)return;
   let posed;
   try{
     posed=createGuidedHumanoid(model,landmarks,falloff/100);
     const mixer=new T.AnimationMixer(posed.root);
     mixer.clipAction(posed.animations[0]).play();
     setDraft({model:posed,mixer});
     setMessage(null);
   }catch(error){
     setDraft(null);onPosePreview(null);
     setMessage({ok:false,text:error.message??'پیش‌نمایش خم‌شدن ساخته نشد.'});
   }
   return ()=>{
     if(posed)posed.analysis.meshes[0].mesh.geometry.dispose();
   };
 },[previewOpen,model,landmarks,falloff,onPosePreview]);
 React.useEffect(()=>{
   if(!draft||!previewOpen)return;
   const {model:posed,mixer}=draft;
   mixer.setTime(.6*bend/100);
   posed.root.updateMatrixWorld(true);
   posed.analysis.meshes[0].mesh.skeleton.update();
   onPosePreview({model:posed});
 },[draft,previewOpen,bend,onPosePreview]);
 function closePreview(){
   setPreviewOpen(false);setDraft(null);onPosePreview(null);
 }
 function choose(view,event){
   if(disabled)return;
   const rect=event.currentTarget.getBoundingClientRect();
   const clamp=value=>T.MathUtils.clamp(value,0,1);
   const x=clamp(((event.clientX-rect.left)/rect.width-.05)/.9);
   const y=clamp((.95-(event.clientY-rect.top)/rect.height)/.9);
   setLandmarks(landmarks.map((point,i)=>i===selected?
     {...point,[view]:view==='x'&&i<3?.5:x,y}:point));
   setMessage(null);
 }
 async function download(){
   setWorking(true);setMessage(null);
   let derived;
   try{
     derived=createGuidedHumanoid(model,landmarks,falloff/100);
     const {validation}=await downloadGLB(derived);
     setMessage({ok:true,text:'مدل با ۱۵ استخوان و کلیپ Rig_Check صادر شد. اعتبارسنجی GLB: '+format(validation.errors)+' خطا.'});
   }catch(error){setMessage({ok:false,text:error.cubeMessage??error.message??'خروجی اسکلت‌دار ساخته نشد.'})}
   finally{
     derived?.analysis.meshes[0].mesh.geometry.dispose();
     setWorking(false);
   }
 }
 return h('details',{className:'reference-box humanoid-rig',onToggle:event=>{
   const open=event.currentTarget.open;
   setExpanded(open);
   if(!open&&previewOpen)closePreview();
 }},
   h('summary',null,'اسکلت اولیهٔ انسان‌نما'),
   eligible?h(React.Fragment,null,
     h('small',null,'برای یک مش متقارن در حالت T. جلوی بدن رو به +Z و ارتفاع در راستای +Y باشد. نقاط یک سمت را مشخص کنید تا سمت دیگر قرینه شود.'),
     h('label',null,'نقطهٔ راهنما',h('select',{value:selected,disabled,onChange:e=>setSelected(Number(e.target.value))},
       humanoidGuides.map(([key,label],i)=>h('option',{key,value:i},label)))),
     compare.map((projection,i)=>{
       const axis=i===0?'x':'z',label=i===0?'نقاط نمای روبه‌رو':'نقاط نمای راست';
       return h('div',{key:axis},
         h('small',null,i===0?'نمای روبه‌رو':'نمای راست · جلوی بدن سمت راست تصویر است'),
         h('div',{className:'rig-plane',role:'group','aria-label':label,onClick:event=>choose(axis,event)},
           h(ReferenceOutline,{points:noRigOutlinePoints,projection}),
           landmarks.map(({y,[axis]:x},j)=>h('span',{key:j,'data-guide':j,'data-current':j===selected,
             style:{left:(5+90*x)+'%',top:(95-90*y)+'%'},title:humanoidGuides[j][1]},format(j+1)))));
     }),
     h('label',null,'پهنای گذار وزن مفصل · '+format(falloff)+'٪',
       h('input',{type:'range',min:10,max:40,value:falloff,disabled,onChange:event=>{
         setFalloff(event.target.valueAsNumber);setMessage(null);
       }})),
     previewOpen?h(React.Fragment,null,
       h('label',null,'میزان خم‌شدن · '+format(bend)+'٪',
         h('input',{type:'range',min:0,max:100,step:1,value:bend,disabled:disabled||!draft,
           onChange:event=>setBend(event.target.valueAsNumber)})),
       h('button',{type:'button',onClick:closePreview},'بستن پیش‌نمایش خم‌شدن')):
       h('button',{type:'button',disabled,onClick:()=>{setBend(100);setPreviewOpen(true)}},'پیش‌نمایش خم آرنج و زانو'),
     h('div',{className:'repair-actions'},
       h('button',{type:'button',disabled,onClick:()=>{setLandmarks(defaultHumanoidLandmarks());setMessage(null)}},'بازنشانی نقاط'),
       h('button',{type:'button',className:'primary',disabled,onClick:download},working?'در حال ساخت…':'دانلود GLB اسکلت‌دار')),
     message&&h('small',{role:message.ok?'status':'alert'},message.text)):
     h('small',null,'یک انسان‌نما با یک مش ثابت وارد کنید. این ابزار روی مدل دارای لولا، انیمیشن یا اسکلت فعال نمی‌شود.'));
}
