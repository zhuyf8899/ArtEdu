import {useEffect,useState} from 'react';
import {atomicRequest} from './services/adminApi.js';
import {rankCaseAtoms} from './caseAtomMatches.js';

export function CaseAtomPicker({form,labels,existing,onChange,disabled}){
 const [opened,setOpened]=useState(form.atomIds.length>0);
 const [query,setQuery]=useState(''),[items,setItems]=useState([]),[error,setError]=useState('');
 const [attempt,setAttempt]=useState(0),[loading,setLoading]=useState(true),[limit,setLimit]=useState(5);
 useEffect(()=>{
   if(!opened)return;
   let active=true;
   setLoading(true);setError('');
   atomicRequest('/case-candidates').then(result=>{if(active)setItems(result.items);})
    .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
   return ()=>{active=false;};
 },[attempt,opened]);
 const matches=rankCaseAtoms(items,form,labels,query);
 const titles=new Map([...existing,...items.filter(a=>a.revision===a.publishedRevision)].map(a=>[a.id,a.title]));
 return <details className="case-editor-options case-atom-picker" open={opened} onToggle={e=>setOpened(e.currentTarget.open)}>
  <summary>关联教学原子 · {form.atomIds.length}/12（选填）</summary>
  <section>
   <p>按案例标题、标签和工具名称推荐。点击添加后才会关联，案例发布后可从原子详情返回案例。</p>
   {form.atomIds.map(id=><button type="button" key={id} disabled={disabled} onClick={()=>onChange(form.atomIds.filter(x=>x!==id))}>{titles.get(id)||id} · 移除</button>)}
   <input type="search" aria-label="搜索教学原子" value={query} placeholder="搜索原子、知识点、工具或教师" onChange={e=>{setQuery(e.target.value);setLimit(5);}} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
   {loading?<p role="status">正在查找可关联的原子…</p>:error?<p role="alert">{error} <button type="button" onClick={()=>setAttempt(n=>n+1)}>重试</button></p>:!matches.length?<p>暂无匹配项，可换个关键词搜索。</p>:matches.slice(0,limit).map(a=>
     <button type="button" disabled={disabled||form.atomIds.length>=12} key={a.id} onClick={()=>onChange([...form.atomIds,a.id])}>
       ＋ {a.title} · {a.teacherName||a.author} {a.readiness==='outline'?' · 仅大纲':''}<small>{a.reasons.slice(0,3).join(' · ')}</small>
     </button>)}
   {matches.length>limit&&<button type="button" onClick={()=>setLimit(limit+10)}>显示更多</button>}
  </section>
 </details>;
}
