import assert from 'node:assert/strict';
import test from 'node:test';
import {bookmarkChange, conversationCopy} from './learning.contracts';
import {LearningController} from './learning.controller';
import type {AuthService} from '../auth/auth.service';
import type {LearningService} from './learning.service';
import type {FastifyRequest} from 'fastify';
import {workInputSchema} from '../studio/studio.contracts';

test('拒绝附件、系统消息、越权字段和超额对话',()=>{
 const msg={text:'hello',role:'user'};
 const data={title:'草稿',messages:[msg]};
 assert.ok(conversationCopy.safeParse(data).success);
 for(const obj of [{...data,userId:'x'},{...data,messages:[{...msg,attachment:{}}]},
  {...data,messages:[{...msg,role:'system'}]},{...data,messages:Array(101).fill(msg)},
  {...data,messages:Array(2).fill({...msg,text:'字'.repeat(50000)})}]){
  assert.equal(conversationCopy.safeParse(obj).success,false);
 }
});

test('收藏和案例教学关联限制批量数量及类型，兼容已有案例',()=>{
 const change={saved:true,targets:[{kind:'atom',id:'a'}]};
 assert.ok(bookmarkChange.safeParse(change).success);
 assert.equal(bookmarkChange.safeParse({...change,targets:[{kind:'user',id:'x'}]}).success,false);
 assert.equal(bookmarkChange.safeParse({...change,targets:Array(101).fill(change.targets[0])}).success,false);
 const work={title:'案例',summary:'摘要',discipline:'设计'};
 assert.equal(workInputSchema.parse(work).atomIds,undefined);
 assert.deepEqual(workInputSchema.parse({...work,atomIds:[]}).atomIds,[]);
 assert.equal(workInputSchema.safeParse({...work,atomIds:Array(13).fill('a')}).success,false);
});

test('切换登录账号后旧页面无法读取或上传个人数据',async()=>{
 const api=new LearningController({bookmarks:async()=>({items:[]})} as unknown as LearningService,
  {getActor:async()=>({id:'B'})} as unknown as AuthService);
 const req=(id:string)=>({headers:{'x-learning-account':id}} as unknown as FastifyRequest);
 await assert.rejects(api.copies(req('A')),/账号已切换/);
 await assert.rejects(api.saveCopy(req('A'),{}),/账号已切换/);
 await assert.rejects(api.changeBookmarks(req('A'),{}),/账号已切换/);
 assert.deepEqual(await api.bookmarks(req('B')),{items:[]});
});
