import test from 'node:test';
import assert from 'node:assert/strict';
import { LearningService } from './learning.service';
import { atomicPlanSchema } from './learning.contracts';
import { AtomicService } from '../atomic/atomic.service';
import type { Actor } from '../auth/auth.service';
import type { DatabaseService } from '../database/database.service';

const actor={id:'tester'} as Actor;
const steps=[{id:'alpha',revision:2},{id:'beta',revision:1},{id:'gamma',revision:3}];
const plan={title:'我的课程',steps};

function database(query:(sql:string,args:unknown[])=>unknown) {
 return {transaction: (run:Function)=>run({query})} as unknown as DatabaseService;
}
test('personal plan rejects duplicate atoms, missing versions, excess length and impersonation',()=>{
 assert.ok(atomicPlanSchema.safeParse(plan).success);
 for (const input of [{...plan,steps:[]},{...plan,steps:[...steps,{id:'alpha',revision:1}]},
   {...plan,steps:[{id:'alpha'}]},{...plan,steps:Array.from({length:51},(_,i)=>({id:String(i),revision:1}))},{...plan,userId:'other'}]) {
   assert.equal(atomicPlanSchema.safeParse(input).success,false);
 }
});
test('save follows the submitted order, retains pending tasks and rejects unavailable versions before writing',async()=>{
 const saved:unknown[][]=[];
 let valid=true;
 const service=new LearningService(database((sql,args)=>{
  if(sql.includes('jsonb_to_recordset')) {
   assert.equal(args[0],actor.id);
   assert.match(sql,/readiness.*DISTINCT FROM 'outline'/);
   return {rowCount:valid?3:2,rows:steps.slice().reverse().map(s=>({...s,title:s.id,pending:s.id==='beta'}))};
  }
  if(sql.includes('max(sort_order)'))return {rows:[{last:6}]};
  if(sql.includes('INSERT'))saved.push(args);
 }));
 assert.deepEqual(await service.saveAtomicPlan(actor,plan),{added:2,existing:1});
 assert.deepEqual(saved.map(a=>[a[1],...a.slice(3)]),[['tester','alpha',2,7],['tester','gamma',3,9]]);
 valid=false;
 await assert.rejects(service.saveAtomicPlan(actor,plan),/未开放/);
 assert.equal(saved.length,2);
});
test('outlines only allow recording read, not practice submission or self-completion',async()=>{
 const writes:unknown[]=[];
 const service=new AtomicService(database((sql,args)=>{
  if(sql.includes('FROM atomic_nodes'))return {rows:[{kind:'teaching'}]};
  if(sql.includes('FROM atomic_versions'))return {rows:[{status:'published',payload:{readiness:'outline',completion:'read'}}]};
  if(sql.includes('INSERT'))writes.push(args[3]);
 }),null!);
 const progress=(action:string)=>service.progress(actor,'alpha',{revision:2,action,submission:''});
 await assert.rejects(progress('complete'),/大纲/);
 await assert.rejects(progress('submit'),/大纲/);
 await progress('read');
 assert.deepEqual(writes,['read']);
});

test('course-specific tasks also respect the pinned outline version',async()=>{
 const service=new AtomicService(database((sql,args)=>{
  if(sql.includes('FROM atomic_nodes'))return {rows:[{kind:args[0]==='course'?'course':'teaching'}]};
  if(sql.includes('SELECT payload FROM'))return {rows:[{payload:{steps:[{atomId:'a',revision:3,task:'练习'}]}}]};
  if(sql.includes('AS readiness')){
   assert.deepEqual(args,['a',3]);
   return {rows:[{readiness:'outline'}]};
  }
  throw Error('unexpected write');
 }),null!);
 await assert.rejects(service.task(actor,'course',{revision:1,atomId:'a',submission:'习作'}),/正式开放/);
});

test('an outline cannot be converted to formal content by changing its flag alone',async()=>{
 const payload={title:'示例原子',summary:'一段原子简介',objective:'可验证的学习目标',content:'这是原先的知识大纲，等待补充正文。',minutes:10,knowledge:[],completion:'read'};
 const service=new AtomicService(database(sql=>{
  if(sql.includes('FROM atomic_nodes'))return {rows:[{kind:'teaching',owner_id:actor.id}]};
  if(sql.includes('FROM atomic_versions'))return {rows:[{revision:1,status:'published',payload:{...payload,readiness:'outline'}}]};
  throw Error('unexpected write');
 }),null!);
 await assert.rejects(service.save({...actor,roles:['teacher']},'alpha',{expectedRevision:1,payload}),/补充学习正文/);
});
