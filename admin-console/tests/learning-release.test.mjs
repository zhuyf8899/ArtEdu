import test from 'node:test';
import assert from 'node:assert/strict';
import {planSuggestion,prerequisiteHints} from '../src/morph/personalPlan.js';
import {courseResources,filterCourseResources} from '../src/morph/learningCatalogModel.js';
import {atomicCourseProgress,atomicStepLabel} from '../src/atomicModel.js';
import {readPreviewBlob} from '../src/documentPreview.js';

const atom={id:'a',kind:'teaching',title:'色彩',revision:1,publishedRevision:2};
const items=[atom,{...atom,revision:2},{...atom,id:'b',revision:2,title:'图表'},
 {...atom,id:'c',revision:2,readiness:'outline'}, {...atom,id:'d',revision:2,kind:'reflection'},
 {id:'course',kind:'course',revision:1,publishedRevision:1,title:'信息图表设计',steps:[
 {atomId:'a',revision:1},{atomId:'b',revision:2,prerequisites:['a']},
 {atomId:'c',revision:2},{atomId:'d',revision:2},{atomId:'a',revision:1},{atomId:'missing',revision:1}]}];

test('plans use the pinned teaching revision, skipping outlines, missing versions, reflections and duplicates',()=>{
 const plan=planSuggestion(items,'我想学习信息图表设计');
 assert.deepEqual(plan.steps,[items[0],items[2]]);
 assert.equal(prerequisiteHints(plan.course,plan.steps,items).size,0);
 assert.equal(prerequisiteHints(plan.course,[items[2],items[0]],items).get('b'),'色彩');
 assert.deepEqual(planSuggestion(items,'色彩').steps,[items[1]]);
 assert.deepEqual(planSuggestion(items,'','a',1).steps,[items[0]]);
 assert.deepEqual(planSuggestion(items,'','c',2).steps,[]);
});
test('available, partial and outline catalogs are disjoint and retain historical completions',()=>{
 const resources=courseResources([], [undefined,'partial','outline'].map((readiness,i)=>({...items.at(-1),id:String(i),readiness,required:2,completed:i})));
 for (const [i,availability] of ['available','partial','outline'].entries()){
   const {items:visible}=filterCourseResources(resources,{availability});
   assert.deepEqual(visible.map(r=>r.item.id),[String(i)]);
   assert.equal(visible[0].progress,50*i);
 }
 const first={required:true,available:true,readiness:'outline'};
 const next={available:true,required:true};
 assert.equal(atomicCourseProgress([first,next]).next,next);
 assert.equal(atomicCourseProgress([first]).next,null);
 assert.match(atomicStepLabel({...first,stage:'completed'}),/历史/);
});
test('short attachment throttling retries once, long throttling reports the server delay, abort cancels retry',async t=>{
 const original=globalThis.location;
 globalThis.location={origin:'https://example.test'};
 t.after(()=>{globalThis.location=original;});
 let delay=0;
 const mock=t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429,headers:{'retry-after':String(delay)}}));
 await assert.rejects(readPreviewBlob('/api/file'),/频繁/);
 assert.equal(mock.mock.callCount(),2);
 delay=45;
 await assert.rejects(readPreviewBlob('/api/file'),/45 秒/);
 assert.equal(mock.mock.callCount(),3);
 delay=3;
 const controller=new AbortController();
 const load=readPreviewBlob('/api/file',controller.signal);
 setTimeout(()=>controller.abort(),20);
 await assert.rejects(load,{name:'AbortError'});
 assert.equal(mock.mock.callCount(),4);
});

test('atom editor applies the current teaching upload limit and accepts files at the boundary',async()=>{
 const {selectAtomicAttachments}=await import('../src/atomicAttachments.js');
 const videoBytes=25*1024*1024;
 const result=selectAtomicAttachments([], [{name:'small.webm',size:videoBytes},{name:'large.mp4',size:videoBytes+1}],0,{videoBytes});
 assert.equal(result.entries.length,1);
 assert.match(result.errors[0],/25 MiB/);
});
