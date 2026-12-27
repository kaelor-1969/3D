const fs=require('fs'),read=p=>fs.readFileSync(p,'utf8');
const js=['react','react-dom'].map(n=>read('work/package/umd/'+n+'.production.min.js')).join('\n;\n')
const three=read('work/package/build/three.cjs').replace(/<\/script/gi,'<\\/script');
const scripts='<script>/*'+read('work/package/LICENSE')+'*/\n'+js+'</script>\n<script>/*'+read('work/three-license')+'*/\nconst THREE={};(function(exports){\n'+three+'\n})(THREE);</script>'
let old=read('work/page.html')
let page=old.slice(0,old.indexOf('function View'))+'<!--EDITOR-->'+'\n'+old.slice(old.indexOf('function App'))
page=page.replace('</style>','/* EDITOR_STYLES */'+'</style>')
.replace('const [dims,setDims]=useState([1,1,1]),',`const [verts,update]=useState(initial),[mode,choose]=useState(1),[axis,constrain]=useState(-1);
 const [faces,setFaces]=useState(openCubeFaces);
 const edges=React.useMemo(()=>meshEdges(faces),[faces]);
 const patch=missingQuad(edges.filter(edge=>edge.count===1));
 const dims=size(verts),setDims=values=>{setCam(cam.slice(0,3));update(resized(verts,values))};
 const `)
.replace("h('section',null,h('h3',null,'ابعاد'),",`h('section',{className:'repair'},
 h('div',{role:'status',className:patch?'hole-open':'hole-closed'},patch?'یک سوراخ باز':'سوراخ بسته شد'),
 h('button',{type:'button',disabled:!patch,onClick:()=>{if(patch)setFaces([...faces,patch])}},'بستن سوراخ')),
 h('section',{className:'tools'},h('h3',null,'حالت ویرایش'),
 h('div',{className:'modes'},...['اندازه','رأس','لبه','وجه'].map((label,i)=>h('button',{key:i,'aria-pressed':mode===i,onClick:()=>{choose(i);constrain(-1)}},icon(glyphs[i],19),label))),
 mode!==0&&h('div',{className:'modes axis'},...[mode===3?'عمود':'آزاد',...axes].map((label,i)=>h('button',{key:i,'aria-pressed':axis===i-1,style:{color:colors[i-1]},onClick:()=>constrain(i-1)},label)))),
 h('section',null,h('h3',null,'ابعاد کلی'),`)
.replace('setDims([1,1,1]);','update(initial());setFaces(openCubeFaces);').replace('بازنشانی ابعاد','بازنشانی مکعب')
.replace('h(View,{dims','h(View,{key:mode,verts,faces,edges,update,mode,axis,dims')
.replace("check('حفظ تناسب ابعاد'","check('حفظ تناسب در تغییر اندازه'")
.replace("'۶ وجه'","format(faces.length)+' وجه'").replace("'۱۲ مثلث'","format(faces.length*2)+' مثلث'")
fs.writeFileSync('work/page.html',page)
