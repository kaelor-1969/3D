const {chromium}=require(process.env.CUBE_PLAYWRIGHT_PATH??'playwright');

// Legacy fixtures intentionally replace the model between scenarios.
// Tests that exercise discard prompts use Playwright directly.
module.exports={chromium:{async launch(options){
  const browser=await chromium.launch(options);
  const open=browser.newPage.bind(browser);
  browser.newPage=async (...args)=>{
    const page=await open(...args);
    page.on('dialog',dialog=>dialog.accept());
    return page;
  };
  return browser;
}}};
