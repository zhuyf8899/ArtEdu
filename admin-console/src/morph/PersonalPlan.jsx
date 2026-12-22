import {useEffect, useMemo, useState} from 'react';
import {atomicRequest,saveAtomicPlan} from '../services/adminApi.js';
import {useUnsavedChanges} from '../useUnsavedChanges.js';
import {atomicUrl} from '../atomicModel.js';
import {withReturnTarget} from '../resourceContext.js';
import {canStudy, planSuggestion, prerequisiteHints, versionKey} from './personalPlan.js';

export function PersonalPlan({topic,nodeId,revision,onNavigate}){
  const [catalog,setCatalog]=useState(null);
  const [attempt,retry]=useState(0);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    setError('');
    atomicRequest('/network').then(data=>{
      if(active)setCatalog(data);
    }).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[attempt]);
  if(error)return <p role="alert">{error} <button onClick={()=>retry(attempt+1)}>重试加载原子库</button></p>;
  if(!catalog)return <p role="status">正在读取已发布原子…</p>;
  return <PlanEditor key={JSON.stringify([topic,nodeId,revision])} catalog={catalog} topic={topic} nodeId={nodeId} revision={revision} onNavigate={onNavigate}/>;
}

function PlanEditor({catalog,topic,nodeId,revision,onNavigate}){
  const {items}=catalog;
  const suggestion=useMemo(()=>planSuggestion(items,topic,nodeId,revision),[items,topic,nodeId,revision]);
  const [steps,setSteps]=useState(suggestion.steps);
  const [title,setTitle]=useState(suggestion.title);
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(8);
  const [saving,setSaving]=useState(false);
  const [saved,setSaved]=useState(null);
  const [error,setError]=useState('');
  useUnsavedChanges(!saved && (steps!==suggestion.steps || title!==suggestion.title),{busy:saving,label:'自选学习计划'});
  const matches=items.filter(item=>canStudy(item)&&item.revision===item.publishedRevision&&
    [item.title,item.teacherName,item.direction,item.summary].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const hints=prerequisiteHints(suggestion.course,steps,items);
  const edit=next=>{setSteps(next);setSaved(null);setError('');};
  const move=(i,delta)=>{
    const next=steps.slice();
    next.splice(i+delta,0,...next.splice(i,1));
    edit(next);
  };
  const save=async()=>{
    setSaving(true);
    setError('');
    try{
      setSaved(await saveAtomicPlan({title:title.trim(),steps:steps.map(({id,revision})=>({id,revision}))}));
    }catch(e){setError(e.message);}
    finally{setSaving(false);}
  };
  const link=item=>withReturnTarget(atomicUrl(item.id,item.revision,'atoms'));
  const next=steps.find(item=>item.stage!=='completed') || steps[0];
  return <details className="personal-plan" open={Boolean(topic||nodeId)}>
    <summary>自由组合教学原子 · 已选 {steps.length} 个</summary>
    <p>{suggestion.course?'参考《'+suggestion.course.title+'》的教学顺序。':''}仅加入已开放教学内容，保留原子版本。保存后可在「我的空间 → 学习计划」逐项学习。</p>
    {nodeId&&!suggestion.steps.length&&<p role="status">所选内容没有可加入计划的正式教学原子。可在下方选择其他已开放内容。</p>}
    {catalog.total>items.length&&<p role="status">当前显示部分目录，更多内容请在原子库查看。</p>}
    <fieldset disabled={saving}>
      <label>计划名称<input value={title} maxLength={80} onChange={e=>{setTitle(e.target.value);setSaved(null);}}/></label>
      <div className="plan-columns">
        <section><h3>选择原子</h3>
          <input type="search" aria-label="搜索可学原子" placeholder="按名称、教师或专业方向搜索" value={query} onChange={e=>{setQuery(e.target.value);setLimit(8);}}/>
          {!matches.length&&<p>没有匹配的可学原子，请调整关键词。</p>}
          {matches.slice(0,limit).map(item=>{
            const added=steps.some(s=>s.id===item.id);
            return <article key={item.id}><div><strong>{item.title}</strong>
              <small>{item.direction} · {item.teacherName||item.author} · v{item.revision}</small>
              <details><summary>简介</summary>{item.summary}</details></div>
              <button disabled={added||steps.length>=50} onClick={()=>edit([...steps,item])}>{added?'已选':'添加'}</button>
            </article>;
          })}
          {matches.length>limit&&<button onClick={()=>setLimit(limit+12)}>查看更多</button>}
        </section>
        <section><h3>学习顺序 · 约 {steps.reduce((sum,s)=>sum+(s.minutes||0),0)} 分钟</h3>
          {!steps.length&&<p>从原子库添加内容，可随时移除或调整顺序。</p>}
          {steps.map((s,i)=><article key={versionKey(s)}><div>
            <strong>{i+1}. {s.title}</strong>
            <small>{s.direction} · v{s.revision} {s.stage==='completed'?' · 已完成':''}</small>
            {hints.has(s.id)&&<small>建议先学 {hints.get(s.id)}</small>}
            </div><div className="plan-actions">
            <button disabled={!i} onClick={()=>move(i,-1)} aria-label={'上移'+s.title}>↑</button>
            <button disabled={i===steps.length-1} onClick={()=>move(i,1)} aria-label={'下移'+s.title}>↓</button>
            <button onClick={()=>edit(steps.filter(item=>item.id!==s.id))}>移除</button></div>
          </article>)}
        </section>
      </div>
      <footer className="plan-actions">
        <button className="button" disabled={!steps.length||!title.trim()||Boolean(saved)} onClick={save}>{saving?'保存中…':'加入学习计划'}</button>
        {saved&&<><span role="status">新增 {saved.added} 项，已有 {saved.existing} 项保留原顺序。</span><button onClick={()=>onNavigate('/my-learning?view=plan')}>查看计划</button></>}
        {next && (saved ? <button onClick={()=>onNavigate(link(next))}>继续学习</button> : <a href={link(next)} target="_blank" rel="noopener">预览下一步 ↗</a>)}
      </footer>
      {error&&<p role="alert">{error}</p>}
    </fieldset>
  </details>;
}
