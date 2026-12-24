import test from 'node:test';
import assert from 'node:assert/strict';
import {textCopy} from '../src/conversationCopy.js';
import {videoKey,validPosition} from '../src/videoProgress.js';
import {rankCaseAtoms} from '../src/caseAtomMatches.js';
import {lessonFor,lessonDrafts} from '../src/outlineLessons.js';

test('文字副本排除文件、记忆、内部状态、失败和未结束的消息',()=>{
 const copy=textCopy({title:'草稿',memory:'private',messages:[
  {role:'user',content:'问题\n\n📎 已附参考文件：private.txt',attachment:{fileName:'private.txt'}},
  {role:'assistant',streaming:true,content:'未结束'},{role:'assistant',failed:true,content:'错误'},
  {role:'system',content:'private'},{role:'assistant',content:'答案',delivery:{secret:true}}]});
 assert.deepEqual(copy,{title:'草稿',messages:[{role:'user',text:'问题'},{role:'assistant',text:'答案'}]});
 assert.throws(()=>textCopy({messages:[]}),/没有/);
 assert.throws(()=>textCopy({messages:Array(5).fill({role:'assistant',content:'多'.repeat(20000)})}),/超出/);
});

test('续播按账号和附件分开，忽略无效、片头和近结尾位置',()=>{
 assert.notEqual(videoKey('u','case','a'),videoKey('v','case','a'));
 assert.notEqual(videoKey('u','case','a'),videoKey('u','atom','a'));
 assert.equal(videoKey('','case','a'),'');
 for(const time of [-1,0,4,55,61,Infinity,NaN])assert.equal(validPosition(time,60),0);
 assert.equal(validPosition(22.5,60),22);
 assert.equal(validPosition(22,Infinity),0);
});

test('关联只推荐当前发布的教学原子，允许按教师查找且不重复添加',()=>{
 const atom={kind:'teaching',revision:2,publishedRevision:2,title:'配色',id:'a'};
 const items=[{...atom,revision:1},{...atom,kind:'reflection'},atom,{...atom,id:'b',title:'构图',teacherName:'老师乙',tools:['Figma']}];
 const form={atomIds:[],tags:'配色'};
 assert.deepEqual(rankCaseAtoms(items,form,{}).map(a=>a.id),['a']);
 assert.deepEqual(rankCaseAtoms(items,form,{},'老师乙').map(a=>a.id),['b']);
 assert.deepEqual(rankCaseAtoms(items,{...form,atomIds:['a']},{}),[]);
 assert.equal(rankCaseAtoms(items,form,{tools:'figma'})[1].id,'b');
});

test('补充练习仅供对应大纲编辑，不自动变更发布和学习状态',()=>{
 assert.equal(lessonFor({title:'数据声音化'}),null);
 for(const title of Object.keys(lessonDrafts)){
  const data=lessonFor({title,readiness:'outline'});
  assert.ok(data.content.includes(title)&&data.content.includes(data.exercise));
  assert.equal('readiness' in data,false);
 }
});
