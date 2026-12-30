const assert = require('node:assert/strict');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {chromium} = require('./browser-test.cjs');

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1200,height:850}});
    page.setDefaultTimeout(10000);
    const errors=[], requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{if(/^https?:/.test(request.url()))requests.push(request.url())});
    await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    const close=page.getByRole('button',{name:'بستن سوراخ',exact:true});
    const confirmRepair=page.getByRole('button',{name:'تأیید ترمیم',exact:true});
    const boundary=page.locator('[data-boundary]');
    const footer=page.locator('footer');
    assert.equal(await boundary.count(),4);
    await close.click();
    assert.equal(await boundary.count(),0);
    assert.match(await footer.innerText(),/۱۲ مثلث/);
    await page.getByRole('button',{name:'بازنشانی مکعب'}).click();
    assert.equal(await boundary.count(),4);

    await page.evaluate(()=>{
      const analyze=analyzeGLB;
      const load=loadGLB;
      const prepare=prepareHinge;
      prepareHinge=(...args)=>(window.testHinge=prepare(...args));
      loadGLB=async file=>(window.testModel=await load(file));
      analyzeGLB=root=>{
        const result=analyze(root);
        const geometry=result.meshes[0].mesh.geometry;
        window.snapshot={
          attributes:Object.fromEntries(Object.entries(geometry.attributes).map(([name,attr])=>[name,Array.from(attr.array)])),
          indices:Array.from(geometry.index.array),
          groups:geometry.groups.map(group=>({...group}))
        };
        return result;
      };
    });
    async function open(name){
      const selection=page.waitForEvent('filechooser');
      await page.getByRole('button',{name:'وارد کردن GLB'}).click();
      await (await selection).setFiles(resolve('outputs',name));
      await page.getByText(name,{exact:true}).waitFor();
      await page.getByLabel('نمای سه‌بعدی GLB').waitFor();
      assert.equal(await page.locator('canvas').evaluate(canvas=>Boolean(canvas.getContext('webgl2'))),true);
    }
    const glbStatus=()=>page.locator('.repair [role=status]').innerText();
    await open('Cube-closed.glb');
    await page.getByRole('heading',{name:'۱ قطعه',exact:true}).waitFor();
    assert.match(await glbStatus(),/^۰ حلقهٔ باز$/);
    assert.equal(await boundary.count(),0);
    assert.equal(await close.isDisabled(),true);
    assert.match(await footer.innerText(),/۸ رأس هندسی.*۱۲ مثلث/s);
    const duplicateStatus=page.locator('.duplicates [role=status]');
    const removeDuplicates=page.getByRole('button',{name:'حذف مثلث‌های تکراری'});
    const duplicateMarkers=page.locator('[data-duplicate]');
    const cleanCube=await page.evaluate(()=>window.snapshot);
    const cleanView=await page.locator('canvas').screenshot();
    assert.equal(cleanCube.attributes.uv.length,48);
    assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
    assert.equal(await removeDuplicates.isDisabled(),true);
    await open('Cube-duplicate.glb');
    assert.equal(await duplicateStatus.innerText(),'۲ مثلث تکراری');
    assert.match(await footer.innerText(),/۱۴ مثلث/);
    assert.equal(await duplicateMarkers.count(),2);
    assert.equal(await removeDuplicates.isEnabled(),true);
    const duplicatedCube=await page.evaluate(()=>window.snapshot);
    assert.deepEqual(duplicatedCube.indices.slice(0,36),cleanCube.indices);
    assert.deepEqual(duplicatedCube.indices.slice(36),[25,26,24,26,27,24]);
    assert.equal(duplicatedCube.attributes.position.length/3,28);
    await page.screenshot({path:'work/glb-duplicate.png'});
    await removeDuplicates.click();
    await confirmRepair.click();
    assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
    assert.equal(await removeDuplicates.isDisabled(),true);
    assert.equal(await duplicateMarkers.count(),0);
    assert.match(await glbStatus(),/^۰ حلقهٔ باز$/);
    assert.match(await footer.innerText(),/۸ رأس هندسی.*۱۲ مثلث/s);
    const deduplicatedCube=await page.evaluate(()=>window.snapshot);
    assert.deepEqual(deduplicatedCube.indices,cleanCube.indices);
    assert.deepEqual(deduplicatedCube.attributes,duplicatedCube.attributes);
    for(const [name,values] of Object.entries(cleanCube.attributes)){
      assert.deepEqual(deduplicatedCube.attributes[name].slice(0,values.length),values);
    }
    const cleanedView=await page.locator('canvas').screenshot();
    fs.writeFileSync('work/cube-reference.png',cleanView);
    fs.writeFileSync('work/cube-deduplicated.png',cleanedView);
    const changedPixels=await page.evaluate(async sources=>{
      const pixels=await Promise.all(sources.map(async src=>{
        const image=new Image();
        image.src='data:image/png;base64,'+src;
        await image.decode();
        const canvas=document.createElement('canvas');
        canvas.width=image.width;canvas.height=image.height;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(image,0,0);
        return ctx.getImageData(200,130,500,500).data;
      }));
      let changed=0;
      for(let i=0;i<pixels[0].length;i+=4){
        if([0,1,2].some(channel=>Math.abs(pixels[0][i+channel]-pixels[1][i+channel])>1))changed++;
      }
      return changed;
    },[cleanView.toString('base64'),cleanedView.toString('base64')]);
    assert.equal(changedPixels,0);

    // Co-located triangles with a different UV must not be removed automatically.
    const otherUV=fs.readFileSync('outputs/Cube-duplicate.glb');
    const otherJsonLength=otherUV.readUInt32LE(12);
    const otherJson=JSON.parse(otherUV.subarray(20,20+otherJsonLength).toString());
    const uvOffset=28+otherJsonLength+otherJson.bufferViews[2].byteOffset;
    otherUV.writeFloatLE(.25,uvOffset+24*8);
    const uvSelection=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'وارد کردن GLB'}).click();
    await (await uvSelection).setFiles({name:'Other-UV.glb',mimeType:'model/gltf-binary',buffer:otherUV});
    await page.getByText('Other-UV.glb',{exact:true}).waitFor();
    assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
    assert.equal(await removeDuplicates.isDisabled(),true);
    await page.getByText(/۲ مثلث هم‌مکان برای بررسی/).waitFor();
    const autoRepair=page.getByRole('button',{name:'اصلاح خودکار'});
    assert.equal(await autoRepair.isDisabled(),true);
    assert.ok(await page.locator('[data-review]').count()>0);
    assert.match(await footer.innerText(),/۱۴ مثلث/);

    await open('Cube-open.glb');
    await page.getByRole('heading',{name:'۱ قطعه',exact:true}).waitFor();
    assert.match(await glbStatus(),/^۱ حلقهٔ باز$/);
    assert.equal(await boundary.count(),4);
    assert.equal(await boundary.first().getAttribute('stroke'),'#ff5364');
    assert.equal(await close.isEnabled(),true);
    assert.match(await footer.innerText(),/۸ رأس هندسی.*۱۰ مثلث/s);
    const before=await page.evaluate(()=>window.snapshot);
    assert.equal(before.attributes.position.length/3,20);
    await page.screenshot({path:'work/glb-open.png'});
    await close.click();
    await confirmRepair.click();
    const after=await page.evaluate(()=>window.snapshot);
    for(const [name,values] of Object.entries(before.attributes)){
      assert.deepEqual(after.attributes[name].slice(0,values.length),values);
    }
    assert.deepEqual(after.indices.slice(0,30),before.indices);
    assert.equal(after.indices.length,36);
    assert.equal(after.attributes.position.length/3,24);
    for(let i=30;i<36;i+=3){
      const [a,b,c]=after.indices.slice(i,i+3).map(id=>after.attributes.position.slice(id*3,id*3+3));
      assert.ok([a,b,c].every(point=>point[1]===.5));
      assert.ok((b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2])>0);
    }
    assert.equal(await boundary.count(),0);
    assert.equal(await close.isDisabled(),true);
    assert.match(await glbStatus(),/^۰ حلقهٔ باز$/);
    assert.match(await footer.innerText(),/۸ رأس هندسی.*۱۲ مثلث/s);
    await page.screenshot({path:'work/glb-repaired.png'});
    const closed=fs.readFileSync('outputs/Cube-closed.glb');
    const jsonLength=closed.readUInt32LE(12);
    const json=JSON.parse(closed.subarray(20,20+jsonLength).toString());
    json.accessors[3].count=33;
    const triangleHole=Buffer.from(closed);
    triangleHole.fill(0x20,20,20+jsonLength);
    triangleHole.write(JSON.stringify(json),20,jsonLength,'utf8');
    const selection=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'وارد کردن GLB'}).click();
    await (await selection).setFiles({name:'Triangle-hole.glb',mimeType:'model/gltf-binary',buffer:triangleHole});
    await page.getByText('Triangle-hole.glb',{exact:true}).waitFor();
    assert.match(await glbStatus(),/^۱ حلقهٔ باز$/);
    assert.equal(await boundary.count(),3);
    assert.equal(await close.isDisabled(),true);
    await page.getByText('این مرز باز با تعمیر چهاررأسی سازگار نیست.').waitFor();
    assert.equal(await autoRepair.isDisabled(),true);
    assert.equal(await page.locator('[data-boundary][stroke-dasharray]').count(),3);

    // Two repairable holes on separate pieces and one three-sided hole to keep.
    const mixed=await page.evaluate(async ({quad,triangle})=>{
      const loader=new GLTFLoader(),root=new THREE.Group();
      for(const [index,bytes] of [quad,quad,triangle].entries()){
        const {scene}=await loader.parseAsync(new Uint8Array(bytes).buffer,'');
        scene.position.x=index*2;
        root.add(scene);
      }
      const buffer=await new GLTFExporter().parseAsync(root,{binary:true});
      return Array.from(new Uint8Array(buffer));
    },{quad:Array.from(fs.readFileSync('outputs/Cube-open.glb')),triangle:Array.from(triangleHole)});
    const mixedSelection=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'وارد کردن GLB'}).click();
    await (await mixedSelection).setFiles({name:'Mixed-holes.glb',mimeType:'model/gltf-binary',buffer:Buffer.from(mixed)});
    await page.getByText('Mixed-holes.glb',{exact:true}).waitFor();
    assert.equal(await glbStatus(),'۳ حلقهٔ باز');
    // The box rims have perpendicular neighbors and need explicit confirmation.
    assert.equal(await autoRepair.isDisabled(),true);
    await close.click();
    await confirmRepair.click();
    await close.click();
    await confirmRepair.click();
    assert.equal(await glbStatus(),'۱ حلقهٔ باز');
    assert.equal(await page.locator('[data-boundary]').count(),3);
    assert.equal(await page.locator('[data-boundary][stroke-dasharray]').count(),3);
    assert.equal(await autoRepair.isDisabled(),true);

    const holePicker=page.getByLabel('بررسی سوراخ');
    const sealSelected=page.getByRole('button',{name:'بستن سوراخ انتخاب‌شده'});
    const undoRepair=page.getByRole('button',{name:'واگرد آخرین اصلاح',exact:true});
    assert.equal(await sealSelected.isDisabled(),true);
    await holePicker.selectOption('0');
    assert.equal(await page.locator('[data-cap-preview]').count(),1);
    assert.equal(await glbStatus(),'۱ حلقهٔ باز');
    await sealSelected.click();
    assert.equal(await glbStatus(),'۰ حلقهٔ باز');
    assert.equal(await page.locator('[data-cap-preview]').count(),0);
    await undoRepair.click();
    assert.equal(await glbStatus(),'۱ حلقهٔ باز');
    assert.equal(await boundary.count(),3);
    assert.equal(await undoRepair.isDisabled(),false);
    await page.getByRole('button',{name:'بازانجام اصلاح',exact:true}).click();
    assert.equal(await glbStatus(),'۰ حلقهٔ باز');
    await undoRepair.click();

    const splitUV=await page.evaluate(()=>{
      const inner=[[-1,-1],[1,-1],[1,1],[-1,1]];
      const outer=inner.map(([x,y])=>[x*2,y*2]);
      function ring(seam){
        const geometry=new THREE.BufferGeometry(),positions=[],uv=[],indices=[],corners=new Map();
        function corner(rim,id,chart){
          const key=[rim,id,chart].join(',');
          if(!corners.has(key)){
            corners.set(key,positions.length/3);
            const [x,y]=(rim?inner:outer)[id];
            positions.push(x,y,0);
            uv.push(x/12+(chart?.75:.25),y/12+.5);
          }
          return corners.get(key);
        }
        for(let i=0;i<4;i++){
          const j=(i+1)%4,chart=seam===null?0:Number((i-seam+4)%4>=2);
          const a=corner(false,i,chart),b=corner(false,j,chart);
          const c=corner(true,j,chart),d=corner(true,i,chart);
          indices.push(a,b,c,a,c,d);
        }
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
        geometry.setIndex(indices);
        return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({map:new THREE.Texture()}));
      }
      const plain=analyzeGLB(ring(null));
      const diagonal=plain.patch.slice(0,3).find(id=>plain.patch.slice(3).includes(id));
      const {x,y}=plain.points[diagonal];
      const seam=(inner.findIndex(([a,b])=>a===x&&b===y)+1)%4;
      const root=ring(seam),analysis=analyzeGLB(root);
      const preparation=prepareGLBRepair(analysis,analysis);
      const before=root.geometry.index.count;
      const model={root,analysis},snapshot=captureMeshRepair(model);
      const repaired=repairGLB(model,analysis,preparation);
      const patched=root.geometry.index.array.slice(before);
      const uv=root.geometry.getAttribute('uv');
      const consistent=[patched.slice(0,3),patched.slice(3)].map(face=>
        [...new Set([...face].map(id=>Number(uv.getX(id)>.5)))]).sort((a,b)=>a[0]-b[0]);
      const undone=undoMeshRepair(repaired,snapshot);
      return {textured:preparation.textured?.seam,consistent,closed:repaired.analysis.boundary.length,
        undone:undone.analysis.boundary.length};
    });
    assert.deepEqual(splitUV,{textured:true,consistent:[[0],[1]],closed:4,undone:8});

    const cleanup=await page.evaluate(()=>{
      function model(indices){
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute([
          0,0,0, 1,0,0, 0,1,0, 0,-1,0, .5,0,1, 2,0,0],3));
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,-1,.5,0,2,0],2));
        geometry.setIndex(indices);
        const root=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());
        return {root,analysis:analyzeGLB(root)};
      }
      const damaged=model([0,1,2, 0,1,3, 1,3,5, 0,0,1, 0,1,5]);
      const originalUV=Array.from(damaged.root.geometry.attributes.uv.array);
      const saved=captureMeshRepair(damaged), repaired=cleanMeshGeometry(damaged);
      const indices=Array.from(damaged.root.geometry.index.array);
      const uv=Array.from(damaged.root.geometry.attributes.uv.array);
      const undo=undoMeshRepair(repaired,saved);
      const ambiguous=model([0,1,2, 0,1,3]);
      const nonManifold=model([0,1,2, 0,1,3, 1,0,4]);
      const empty=model([0,0,1]);
      return {degenerate:repaired.analysis.degenerateFaces.length,conflict:repaired.analysis.conflictEdges.length,
        indices,uvKept:JSON.stringify(uv)===JSON.stringify(originalUV),undoDegenerate:undo.analysis.degenerateFaces.length,
        ambiguous:ambiguous.analysis.windingFaces.length,nonManifold:nonManifold.analysis.windingFaces.length,
        empty:empty.analysis.removableDegenerate};
    });
    assert.deepEqual(cleanup,{degenerate:0,conflict:0,indices:[0,1,2,0,3,1,1,3,5],
      uvKept:true,undoDegenerate:2,ambiguous:0,nonManifold:0,empty:0});

    const pentagon=await page.evaluate(async ()=>{
      const outline=[[0,0],[2,0],[2,2],[1,1],[0,2]];
      const positions=[0,1].flatMap(z=>outline.flatMap(([x,y])=>[x,y,z]));
      const uv=[...outline,...outline].flatMap(([x,y])=>[x/2,y/2]);
      const bottom=THREE.ShapeUtils.triangulateShape(outline.map(p=>new THREE.Vector2(...p)),[])
        .flatMap(face=>face.reverse());
      const sides=outline.flatMap((_,i)=>{
        const j=(i+1)%outline.length;
        return [i,j,j+5,i,j+5,i+5];
      });
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      geometry.setIndex(bottom.concat(sides));
      geometry.computeVertexNormals();
      const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());
      const buffer=await new GLTFExporter().parseAsync(mesh,{binary:true});
      return Array.from(new Uint8Array(buffer));
    });
    const pentagonPath=resolve('work','Pentagon-open.glb');
    fs.writeFileSync(pentagonPath,Buffer.from(pentagon));
    await page.locator('#model-file').setInputFiles(pentagonPath);
    await page.getByText('Pentagon-open.glb',{exact:true}).waitFor();
    assert.equal(await boundary.count(),5);
    assert.equal(await autoRepair.isDisabled(),true);
    assert.equal(await undoRepair.isDisabled(),true);
    await holePicker.selectOption('0');
    const originalPentagon=await page.evaluate(()=>window.snapshot);
    await sealSelected.click();
    const sealedPentagon=await page.evaluate(()=>window.snapshot);
    assert.equal(await glbStatus(),'۰ حلقهٔ باز');
    assert.equal(await boundary.count(),0);
    assert.equal(sealedPentagon.indices.length,originalPentagon.indices.length+9);
    assert.deepEqual(sealedPentagon.indices.slice(0,-9),originalPentagon.indices);
    for(const [name,values] of Object.entries(originalPentagon.attributes)){
      assert.deepEqual(sealedPentagon.attributes[name].slice(0,values.length),values);
    }
    await undoRepair.click();
    assert.equal(await glbStatus(),'۱ حلقهٔ باز');
    assert.equal(await boundary.count(),5);
    assert.deepEqual(await page.evaluate(()=>window.snapshot),originalPentagon);
    assert.equal(await undoRepair.isDisabled(),true);
    await page.getByText('آخرین اصلاح برگشت داده شد.',{exact:true}).waitFor();
    await holePicker.selectOption('0');
    await sealSelected.click();
    assert.deepEqual(await page.evaluate(()=>window.snapshot),sealedPentagon);
    const exportPentagon=page.waitForEvent('download');
    await page.getByRole('button',{name:'خروجی GLB',exact:true}).click();
    const sealedPath=resolve('work','Pentagon-repaired.glb');
    await (await exportPentagon).saveAs(sealedPath);
    await page.getByText('خروجی GLB آماده شد.').waitFor();
    await page.locator('#model-file').setInputFiles(sealedPath);
    await page.getByText('Pentagon-repaired.glb',{exact:true}).waitFor();
    assert.equal(await glbStatus(),'۰ حلقهٔ باز');
    assert.equal(await duplicateStatus.innerText(),'۰ مثلث تکراری');
    assert.equal(await undoRepair.isDisabled(),true);

    await open('Chest.glb');
    await page.getByRole('heading',{name:'۲ قطعه',exact:true}).waitFor();
    assert.match(await glbStatus(),/^۰ حلقهٔ باز$/);
    assert.equal(await boundary.count(),0);
    assert.equal(await close.isDisabled(),true);
    const body=page.getByRole('button',{name:'قطعهٔ ۱ ۲۸ مثلث'});
    const lid=page.getByRole('button',{name:'قطعهٔ ۲ ۱۲ مثلث'});
    assert.deepEqual(await page.evaluate(()=>window.testModel.analysis.meshes.length),1);
    const view=page.getByLabel('نمای سه‌بعدی GLB');
    const coordinates=await view.evaluate(svg=>[[0,-.12,.6875],[0,.5625,0]].map(xyz=>{
      const point=new THREE.Vector3(...xyz).project(window.testModel.camera);
      const frame=svg.viewBox.baseVal;
      const pos=new DOMPoint(frame.width*point.x/2,-frame.height*point.y/2).matrixTransform(svg.getScreenCTM());
      return {x:Math.round(pos.x),y:Math.round(pos.y)};
    }));
    async function pixel({x,y}){
      const image=await page.screenshot({clip:{x,y,width:1,height:1}});
      return page.evaluate(async bytes=>{
        const frame=new Image();
        frame.src='data:image/png;base64,'+bytes;
        await frame.decode();
        const canvas=document.createElement('canvas');
        const context=canvas.getContext('2d');
        context.drawImage(frame,0,0);
        return Array.from(context.getImageData(0,0,1,1).data);
      },image.toString('base64'));
    }
    const baseBody=await pixel(coordinates[0]),baseLid=await pixel(coordinates[1]);
    await body.click();
    assert.equal(await body.getAttribute('aria-pressed'),'true');
    assert.notDeepEqual(await pixel(coordinates[0]),baseBody);
    assert.deepEqual(await pixel(coordinates[1]),baseLid);
    await page.mouse.click(coordinates[1].x,coordinates[1].y);
    assert.equal(await lid.getAttribute('aria-pressed'),'true');
    assert.equal(await body.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await pixel(coordinates[0]),baseBody);
    assert.notDeepEqual(await pixel(coordinates[1]),baseLid);
    await page.screenshot({path:'work/chest-selected.png'});
    const slider=page.getByRole('slider',{name:'زاویهٔ باز شدن درپوش'});
    assert.equal(await slider.inputValue(),'0');
    assert.equal(await slider.getAttribute('min'),'0');
    assert.equal(await slider.getAttribute('max'),'90');
    const axis=page.getByLabel('محور لولا',{exact:true});
    const axisCoords=()=>axis.evaluate(line=>['x1','y1','x2','y2'].map(key=>line.getAttribute(key)));
    const marker=await axisCoords();
    const pose=()=>page.evaluate(()=>{
      const {scene,analysis}=window.testModel,hinge=window.testHinge;
      const {pieces,start,end,pivot}=hinge;
      scene.updateMatrixWorld(true);
      const worldPoints=mesh=>{
        const geometry=mesh.geometry;
        const ids=[...new Set(geometry.index.array)];
        return ids.map(i=>new THREE.Vector3().fromBufferAttribute(geometry.attributes.position,i)
          .applyMatrix4(mesh.matrixWorld).toArray());
      };
      return {
        body:worldPoints(pieces[0]),lid:worldPoints(pieces[1]),
        axis:[start,end].map(p=>p.clone().applyMatrix4(pivot.matrixWorld).toArray()),
        source:worldPoints(analysis.meshes[0].mesh)
      };
    });
    const closedPose=await pose();
    await slider.fill('45');
    assert.equal(await slider.inputValue(),'45');
    assert.deepEqual(await axisCoords(),marker);
    const halfOpen=await pose();
    assert.deepEqual(halfOpen.body,closedPose.body);
    await slider.press('End');
    assert.equal(await slider.inputValue(),'90');
    const fullyOpen=await pose();
    assert.deepEqual(fullyOpen.body,closedPose.body);
    assert.deepEqual(fullyOpen.source,closedPose.source);
    assert.deepEqual(await axisCoords(),marker);
    for(const openPose of [halfOpen,fullyOpen]){
      for(let i=0;i<2;i++)for(let j=0;j<3;j++)
        assert.ok(Math.abs(openPose.axis[i][j]-closedPose.axis[i][j])<1e-12);
    }
    for(let i=0;i<closedPose.lid.length;i++){
      const [x,y,z]=closedPose.lid[i];
      const expected=[x,.375+(z+.75),-.75-(y-.375)];
      fullyOpen.lid[i].forEach((n,j)=>assert.ok(Math.abs(n-expected[j])<1e-12));
    }
    assert.notDeepEqual(await pixel(coordinates[1]),baseLid);
    await page.screenshot({path:'work/chest-open-90.png'});
    await slider.press('Home');
    assert.equal(await slider.inputValue(),'0');
    assert.deepEqual(await pose(),closedPose);
    const {x,y}=coordinates[0];
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+50,y+30,{steps:5});
    await page.mouse.up();
    assert.equal(await lid.getAttribute('aria-pressed'),'true');
    await lid.click();
    assert.equal(await lid.getAttribute('aria-pressed'),'false');

    await open('Chest-manual.glb');
    assert.equal(await slider.count(),0);
    const axisButton=page.getByRole('button',{name:'انتخاب محور لولا',exact:true});
    const undoAxis=page.getByRole('button',{name:'برگرداندن انتخاب محور',exact:true});
    assert.equal(await undoAxis.count(),0);
    assert.equal(await axisButton.isDisabled(),true);
    await lid.click();
    await axisButton.click();
    assert.equal(await view.getByRole('button',{name:/^لبهٔ/}).count(),8);
    const rear=[[-1.1875,.375,-.75],[1.1875,.375,-.75]];
    const side=[[1.1875,.375,-.75],[1.1875,.375,.75]];
    async function chooseEdge(edge,withMouse){
      const pick=await view.evaluate((svg,edge)=>{
        const points=edge.map(xyz=>{
          const p=new THREE.Vector3(...xyz).project(window.testModel.camera);
          const [,,width,height]=svg.getAttribute('viewBox').split(' ').map(Number);
          return [width*p.x/2,-height*p.y/2];
        });
        const buttons=Array.from(svg.querySelectorAll('.axis-choice'));
        const label=buttons.find(line=>{
          const a=['x1','y1'].map(k=>Number(line.getAttribute(k)));
          const b=['x2','y2'].map(k=>Number(line.getAttribute(k)));
          const equal=(p,q)=>p.every((value,i)=>Math.abs(value-q[i])<1e-5);
          return (equal(a,points[0])&&equal(b,points[1]))||(equal(a,points[1])&&equal(b,points[0]));
        }).getAttribute('aria-label');
        const midpoint=new DOMPoint(
          (points[0][0]+points[1][0])/2,(points[0][1]+points[1][1])/2
        ).matrixTransform(svg.getScreenCTM());
        return {label,x:midpoint.x,y:midpoint.y};
      },edge);
      if(withMouse)await page.mouse.click(pick.x,pick.y);
      else await view.getByRole('button',{name:pick.label,exact:true}).press('Enter');
      assert.equal(await view.getByRole('button',{name:/^لبهٔ/}).count(),0);
      assert.deepEqual((await pose()).axis.sort(),edge.slice().sort());
    }
    await chooseEdge(rear,true);
    const manualClosed=await pose();
    await slider.press('End');
    const manualRear=await pose();
    assert.deepEqual(manualRear.body,manualClosed.body);
    assert.deepEqual(manualRear.lid,fullyOpen.lid);
    await slider.press('Home');
    assert.deepEqual(await pose(),manualClosed);

    await slider.fill('45');
    const rearBeforeChange=await pose();
    await axisButton.click();
    assert.equal(await slider.inputValue(),'0');
    assert.equal(await slider.isDisabled(),true);
    await page.getByRole('button',{name:'لغو انتخاب محور',exact:true}).click();
    assert.equal(await slider.inputValue(),'45');
    assert.deepEqual(await pose(),rearBeforeChange);
    await axisButton.click();
    await chooseEdge(side,false);
    const sideClosed=await pose();
    assert.deepEqual(sideClosed.lid,manualClosed.lid);
    await slider.press('End');
    const sideOpen=await pose();
    assert.deepEqual(sideOpen.body,manualClosed.body);
    assert.deepEqual(sideOpen.source,manualClosed.source);
    assert.notDeepEqual(sideOpen.lid,manualRear.lid);
    for(let i=0;i<sideOpen.axis.length;i++)for(let j=0;j<3;j++)
      assert.ok(Math.abs(sideOpen.axis[i][j]-sideClosed.axis[i][j])<1e-12);
    assert.ok(Math.max(...sideOpen.lid.map(p=>p[1]))>Math.max(...sideClosed.lid.map(p=>p[1])));
    await page.screenshot({path:'work/chest-side-axis.png'});
    await slider.press('Home');
    assert.deepEqual(await pose(),sideClosed);
    await undoAxis.click();
    assert.equal(await slider.inputValue(),'45');
    assert.deepEqual(await pose(),rearBeforeChange);
    assert.equal(await axis.count(),1);
    await undoAxis.click();
    assert.equal(await undoAxis.count(),0);
    assert.equal(await axis.count(),0);
    assert.equal(await slider.count(),0);
    assert.equal(await page.evaluate(()=>window.testModel.analysis.meshes[0].mesh.visible),true);
    await axisButton.click();
    await chooseEdge(side,true);
    assert.equal(await slider.inputValue(),'0');

    const collisionStatus=page.locator('.collision-status');
    const contacts=page.locator('[data-contact]');
    const anglesWithContact=()=>page.evaluate(()=>{
      const {analysis,hinge,box}=window.testModel;
      return Array.from({length:91},(_,angle)=>angle)
        .filter(angle=>hingeContacts(analysis,hinge,angle,box).length);
    });
    await open('Chest.glb');
    assert.deepEqual(await anglesWithContact(),[]);
    for(const angle of [0,45,90]){
      await slider.fill(String(angle));
      assert.match(await collisionStatus.innerText(),/^بدون برخورد در زاویهٔ /);
      assert.equal(await contacts.count(),0);
    }
    await open('Chest-collision.glb');
    await page.getByRole('heading',{name:'۲ قطعه',exact:true}).waitFor();
    assert.match(await glbStatus(),/^۰ حلقهٔ باز$/);
    const contactAngles=await anglesWithContact();
    assert.ok(contactAngles.includes(45));
    assert.ok(!contactAngles.includes(0)&&!contactAngles.includes(90));
    assert.equal(await slider.inputValue(),'0');
    assert.equal(await contacts.count(),0);
    const collisionClosed=await pose();
    await slider.fill('45');
    assert.match(await collisionStatus.innerText(),/^برخورد در زاویهٔ ۴۵ درجه$/);
    assert.ok(await contacts.count()>0);
    assert.equal(await contacts.first().evaluate(marker=>
      [marker.getAttribute('stroke'),marker.getAttribute('fill')].includes('#ff5364')),true);
    assert.deepEqual((await pose()).body,collisionClosed.body);
    assert.equal(await slider.isEnabled(),true);
    await page.screenshot({path:'work/chest-collision-45.png'});
    await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(),'46');
    await slider.press('End');
    assert.equal(await slider.inputValue(),'90');
    assert.match(await collisionStatus.innerText(),/^بدون برخورد در زاویهٔ ۹۰ درجه$/);
    assert.equal(await contacts.count(),0);
    await slider.press('Home');
    assert.deepEqual(await pose(),collisionClosed);
    await page.getByRole('button',{name:'بازگشت به مکعب'}).click();
    assert.equal(await boundary.count(),4);
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[]);
    const qualityCases=await page.evaluate(()=>{
      function model(vertices,indices){
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices.flat(),3));
        geometry.setIndex(indices);geometry.computeVertexNormals();
        const root=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());
        return {root,analysis:analyzeGLB(root)};
      }
      const vertices=[],indices=[];
      for(let y=0;y<5;y++)for(let x=0;x<5;x++)vertices.push([x,y,0]);
      for(let y=0;y<4;y++)for(let x=0;x<4;x++){
        if(x===1&&y===1)continue;
        const a=y*5+x;indices.push(a,a+1,a+6,a,a+6,a+5);
      }
      const sheet=model(vertices,indices);
      const rings=[-2,2].flatMap(y=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>[x,y,z]));
      const sides=[];
      for(let i=0;i<4;i++){const j=(i+1)%4;sides.push(i,i+4,j+4,i,j+4,j);}
      const tube=model(rings,sides);
      const batchInput=model(vertices,indices.concat(indices.slice(0,3)));
      const saved=captureMeshRepair(batchInput);
      const proposal=modelRepairRecommendations(batchInput.analysis);
      const hole=proposal.tasks.find(task=>task.kind==='hole'&&task.title.includes('۴ رأس'));
      const batch=executeModelRepairPlan(batchInput,proposal.tasks,new Set(['duplicates',hole.id]));
      const batchState={completed:batch.batchReport.completed.length,skipped:batch.batchReport.skipped.length,
        protected:batch.analysis.quality.counts.opening,triangles:batch.analysis.triangleCount,
        undo:undoMeshRepair(batch,saved).analysis.duplicateCount};
      return {before:sheet.analysis.quality.counts,after:autoRepairGLB(sheet).analysis.quality.counts,
        tube:tube.analysis.quality.counts,protected:autoRepairGLB(tube).analysis.triangleCount,batch:batchState};
    });
    assert.deepEqual(qualityCases,{before:{defect:1,review:0,opening:1},after:{defect:0,review:0,opening:1},
      tube:{defect:0,review:0,opening:2},protected:8,batch:{completed:2,skipped:0,protected:1,triangles:32,undo:1}});
    console.log('Offline Chrome checked all 91 angles on both samples. Obstructed sample contacts at:',contactAngles.join(', '));
    console.log('Verified red contact markers, angle status, and slider motion through and beyond contact.');
    console.log('Verified duplicate removal from 14 to 12 triangles, identical original index order, unchanged positions/normals/UV, matching rendered cube, and retention of overlaps with different UV.');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
