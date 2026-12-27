function repairLoopKey(analysis,loop){
 return loop.map(id=>analysis.points[id].toArray().join(',')).sort().join('|');
}

function modelRepairRecommendations(analysis){
 const tasks=[];
 if(analysis.duplicateCount)tasks.push({id:'duplicates',kind:'cleanup',selected:true,
   title:format(analysis.duplicateCount)+' مثلث تکراری · حذف'});
 const cleanable=analysis.removableDegenerate||analysis.windingFaces.length;
 const needsRecheck=analysis.duplicateCount&&(analysis.degenerateFaces.length||analysis.conflictEdges.length);
 if(cleanable||needsRecheck)tasks.push({id:'cleanup',kind:'cleanup',selected:true,
   title:'پاک‌سازی وجه‌های بدون مساحت و جهت‌های معیوب',
   detail:format(analysis.removableDegenerate)+' وجه قابل حذف · '+format(analysis.windingFaces.length)+' وجه قابل اصلاح جهت'});
 const canRecheck=Boolean(analysis.duplicateCount||cleanable);
 for(const [index,record] of analysis.quality.records.entries()){
   if(record.kind==='opening'||(!record.candidate&&!canRecheck))continue;
   const key=repairLoopKey(analysis,record.loop);
   tasks.push({id:'hole:'+key,kind:'hole',selected:false,canPreview:record.candidate,
     title:'مرز '+format(index+1)+' · '+format(record.loop.length)+' رأس',
     detail:record.candidate?record.reason:'پس از پاک‌سازی دوباره بررسی می‌شود.',
     review:record.kind!=='defect'||!record.candidate,loopKey:key});
 }
 return {tasks,protectedOpenings:analysis.quality.counts.opening,
   unsupported:analysis.quality.counts.review+analysis.quality.counts.defect-tasks.filter(task=>task.kind==='hole').length};
}

function executeModelRepairPlan(model,tasks,selected){
 const snapshot=captureMeshRepair(model);
 let current=model;
 const completed=[],skipped=[];
 try{
   for(const task of tasks){
     if(!selected.has(task.id))continue;
     const before=current.analysis;
     if(task.id==='duplicates'){
       if(before.duplicateCount)current=removeDuplicateTriangles(current);
     }else if(task.id==='cleanup'){
       if(before.removableDegenerate||before.windingFaces.length)current=cleanMeshGeometry(current);
     }else{
       const candidates=[...before.manualPatches,...before.quadPatches];
       let proposal=candidates.find(item=>repairLoopKey(before,item.loop)===task.loopKey);
       const record=proposal&&before.quality.byVertex.get(proposal.loop[0]);
       // Recheck the same boundary after earlier edits. Never automatically close a newly protected opening.
       if(record&&record.kind!=='opening'&&(task.review||record.kind==='defect')){
         if(proposal.large)proposal=largeHolePlan(before,proposal.loop);
         if(proposal)current=repairGLB(current,proposal);
       }
     }
     (current.analysis===before?skipped:completed).push(task.title);
   }
 }catch(error){
   const meshes=[];
   current.root.traverse(mesh=>{if(mesh.isMesh)meshes.push({mesh})});
   undoMeshRepair({...current,analysis:{...current.analysis,meshes}},snapshot);
   throw error;
 }
 return {...current,batchReport:{completed,skipped,trianglesBefore:model.analysis.triangleCount,
   trianglesAfter:current.analysis.triangleCount}};
}
