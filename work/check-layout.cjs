const assert=require('node:assert/strict');
const {chromium}=require('C:/Users/ASUS/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
 try{
   for(const [label,width,height] of [['desktop',1440,900],['mobile',390,844],['narrow',320,700]]){
     const page=await browser.newPage({offline:true,viewport:{width,height},isMobile:width<761,hasTouch:width<761});
     const errors=[];
     page.on('pageerror',error=>errors.push(error.message));
     await page.goto(pathToFileURL(resolve('outputs/Cube.html')).href);
     await page.getByRole('heading',{name:'نمای سه‌بعدی'}).waitFor();
     assert.equal(await page.evaluate(()=>navigator.onLine),false);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     if(label==='desktop')await page.screenshot({path:'work/ui-desktop-cube.png'});
     const chooser=page.waitForEvent('filechooser');
     await page.getByRole('button',{name:'وارد کردن GLB',exact:true}).click();
     await (await chooser).setFiles(resolve('outputs/Chair-damaged.glb'));
     await page.getByText('Chair-damaged.glb',{exact:true}).waitFor();
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     if(label!=='narrow')await page.screenshot({path:'work/ui-'+label+'-chair.png',fullPage:label==='mobile'});
     await page.getByRole('button',{name:'اصلاح خودکار',exact:true}).click();
     await page.getByText('بعد از اصلاح: ۱ حلقهٔ باز، ۰ مثلث تکراری',{exact:true}).waitFor();
     await page.getByRole('button',{name:'واگرد آخرین اصلاح',exact:true}).click();
     assert.equal(await page.locator('[data-boundary]').count(),4);
     assert.deepEqual(errors,[]);
     console.log(label+' passed');
     await page.close();
   }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
