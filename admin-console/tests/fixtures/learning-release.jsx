import React from 'react';
import {createRoot} from 'react-dom/client';
import {FeedbackProvider} from '../../src/FeedbackCenter.jsx';
import {MorphNav} from '../../src/morph/MorphChrome.jsx';
import {WorkflowStudio} from '../../src/WorkflowStudio.jsx';
import {AtomicCourseBuilder} from '../../src/AtomicCourseBuilder.jsx';
import {PersonalPlan} from '../../src/morph/PersonalPlan.jsx';
import {AtomicReferenceNetwork} from '../../src/morph/AtomicReferenceNetwork.jsx';
import '../../src/styles.css';
import '../../src/atomic-learning.css';
import '../../src/morph/platform-unified.css';
import '../../src/morph/november-design.css';

const atom={id:'a',kind:'teaching',title:'信息图表设计基础',direction:'可视化',revision:2,publishedRevision:2,minutes:30};
const nodes=[atom,{...atom,id:'b',title:'配色'},{...atom,id:'c',title:'大纲',readiness:'outline'}];
window.fetch=async (url,init)=>{
 if(url.includes('/atomic/catalog?'))return Response.json({items:nodes,total:nodes.length});
 if(url.endsWith('/atomic/network'))return Response.json({items:nodes,total:nodes.length});
 if(url.endsWith('/learning-space/atomic-plan')){
   window.submitted=JSON.parse(init.body);
   return Response.json({added:2,existing:0});
 }
 return Response.json({items:[]});
};
function CourseDraft(){
 const [steps,setSteps]=React.useState([{atomId:'a',revision:1,required:true,task:'习作',context:'原要求',prerequisites:[]}]);
 return <AtomicCourseBuilder steps={steps} initialSteps={[{...steps[0],revision:1,title:'原节点',readiness:'outline'}]} onChange={next=>{window.edited=next;setSteps(next);}}/>;
}
const onNavigate=url=>{window.visited=url;};
createRoot(document.getElementById('root')).render(<FeedbackProvider>
 <div className="portal-shell morph-v17">
  <MorphNav account={{id:'test',shortName:'测',name:'测试',roles:['student']}} section="studio" onNavigate={onNavigate}/>
  <main>
   <WorkflowStudio accountId="test" variant="morph" onNavigate={onNavigate} onNotice={()=>{}}/>
   <PersonalPlan topic="信息图表设计" onNavigate={onNavigate}/>
   <AtomicReferenceNetwork edition="november" accountId="test" onNavigate={onNavigate}/>
   <CourseDraft/>
  </main>
 </div>
</FeedbackProvider>);
