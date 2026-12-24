import {OutlineGuide} from './OutlineGuide.jsx';
import {useVideoProgress} from './videoProgress.js';
import { useEffect,useRef,useState } from 'react';
import { ArrowRight,ArrowLeft,Plus,CheckCircle,Stack,BookOpen,GitBranch,MagnifyingGlass } from '@phosphor-icons/react';
import { atomicRequest,uploadAtomicFile } from './services/adminApi.js';
import { TrialLesson } from './morph/TrialLesson.jsx';
import { AiMarkdown } from './AiMarkdown.js';
import { DocumentPreviewDialog } from './DocumentPreview.jsx';
import { useFeedback } from './FeedbackCenter.jsx';
import { atomicStatus,atomicKinds,atomicAuthoringActions,canReviewAtomic,atomicSourceTitle,learningStage,atomicStepLabel,atomicCourseProgress,atomicUrl } from './atomicModel.js';
import './atomic-learning.css';
import { atomicAttachmentAccept,selectAtomicAttachments,saveAtomicAttachments } from './atomicAttachments.js';
import { returnContext,withReturnTarget } from './resourceContext.js';
import { AtomicKnowledgeBindings } from './AtomicKnowledgeBindings.jsx';
import {AtomicParticlesHeader,AtomicCourseNetwork,AtomicDirectionFilters,AtomicParticleCard,AtomicCatalogTools} from './morph/AtomicParticles.jsx';
import {HandoffSeriesView,handoffSeriesId} from './morph/HandoffSeriesView.jsx';
import {LearningNavigation,LearningNetworkPanel} from './morph/AtomicParticles.jsx';
import {UnifiedCourseCatalog} from './morph/UnifiedCourseCatalog.jsx';
import {atomicDirections} from './morph/atomicParticlesModel.js';
import {AtomicCourseBuilder} from './AtomicCourseBuilder.jsx';
import {ContentLifecycleDialog} from './AdminContentTools.jsx';
const emptyAtom={direction:'设计基础',title:'',summary:'',objective:'',content:'',minutes:15,knowledge:[],tools:[],completion:'read',exercise:'',source:'',assetIds:[]};
const tabs=[['legacy','课程库'],['atoms','学习原子库'],['courses','完整课程'],['learning','我的原子学习'],['mine','我的贡献']];
const queryFor=(view,q,page,direction='',stage='')=>`/catalog?${new URLSearchParams({view,query:q,page:String(page),...(direction?{direction}:{}),...(stage?{stage}:{})})}`;
export function AtomicLearningHub({account,library='',nodeId='',revision='',legacy,legacyCourseId='',onNavigate,reviewOnly=false,onReviewTotal,onReviewed}){
 const view=library==='legacy'&&!legacyCourseId?'courses':library||'atoms',{canTeach:teacher,canReflect}=atomicAuthoringActions(account.roles,view),reviewer=canReviewAtomic(account.roles);
 const {notify,confirmAction}=useFeedback();const [query,setQuery]=useState(''),[search,setSearch]=useState(''),[page,setPage]=useState(1),[items,setItems]=useState([]),[total,setTotal]=useState(0),[detail,setDetail]=useState(null),[editor,setEditor]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[serial,setSerial]=useState(0),[submissions,setSubmissions]=useState([]);
 const lock=useRef(false),editorLeaving=useRef(false),[preview,setPreview]=useState(null);
 const [editorDirty,setEditorDirty]=useState(false);
 const [lifecycleTarget,setLifecycleTarget]=useState(null);
 const [direction,setDirection]=useState(''),[stage,setStage]=useState(''),[facets,setFacets]=useState({});
 const context=reviewOnly?{to:''}:returnContext();
 const parentCourse=reviewOnly?null:new URLSearchParams(window.location.search).get('fromCourse');
 const parentRevision=reviewOnly?null:new URLSearchParams(window.location.search).get('fromRevision');
 useEffect(()=>{
  if(!editor||!editorDirty)return;
  const guard=event=>{if(editorLeaving.current)return;event.preventDefault();if(lock.current){notify('正在保存草稿或上传附件，请等待完成后再离开。','info');return;}confirmAction({title:'离开编辑？',message:'未保存的输入和待上传附件将丢失。已保存草稿与成功附件不会被删除。'}).then(yes=>{if(yes)event.detail.resume();});};
  const unload=event=>{event.preventDefault();event.returnValue='';};
  window.addEventListener('artedu:before-navigate',guard);window.addEventListener('beforeunload',unload);
  return()=>{window.removeEventListener('artedu:before-navigate',guard);window.removeEventListener('beforeunload',unload);};
 },[editor,editorDirty,confirmAction,notify]);
 const refresh=()=>setSerial(v=>v+1);
 useEffect(()=>{
  if(editor||nodeId||view==='legacy'||view==='grading')return;
  const sync=()=>{if(!lock.current&&document.visibilityState==='visible')setSerial(v=>v+1);};
  window.addEventListener('focus',sync);document.addEventListener('visibilitychange',sync);
  return()=>{window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',sync);};
 },[editor,nodeId,view]);
 useEffect(()=>{setEditor(null);setDetail(null);},[library,nodeId,revision,account.id]);
 useEffect(()=>{const initial=new URLSearchParams(window.location.search).get('query')||'';setQuery(initial);setSearch(initial);setPage(1);setDirection('');setStage('');setFacets({});},[library,account.id,new URLSearchParams(window.location.search).get('query')]);
 useEffect(()=>{if(view==='legacy'||view==='courses'&&!nodeId&&!editor)return;let active=true;setLoading(true);setError('');
  const fetchData=nodeId?atomicRequest(`/nodes/${encodeURIComponent(nodeId)}${revision?'?revision='+encodeURIComponent(revision):''}`):view==='grading'?atomicRequest('/submissions'):atomicRequest(queryFor(view,search,page,direction,stage));
  fetchData.then(data=>{if(!active)return;if(nodeId)setDetail(data);else if(view==='grading')setSubmissions(data.items);else{setItems(data.items);setTotal(data.total);setFacets(data.facets||{});if(view==='review'&&!search&&!direction&&!stage&&page===1)onReviewTotal?.(data.total);if(!data.items.length&&page>1)setPage(1);}}).catch(e=>{if(active){setError(e.message);setItems([]);setDetail(null);}}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};
 },[view,nodeId,revision,search,page,direction,stage,serial,account.id,onReviewTotal]);
 const act=async(work,message)=>{if(lock.current)return;lock.current=true;setBusy(true);try{await work();if(message)notify(message);refresh();}catch(e){notify(e.message,'error');}finally{lock.current=false;setBusy(false);}};
 const go=(id,rev,target=view)=>onNavigate(atomicUrl(id,rev,target));
 const create=(kind,parentId)=>{setEditorDirty(false);setEditor({kind,parentId,parentTitle:atomicSourceTitle(parentId,detail),payload:kind==='course'?{title:'',summary:'',steps:[]}:structuredClone(emptyAtom)});};
 useEffect(()=>{if(!reviewOnly&&teacher&&view==='courses'&&new URLSearchParams(window.location.search).get('compose')==='1')create('course');},[view,teacher,reviewOnly]);
 const persistDraft=(payload,target,parentId=editor.parentId)=>atomicRequest(target.id?`/nodes/${target.id}`:'/nodes',target.id?'PUT':'POST',target.id?{expectedRevision:target.revision,payload}:{kind:editor.kind,...(parentId?{parentId}:{}),payload});
 const finishDraft=result=>{editorLeaving.current=true;setEditor(null);refresh();go(result.id,result.revision,view==='manage'?'manage':'mine');notify(editor.kind==='reflection'?'草稿已保存，预览后可提交审核。':'草稿已保存，预览后可直接发布。');queueMicrotask(()=>{editorLeaving.current=false;});};
 const owner=detail&&(detail.ownerId===account.id||account.roles.includes('admin'));
 const directPublish=owner&&teacher&&detail.kind!=='reflection';
 const publishOrSubmit=()=>act(async()=>{
  const result=await atomicRequest(`/nodes/${detail.id}/submit`,'POST',{revision:detail.revision});
  notify(result.status==='published'?'内容已发布。':'心得已提交审核。');
  onReviewed?.();
 });
 const strictCatalog=!reviewOnly&&!nodeId&&!editor&&view==='atoms';
 const unifiedCatalog=!reviewOnly&&!nodeId&&!editor&&view==='courses';
 const navItems=[...tabs,...(reviewer?[['review','内容审核']]:[]),...(teacher||reviewer?[['grading','练习评价']]:[])];
 if(!reviewOnly&&!editor&&nodeId===handoffSeriesId&&detail?.id===handoffSeriesId&&detail.status==='published'&&detail.revision===1)return <HandoffSeriesView onNavigate={onNavigate}>{owner&&<button className="atomic-button secondary" onClick={()=>setEditor({...detail})}>编辑为新草稿</button>}<AtomicCourse detail={detail} busy={busy} onOpen={(id,rev)=>onNavigate(withReturnTarget(atomicUrl(id,rev)+'&fromCourse='+handoffSeriesId+'&fromRevision='+detail.revision))} onTask={(atomId,submission)=>act(()=>atomicRequest(`/nodes/${detail.id}/tasks`,'POST',{revision:detail.revision,atomId,submission}),'课程任务已提交。')}/></HandoffSeriesView>;
 return <section className={`atomic-hub ${reviewOnly?'container':'atomic-hub--particles'} ${strictCatalog?'atomic-hub--strict':''} ${nodeId||editor?'atomic-hub--detail':''} ${reviewOnly?'atomic-hub--review':''} ${view==='legacy'?'atomic-hub--legacy':''}`}>
  {!reviewOnly&&!editor&&<AtomicParticlesHeader compact/>}
  <div className={reviewOnly?'':'container atomic-workspace'}>
  {!reviewOnly&&<LearningNavigation view={view} navItems={navItems} onNavigate={onNavigate} onCreate={create} teacher={teacher} reviewer={reviewer} busy={busy||Boolean(editor)||Boolean(legacyCourseId)}/>}
  {(strictCatalog||unifiedCatalog)&&<LearningNetworkPanel initiallyExpanded accountId={account.id} serial={serial} onNavigate={onNavigate}/>}
  {!reviewOnly && !nodeId && !editor && view !== 'legacy' && context.to && <button type="button" className="atomic-back" onClick={()=>onNavigate(context.to)}><ArrowLeft size={16}/> {context.label}</button>}
  {unifiedCatalog?<UnifiedCourseCatalog accountId={account.id} onNavigate={onNavigate} serial={serial}/>:view==='legacy'?legacy:editor?<AtomicEditor key={editor.id??editor.kind} initial={editor} busy={busy} onDirty={setEditorDirty} onPersist={persistDraft} onSaved={finishDraft} onBusy={value=>{lock.current=value;setBusy(value);}} onCancel={async()=>{if(!editorDirty||await confirmAction({title:'退出编辑？',message:'未保存的输入和待上传附件将丢失。已保存草稿和成功上传的附件保留在“我的贡献”中。'}))setEditor(null);}}/>:<>
   {strictCatalog&&<AtomicCatalogTools direction={direction} facets={facets} onDirection={value=>{setDirection(value);setPage(1);}} query={query} onQuery={value=>{setQuery(value);setSearch(value);setPage(1);}} stage={stage} onStage={value=>{setStage(value);setPage(1);}} navItems={navItems} onNavigate={onNavigate} onRefresh={refresh} onCreate={create} teacher={teacher} busy={loading||busy}/>}
   {!strictCatalog&&!nodeId&&!['grading','review','manage'].includes(view)&&<div className="particles-filterbar"><AtomicDirectionFilters direction={direction} facets={facets} onChange={value=>{setDirection(value);setPage(1);}}/><label className="particles-progress-filter">学习状态<select aria-label="筛选学习状态" value={stage} onChange={e=>setStage(e.target.value)}><option value="">全部状态</option><option value="not_started">未开始</option><option value="in_progress">学习中</option><option value="completed">已完成</option></select></label></div>}
   {nodeId?<button className="atomic-back" onClick={()=>parentCourse?onNavigate(atomicUrl(parentCourse,parentRevision,'courses')):onNavigate(context.to||'/learning?library='+view)}><ArrowLeft size={16}/> {parentCourse?'返回本课程主线':context.to?context.label:view==='manage'?'返回内容管理':view==='review'?'返回审核队列':'返回'+(view==='courses'?'完整课程':'原子列表')}</button>:!strictCatalog&&<div className="atomic-toolbar"><form onSubmit={e=>{e.preventDefault();setSearch(query);setPage(1);}}><MagnifyingGlass size={18}/><input type="search" aria-label="搜索学习内容" placeholder="搜索原子课程、知识与学习目标" value={query} onChange={e=>setQuery(e.target.value)} maxLength={100}/><button type="submit">搜索</button></form><div>
    {canReflect&&<button className="atomic-button" onClick={()=>create('reflection')}><Plus size={17}/>上传心得</button>}
    <button className="atomic-button secondary" disabled={loading||busy} onClick={refresh}>刷新列表</button>
    {teacher&&!reviewOnly&&<><button className="atomic-button secondary" onClick={()=>create('teaching')}><Plus size={16}/>新建原子</button><button className="atomic-button" onClick={()=>create('course')}><GitBranch size={17}/>编排课程</button></>}
   </div></div>}
   {!nodeId&&view==='learning'&&<p className="atomic-reflection-hint">把自己的理解接到学习分支上：点击“上传心得”，选择关联原子，可填写文字并上传图片、讲义或视频附件。保存草稿不会自动公开。</p>}
   {!nodeId&&view==='review'&&<p className="atomic-reflection-hint">{account.roles.some(r=>['admin','operator'].includes(r))?'处理已提交的原子、课程与学习心得。':'这里显示关联到你所创建原子的待审心得，其他原子由其教师或管理员审核。'}草稿不会进入队列；不能审核自己的内容。审核结果会同步给作者。</p>}
   {error&&<div className="atomic-empty" role="alert"><h2>暂时无法读取学习内容</h2><p>{error}</p><button className="atomic-button" onClick={refresh}>重新加载</button></div>}
   {loading?<p className="atomic-loading" role="status">正在连接学习原子…</p>:!error&&nodeId&&detail?<>
    <article className="atomic-detail"><header><div className="atomic-labels"><span>{atomicKinds[detail.kind]}</span><span>{atomicStatus[detail.status]} · v{detail.revision}</span>{detail.parentId&&<button onClick={()=>go(detail.parentId,undefined,'atoms')}>源原子 ↗</button>}</div><h2>{detail.payload.title}</h2><p>{detail.payload.summary}</p>{detail.kind!=='reflection'&&(detail.payload.teacherName||detail.payload.teacherBio)&&<section aria-label="教师信息"><p>教师：{detail.payload.teacherName||'未填写'}</p>{detail.payload.teacherBio&&<p style={{whiteSpace:'pre-wrap'}}>{detail.payload.teacherBio}</p>}</section>}<div className="atomic-actions">
      {owner&&(detail.status!=='pending_review'||directPublish)&&<button className="atomic-button secondary" onClick={()=>setEditor({...detail})}>{directPublish?'编辑内容':'编辑为新草稿'}</button>}
      {owner&&(detail.status==='draft'||directPublish&&detail.status==='pending_review')&&<button className="atomic-button" disabled={busy} onClick={publishOrSubmit}>{directPublish?(detail.publishedRevision?'发布更新':'直接发布'):'提交审核'}</button>}
    </div>{detail.feedback.length>0&&<p className="atomic-notice">最近审核：{detail.feedback[0].note}</p>}{owner&&detail.status==='rejected'&&<p className="atomic-notice">请点击“编辑为新草稿”，根据审核意见修改后重新提交。新版本将延续原有的关联与附件。</p>}{detail.publishedRevision&&detail.publishedRevision!==detail.revision&&<p className="atomic-notice">当前查看 v{detail.revision}。公开版本为 v{detail.publishedRevision}；已有课程继续引用原版本，学习记录不会被清空。<button onClick={()=>go(detail.id,detail.publishedRevision)}>查看公开版本</button></p>}</header>
    {detail.kind==='course'?<AtomicCourse detail={detail} busy={busy} onOpen={(id,rev)=>onNavigate(atomicUrl(id,rev,'atoms')+'&fromCourse='+encodeURIComponent(detail.id)+'&fromRevision='+detail.revision)} onTask={(atomId,submission)=>act(()=>atomicRequest(`/nodes/${detail.id}/tasks`,'POST',{revision:detail.revision,atomId,submission}),'课程任务已提交，等待教师评价。')}/>:<div className="atomic-detail-grid"><main><section className="atomic-objective"><span>本次学习目标</span><p>{detail.payload.objective}</p><small>{detail.payload.minutes} 分钟 · {detail.payload.knowledge.join(' / ')||'尚未标注知识点'}</small>{detail.payload.tools.length>0 && <nav className="case-linked-tools" aria-label="关联工具"><div>{detail.payload.tools.map(name=><a key={name} href={'/studio?toolQuery='+encodeURIComponent(name)}>{name} ↗</a>)}</div></nav>}</section><div className="atomic-content"><AiMarkdown>{detail.payload.content}</AiMarkdown></div>{detail.payload.visual&&<TrialLesson teaching={{notice:'试学参考示例',sections:[{heading:'学习示意',text:'用于观察与自主练习，仍待教研完善，不代表唯一正确答案。'}],visual:detail.payload.visual}}/>}{detail.payload.exercise&&<section className="atomic-objective"><h3>学习练习</h3><p>{detail.payload.exercise}</p></section>}{detail.assets.length>0&&<section><h3>教学附件</h3><div className="atomic-assets">{detail.assets.map(a=><button key={a.id} onClick={()=>setPreview(a)}><BookOpen size={19}/><span>{a.fileName}<small>平台内授权预览</small></span><ArrowRight size={17}/></button>)}</div></section>}{detail.payload.source&&<p className="atomic-source">来源与使用说明：{detail.payload.source}</p>}</main><aside className="atomic-learning-card"><span className="atomic-eyebrow">YOUR LEARNING</span><p>专业方向：{detail.payload.direction||'待标注'}</p><button className="atomic-button secondary" onClick={()=>onNavigate('/my-learning?view=portrait&atom='+encodeURIComponent(detail.id))}>查看我的专业画像 ↗</button><h3>{learningStage[detail.progress?.stage]||'从这里开始'}</h3><p>{detail.payload.readiness==='outline'&&detail.progress?.stage==='completed'?'保留原版本的历史完成记录。':'每一次理解，都会成为下一段探索的起点。'}</p>{detail.status==='published'?<><button className="atomic-button secondary" disabled={busy||Boolean(detail.progress)} onClick={()=>act(()=>atomicRequest(`/nodes/${detail.id}/progress`,'PUT',{revision:detail.revision,action:'read'}),'已记录阅读。')}>记录已阅读</button>{detail.payload.readiness==='outline'?<p className="atomic-notice">本节为知识大纲，仅记录阅读。正式内容开放后再完成学习。</p>:<>{detail.payload.completion==='read'?<button className="atomic-button" disabled={busy||detail.progress?.stage==='completed'} onClick={()=>act(async()=>{if(await confirmAction({title:'确认完成学习？',message:'回望这次阅读：你是否已经形成自己的理解？确认后，将记下这一步学习。'}))await atomicRequest(`/nodes/${detail.id}/progress`,'PUT',{revision:detail.revision,action:'complete'});})}>我已完成学习</button>:<SubmissionForm label="提交原子练习" busy={busy||detail.progress?.stage==='completed'} onSubmit={submission=>act(()=>atomicRequest(`/nodes/${detail.id}/progress`,'PUT',{revision:detail.revision,action:'submit',submission}),'练习已提交，等待教师评价。')}/>}<small>{detail.payload.completion==='read'?'完成依据：学习者自我确认':'完成方式：练习与教师评价'}</small></>}{detail.progress?.feedback&&<p className="atomic-notice">教师反馈：{detail.progress.feedback}</p>}<button className="atomic-button secondary" onClick={()=>create('reflection',detail.id)}><Plus size={16}/>分享我的学习补充</button></>:<p className="atomic-notice">草稿和审核版本不能产生学习完成记录。</p>}</aside></div>}
    {owner&&detail.kind!=='course'&&detail.status==='draft'&&<section className="atomic-upload"><h3>{detail.kind==='reflection'?'上传心得附件':'上传教学资源'}</h3><p>支持图片、PDF、Word、PPT、文本与视频。单个非视频文件最多 10 MiB；视频沿用平台上传上限。附件会随本版本一同{directPublish?'发布':'提交审核'}。</p><label className="atomic-button secondary">{busy?'正在上传…':'选择并上传附件'}<input type="file" disabled={busy} accept=".jpg,.jpeg,.png,.webp,.pdf,.docx,.pptx,.txt,.md,.csv,.mp4,.webm" onChange={e=>{const file=e.target.files[0];if(file)act(()=>uploadAtomicFile(detail.id,detail.revision,file),'附件已保存到此草稿。');e.target.value='';}}/></label></section>}
    {owner&&teacher&&detail.kind==='teaching'&&<AtomicKnowledgeBindings key={detail.id+':'+detail.revision} detail={detail} onNotice={notify}/>}
    {detail.parentTitle&&<p className="atomic-notice">关联原子：{detail.parentTitle}。通过后作为学习补充分支展示，不改变原课程主线。</p>}
    {detail.canReview&&<ReviewForm key={detail.id+':'+detail.revision} busy={busy} onDecision={(decision,note)=>act(async()=>{await atomicRequest(`/nodes/${detail.id}/decision`,'POST',{revision:detail.revision,decision,note});onNavigate('/learning?library=review');onReviewed?.();},decision==='publish'?(detail.kind==='reflection'?'已发布；学习心得已连接到源原子的补充分支。':'审核通过，内容已发布。'):'已退回，作者可查看意见、修改并重新提交。')}/>}
    {!!detail.relatedWorks?.length && <section className="case-linked-tools"><h3>应用案例</h3><div>{detail.relatedWorks.map(work=><a key={work.id} href={'/community?work='+encodeURIComponent(work.id)}>{work.title} ↗</a>)}</div></section>}
    {detail.kind!=='course'&&<section className="atomic-connections"><details><summary><GitBranch size={18}/> 学习补充 · {detail.branches.length} <small>审核后的理解、经验与实践分支</small></summary><div>{detail.branches.length?detail.branches.map(b=><button key={b.id} onClick={()=>go(b.id,b.revision,'atoms')}><span>{b.title}<small>{b.author} · 学习心得</small></span><ArrowRight size={16}/></button>):<p>还没有公开补充。你可以先学习，再分享自己的理解。</p>}</div></details><details><summary><Stack size={18}/> 被哪些课程采用 · {detail.usedBy.length}</summary><div>{detail.usedBy.map(c=><button key={c.id} onClick={()=>onNavigate(withReturnTarget(atomicUrl(c.id,c.revision,'courses')))}>{c.title}<ArrowRight size={16}/></button>)}{!detail.usedBy.length&&<p>暂未加入完整课程；可以独立学习。</p>}</div></details></section>}
    </article>
   </>:!error&&view==='grading'?<section className="atomic-grading"><h2>练习评价</h2><p>仅显示你负责的原子、课程任务；不能评价自己的提交。</p>{submissions.length?submissions.map(s=><article key={[s.nodeId,s.revision,s.userId,s.atomId,s.submissionVersion].join(':')}><header><h3>{s.title}</h3><small>{s.learner} · v{s.revision} · {s.atomId?'课程专属任务':'原子练习'}</small></header><p className="atomic-submission">{s.submission}</p><ReviewForm grading busy={busy} onDecision={(decision,note)=>act(()=>atomicRequest(`/nodes/${s.nodeId}/grade`,'POST',{revision:s.revision,userId:s.userId,expectedSubmissionVersion:s.submissionVersion,...(s.atomId?{atomId:s.atomId}:{}),decision,note}),'评价已保存。')}/></article>):<Empty title="当前没有待评价练习" text="学生提交后会出现在这里，评价通过才计入练习完成记录。"/>}</section>:!error?<>
    {!strictCatalog&&<div className="atomic-section-label"><h2>{({atoms:'可独立学习，也可连接成课',courses:'从知识到实践的完整主线',learning:'每一步学习，都有迹可循',mine:'让你的理解成为新的连接',review:'待审核学习内容',manage:'教学原子与完整课程'})[view]}</h2><span>{total} 项内容</span></div>}
    {view==='manage'?<div className="admin-atomic-list">{items.map(item=><article className="admin-content-row" key={item.id}>
     <div><small>{atomicKinds[item.kind]} · {item.author} · v{item.revision}</small><h3>{item.title}</h3></div>
     <span className={`course-state course-state--${item.status}`}>{atomicStatus[item.status]}</span>
     <div className="admin-content-row__actions">
      {item.status!=='archived'&&<button onClick={()=>go(item.id,item.revision,'manage')}>查看 / 编辑</button>}
      <button onClick={()=>setLifecycleTarget(item)}>{item.status==='archived'?'恢复内容':'删除 / 下架'}</button>
     </div>
    </article>)}</div>:<div className="particles-course-grid">{items.map(item=><AtomicParticleCard key={account.id+':'+item.id+':'+item.revision} accountId={account.id} item={item} onOpen={()=>onNavigate(withReturnTarget(atomicUrl(item.id,item.revision,view)))}/>)}</div>}
    {(direction||stage||search)&&<div className="particles-active-filters"><span>{[direction,stage==='completed'?'已完成':stage==='in_progress'?'学习中':stage?'未开始':'',search&&`“${search}”`].filter(Boolean).join(' · ')}</span><button onClick={()=>{setDirection('');setStage('');setQuery('');setSearch('');setPage(1);}}>清除筛选</button></div>}
    {view==='manage'&&!items.length&&<Empty title="没有匹配内容" text="可按名称搜索教学原子和完整课程。"/>}
    {view!=='manage'&&!items.length&&<><Empty title={view==='learning'?'开始学习，记录会在这里汇集':view==='mine'?'每一次理解，都值得留下':view==='review'?'暂无待审内容':(search||direction||stage)?'没有匹配的学习内容':'学习内容正在准备'} text={view==='review'?'作者点击“提交审核”后才会进入队列。可刷新列表查看新投稿；已处理的内容会离开待审队列。':view==='learning'?'新原子的学习记录将在这里汇集；原有课程的学习进度仍保存在我的课程中。':view==='mine'?'先选择已发布原子，再上传心得。教师可创建教学原子并直接发布。':(search||direction||stage)?'试试其他分类、学习状态或关键词，也可以清除筛选查看全部内容。':'教学原子发布后会在这里显示。现在可以先学习课程库中的试学内容，已有课程记录会继续保留。'}/><div className="audit-empty-actions"><button className="atomic-button secondary" onClick={()=>onNavigate('/learning?library=legacy')}>浏览现在可学的课程</button><button className="atomic-button secondary" onClick={()=>onNavigate('/my-learning?view=courses')}>查看已有学习记录</button>{search&&<button onClick={()=>{setQuery('');setSearch('');}}>清除搜索</button>}{teacher&&<button className="atomic-button" disabled={busy} onClick={()=>act(async()=>{await atomicRequest('/starter-drafts','POST',{});onNavigate('/learning?library=mine');},'入门原子已整理到“我的贡献”，请检查后发布。')}>整理试学课时为原子草稿</button>}</div></>}
    <div className="atomic-pagination"><span>{total} {view==='courses'?'门课程':'个原子'}</span><button disabled={page===1||busy} onClick={()=>setPage(p=>p-1)}>上一页</button><span>第 {page} 页</span><button disabled={page*24>=total||busy} onClick={()=>setPage(p=>p+1)}>下一页</button></div>
   </>:null}
  </>}{lifecycleTarget&&<ContentLifecycleDialog item={lifecycleTarget} kind="atomic"
    onChange={input=>atomicRequest(`/nodes/${lifecycleTarget.id}/lifecycle`,'POST',{...input,revision:lifecycleTarget.revision})}
    onClose={()=>setLifecycleTarget(null)} onRefresh={()=>{setLifecycleTarget(null);refresh();}}
    onDone={()=>{setLifecycleTarget(null);refresh();notify('内容状态已更新。');onReviewed?.();}}/>}{preview&&(preview.mimeType.startsWith('video/')?<AtomicVideoPreview key={preview.id} asset={preview} accountId={account.id} onClose={()=>setPreview(null)}/>:<DocumentPreviewDialog src={preview.url} fileName={preview.fileName} mimeType={preview.mimeType} downloadUrl={preview.url} onClose={()=>setPreview(null)}/>)}
  </div>
 </section>;
}
function Empty({title,text}){return <section className="atomic-empty"><span aria-hidden="true"><Stack size={34}/></span><h3>{title}</h3><p>{text}</p></section>;}
export function AtomicReviewPanel({account,onNavigate,onReviewTotal,onReviewed,library='review'}){
 const [selection,setSelection]=useState({nodeId:'',revision:''});
 const navigate=to=>{const url=new URL(to,window.location.origin);if(url.pathname==='/learning'&&url.searchParams.get('library')===library)setSelection({nodeId:url.searchParams.get('node')??'',revision:url.searchParams.get('revision')??''});else onNavigate(to);};
 return <AtomicLearningHub account={account} library={library} {...selection} reviewOnly onNavigate={navigate} onReviewTotal={onReviewTotal} onReviewed={onReviewed}/>;
}
function ReflectionSourcePicker({value,title,locked,onChange}){
 const [scope,setScope]=useState('atoms'),[search,setSearch]=useState(''),[page,setPage]=useState(1),[data,setData]=useState({items:[],total:0}),[loading,setLoading]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{if(locked)return;let active=true;setLoading(true);setError('');atomicRequest(queryFor(scope,search,page)).then(result=>{if(active)setData(result);}).catch(e=>{if(active){setData({items:[],total:0});setError(e.message);}}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[scope,search,page,locked,attempt]);
 const options=[...new Map(data.items.map(item=>[item.id,item])).values()];
 return <section className="atomic-reflection-source" aria-label="心得关联原子"><h3>这份心得与哪个学习原子有关？</h3><p>选择一个已发布原子，审核通过后，心得会连接到它的学习补充分支。</p>{locked?<p className="atomic-notice">已关联：{title||'原子详情中的源原子'}。保存后的心得保留原关联，不会改动课程主线。</p>:<>
  <div className="atomic-source-scope" aria-label="关联原子范围"><button type="button" aria-pressed={scope==='learning'} onClick={()=>{setScope('learning');setPage(1);}}>我的已学原子</button><button type="button" aria-pressed={scope==='atoms'} onClick={()=>{setScope('atoms');setPage(1);}}>全部已发布原子</button></div>
  <label>查找关联原子<input type="search" maxLength={100} placeholder="搜索原子名称或学习主题" value={search} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label>
  <label>关联学习原子<select required value={value} disabled={loading} onChange={e=>{const selected=options.find(item=>item.id===e.target.value);onChange(selected?{id:selected.id,title:selected.title}:null);}}><option value="">请选择一个关联原子</option>{value&&!options.some(item=>item.id===value)&&<option value={value}>{title||'已选择的原子'}</option>}{options.map(item=><option value={item.id} key={item.id}>{item.title}{scope==='learning'?' · '+(learningStage[item.stage]||'已有学习记录'):''}</option>)}</select></label>
  {loading&&<p role="status">正在读取可关联原子…</p>}{error&&<p role="alert">{error}<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新加载</button></p>}
  {!loading&&!error&&!options.length&&<p className="atomic-notice">{scope==='learning'?'当前没有匹配的原子学习记录，可以切换“全部已发布原子”选择。原有课程记录不会被自动认定为新原子学习记录。':'暂无匹配的已发布原子。请调整搜索，或先由教师发布原子，再关联心得；不能连接到未审核草稿。'}</p>}
  <div className="atomic-pagination"><button type="button" disabled={loading||page===1} onClick={()=>setPage(n=>n-1)}>上一页</button><span>第 {page} 页</span><button type="button" disabled={loading||page*24>=data.total} onClick={()=>setPage(n=>n+1)}>下一页</button></div>
 </>}</section>;
}
function AtomicVideoPreview({asset,onClose,accountId}){const progress=useVideoProgress(accountId,'atom',asset.id);const dialog=useRef(null);const [failed,setFailed]=useState(false);useEffect(()=>{const previous=document.activeElement,element=dialog.current;element.showModal();return()=>{element.querySelector('video')?.pause();element.close();previous?.isConnected&&previous.focus();};},[]);return <dialog ref={dialog} className="atomic-video-dialog" aria-label="教学视频预览" onCancel={onClose}><header><strong>教学视频</strong><button onClick={onClose} aria-label="关闭视频预览">关闭</button></header><video src={asset.url} controls playsInline preload="metadata" ref={progress.ref} onError={()=>setFailed(true)}/>{failed&&<p role="alert">视频暂时无法加载。<button onClick={()=>{setFailed(false);dialog.current.querySelector('video').load();}}>重新加载</button></p>}<p>{!failed&&progress.label&&<button type="button" className="atomic-button" onClick={progress.resume}>{progress.label}</button>} 支持拖动进度与全屏播放。<a href={asset.url} download={asset.fileName}>下载原件</a></p></dialog>;}
function SubmissionForm({label,busy,onSubmit}){const [text,setText]=useState('');return <form className="atomic-submission-form" onSubmit={e=>{e.preventDefault();onSubmit(text);}}><label>{label}<textarea required minLength={10} maxLength={10000} value={text} onChange={e=>setText(e.target.value)} placeholder="描述你的练习过程、结果与思考（至少十个字）"/></label><button className="atomic-button" disabled={busy||text.trim().length<10}>{label}</button></form>;}
function ReviewForm({busy,onDecision,grading=false}){const [note,setNote]=useState('');return <section className="atomic-review"><label>{grading?'评价反馈':'审核意见'}<textarea maxLength={2000} value={note} onChange={e=>setNote(e.target.value)} placeholder="说明通过或需要修改的原因（至少两个字）"/></label><div><button className="atomic-button secondary" disabled={busy||note.trim().length<2} onClick={()=>onDecision(grading?'revise':'reject',note)}>退回修改</button><button className="atomic-button" disabled={busy||note.trim().length<2} onClick={()=>onDecision(grading?'pass':'publish',note)}>{grading?'评价通过':'审核并发布'}</button></div></section>;}
function AtomicCourse({detail,busy,onOpen,onTask}){
 const p=atomicCourseProgress(detail.steps);
 const continueStep=s=>{
  if(s.stage==='completed'&&s.task&&s.taskProgress?.stage!=='completed'){
   const task=document.getElementById('atomic-task-'+s.atomId);
   if(task){task.open=true;task.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});task.querySelector('textarea')?.focus({preventScroll:true});}
  }else onOpen(s.atomId,s.revision);
 };
 return <section className="atomic-course">
  <div className="atomic-course-meter"><div><strong>{p.percent}%</strong><span>必修完成 {p.completed} / {p.total} · 选修不计入百分比{detail.steps.some(s=>s.readiness==='outline')&&' · 大纲可先阅读，待开放后再完成'}</span></div><progress value={p.percent} max={100}/>{p.next&&<button className="atomic-button" onClick={()=>continueStep(p.next)}>{p.next.stage==='completed'&&p.next.task?'继续课程任务：':detail.steps.some(step=>step.stage||step.taskProgress)?'继续学习：':'开始学习：'}{p.next.title}<ArrowRight size={16}/></button>}</div>
  <p className="atomic-notice">主线按编排顺序展示。先修提示不锁定学习；共用原子复用学习记录，课程专属任务需要单独通过。</p>
  <nav className="atomic-course-map" aria-label="横向学习主线，连线表示建议学习顺序">
   {detail.steps.map((s,index)=><button key={s.atomId} disabled={!s.available} aria-label={`第${index+1}步：${s.title||'暂不可用'}，${atomicStepLabel(s)}`} className={s.stage==='completed'&&(!s.task||s.taskProgress?.stage==='completed')?'is-complete':s.atomId===p.next?.atomId?'is-current':''} onClick={()=>continueStep(s)}><span className="atomic-map-circle">{s.stage==='completed'&&(!s.task||s.taskProgress?.stage==='completed')?<CheckCircle size={28}/>:String(index+1).padStart(2,'0')}</span><strong>{s.title||'原子暂不可用'}</strong><small>{s.required?'必修':'选修'} · {atomicStepLabel(s)}</small></button>)}
  </nav>
  <ol className="atomic-course-line">{detail.steps.map((s,index)=><AtomicCourseStep key={s.atomId} step={s} index={index} detail={detail} busy={busy} onOpen={onOpen} onTask={onTask}/>)}</ol>
 </section>;
}
function AtomicCourseStep({step:s,index,detail,busy,onOpen,onTask}){
 return <li className={s.stage==='completed'?'is-complete':''}>
  <span className="atomic-step-number">{s.stage==='completed'?<CheckCircle size={25}/>:String(index+1).padStart(2,'0')}</span>
  <article><div className="atomic-labels"><span>{s.required?'必修':'选修'} · v{s.revision}</span><span>{atomicStepLabel(s)}</span></div>
   <h3><button disabled={!s.available} onClick={()=>onOpen(s.atomId,s.revision)}>{s.title||'原子暂不可用'}<ArrowRight size={17}/></button></h3>
   <p>{s.context||s.summary}</p>
   {s.prerequisites.length>0&&<small>建议先学：{s.prerequisites.map(id=>detail.steps.find(x=>x.atomId===id)?.title||id).join('、')}</small>}
   {s.latestRevision>s.revision&&<p className="atomic-notice">原子有新版本。本课程保留 v{s.revision} 与对应学习记录，等待教师确认是否升级。</p>}
   {s.task&&<details id={'atomic-task-'+s.atomId}><summary>课程专属任务 · {learningStage[s.taskProgress?.stage]||'未提交'}</summary><p>{s.task}</p>{s.readiness==='outline'?<small>课程任务待正文开放后提交。</small>:detail.status==='published'&&s.available&&<SubmissionForm label="提交课程任务" busy={busy||s.taskProgress?.stage==='completed'} onSubmit={text=>onTask(s.atomId,text)}/>}<p>{s.taskProgress?.feedback}</p></details>}
  </article>
 </li>;
}
function AtomicEditor({initial,busy,onPersist,onSaved,onBusy,onCancel,onDirty}){
 const [payload,setPayload]=useState(initial.payload),[knowledge,setKnowledge]=useState((initial.payload.knowledge??[]).join('，')),[tools,setTools]=useState((initial.payload.tools??[]).join('，'));
 const course=initial.kind==='course';
 const reflection=initial.kind==='reflection';
 const [policy,setPolicy]=useState(null);
 useEffect(()=>{
  if(course)return;
  let active=true;
  atomicRequest('/upload-policy').then(value=>{if(active)setPolicy(value);}).catch(()=>{if(active)setPolicy(false);});
  return ()=>{active=false;};
 },[course]);
 const [reflectionSource,setReflectionSource]=useState({id:initial.parentId??'',title:initial.parentTitle??''});
 const [attachments,setAttachments]=useState([]),[attachmentError,setAttachmentError]=useState(''),[saveError,setSaveError]=useState(''),[savedDraft,setSavedDraft]=useState(null),[phase,setPhase]=useState('idle');
 const fileInput=useRef(null),saving=useRef(false),heading=useRef(null);
 const checkpoint=useRef({id:initial.id,revision:initial.revision,saved:false,assetIds:[...(initial.payload.assetIds??[])]});
 const courseIssue=course&&(!payload.steps.length?'请添加至少一个已发布原子。':!payload.steps.some(step=>step.required)?'至少保留一个必修原子。':payload.steps.some((step,index)=>step.prerequisites.some(id=>!payload.steps.slice(0,index).some(item=>item.atomId===id)))?'请先修正课程顺序中的先修冲突。':'');
 const dirty=JSON.stringify(payload)!==JSON.stringify(initial.payload)||knowledge!==(initial.payload.knowledge??[]).join('，')||tools!==(initial.payload.tools??[]).join('，')||reflectionSource.id!==(initial.parentId??'')||attachments.length>0;
 useEffect(()=>{onDirty?.(dirty);},[dirty,onDirty]);
 useEffect(()=>{heading.current?.focus();},[]);
 const chooseFiles=files=>{const result=selectAtomicAttachments(attachments,files,initial.payload.assetIds?.length??0,policy);setAttachments(result.entries);setAttachmentError(result.errors.join('；'));};
 const save=async event=>{
  event.preventDefault();if(saving.current||courseIssue)return;saving.current=true;onBusy(true);setSaveError('');
  try{
   if(reflection&&!reflectionSource.id)throw Error('请先选择这份心得关联的学习原子');
   if(!reflection&&[payload.title.trim().length<2,payload.summary.trim().length<5,!course&&payload.objective.trim().length<5,!course&&payload.content.trim().length<10,!course&&payload.completion==='practice'&&payload.exercise.trim().length<5].some(Boolean))throw Error('请补齐必填内容，字数要求不计首尾空格。');
   if(!course&&[split(knowledge),split(tools)].some(labels=>labels.length>20||labels.some(label=>label.length>80)))throw Error('知识点和使用工具分别最多填写 20 项，每项最多 80 字。');
   if(!course&&!reflection&&initial.payload.readiness==='outline'&&payload.readiness!=='outline'&&payload.content.trim()===initial.payload.content.trim()){
    throw Error('请先补充学习正文，再将大纲转为正式内容。');
   }
   const content=course?payload:{...payload,...(reflection?{summary:payload.summary||payload.content.slice(0,120),objective:payload.objective||'分享对关联原子的理解、实践和反思。',completion:'read',minutes:Math.max(1,Math.ceil(payload.content.length/300))}:{}),knowledge:split(knowledge),tools:split(tools)};
   const persist=(body,target)=>onPersist(body,target,reflection?reflectionSource.id:undefined);
   const result=course?await onPersist(content,checkpoint.current):await saveAtomicAttachments({payload:content,entries:attachments,checkpoint:checkpoint.current,persist,upload:uploadAtomicFile,onDraft:setSavedDraft,onPhase:setPhase,onUpdate:(key,patch)=>setAttachments(current=>current.map(entry=>entry.key===key?{...entry,...patch}:entry))});
   onSaved(result);
  }catch(error){setSaveError(error.message||'保存失败，请重试');}
  finally{saving.current=false;setPhase('idle');onBusy(false);}
 };
 const set=(key,value)=>setPayload(p=>({...p,[key]:value}));
 const split=text=>[...new Set(text.split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean))];
 return <form className={'atomic-editor'+(reflection?'':' atomic-authoring-editor')} onSubmit={save} onInvalidCapture={event=>{const options=event.target.closest('details');if(options)options.open=true;}}>
  <header><h2 tabIndex={-1} ref={heading}>{course?'编排完整课程':reflection?'上传学习心得':'新建教学原子'}</h2><p>{course?'填写课程简介，添加已发布原子并排列学习顺序。':reflection?'关联一个已发布原子，记录你的理解与练习。':'围绕一个学习目标编写正文，可附上讲义、课件和视频。'}</p></header>
  {reflection&&<ReflectionSourcePicker value={reflectionSource.id} title={reflectionSource.title} locked={busy||Boolean(initial.parentId)||Boolean(savedDraft)} onChange={source=>setReflectionSource(source??{id:'',title:''})}/>}
  {!course&&<section className="atomic-attachment-field" aria-labelledby="atomic-attachments-title" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)chooseFiles([...e.dataTransfer.files]);}}>
   <header><div><h3 id="atomic-attachments-title">{reflection?'心得附件':'教学附件'} <small>选填 · 最多 12 个</small></h3><p>拖入文件或多选附件，保存草稿时一并上传。</p></div><button type="button" className="atomic-button secondary" disabled={busy||(initial.payload.assetIds?.length??0)+attachments.length>=12} onClick={()=>fileInput.current?.click()}><Plus size={17}/>添加附件</button></header>
   <input ref={fileInput} type="file" multiple accept={atomicAttachmentAccept} aria-label={reflection?'选择心得附件':'选择原子教学附件'} className="atomic-file-input" disabled={busy} tabIndex={-1} onChange={e=>{chooseFiles([...e.target.files]);e.target.value='';}}/>
   <small>支持图片、PDF、Word、PPT、文本及 MP4 / WebM 视频。非视频文件最多 10 MiB。{policy?.videoBytes ? '每个视频最多 '+policy.videoBytes/1024/1024+' MiB。' : policy===null?'正在查询视频上限…':'暂时无法读取视频上限，上传时由平台校验。'}</small>
   {(initial.assets?.length>0||attachments.length>0)&&<ul className="atomic-attachment-list">
    {(initial.assets??[]).map(asset=><li key={asset.id}><BookOpen size={18}/><span>{asset.fileName}<small>现有附件 · 新草稿将保留</small></span><em>已保存</em></li>)}
    {attachments.map(entry=><li key={entry.key} className={'is-'+entry.status}><BookOpen size={18}/><span>{entry.file.name}<small>{(entry.file.size/1024/1024).toFixed(2)} MiB · {({queued:'待上传',uploading:entry.progress===100?'等待服务器确认':'上传中',complete:'已保存',failed:'上传失败'})[entry.status]}</small>{entry.status==='uploading'&&<progress aria-label={entry.file.name+'上传进度'} value={entry.progress} max={100}/>} {entry.error&&<small className="atomic-file-error">{entry.error}</small>}</span>{entry.status==='complete'?<CheckCircle size={18}/>:<button type="button" disabled={busy} aria-label={'移除待上传附件 '+entry.file.name} onClick={()=>setAttachments(current=>current.filter(item=>item.key!==entry.key))}>移除</button>}</li>)}
   </ul>}
   {attachmentError&&<p role="alert" className="atomic-file-error">{attachmentError}</p>}
   {savedDraft&&saveError&&<p className="atomic-notice">草稿 v{savedDraft.revision} 已保存。请重试未成功附件，成功附件不会重复上传。</p>}
  </section>}
  {!reflection&&<fieldset className="atomic-edit-fields" disabled={busy}>
   <div className={'authoring-identity'+(course?' authoring-identity--course':'')}>
    <label>{course?'课程名称':'原子名称'}<input required minLength={2} maxLength={120} value={payload.title} onChange={event=>set('title',event.target.value)} placeholder={course?'例如：信息图表设计入门':'例如：用色彩对比建立视觉层级'}/></label>
    {!course&&<label>专业方向<select value={payload.direction||''} onChange={event=>set('direction',event.target.value)} required><option value="" disabled>请选择专业方向</option>{atomicDirections.map(value=><option key={value}>{value}</option>)}</select></label>}
   </div>
  <label>教师姓名／团队（选填）<input maxLength={200} value={payload.teacherName??''} onChange={e=>set('teacherName',e.target.value)} placeholder="填写授课教师或团队，多人可用逗号分隔"/></label><label>教师简介（选填）<textarea maxLength={2000} value={payload.teacherBio??''} onChange={e=>set('teacherBio',e.target.value)} placeholder="可填写院校、专业方向及教学经历"/></label>
   {course?<>
    <label>课程简介<textarea required rows={2} minLength={5} maxLength={1000} value={payload.summary} onChange={event=>set('summary',event.target.value)} placeholder="说明适合谁学、学完能完成什么"/></label>
    <AtomicCourseBuilder steps={payload.steps} initialSteps={initial.steps} onChange={value=>set('steps',value)}/>
   </>:<>
    <div className="authoring-description">
     <label>内容简介<textarea required rows={2} minLength={5} maxLength={1000} value={payload.summary} onChange={event=>set('summary',event.target.value)} placeholder="用一两句话介绍本原子"/></label>
     <label>学习目标<textarea required rows={2} minLength={5} maxLength={2000} value={payload.objective} onChange={event=>set('objective',event.target.value)} placeholder="学完后能做什么？"/></label>
    </div>
    {initial.payload.readiness==='outline'&&<div className="atomic-notice">
     <OutlineGuide initial={initial.payload} payload={payload} onApply={setPayload}/>
     <label className="atomic-checkbox"><input type="checkbox" checked={payload.readiness!=='outline'} onChange={event=>set('readiness',event.target.checked?undefined:'outline')}/>正文已补齐，将此版本转为正式教学内容</label>
     <small>保存后仍为草稿。发布后可记录学习完成，原课程需在编排中更新引用，旧版本和历史记录保留。</small>
    </div>}
    <label>学习正文<textarea className="atomic-content-input" required minLength={10} maxLength={50000} value={payload.content} onChange={event=>set('content',event.target.value)} placeholder="说明关键概念、操作步骤或例子，支持 Markdown。"/></label>
   </>}
  </fieldset>}
  {reflection&&<fieldset className="atomic-edit-fields atomic-reflection-fields" disabled={busy}><label>心得标题<input required minLength={2} maxLength={120} value={payload.title} onChange={e=>set('title',e.target.value)}/></label><label>我的理解与实践<textarea className="atomic-content-input" required minLength={10} maxLength={50000} value={payload.content} onChange={e=>set('content',e.target.value)} placeholder="你学到了什么？尝试了什么？有哪些新的理解或问题？"/></label><label>知识标签（选填）<input maxLength={1600} value={knowledge} onChange={e=>setKnowledge(e.target.value)} placeholder="用逗号分隔"/></label><label>来源或引用（选填）<input maxLength={2000} value={payload.source} onChange={e=>set('source',e.target.value)}/></label><p>这是学习者的经验分享，审核通过后成为补充分支。私人笔记请保存在“我的空间 → 学习笔记”。</p></fieldset>}
  {!course&&!reflection&&<details className="authoring-options">
   <summary>学习设置、工具与来源</summary>
   <fieldset className="atomic-edit-fields" disabled={busy}>
    <div className="atomic-form-row">
     <label>建议用时（分钟）<input type="number" required min={1} max={480} value={payload.minutes} onChange={event=>set('minutes',event.target.valueAsNumber||'')}/></label>
     <label>知识点（选填）<input maxLength={1600} value={knowledge} onChange={event=>setKnowledge(event.target.value)} placeholder="用逗号分隔"/></label>
     <label>使用工具（选填）<input maxLength={1600} value={tools} onChange={event=>setTools(event.target.value)} placeholder="用逗号分隔"/></label>
    </div>
    <label>完成方式<select value={payload.completion} onChange={event=>set('completion',event.target.value)}><option value="read">阅读与自我确认</option><option value="practice">提交练习，由教学人员评价</option></select></label>
    <label>{payload.completion==='practice'?'练习任务（必填）':'练习或反思任务（选填）'}<textarea required={payload.completion==='practice'} minLength={payload.completion==='practice'?5:undefined} maxLength={4000} value={payload.exercise} onChange={event=>set('exercise',event.target.value)}/></label>
    <label>来源、引用与使用说明（选填）<input maxLength={2000} value={payload.source} onChange={event=>set('source',event.target.value)}/></label>
   </fieldset>
  </details>}
  <footer>
   {saveError&&<p role="alert" className="authoring-save-error">{saveError}</p>}
   <span role="status">{busy?(phase==='uploading'?'正在上传附件…':'正在保存草稿…'):courseIssue||(reflection&&!reflectionSource.id?'请先选择关联原子':attachments.some(entry=>entry.status!=='complete')?`${attachments.filter(entry=>entry.status!=='complete').length} 个附件待上传`:reflection?'保存后可预览并提交审核':'保存后可预览并直接发布')}</span>
   <button type="button" className="atomic-button secondary" disabled={busy} onClick={onCancel}>取消</button>
   <button className="atomic-button" disabled={busy||Boolean(courseIssue)||(reflection&&!reflectionSource.id)}>{busy?'正在保存…':'保存并预览'}</button>
  </footer>
 </form>;
}
