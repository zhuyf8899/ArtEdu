import {loadWorkflowSelection} from "./workflowResume.js";
import {useComfyFeature,ComfyDisabled} from "./ComfyFeature.jsx";
import { PageLoading } from "./PageLoading.jsx";
import { skipNode } from '../../shared/workflowGraph.mjs';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Code, ImageSquare, Lightbulb, LinkSimple, ListBullets, MagnifyingGlass, Palette, Path, PencilSimple, Plus, Robot, SquaresFour, Wrench } from "@phosphor-icons/react";
import { hasDownstreamPrompt } from './workflowExecution.js';
import { ComfyCanvas } from './ComfyCanvas.jsx';
import { createToolDirectoryLink, executeWorkflowRun, getManagedToolDirectoryLinks, getToolDirectoryLinks, getWorkflow, getWorkflowRun, getWorkflows, startWorkflowRun, updateToolDirectoryLink } from "./services/adminApi.js";
import { studioUrl } from "./navigationModel.js";
import { faviconSourcesFor } from "./imageSources.js";
import { MorphPageBanner } from './morph/MorphCatalog.jsx';
import { morphQueryMatches, toolCategoryName } from './morph/morphPresentation.js';
import { CatalogControls } from './morph/CatalogControls.jsx';
import toolHandoffOrder from './morph/toolHandoffOrder.json';
import { MorphToolCard } from './morph/MorphToolCard.jsx';
import { ToolRecommendationDialog } from './morph/ToolRecommendationDialog.jsx';
import { returnContext, withReturnTarget } from './resourceContext.js';
import { useScopedViewState } from './useScopedViewState.js';

const toolRank = new Map(toolHandoffOrder.map((name,index)=>[name,index]));
const handoffToolCategories = ['AI 创作与生成','传统艺术与数字创作','智能体工作台','设计与协作','3D 与动态','实时与交互','灵感与资源','数据与研究'];
function compareHandoffTools(a,b) {
  return (toolRank.get(a.name) ?? Infinity) - (toolRank.get(b.name) ?? Infinity) || 0;
}
const WorkflowAdmin = lazy(() => import("./WorkflowAdmin.jsx").then(({ WorkflowAdmin: component }) => ({ default: component })));
const WorkflowRunner = lazy(() => import("./WorkflowRunner.jsx").then(({ WorkflowRunner: component }) => ({ default: component })));

const TOOL_ICONS = { design: Palette, image: ImageSquare, idea: Lightbulb, learning: Path, ai: Robot, code: Code, link: LinkSimple };
const emptyToolForm = () => ({ category: "", name: "", detail: "", href: "https://", coverImageUrl: "", iconKey: "link", launchMode: "new_tab", featured: false, status: "active" });

/**
 * 工作流自己是否带着提示词。带着的话，「创作需求」输入节点只是"可选需求"：
 * 使用者什么都不填也该能一键出图；整条链路一句提示词都没有时才需要停下来问一句。
 */
const nodesCarryPrompt = (nodes, edges, id) => hasDownstreamPrompt(nodes, edges, id);

function WorkflowStudioContent({ accountId, initialWorkflowId, initialRunId = "", builderOpen = false, initialEditId = "", workflowCatalogRequested = false, onNavigate, onNotice, onRecommend, canPublish = false, canManageToolDirectory = false, variant = 'classic' }) {
  const [workflows, setWorkflows] = useState([]);
  const [catalogState,setCatalogState]=useState('loading'),[catalogError,setCatalogError]=useState('');
  const [catalogQuery,setCatalogQuery]=useState('');
  const [catalogTotal,setCatalogTotal]=useState(0);
  const [loadingMore,setLoadingMore]=useState(false);
  const catalogRequest=useRef(0);
  // 目录分页：后端默认每页 20 条。以前只取第一页且没有检索，第 21 条之后的工作流在目录里根本没有入口。
  const WORKFLOW_PAGE_SIZE = 20;
  const loadWorkflows=useCallback(async(query="")=>{
    const requestId=++catalogRequest.current;setCatalogState('loading');setCatalogError('');
    try { const payload=await getWorkflows(query, { includeDrafts: true, page: 1, pageSize: WORKFLOW_PAGE_SIZE });if(requestId!==catalogRequest.current)return;setWorkflows(payload.items??[]);setCatalogTotal(typeof payload.total==='number'?payload.total:(payload.items?.length??0));setCatalogState('ready'); }
    catch(error){if(requestId!==catalogRequest.current)return;setCatalogError(error.message);setCatalogState('error');}
  },[]);
  // 只追加、不重排：按当前已显示的条数推算下一页，并用 id 去重，慢请求或双击都不会把同一条工作流塞两遍。
  const loadMoreWorkflows=useCallback(async()=>{
    const requestId=catalogRequest.current;
    const page=Math.floor(workflows.length/WORKFLOW_PAGE_SIZE)+1;
    setLoadingMore(true);setCatalogError('');
    try {
      const payload=await getWorkflows(catalogQuery.trim(), { includeDrafts: true, page, pageSize: WORKFLOW_PAGE_SIZE });
      if(requestId!==catalogRequest.current)return;
      setWorkflows(current=>{const seen=new Set(current.map(item=>item.id));return [...current,...(payload.items??[]).filter(item=>!seen.has(item.id))];});
      if(typeof payload.total==='number')setCatalogTotal(payload.total);
    } catch(error) { if(requestId===catalogRequest.current) setCatalogError(error.message); }
    finally { setLoadingMore(false); }
  },[catalogQuery, workflows.length]);
  const searchWorkflows=(event)=>{ event.preventDefault(); void loadWorkflows(catalogQuery.trim()); };
  const [selected, setSelected] = useState(null);
  const [run, setRun] = useState(null);
  const [loading, setLoading] = useState(false);
  const [openError, setOpenError] = useState("");
  const opening = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const context = returnContext();
  const backToCatalog = () => onNavigate(context.to || studioUrl());
  const backLabel = context.to ? context.label : '返回技能工具';
  const openBuilder = () => onNavigate(withReturnTarget(studioUrl({builder:true})));
  const workflowCatalog = useRef(null);
  const workflowJumped = useRef(false);
  const [toolsReady, setToolsReady] = useState(false);
  useEffect(() => {
    if (!workflowCatalogRequested || initialWorkflowId || initialRunId || builderOpen) {
      workflowJumped.current = false;
      return;
    }
    if (!toolsReady || catalogState === 'loading' || workflowJumped.current) return;
    const frame = requestAnimationFrame(() => {
      if (!workflowCatalog.current) return;
      workflowCatalog.current.scrollIntoView({block:'start'});
      workflowJumped.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [workflowCatalogRequested, initialWorkflowId, initialRunId, builderOpen, toolsReady, catalogState]);
  const [autoError, setAutoError] = useState("");
  const advancing = useRef("");

  // 目录带 includeDrafts：作者在这里就能看到自己的草稿并直接试运行，不用先发布。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadWorkflows();return()=>{catalogRequest.current++;}; }, [loadWorkflows]);

  // A route opens the canvas; only an explicit start action creates a run.
  useEffect(() => {
    const requestId = ++opening.current;
    setSelected(null); setRun(null); setAutoError(''); setOpenError(''); advancing.current = '';
    if ((!initialWorkflowId && !initialRunId) || builderOpen) { setLoading(false); return; }
    setLoading(true);
    loadWorkflowSelection(initialWorkflowId, initialRunId, {getWorkflow,getWorkflowRun}).then(({detail, previous}) => {
      if(requestId !== opening.current) return;
      if(previous && previous.workflowId !== detail.id) throw new Error('执行记录不属于这个工作流，请返回目录重新打开');
      setSelected(detail); setRun(previous);
    }).catch(error => { if(requestId === opening.current) { setOpenError(error.message); onNotice(error.message); } })
      .finally(() => { if(requestId === opening.current) setLoading(false); });
    return () => { opening.current++; };
  }, [initialWorkflowId, initialRunId, builderOpen, onNotice]);
  const open = (workflow) => onNavigate(withReturnTarget(studioUrl({workflow:workflow.id})));
  const start = async () => {
    const requestId = opening.current;
    setLoading(true);
    try { const next = await startWorkflowRun(selected.id, {}, selected.versionId); setAutoError(""); if (!alive.current || requestId !== opening.current) return; onNavigate(withReturnTarget(studioUrl({workflow:selected.id,run:next.id}), context.to), {replace:true}); onNotice("工作流已开始，节点进度会自动保存"); }
    catch (error) { if(requestId === opening.current) onNotice(error.message); }
    finally { if(requestId === opening.current) setLoading(false); }
  };
  const executeNode = async (input = {}) => {
    const requestId = opening.current;
    setLoading(true);
    try { const next = await executeWorkflowRun(run.id, input); if(!alive.current || requestId !== opening.current) return; setAutoError(""); setRun(next); onNotice(next.status === "completed" ? "节点工作流已完成" : "节点已执行，正在进入下一节点"); }
    catch (error) { if(requestId === opening.current) onNotice(error.message); }
    finally { if(requestId === opening.current) setLoading(false); }
  };
  useEffect(() => {
    if (!run || !selected || loading || autoError || run.status !== "in_progress") return;
    const step = run.steps[run.currentStep];
    const node = run.nodes.find((item) => item.id === step?.id);
    // 一键跑到底：整条链路自己往下走，直到出图，不再让人一个节点一个节点点。
    // 正向/负向提示词都直接读节点里配好的默认值。
    // 只有「非现场给不可」的两种情况才停下来：要上传的参考图片；
    // 以及整条链路里一句提示词都没有时，创作需求必须问一句（否则没东西可生成）。
    if (run.context?.engine === "comfyui" || !node || (node.type === "load_image" && !skipNode(run.definition,node.id,run.context?.nodeResults))) return;
    if (!skipNode(run.definition,node.id,run.context?.nodeResults) && node.type === "input" && !String(node.data?.value ?? "").trim() && !nodesCarryPrompt(run.nodes, run.edges, node.id)) return;
    const key = `${run.id}:${run.currentStep}`;
    if (advancing.current === key) return;
    advancing.current = key;
    const requestId = opening.current;
    setLoading(true);
    executeWorkflowRun(run.id).then((next) => { if(alive.current && requestId === opening.current) setRun(next); }).catch((error) => {
      if(!alive.current || requestId !== opening.current) return;
      setAutoError(error.message || "节点运行失败");
      onNotice(error.message);
    }).finally(() => { if(alive.current && requestId === opening.current) setLoading(false); });
  }, [run, selected, loading, autoError, onNotice]);

  if ((initialWorkflowId || initialRunId) && !selected && !builderOpen) return <section className="portal-empty"><h2>{loading ? '正在打开工作流…' : '工作流暂时无法打开'}</h2>{openError && <p role="alert">{openError}</p>}<button onClick={backToCatalog}>{backLabel}</button></section>;
  if (selected?.definition?.engine === 'comfyui') return <ComfyCanvas readOnly editor={{name:selected.name,definition:selected.definition}} selected={selected} onNotice={onNotice} onBack={backToCatalog} />;
  if (selected) return <Suspense fallback={<PageLoading />}><WorkflowRunner selected={selected} run={run} loading={loading} autoError={autoError} onNotice={onNotice} onRetry={() => { advancing.current = ""; setAutoError(""); }} onBack={backToCatalog} onStart={start} onExecute={executeNode} /></Suspense>;
  if (builderOpen) return <div className="workflow-builder-entry">
    <button className="learning-back" onClick={backToCatalog}><ArrowLeft size={16} weight="bold" /> {backLabel}</button>
    <Suspense fallback={<PageLoading />}>
      <WorkflowAdmin showToast={onNotice} canPublish={canPublish} initialWorkflowId={initialEditId} onWorkflowNavigate={(id) => onNavigate(withReturnTarget(studioUrl({builder:true,edit:id}), context.to))} />
    </Suspense>
  </div>;
  return <section className="workflow-catalog">
    {variant === 'morph' && <MorphPageBanner title="专项技能工具" eyebrow="SKILL TOOLS"/>}
    <StudioReturnButton context={context} onNavigate={onNavigate}/>
    <div className={variant === 'morph' ? 'container morph-tool-catalog' : undefined}>
    <ToolDirectory accountId={accountId} onRecommend={onRecommend} variant={variant} canManage={canManageToolDirectory} onNotice={onNotice} onNavigate={onNavigate} onOpenWorkflowBuilder={openBuilder} onReadyChange={setToolsReady} />
    {/* 工具入口之后必须有节点工作流列表：之前这一块被工具目录挤掉了，学生根本点不进工作流。 */}
    <div className="workflow-catalog__list" id="workflow-catalog" ref={workflowCatalog}>
      <header className="workflow-catalog__toolbar">
        <div><p>// NODE WORKFLOWS</p><h2>节点工作流</h2><span>先打开画布查看节点，再点击开始运行；编辑与新建请进入工作流管理。</span></div>
        <div className="workflow-catalog__actions">
          <form className="workflow-catalog__search" role="search" onSubmit={searchWorkflows}>
            <input value={catalogQuery} onChange={(event) => setCatalogQuery(event.target.value)} placeholder="搜索工作流名称或描述" aria-label="搜索节点工作流" />
            <button type="submit" disabled={catalogState === 'loading'}><MagnifyingGlass size={16} weight="bold" /> 搜索</button>
          </form>
          <button className="primary-button" disabled={loading} onClick={openBuilder}><Plus size={18} weight="bold" /> 管理与新建工作流</button>
        </div>
      </header>
      {catalogState==='loading'&&<p role="status">正在同步节点工作流…</p>}
      {catalogState==='error'&&<p className="catalog-inline-warning" role="alert">工作流目录暂时无法加载：{catalogError}。<button onClick={() => loadWorkflows(catalogQuery.trim())}>重新加载工作流</button></p>}
      {workflows.length ? <section className="workflow-grid">{workflows.map((workflow) => {
        // 只有作者本人能在这里看到草稿，所以「草稿」标记同时也是一次试运行的入口。
        const draft = workflow.versionPublished === false;
        return <article className={`workflow-card${draft ? " workflow-card--draft" : ""}`} key={workflow.id}>
          <Wrench size={21} weight="bold" />
          <span>{workflow.category}{draft ? " · 草稿" : ""}</span>
          <h3>{workflow.name}</h3>
          <p>{workflow.description}</p>
          <small className="workflow-card__state">{draft ? `${workflow.publishedVersionNumber?'已发布 V'+workflow.publishedVersionNumber+' · ':''}最新草稿 V${workflow.versionNumber??0}，草稿试运行仅自己可见` : workflow.versionNumber ? `公开版本 V${workflow.versionNumber} · 已发布` : "尚无保存版本"}</small>
          <button disabled={loading} onClick={() => open(workflow)}>{draft ? "打开草稿画布" : "打开节点画布"} <ArrowRight size={16} weight="bold" /></button>
        </article>;
      })}</section> : catalogState==='ready'&&<div className="empty-state"><Wrench size={28} weight="thin" /><strong>{catalogQuery.trim() ? "没有匹配的节点工作流" : "还没有节点工作流"}</strong><span>{catalogQuery.trim() ? `「${catalogQuery.trim()}」没有匹配到工作流名称或描述，换个关键词试试。` : "进入「管理与新建工作流」搭一个：保存后你就能在这里试运行，发布后其他人也能看到。"}</span></div>}
      {(workflows.length > 0 || catalogTotal > 0) && <footer className="workflow-catalog__pager">
        <span>已显示 {workflows.length} / {catalogTotal} 条{catalogQuery.trim() ? `（搜索：${catalogQuery.trim()}）` : ""}</span>
        {workflows.length < catalogTotal && <button className="outline-button" disabled={loadingMore || catalogState === 'loading'} onClick={loadMoreWorkflows}>{loadingMore ? "正在加载…" : `加载更多（还有 ${catalogTotal - workflows.length} 条）`}</button>}
      </footer>}
    </div>
    </div>
  </section>;
}
function ToolDirectory({ accountId, onRecommend, canManage, onNotice, onOpenWorkflowBuilder, variant, onNavigate, onReadyChange }) {
 const {enabled:comfyEnabled}=useComfyFeature();
  const [links, setLinks] = useState([]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyToolForm);
  const [editingId, setEditingId] = useState(null);
  const initialQuery = new URLSearchParams(window.location.search).get('toolQuery') || '';
  const filterScope = accountId + ':tools:' + initialQuery;
  const [category, setCategory] = useScopedViewState(filterScope + ':category', '全部');
  const [viewMode, setViewMode] = useScopedViewState(accountId + ':tools:view', 'grid');
  const [toolQuery, setToolQuery] = useScopedViewState(filterScope + ':query', initialQuery);
  const [toolState,setToolState] = useState('loading');
  const [toolError,setToolError] = useState('');
  useEffect(() => {
    onReadyChange?.(toolState !== 'loading');
    return () => onReadyChange?.(false);
  }, [onReadyChange, toolState]);

  const load = useCallback(() => {
    setToolState('loading');setToolError('');
    const request = canManage ? getManagedToolDirectoryLinks : getToolDirectoryLinks;
    request().then((payload) => {setLinks((payload.items ?? []).map(tool=>({...tool,category:toolCategoryName(tool.category)})));setToolState('ready');}).catch((error) => {setToolState('error');setToolError(error.message);onNotice(error.message);});
  }, [canManage, onNotice]);
  useEffect(() => { load(); }, [load]);
  const categories = useMemo(() => {
    const active = new Set(links.filter(item=>item.status==='active').map(item=>item.category).filter(Boolean));
    return ['全部',...(variant==='morph'?[...handoffToolCategories.filter(category=>active.delete(category)),...active]:active)];
  },[links,variant]);
  // 皮影与其它工具同属一份清单：早前它单独占一张大卡，其余工具在下面另起一段；
  // 现在全部按同一行式呈现，管理员也能像别的工具一样编辑它。
  const visibleLinks = useMemo(() => {
    const matching=links.filter((item) => item.status === "active" && (category==='全部'||item.category===category)&&morphQueryMatches([item.name,item.detail,item.category,...(item.catalog?.tags||[])],toolQuery)).filter(tool=>comfyEnabled===true||!(tool.id==='tool-directory-workflow'||/^\/(?:admin\/workflows|studio\?(?:.*&)?(?:builder|workflow|edit|run)=)/.test(tool.href)));
    return variant==='morph'?matching.sort(compareHandoffTools):matching;
  },[category,links,toolQuery,variant,comfyEnabled]);
  const openNew = () => { setEditingId(null); setForm(emptyToolForm()); setEditorOpen(true); };
  const edit = (item) => { setEditingId(item.id); setForm({ category: item.category, name: item.name, detail: item.detail, href: item.href, coverImageUrl: item.coverImageUrl || "", iconKey: item.iconKey, launchMode: item.launchMode, featured: item.featured, status: item.status }); setEditorOpen(true); };
  const submit = async (event) => {
    event.preventDefault(); setSaving(true);
    try { const item = editingId ? await updateToolDirectoryLink(editingId, form) : await createToolDirectoryLink(form); setLinks((current) => editingId ? current.map((entry) => entry.id === item.id ? item : entry) : [...current, item]); setEditorOpen(false); setEditingId(null); setForm(emptyToolForm()); onNotice(editingId ? "工具条目已更新。" : "工具栏目已添加，所有登录用户现在都能看到。"); }
    catch (error) { onNotice(error.message); } finally { setSaving(false); }
  };
  return <section className="tool-directory" aria-label="设计工具">{variant !== 'morph' && <header className="tool-directory__header"><div className="tool-directory__page-copy"><p>ARTEDU · DESIGN TOOLS</p><div><h1>设计工具</h1></div><small>按创作阶段选择工具；外部网站会在新标签页打开。</small></div><div className="tool-directory__actions"><div className="tool-directory__view-switch" role="group" aria-label="切换工具浏览方式"><button type="button" className={viewMode === "grid" ? "is-active" : ""} aria-label="卡片浏览" aria-pressed={viewMode === "grid"} title="卡片浏览" onClick={() => setViewMode("grid")}><SquaresFour size={17} weight="bold" /></button><button type="button" className={viewMode === "list" ? "is-active" : ""} aria-label="列表浏览" aria-pressed={viewMode === "list"} title="列表浏览" onClick={() => setViewMode("list")}><ListBullets size={18} weight="bold" /></button></div>{canManage && <button className="outline-button tool-directory__manage" onClick={openNew}><Plus size={16} weight="bold" /> 添加工具</button>}</div></header>}{editorOpen && <form className="tool-directory__editor" onSubmit={submit}><label>栏目名称<input required value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder="例如：三维与动效" /></label><label>工具名称<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：Blender" /></label><label>用途说明<input required value={form.detail} onChange={(event) => setForm({ ...form, detail: event.target.value })} placeholder="一句话说明使用场景" /></label><label>链接或站内路径<input required value={form.href} onChange={(event) => setForm({ ...form, href: event.target.value })} placeholder="https://… 或 /learning" /></label><label>背景图地址（可选）<input value={form.coverImageUrl} onChange={(event) => setForm({ ...form, coverImageUrl: event.target.value })} placeholder="/assets/… 或 https://…" /></label><label>图标<select value={form.iconKey} onChange={(event) => setForm({ ...form, iconKey: event.target.value })}>{Object.entries({ design: "设计", image: "图片", idea: "灵感", learning: "学习", ai: "AI", code: "开发", link: "通用" }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>打开方式<select value={form.launchMode} onChange={(event) => setForm({ ...form, launchMode: event.target.value })}><option value="new_tab">新标签页</option><option value="same_tab">当前页</option></select></label><label className="tool-directory__check"><input type="checkbox" checked={form.featured} onChange={(event) => setForm({ ...form, featured: event.target.checked })} /> 首页推荐</label>{editingId && <label>状态<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="active">展示</option><option value="archived">下架（保留记录）</option></select></label>}<button className="primary-button" disabled={saving}>{saving ? "正在保存…" : editingId ? "保存修改" : "保存并发布入口"}</button></form>}{variant === 'morph' && <CatalogControls label="工具筛选"
      options={categories.map(item=>({value:item,label:item}))}
      value={category} onChange={setCategory} query={toolQuery} onQueryChange={setToolQuery} searchLabel="搜索技能工具" placeholder="搜索专项技能工具…"
      loading={toolState==='loading'} resultLabel={`${visibleLinks.length} / ${links.filter(item=>item.status==='active').length} 个工具`}
      selected={[toolQuery&&{label:`搜索：${toolQuery}`,onRemove:()=>setToolQuery('')},category!=='全部'&&{label:category,onRemove:()=>setCategory('全部')}].filter(Boolean)}
      onClear={()=>{setCategory('全部');setToolQuery('');}} actions={<div className="tool-directory__actions"><button type="button" className="morph-text-link" onClick={onRecommend}>推荐一个工具</button><div className="tool-directory__view-switch" role="group" aria-label="切换工具浏览方式"><button type="button" className={viewMode === "grid" ? "is-active" : ""} aria-label="卡片浏览" aria-pressed={viewMode === "grid"} title="卡片浏览" onClick={() => setViewMode("grid")}><SquaresFour size={17} weight="bold" /></button><button type="button" className={viewMode === "list" ? "is-active" : ""} aria-label="列表浏览" aria-pressed={viewMode === "list"} title="列表浏览" onClick={() => setViewMode("list")}><ListBullets size={18} weight="bold" /></button></div>{canManage && <button className="outline-button tool-directory__manage" onClick={openNew}><Plus size={16} weight="bold" /> 添加工具</button>}</div>}
    />}{variant === 'morph' && toolState === 'error' && <div className="empty" role="alert"><p>{toolError}</p><button className="button secondary" onClick={load}>重新加载工具</button></div>}{variant !== 'morph' && <div className="tool-directory__toolbar" aria-label="工具分类"><span>按用途浏览</span><div>{categories.map((item) => <button type="button" className={category === item ? "is-active" : ""} key={item} onClick={() => setCategory(item)}>{item}</button>)}</div><em>{visibleLinks.length} 个入口</em></div>}
    <div className={`tool-directory__list tool-directory__list--${viewMode}`}>{visibleLinks.map((tool) => <ToolDirectoryCard accountId={accountId} variant={variant} key={tool.id} tool={tool} canManage={canManage} onEdit={edit} onNavigate={onNavigate} onOpenWorkflowBuilder={onOpenWorkflowBuilder} />)}</div>

    {variant === 'morph' && toolState === 'ready' && !visibleLinks.length && <div className="empty"><h2>没有匹配的工具</h2><p>试试其他名称或用途分类。</p><button className="button secondary" onClick={()=>{setCategory('全部');setToolQuery('');}}>清除工具筛选</button></div>}</section>;
}

/**
 * 外链工具的图标优先用目标站点自己的页标（favicon），拿不到才退回内置图标。
 * 依次尝试：站点根目录 favicon.ico → DuckDuckGo 图标服务 → Google 图标服务，
 * 全失败才显示内置矢量图标；图片请求不带来源信息，也不会带平台登录信息。
 */
function ToolSiteIcon({ href, fallback, progressive = false }) {
  const sources = useMemo(() => faviconSourcesFor(href), [href]);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setIndex(0); setLoaded(false); }, [href]);
  if (!sources.length || index >= sources.length) return fallback;
  if (progressive) return <span className="morph-tool-site-icon">{fallback}<img className="tool-directory__favicon" src={sources[index]} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" style={{opacity:loaded?1:0}} onLoad={()=>setLoaded(true)} onError={()=>{setLoaded(false);setIndex(value=>value+1);}}/></span>;
  return <img className="tool-directory__favicon" src={sources[index]} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setIndex((value) => value + 1)} />;
}

function ToolDirectoryCard({ accountId, tool, canManage, onEdit, onOpenWorkflowBuilder, onNavigate, variant }) {
  const Icon = TOOL_ICONS[tool.iconKey] ?? LinkSimple;
  if (variant === 'morph') return <MorphToolCard accountId={accountId} tool={tool} icon={<ToolSiteIcon progressive href={tool.href} fallback={<Icon size={26} weight="duotone"/>}/>} canManage={canManage} onEdit={onEdit} onNavigate={onNavigate} onOpenWorkflowBuilder={onOpenWorkflowBuilder}/>;
  const external = tool.launchMode !== "same_tab";
  const cover = tool.coverImageUrl || ({ design: "/assets/learning/ai-design-foundations.jpg", image: "/assets/learning/traditional-patterns.jpg", idea: "/assets/learning/vibe-coding.jpg", learning: "/assets/learning/traditional-patterns.jpg", ai: "/assets/learning/ai-design-foundations.jpg", code: "/assets/learning/vibe-coding.jpg", link: "/assets/learning/ai-design-foundations.jpg" }[tool.iconKey] ?? "/assets/learning/ai-design-foundations.jpg");
  const content = <><span className="tool-directory__cover" style={{ backgroundImage: `url(${cover})` }} aria-hidden="true" /><span className="tool-directory__veil"><span className="tool-directory__icon" style={tool.coverImageUrl ? { backgroundImage: `url(${tool.coverImageUrl})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>{!tool.coverImageUrl && <ToolSiteIcon href={tool.href} fallback={<Icon size={25} weight="duotone" />} />}</span><span className="tool-directory__copy"><small>{tool.category} · {tool.featured ? "推荐工具" : external ? "外部工具" : "平台功能"}</small><b>{tool.id === "tool-directory-workflow" ? "管理与新建工作流" : tool.name}</b><em>{tool.id === "tool-directory-workflow" ? "查看、编辑或新建节点工作流" : tool.detail}</em></span><span className="tool-directory__play"><span /></span></span></>;
  const isWorkflowBuilder = tool.id === "tool-directory-workflow";
  return <article className="tool-directory__card">{isWorkflowBuilder ? <button type="button" className="tool-directory__launch" onClick={onOpenWorkflowBuilder} aria-label="打开工作流管理与创建页面">{content}</button> : <a href={tool.href} onClick={event=>{if(tool.href.startsWith('/') && !external && onNavigate && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey){event.preventDefault();onNavigate(tool.href);}}} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined} referrerPolicy={external ? "no-referrer" : undefined}>{content}</a>}{canManage && <button className="tool-directory__edit" onClick={() => onEdit(tool)} aria-label={`编辑 ${tool.name}`}><PencilSimple size={14} weight="bold" /><span>编辑</span></button>}</article>;
}


function StudioReturnButton({context,onNavigate}) {
 return context.to && <button type="button" className="learning-back audit-resource-return" onClick={()=>onNavigate(context.to)}><ArrowLeft size={16}/>{context.label}</button>;
}

export function WorkflowStudio(props){
 const {enabled}=useComfyFeature();
 const [recommendOpen,setRecommendOpen]=useState(false);
 const openRecommendation=()=>setRecommendOpen(true);
 const workflowCatalogRequested = new URLSearchParams(window.location.search).get('view') === 'workflows' || window.location.hash === '#workflow-catalog';
 const tools = <ToolDirectory accountId={props.accountId} onRecommend={openRecommendation} variant={props.variant} canManage={props.canManageToolDirectory} onNotice={props.onNotice} onNavigate={props.onNavigate}/>;
 return <>{enabled===true
   ? <WorkflowStudioContent {...props} onRecommend={openRecommendation} workflowCatalogRequested={workflowCatalogRequested}/>
   : <section className="workflow-catalog">
   {props.variant === 'morph' && <MorphPageBanner title="专项技能工具" eyebrow="SKILL TOOLS"/>}
   <StudioReturnButton context={returnContext()} onNavigate={props.onNavigate}/>
   {(workflowCatalogRequested||props.initialWorkflowId||props.initialRunId||props.builderOpen)&&<ComfyDisabled/>}
   {props.variant === 'morph' ? <div className="container morph-tool-catalog">{tools}</div> : tools}
 </section>}
 {recommendOpen&&<ToolRecommendationDialog accountId={props.accountId} onClose={()=>setRecommendOpen(false)} onNotice={props.onNotice}/>}
 </>;
}
