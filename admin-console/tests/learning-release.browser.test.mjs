import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';

const puppeteer=createRequire(new URL('../../apps/api/package.json',import.meta.url))('puppeteer-core');
test('tools render, mobile navigation and graph open, saved plan retains revisions and edited order',{timeout:90000},async t=>{
 const server=await createServer({root:fileURLToPath(new URL('..',import.meta.url)),configFile:false,plugins:[react()],
  optimizeDeps:{entries:['tests/fixtures/learning-release.html']},server:{host:'127.0.0.1',hmr:false,port:0}});
 t.after(()=>server.close());
 await server.listen();
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,200));});
 await page.setViewport({width:375,height:740});
 await page.goto(server.resolvedUrls.local[0]+'tests/fixtures/learning-release.html');
 await page.waitForSelector('.personal-plan article');
 assert.ok(await page.evaluate(()=>document.body.innerText.includes('专项技能工具')));
 assert.equal(await page.$$eval('.plan-columns section:first-child article',xs=>xs.length),2);
 for(const width of [360,390,768,1024,1440]){
  await page.setViewport({width,height:780});
  const bounds=await page.evaluate(()=>({
    nav:document.querySelector('.site-nav').scrollWidth,
    body:document.documentElement.scrollWidth,
    menu:!!document.querySelector('.compact-trigger').offsetWidth,
  }));
  assert.ok(bounds.nav<=width+1 && bounds.body<=width+1,JSON.stringify({width,...bounds}));
  assert.equal(bounds.menu,width<=1120);
 }
 await page.setViewport({width:375,height:740});
 await page.click('.compact-trigger');
 await page.click('#compact-navigation a[href="/community"]');
 assert.equal(await page.evaluate(()=>window.visited),'/community');
 await page.click('.network-enlarge');
 await page.waitForSelector('.network-dialog[open]');
 await page.keyboard.press('Escape');
 await page.waitForSelector('.network-dialog',{hidden:true});
 await page.click('.plan-columns section:first-child article:last-of-type button');
 await page.click('[aria-label="上移配色"]');
 await page.click('.personal-plan footer button');
 await page.waitForFunction(()=>window.submitted);
 assert.deepEqual(await page.evaluate(()=>window.submitted.steps),[{id:'b',revision:2},{id:'a',revision:2}]);
 await page.waitForSelector('.authoring-picker-results button');
 await page.click('.authoring-picker-results button');
 assert.deepEqual(await page.evaluate(()=>window.edited),[{atomId:'a',revision:2,required:true,task:'习作',context:'原要求',prerequisites:[]}]);
 assert.deepEqual(errors,[]);
});
