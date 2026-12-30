const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

async function run(){
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   const page=await browser.newPage({offline:true,viewport:{width:1920,height:1000}});
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(pathToFileURL(resolve(process.argv[2]??'outputs/Cube.html')).href);
   await page.locator('#model-file').setInputFiles(resolve(process.argv[3]??'outputs/Train-damaged.glb'));
   await page.getByText('Train-damaged.glb',{exact:true}).waitFor();
   const viewport=page.locator('.viewport .view');
   const canvas=viewport.locator('canvas');
   const controls=page.getByLabel('نمای سه‌بعدی GLB',{exact:true});
   async function fillsFrame(){
     await page.waitForFunction(()=>{
       const canvas=document.querySelector('.viewport canvas');
       const svg=document.querySelector('svg[aria-label="نمای سه‌بعدی GLB"]');
       if(!canvas||!svg)return false;
       const gl=canvas.getContext('webgl2');
       if(!gl)return false;
       const [x,y,w,h]=gl.getParameter(gl.VIEWPORT);
       const {width,height}=svg.getBoundingClientRect(),view=svg.viewBox.baseVal;
       return x===0&&y===0&&w===gl.drawingBufferWidth&&h===gl.drawingBufferHeight&&
         Math.abs(view.width/view.height-width/height)<.002;
     });
   }
   async function pixels(){
     const shot=(await canvas.screenshot()).toString('base64');
     return page.evaluate(async data=>{
       const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
       const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
       const c=canvas.getContext('2d');c.drawImage(image,0,0);
       const {data:bytes,width,height}=c.getImageData(0,0,canvas.width,canvas.height);
       let black=0,lit=0;
       for(let y=Math.round(height*.16);y<height*.84;y++)for(let x=Math.round(width*.16);x<width*.84;x++){
         const i=(y*width+x)*4;
         if(Math.max(bytes[i],bytes[i+1],bytes[i+2])<8)black++;
         if(Math.min(bytes[i],bytes[i+1],bytes[i+2])>48)lit++;
       }
       return {black,lit};
     },shot);
   }
   await fillsFrame();
   const views=[await pixels()];
   for(let i=0;i<12;i++)await controls.press('ArrowRight');
   views.push(await pixels());
   for(let i=0;i<12;i++)await controls.press('ArrowRight');
   views.push(await pixels());
   for(const view of views){
     assert.ok(view.lit>10000,JSON.stringify(view));
     assert.ok(view.black<20,JSON.stringify(view));
   }
   await viewport.hover();
   await page.mouse.wheel(0,-1100);
   await fillsFrame();
   await page.setViewportSize({width:920,height:1100});
   await fillsFrame();
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({views,fullViewportAtZoomAndResize:true}));
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
