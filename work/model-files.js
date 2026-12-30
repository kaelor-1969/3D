const modelExtension=/\.(glb|obj|fbx)$/i;

function normalizeMeshCommand(input){
 return input.normalize('NFKC').trim().replace(/\u200c/g,' ').replace(/[\u200e\u200f\u061c\u0640\u064b-\u065f]/g,'')
   .replace(/[۰-۹٠-٩]/g,digit=>String(digit.charCodeAt(0)-(digit<='٩'?0x660:0x6f0)))
   .replace(/ك/g,'ک').replace(/[يى]/g,'ی').replace(/\s+/g,' ').replace(/[.؟!?]+$/g,'');
}

const meshPurposes={
 modeling:/مدل ?سازی|ویرایش مش|ویرایش هندسه/,
 render:/رندر(?:ینگ)?|تصویر(?: نهایی| ثابت)?|نورپردازی/,
 animation:/انیمیشن|پویانمایی|متحرک ?سازی|ریگ(?: کردن)?|حرکت کاراکتر/,
 realtime:/بازی(?: ?سازی)?|(?:موتور )?(?:یونیتی|آنریل|گودو|unity|unreal|godot)|(?:اجرای )?بلادرنگ|زمان واقعی/i
};

function parseLocalMeshCommand(input){
 const command=normalizeMeshCommand(input).replace(/^(?:لطفا|میشه|می شه|می تونی|میتونی) /,'');
 const goal=command.match(/^(?:(?:این )?(?:مدل|مش) (?:را|رو) )?برای (.+?)(?: آماده(?: اش)? کن| آماده شود| می ?خواهم| می ?خوام)?$/)?.[1]
   ??command.match(/^(.+?) (?:می ?خواهم|می ?خوام)$/)?.[1]??command;
 const purposes=Object.entries(meshPurposes).filter(([,pattern])=>
   new RegExp('^(?:'+pattern.source+')$',pattern.flags).test(goal));
 if(purposes.length===1)return {action:'usage',usage:purposes[0][0]};
 if(goal!==command&&Object.values(meshPurposes).filter(pattern=>pattern.test(goal)).length>1){
   return {question:'مدل برای کدام کاربرد آماده شود؟ یک کاربرد را مشخص کنید.'};
 }
 const commands=new Map([
   ['وارد کردن مدل','import'],['وارد کردن glb','import'],
   ['بررسی انیمیشن','inspectAnimation'],['بررسی اسکلت و انیمیشن','inspectAnimation'],
   ['خروجی glb','export'],['دریافت glb','export'],
   ['بررسی تداخل','scan'],['بررسی تداخل سطوح','scan'],['تحلیل تداخل','scan'],
   ['واگرد','undo'],['بازانجام','redo'],['یک مرحله برگرد','undo'],['برگرد به مرحله قبل','undo'],
   ['اصلاح قبلی رو برگردون','undo'],['دوباره انجام بده','redo'],
   ['بررسی خودتقاطع','scan'],['تداخل ها رو نشون بده','scan']
 ]);
 const namedAction=commands.get(command.replace(/GLB/gi,'glb'));
 if(namedAction)return {action:namedAction};
 const repair=command.replace(/^پیش نمایش /,'');
 if(/^(?:اصلاح خودکار|ترمیم خودکار|رفع خودکار ایرادها)$/.test(repair))return {action:'repair',method:'automatic'};
 if(repair==='پاک سازی هندسه')return {action:'repair',method:'cleanup'};
 if(/^(?:بازسازی پوسته بیرونی|پوسته بیرونی(?: را| رو)? بازسازی کن)$/.test(repair))return {action:'repair',method:'exterior'};
 if(repair==='ترمیم موضعی')return {action:'repair',method:'local'};
 if(repair==='ادغام پوسته ها')return {action:'repair',method:'union'};
 if(repair==='ضخیم کردن مش باز')return {action:'repair',method:'open-shell'};
 if(/^(?:بستن|ترمیم) سوراخ انتخاب شده$/.test(repair))return {action:'repair',method:'hole'};
 const hole=repair.match(/^(?:بستن|ترمیم) سوراخ ([1-9][0-9]*)$/)?.[1];
 if(hole&&Number.isSafeInteger(Number(hole)))return {action:'repair',method:'hole',index:Number(hole)-1};
 if(/^(?:این )?(?:مدل (?:برای چه کاری مناسبه|به چه کاری می ?خوره)|کاربرد مدل (?:چیه|چیست)|کاربرد مدل رو پیشنهاد بده)$/.test(command))
   return {action:'suggestUsage'};
 if(/^(?:(?:خود ?تقاطع(?: ها)?|تداخل(?: ها| سطوح| مدل| های مش)?) (?:را |رو )?(?:پیدا کن|بررسی کن|چک کن|نشان بده|نشون بده)|(?:مش|مدل) (?:را |رو )?از نظر (?:تداخل|خود ?تقاطع) (?:بررسی|چک) کن)$/.test(command))
   return {action:'scan'};
 if(repair==='حذف مثلث های تکراری'||/^(?:(?:مثلث های|وجه های|سطح های) تکراری|تکراری ها)(?: را| رو)? (?:حذف کن|پاک کن|بردار)$/.test(repair))
   return {action:'repair',method:'duplicates'};
 const protectedReduction=repair.match(/^(.+) بدون تداخل تازه$/);
 if(protectedReduction){
   const step=parseLocalMeshCommand(protectedReduction[1]);
   return step?.action==='simplify'?{...step,preserveContacts:true}:null;
 }
 const budget=repair.match(/^(?:کاهش(?: تعداد)?(?: مثلث(?: ها)?)? به ([0-9٬,]+) مثلث|(?:تعداد )?مثلث ها(?: را| رو)? (?:به|تا) ([0-9٬,]+)(?: مثلث)? (?:برسان|کم کن|کاهش بده))$/);
 if(budget){
   const count=Number((budget[1]??budget[2]).replace(/[٬,]/g,''));
   if(Number.isSafeInteger(count)&&count>0)return {action:'simplify',budget:count};
 }
 if(/^(?:مدل|مش|مثلث ها|تعداد مثلث ها)(?: را| رو)? (?:تا )?نصف کن$/.test(command))
   return {action:'simplify',ratio:.5};
 const percentage=command.match(/^(?:(?:مدل|مش|مثلث ها|تعداد مثلث ها)(?: را| رو)? )?([0-9]{1,2})\s*(?:درصد|[%٪]) (?:سبک(?: تر)? کن|کم کن|کاهش بده)$/)?.[1];
 if(percentage&&Number(percentage)>0)return {action:'simplify',ratio:1-Number(percentage)/100};
 if(repair==='کاهش مثلث'||/^(?:(?:این )?(?:مدل|مش) (?:را |رو )?)?(?:سبک(?: تر)? کن|ساده(?: تر)? کن|بهینه کن)$/.test(repair)||
   /^(?:تعداد )?مثلث ها(?: را| رو)? (?:کم کن|کاهش بده)$/.test(repair))
   return {action:'simplify',question:'چند درصد از مثلث‌ها کم شود یا تعداد نهایی چند باشد؟ مثلاً «۲۰٪» یا «۴۰۹۲» مثلث.'};
 if(/^(?:ترمیم|بستن سوراخ|ترمیم سوراخ)$/.test(repair)||/^(?:(?:مدل|مش|تداخل ها|سوراخ ها|ایرادها) (?:را |رو )?)?(?:درست کن|ترمیم کن|اصلاح کن|ببند|برطرف کن)$/.test(repair))
   return {action:'repair',question:'کدام ناحیه باید اصلاح شود؟ شمارهٔ سوراخ یا روش ترمیم را مشخص کنید.'};
 return null;
}

function planMeshCommand(input){
 const text=normalizeMeshCommand(input).replace(/^(?:(?:لطفا|میشه|می شه|می تونی|میتونی) )?(?:اول|ابتدا|نخست) /,'');
 const whole=parseLocalMeshCommand(text);
 if(whole)return [whole];
 const stages=text.split(/\s*(?:[،؛;]|\s+(?:و )?(?:بعد(?:ش)?|سپس|در آخر)\s+)\s*/)
   .map(clause=>clause.replace(/^(?:و )?(?:بعد(?:ش)?|سپس|در آخر|اول|ابتدا|نخست) /,''));
 const plan=stages.flatMap(stage=>{
   const parsed=parseLocalMeshCommand(stage);
   return parsed?[parsed]:stage.split(/\s+و\s+/).map(parseLocalMeshCommand);
 });
 return plan.length>1&&plan.length<=8&&plan.every(Boolean)?plan:null;
}

function clarifyMeshCommand(input,action){
 const answer=normalizeMeshCommand(input);
 const parsed=parseLocalMeshCommand(answer);
 if(parsed?.action===action&&!parsed.question)return parsed;
 if(action==='simplify'){
   if(/^[0-9]{1,2}\s*(?:درصد|[%٪])$/.test(answer))return parseLocalMeshCommand(answer+' کم کن');
   if(/^(?:[0-9]+|[0-9]{1,3}(?:[٬,][0-9]{3})+)$/.test(answer))
     return parseLocalMeshCommand('کاهش به '+answer+' مثلث');
   if(/^[0-9٬,]+ مثلث$/.test(answer))return parseLocalMeshCommand('کاهش به '+answer);
 }
 if(action==='repair'&&/^سوراخ [1-9][0-9]*$/.test(answer))return parseLocalMeshCommand('ترمیم '+answer);
 return null;
}

function meshCommandLabel(step){
 if(step.action==='repair')return {
   automatic:'پیش‌نمایش اصلاح خودکار',duplicates:'پیش‌نمایش حذف مثلث‌های تکراری',cleanup:'پیش‌نمایش پاک‌سازی هندسه',
   hole:step.index===undefined?'پیش‌نمایش ترمیم سوراخ انتخاب‌شده':'پیش‌نمایش ترمیم سوراخ '+format(step.index+1),
   local:'پیش‌نمایش ترمیم موضعی',union:'پیش‌نمایش ادغام پوسته‌ها',
   exterior:'پیش‌نمایش بازسازی پوستهٔ بیرونی','open-shell':'پیش‌نمایش ضخیم‌کردن مش باز'
 }[step.method];
 return {scan:'بررسی تداخل',simplify:'پیش‌نمایش کاهش مثلث',undo:'واگرد',redo:'بازانجام',
   import:'وارد کردن مدل',inspectAnimation:'بررسی اسکلت و انیمیشن',export:'خروجی GLB',
   usage:'نمایش راهنمای کاربرد',suggestUsage:'پیشنهاد کاربرد مدل'}[step.action];
}

function modelUsageAdvice(model,usage){
 const {analysis}=model;
 const advice=[];
 if(analysis.duplicateCount||analysis.removableDegenerate||analysis.windingFaces.length)
   advice.push('ابتدا پاک‌سازی‌های پیشنهادی را بررسی کنید.');
 if(analysis.quality.counts.review>0)
   advice.push('مرزهای نامطمئن را پیش از بستن بازبینی کنید.');
 if(usage==='render'){
   advice.push(analysis.quality.missingUV>0?'کانال‌های UV ناموجود را برای متریال‌های بافت‌دار بررسی کنید.':
     'ظاهر متریال، بافت و سایهٔ وصله را در پیش‌نمایش بررسی کنید.');
 }
 if(usage==='animation'){
   advice.push(model.animations.length||analysis.meshes.some(owner=>owner.deformed)?
     'خروجی GLB را در حالت‌های موردنیاز انیمیشن بررسی کنید. مکعب کاهش مثلث را روی نمونه‌هایی از حالت‌های فایل می‌سنجد.':
     'این ورودی اسکلت، تغییر شکل رأسی یا انیمیشن ندارد. ساخت یا افزودن ریگ به ابزار مدل‌سازی نیاز دارد.');
 }
 if(usage==='realtime')
   advice.push('بودجهٔ مثلث هدف را بر اساس دستگاه مقصد انتخاب کنید و ظاهر پیش‌نمایش را با مدل اصلی بسنجید.');
 if(usage==='modeling')
   advice.push('بررسی تداخل را اجرا کنید و ناحیه‌های گزارش‌شده را به‌صورت موضعی بازبینی کنید.');
 return advice;
}

function modelUsageSuggestion(model){
 const {analysis}=model;
 if(model.animations.length||analysis.meshes.some(owner=>owner.deformed)){
   return 'مدل اسکلت، تغییر شکل رأسی یا کلیپ دارد. اگر مقصد انیمیشن است، حالت‌های موردنیاز را در خروجی بررسی کنید. کاربرد را از فهرست انتخاب کنید.';
 }
 if(analysis.meshes.some(({mesh})=>[mesh.material].flat().some(material=>
   Object.values(material).some(value=>value?.isTexture)))){
   return 'مدل بافت دارد. برای رندر، ظاهر بافت و متریال را بررسی کنید. برای بازی، دستگاه مقصد و بودجهٔ مثلث را مشخص کنید.';
 }
 return 'کاربرد از هندسه مشخص نیست. مدل را برای مدل‌سازی، رندر، انیمیشن یا بازی آماده می‌کنید؟';
}

function TimingStudy({modelName}){
 const [label,setLabel]=useState('');
 const [criteria,setCriteria]=useState('');
 const [manualWork,setManualWork]=useState('');
 const [record,setRecord]=useState(null);
 const [now,setNow]=useState(Date.now);
 React.useEffect(()=>{
   if(!record?.activeSince)return;
   const timer=setInterval(()=>setNow(Date.now()),500);
   return ()=>clearInterval(timer);
 },[record?.activeSince]);
 const clock=record?record.activeMs+(record.activeSince?Math.max(0,now-record.activeSince):0):0;
 function toggle(){
   const at=Date.now();
   setNow(at);
   if(!record){
     setRecord({label:label.trim(),criteria:criteria.trim(),modelName,startedAt:at,activeSince:at,activeMs:0,breaks:[]});
     return;
   }
   setRecord(record.activeSince?{...record,activeSince:null,activeMs:record.activeMs+at-record.activeSince,pauseStart:at}:
     {...record,activeSince:at,pauseStart:null,breaks:[...record.breaks,[record.pauseStart,at]]});
 }
 function finish(){
   const at=Date.now();
   setRecord({...record,modelName:modelName??record.modelName,activeSince:null,finishedAt:at,
     activeMs:record.activeMs+(record.activeSince?at-record.activeSince:0),
     breaks:record.pauseStart?[...record.breaks,[record.pauseStart,at]]:record.breaks});
 }
 function save(accepted){
   const {startedAt,finishedAt,activeMs,criteria,label,modelName}=record;
   const report={label,criteria,modelName,accepted,startedAt:new Date(startedAt).toISOString(),
     finishedAt:new Date(finishedAt).toISOString(),elapsedSeconds:(finishedAt-startedAt)/1000,activeSeconds:activeMs/1000,
     pausedSeconds:(finishedAt-startedAt-activeMs)/1000,remainingManualWork:manualWork.trim()||null,
     breaks:record.breaks.map(([start,end])=>({startedAt:new Date(start).toISOString(),
       finishedAt:new Date(end).toISOString(),seconds:(end-start)/1000}))};
   downloadBlob(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),'Cube-timing.json');
 }
 return h('details',{className:'local-commands'},
   h('summary',null,'ثبت زمان تحویل'),
   h('p',{className:'tool-help'},'زمان کار روی مدل را ثبت کن. هنگام استراحت یا انتظار، «وقفه» را بزن تا جدا حساب شود.'),
   h('form',{onSubmit:event=>{event.preventDefault();toggle()}},
     h('label',{htmlFor:'study-label'},'نام سفارش یا آزمون'),
     h('input',{id:'study-label',type:'text',value:label,disabled:Boolean(record),onChange:e=>setLabel(e.target.value)}),
     h('label',{htmlFor:'study-criteria'},'معیار پذیرش خروجی'),
     h('input',{id:'study-criteria',type:'text',value:criteria,disabled:Boolean(record),onChange:e=>setCriteria(e.target.value)}),
     record&&h('p',{role:'status'},'زمان فعال '+format(Math.floor(clock/1000))+' ثانیه'),
     !record?.finishedAt&&h('button',{type:'submit',disabled:!label.trim()||!criteria.trim()},
       !record?'شروع اندازه‌گیری':record.activeSince?'وقفه':'ادامه'),
     record&&!record.finishedAt&&h('button',{type:'button',onClick:finish},'پایان اندازه‌گیری'),
     record?.finishedAt&&h(React.Fragment,null,
       h('p',null,'زمان کل '+format((record.finishedAt-record.startedAt)/1000)+' ثانیه'),
       h('p',null,'وقفه‌ها '+format((record.finishedAt-record.startedAt-record.activeMs)/1000)+' ثانیه'),
       h('label',{htmlFor:'study-manual-work'},'اصلاح دستی باقی‌مانده'),
       h('input',{id:'study-manual-work',type:'text',value:manualWork,onChange:e=>setManualWork(e.target.value)}),
       h('button',{type:'button',onClick:()=>save(true)},'ثبت خروجی پذیرفته‌شده'),
       h('button',{type:'button',onClick:()=>save(false)},'ثبت خروجی نیازمند اصلاح'),
       h('button',{type:'button',onClick:()=>{setRecord(null);setManualWork('')}},'اندازه‌گیری تازه'))));
}

async function loadModel(file,files=[]){
 if(/\.glb$/i.test(file.name))return loadGLB(file);
 const manager=new T.LoadingManager();
 const urls=new Map(),missing=new Set(),broken=new Set();
 const byName=new Map();
 for(const asset of files){
   const name=asset.name.toLowerCase();
   byName.set(name,byName.has(name)?null:asset);
 }
 const localName=path=>{
   const filename=path.split(/[\\/]/).at(-1);
   try{return decodeURIComponent(filename).toLowerCase()}catch{return filename.toLowerCase()}
 };
 manager.setURLModifier(url=>{
   if(/^(blob|data):/i.test(url))return url;
   const name=localName(url),asset=byName.get(name);
   if(!asset){
     missing.add(name);
     return 'data:,';
   }
   if(!urls.has(asset))urls.set(asset,URL.createObjectURL(asset));
   return urls.get(asset);
 });
 let finish;
 const pending=new Promise(resolve=>{finish=resolve});
 let active=false;
 manager.onStart=()=>{active=true};
 manager.onLoad=finish;
 manager.onError=url=>broken.add(url);
 try{
   let root;
   if(/\.obj$/i.test(file.name)){
     const source=await file.text(),loader=new OBJLoader(manager);
     const library=source.match(/^\s*mtllib[ \t]+(.+?)\s*$/m)?.[1];
     if(library){
       const materialFile=byName.get(localName(library));
       if(!materialFile)throw fileError('فایل متریال را همراه مدل انتخاب کنید: '+library);
       loader.setMaterials(new MTLLoader(manager).parse(await materialFile.text(),''));
     }
     root=loader.parse(source);
   }else if(/\.fbx$/i.test(file.name)){
     const bytes=await file.arrayBuffer();
     try{root=new FBXLoader(manager).parse(bytes,'')}
     catch(error){
       if(error.message==='FBX_SKIN_WEIGHTS_UNSUPPORTED')
         throw fileError('این مدل FBX بیش از چهار وزن استخوان برای هر رأس دارد.');
       throw error;
     }
   }else throw fileError('فرمت مدل پشتیبانی نمی‌شود.');
   if(active)await pending;
   if(missing.size)throw fileError('بافت‌های همراه مدل را انتخاب کنید: '+[...missing].join('، '));
   if(broken.size)throw fileError('خواندن یک یا چند بافت مدل ممکن نشد.');
   const animations=root.animations??[];
   return createImportedModel(file.name,root,animations);
 }finally{
   for(const url of urls.values())URL.revokeObjectURL(url);
 }
}

async function repairModelBatch(files,onResult){
 const models=files.filter(file=>modelExtension.test(file.name));
 const results=[];
 for(const file of models){
   const started=performance.now();
   let result;
   try{
     const input=await loadModel(file,files);
     const output=await repairInWorker(input)??autoRepairGLB(input);
     const {binary,validation}=await encodeGLB(output);
     result={name:file.name,binary,validation,before:input.analysis.triangleCount,
       after:output.analysis.triangleCount,openBefore:input.analysis.loops,openAfter:output.analysis.loops};
   }catch(error){
     result={name:file.name,error:error.cubeMessage??'پردازش یا ساخت GLB ممکن نشد.'};
   }
   result.elapsed=performance.now()-started;
   results.push(result);
   onResult?.(results.slice());
   await new Promise(resolve=>setTimeout(resolve,0));
 }
 return results;
}
