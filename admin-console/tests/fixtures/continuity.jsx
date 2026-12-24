import React from 'react';
import {createRoot} from 'react-dom/client';
import {FeedbackProvider} from '../../src/FeedbackCenter.jsx';
import {AccountBookmarks,SavedResources} from '../../src/morph/AccountBookmarks.jsx';
import {AtomicParticleCard} from '../../src/morph/AtomicParticles.jsx';
import {CaseAtomPicker} from '../../src/CaseAtomPicker.jsx';
import {ConversationCopies} from '../../src/ConversationCopies.jsx';
import {OutlineGuide} from '../../src/OutlineGuide.jsx';
import {CaseStoryView} from '../../src/CaseStoryView.jsx';
import '../../src/styles.css';
import '../../src/case-story.css';
import '../../src/atomic-learning.css';

const atom={id:'a',kind:'teaching',status:'published',title:'数据声音化',revision:2,publishedRevision:2,minutes:30};
const initial={title:atom.title,readiness:'outline',content:'已列入课程大纲，详细内容待补充'};
localStorage.setItem('artedu:tool-bookmark:test:t','1');
localStorage.setItem('artedu:tool-bookmark:other:t','1');
localStorage.setItem('artedu:video:test:case:v','35');
let items=[];
window.fetch=async (url,init)=>{
 if(url.endsWith('/atomic/case-candidates'))return Response.json({items:[atom]});
 if(init.headers['X-Learning-Account']!=='test')throw Error('Unexpected account');
 if(url.endsWith('/bookmarks')){
  if(init.method==='POST'){
   const {targets,saved}=JSON.parse(init.body);
   items=saved?items.concat(targets.map(t=>({...t,title:t.id==='t'?'工具示例':atom.title}))):items.filter(t=>!targets.some(x=>x.id===t.id));
   return Response.json(saved?{items:targets}:{ok:true});
  }
  return Response.json({items});
 }
 if(url.endsWith('/conversation-copies')){
  if(init.method==='POST'){
   window.copy=JSON.parse(init.body);
   return Response.json({id:'copy'});
  }
  return Response.json({items:window.copy?[{id:'copy',title:window.copy.title,count:1,createdAt:Date.now()}]:[]});
 }
 if(url.endsWith('/conversation-copies/copy')){
  if(init.method==='DELETE'){window.copy=null;return Response.json({ok:true});}
  return Response.json(window.copy);
 }
 throw Error(url);
};
function View(){
 const [atomIds,setIds]=React.useState([]);
 const [payload,setPayload]=React.useState(initial);
 return <FeedbackProvider>
   <AccountBookmarks accountId="test">
    <AtomicParticleCard item={atom} accountId="test" onOpen={()=>{}}/>
    <SavedResources onNavigate={()=>{}}/>
   </AccountBookmarks>
   <CaseAtomPicker form={{atomIds,title:atom.title}} labels={{}} existing={[]} onChange={setIds}/>
   <ConversationCopies accountId="test" current={{userId:'test',title:'测试对话',messages:[{role:'user',content:'测试'}]}} onRestore={item=>{window.restored=item;}}/>
   <OutlineGuide initial={initial} payload={payload} onApply={draft=>{setPayload(draft);window.draft=draft;}}/>
   <CaseStoryView accountId="test" work={{title:'测试',assets:[{id:'v',asset_type:'video'}]}}/>
 </FeedbackProvider>;
}
createRoot(document.getElementById('root')).render(<View/>);
