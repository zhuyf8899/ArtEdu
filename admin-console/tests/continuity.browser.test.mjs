import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';

const puppeteer=createRequire(new URL('../../apps/api/package.json',import.meta.url))('puppeteer-core');
test('账号收藏、关联教学原子、对话副本、大纲和视频续播',{timeout:90000},async t=>{
 const server=await createServer({root:fileURLToPath(new URL('..',import.meta.url)),configFile:false,plugins:[react()],
  optimizeDeps:{entries:['tests/fixtures/continuity.html']},server:{host:'127.0.0.1',hmr:false,port:0}});
 t.after(()=>server.close());
 await server.listen();
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,200));});
 await page.setViewport({width:375,height:740});
 await page.goto(server.resolvedUrls.local[0]+'tests/fixtures/continuity.html');
 page.setDefaultTimeout(6000);
 const click=async selector=>{await page.waitForSelector(selector,{visible:true});await page.click(selector);};
 await click('.saved-resources>button:enabled');
 await page.waitForSelector('[aria-label="取消收藏 工具示例"]');
 assert.deepEqual(await page.evaluate(()=>['test','other'].map(id=>localStorage.getItem('artedu:tool-bookmark:'+id+':t'))),[null,'1']);
 await click('.particle-course-card [aria-pressed="false"]:enabled');
 await click('[aria-label="取消收藏 数据声音化"]:enabled');
 await page.waitForSelector('.particle-course-card [aria-pressed="false"]:enabled');
 await click('.case-atom-picker summary');
 await click('.case-atom-picker section button');
 await page.waitForFunction(()=>document.querySelector('.case-atom-picker summary').textContent.includes('1/12'));
 await click('.continuity-action');
 await click('dialog[open]>button:enabled');
 await click('.feedback-dialog button:last-child');
 await click('dialog[open] article button:first-of-type:enabled');
 await page.waitForFunction(()=>window.restored);
 assert.deepEqual(await page.evaluate(()=>window.restored.messages),[{role:'user',content:'测试'}]);
 await click('.continuity-action');
 await click('dialog[open] article button:last-child:enabled');
 await click('.feedback-dialog button:last-child');
 await page.waitForFunction(()=>window.copy===null);
 await click('dialog[open] header button:enabled');
 await click('.outline-guide summary');
 await click('.outline-guide button');
 assert.equal(await page.evaluate(()=>window.draft.readiness),'outline');
 // Simulate metadata and media events without fetching network assets.
 await page.evaluate(()=>{
  const video=document.querySelector('video');
  Object.defineProperties(video,{duration:{value:100},currentTime:{value:0,writable:true},play:{value:async()=>video.dispatchEvent(new Event('play'))}});
  video.dispatchEvent(new Event('loadedmetadata'));
 });
 await page.waitForFunction(()=>document.querySelector('.case-seek-actions')?.textContent.includes('0:35'));
 await click('.case-seek-actions button');
 assert.equal(await page.$eval('video',v=>v.currentTime),35);
 await page.$eval('video',v=>{v.currentTime=66;v.dispatchEvent(new Event('pause'));});
 assert.equal(await page.evaluate(()=>localStorage.getItem('artedu:video:test:case:v')),'66');
 assert.deepEqual(errors,[]);
});
