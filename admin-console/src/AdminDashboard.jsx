import {ComfyFeatureControl} from "./ComfyFeature.jsx";
/**
 * 【管理后台】按当前栏目显示总览、用户、额度、审核及相关管理页面。先看导出的 AdminDashboard，再追某个栏目使用的 API；表格、抽屉和表单是界面组件，最终写入由后端验证。
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {useDialogFocus} from './useDialogFocus.js';
import { ReviewDialog } from "./ReviewDialog.jsx";
import { reviewDate, reviewStatusLabels } from "./reviewPresentation.js";
import { RuntimeStatus } from "./RuntimeStatus.jsx";
import {
  Asterisk, ArrowRight, Bell, CaretDown, ChartBar, Check, Clock, Coins, Eye,
  BookOpenText, CirclesThreePlus, FileImage, Gauge, List, MagnifyingGlass, Robot, ShieldCheck,
  Flag, PlugsConnected, SlidersHorizontal, Sparkle, Users, Warning, X,
} from "@phosphor-icons/react";
import {
  getAdminDashboard,
  getAdminReports,
  getAdminReviews,
  getAdminUsers,
  reviewSubmission,
  decideReport,
  updateUserQuota,
  updateUsersQuota,
  updateUserStatus,
  atomicRequest,
} from "./services/adminApi.js";
import { AdminCourses } from "./AdminCourses.jsx";
import { AdminCaseManager } from './AdminContentTools.jsx';
import { WorkflowAdmin } from "./WorkflowAdmin.jsx";
import { KnowledgeAdmin } from "./KnowledgeAdmin.jsx";
import { ToolRecommendationReview } from './ToolRecommendationReview.jsx';
import { useFeedback } from "./FeedbackCenter.jsx";
import { quotaDraft, quotaDraftChanges, quotaInputValue, validQuotaDraft } from './adminQuotaModel.js';
const AtomicReviewPanel=lazy(()=>import('./AtomicLearningHub.jsx').then(module=>({default:module.AtomicReviewPanel})));

const navItems = [
  { id: "overview", label: "总览", icon: ChartBar },
  { id: "users", label: "用户管理", icon: Users },
  { id: "courses", label: "课程资源", icon: BookOpenText },
  { id: "knowledge", label: "知识图谱", icon: BookOpenText },
  { id: "workflows", label: "工作流管理", icon: CirclesThreePlus },
  { id: "reviews", label: "内容审核", icon: ShieldCheck },
  { id: "reports", label: "举报处理", icon: Flag },
];

const statusLabel = { active: "正常", limited: "额度用尽", suspended: "已停用" };

function formatQuotaLimit(value, unit) { return value === null || value === undefined ? `不限 / ${unit}` : `${value} / ${unit}`; }
function formatLastActive(value) {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return "暂无记录";
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return "刚刚活跃";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小时前`;
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(timestamp));
}

function AppLogo() {
  return <div className="brand"><div className="brand__mark"><Asterisk size={23} weight="bold" aria-hidden="true" /></div><div><strong>MORPH LAB</strong><span>AI + Design 实验室 · ArtEdu 管理台</span></div></div>;
}

function Sidebar({ section, onSectionChange, open, onClose, pendingCount, items, actor, onBack, dashboard }) {
  return <>
    {open && <button className="scrim" aria-label="关闭菜单" onClick={onClose} />}
    <aside className={`sidebar ${open ? "is-open" : ""}`}>
      <div className="sidebar__top"><AppLogo /><button className="icon-button sidebar__close" onClick={onClose} aria-label="关闭导航"><X size={20} weight="bold" /></button></div>
      <div className="sidebar__eyebrow">// ADMIN CONSOLE</div>
      <nav className="side-nav" aria-label="管理员导航">
        {items.map((item, index) => { const Icon = item.icon; return <button key={item.id} className={section === item.id ? "is-active" : ""} onClick={() => { onSectionChange(item.id); onClose(); }}><span className="side-nav__index">0{index + 1}</span><Icon size={20} weight={section === item.id ? "fill" : "regular"} /><span>{item.label}</span>{item.id === "reviews" && <b>{pendingCount}</b>}</button>; })}
      </nav>
      {/* 管理台是独立页面，站点顶栏不在场：这里必须留一个明确的「返回首页」入口。 */}
      <button className="sidebar__back" onClick={onBack}>← 返回 ArtEdu 首页</button>
      {/* 状态文案跟随真实模型配置数量，不再写死成"未启用"——否则与用户端实际可用的模型自相矛盾。 */}
      <div className="sidebar__notice"><div className="sidebar__notice-label"><Sparkle size={15} weight="fill" /> 系统状态</div><strong>{dashboard ? (dashboard.activeModels > 0 ? "模型服务已接入" : "模型服务未启用") : "正在读取模型配置"}</strong><div className="status-line"><span /> {dashboard ? `${dashboard.activeModels} 个模型配置已启用` : "正在读取模型配置"}</div></div>
      <div className="sidebar__account"><div className="avatar avatar--light">{actor?.shortName?.slice(0, 1) ?? "管"}</div><div><strong>{actor?.shortName ?? "平台管理员"}</strong><span>{actor?.roleLabel ?? "管理员"}</span></div><CaretDown size={16} weight="bold" /></div>
    </aside>
  </>;
}

function Topbar({ section, onOpenMenu, actor, onBack, users, reviews, dashboard, onNavigate, atomicPending }) {
  const titles = { knowledge: ["知识图谱", "维护知识点、资源关联与能力目标"], overview: ["管理总览", "查看平台状态、额度消耗与待办事项"], users: ["用户管理", "管理账户状态与每个用户的 API 使用额度"], courses: ["课程资源", "创建课程、配置课时并完成发布审核"], workflows: ["工作流管理", "创建教学与创作路径，编辑版本并发布到学生端"], reviews: ["内容审核", "审核作品、学习原子、课程与心得"], reports: ["举报处理", "核对社区举报并决定保留或隐藏内容"] };
  const [query, setQuery] = useState("");
  const [showNotifications, setShowNotifications] = useState(false);
  const results = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return [];
    const matchedUsers = users.filter((user) => `${user.name}${user.id}${user.department ?? ""}`.toLowerCase().includes(keyword)).slice(0, 4).map((user) => ({ id: `user-${user.id}`, label: user.name, detail: `${user.identity} · ${user.department ?? "未分院系"}`, section: "users" }));
    const matchedReviews = reviews.filter((review) => `${review.id}${review.title}${review.author}`.toLowerCase().includes(keyword)).slice(0, 4).map((review) => ({ id: `review-${review.id}`, label: review.title, detail: `${review.author} · ${review.status === "pending" ? "待审核" : "已处理"}`, section: "reviews" }));
    return [...matchedUsers, ...matchedReviews].slice(0, 6);
  }, [query, reviews, users]);
  const notifications = useMemo(() => {
    const items = [];
    const pending = reviews.filter((item) => item.status === "pending").length;
    const quotaAlerts = users.filter((user) => user.monthlyLimit > 0 && user.monthlyUsed / user.monthlyLimit >= 0.7).length;
    if (pending) items.push({ id: "reviews", title: `${pending} 项作品等待审核`, detail: "进入审核队列处理投稿", section: "reviews" });
    if(atomicPending)items.push({id:'atomic',title:`${atomicPending} 项原子、课程或心得等待审核`,detail:'进入“原子 / 课程 / 心得审核”处理',section:'reviews'});
    if (quotaAlerts) items.push({ id: "quota", title: `${quotaAlerts} 个账户额度接近上限`, detail: "检查并调整用户额度", section: "users" });
    if (dashboard && dashboard.activeModels === 0) items.push({ id: "models", title: "模型服务尚未启用", detail: "创作任务会保存草稿，不会调用外部模型", section: "overview" });
    return items;
  }, [dashboard, reviews, users, atomicPending]);
  return <header className="topbar">
    <button className="icon-button menu-button" onClick={onOpenMenu} aria-label="打开导航"><List size={22} weight="bold" /></button>
    <div className="topbar__title"><p>// CONTROL CENTER</p><div><strong>{titles[section][0]}</strong><span>{titles[section][1]}</span></div></div>
    <button className="topbar__back" onClick={onBack}>← 返回首页</button>
    <form className="global-search" onSubmit={(event) => { event.preventDefault(); if (results[0]) { onNavigate(results[0].section); setQuery(""); } }}><MagnifyingGlass size={18} weight="bold" /><input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="全局搜索" placeholder="搜索用户或投稿作品……" />{query ? <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={14} weight="bold" /></button> : <kbd>Enter</kbd>}{results.length > 0 && <div className="admin-search-results">{results.map((result) => <button type="button" key={result.id} onClick={() => { onNavigate(result.section); setQuery(""); }}><strong>{result.label}</strong><span>{result.detail}</span></button>)}</div>}</form>
    <div className="topbar__notification-wrap"><button className="topbar__alert" aria-label="通知" aria-expanded={showNotifications} onClick={() => setShowNotifications((open) => !open)}><Bell size={21} weight="bold" />{notifications.length > 0 && <span>{notifications.length}</span>}</button>{showNotifications && <section className="notification-panel"><header><strong>待处理提醒</strong><button onClick={() => setShowNotifications(false)} aria-label="关闭通知"><X size={15} weight="bold" /></button></header>{notifications.length ? notifications.map((item) => <button key={item.id} onClick={() => { onNavigate(item.section); setShowNotifications(false); }}><strong>{item.title}</strong><span>{item.detail}</span></button>) : <p>目前没有待处理事项。</p>}</section>}</div>
    <div className="topbar__admin"><div className="avatar">{actor?.shortName?.slice(0, 1) ?? "管"}</div><div><strong>{actor?.shortName ?? "管理员"}</strong><span>{actor?.roleLabel ?? "超级管理员"}</span></div></div>
  </header>;
}

function MetricCard({ label, value, change, accent, icon: Icon }) {
  return <article className={`metric-card ${accent ? "metric-card--accent" : ""}`}><div className="metric-card__header"><span>{label}</span><Icon size={22} weight="bold" /></div><strong>{value}</strong><p>{change}</p><div className="metric-card__corner" /></article>;
}

function formatCount(value) {
  if (value === undefined || value === null) return "读取中";
  return Number(value).toLocaleString("zh-CN");
}

function Overview({ users, reviews, dashboard, onNavigate, onEditQuota }) {
  const totalUsed = users.reduce((sum, user) => sum + user.monthlyUsed, 0);
  const hourlyUsage = dashboard?.hourlyApiCalls ?? [];
  const maxHourlyUsage = Math.max(1, ...hourlyUsage.map((item) => Number(item.calls)));
  return <div className="page-content">
    <section className="metrics-grid">
      <MetricCard label="平台用户" value={String(dashboard?.users ?? users.length)} change="当前统计" icon={Users} />
      <MetricCard label="本月 API 调用" value={formatCount(dashboard?.monthlyApiCalls)} change={`${formatCount(dashboard?.todayApiCalls)} 次 · 今日`} icon={Gauge} accent />
      <MetricCard label="待审核作品" value={String(dashboard?.pendingReviews ?? reviews.filter((item) => item.status === "pending").length)} change="当前统计" icon={ShieldCheck} />
      <MetricCard label="已消耗额度" value={totalUsed.toLocaleString()} change="数据库用户额度合计" icon={Coins} />
    </section>
    <section className="overview-grid">
      <article className="panel usage-panel"><div className="panel__heading"><div><p>// API USAGE</p><h2>调用统计</h2></div><span className="live-chip">实时更新</span></div><div className="usage-summary"><strong>{formatCount(dashboard?.todayApiCalls)}</strong><span>次调用 · 今日</span></div><div className="usage-chart" aria-label="最近八小时 API 调用趋势">{hourlyUsage.map((item) => <div key={item.hour} title={`${new Date(item.hour).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}：${item.calls} 次`}><i style={{ height: `${Math.max(5, Math.round(Number(item.calls) / maxHourlyUsage * 100))}%` }} /><span>{new Date(item.hour).getHours().toString().padStart(2, "0")}</span></div>)}</div><small className="usage-chart__caption">最近 8 小时 · 成功调用</small></article>
      <article className="panel model-panel"><div className="panel__heading"><div><p>// MODEL STATUS</p><h2>模型服务</h2></div><span className="live-chip"><i /> {dashboard ? `${dashboard.activeModels} 个配置已启用` : "读取中"}</span></div>{dashboard && dashboard.activeModels > 0
        ? <div className="empty-state"><Robot size={28} /><strong>模型服务已接入</strong><span>让问题成为想象的入口，让想象逐渐拥有形状。创作问答、图像与文档能力已汇集于此。</span></div>
        : <div className="empty-state"><Robot size={28} /><strong>模型服务未启用</strong><span>用户端仍可使用本地演示流程；接入密钥与执行器后再开放真实生成。</span></div>}</article>
      <article className="panel review-panel"><div className="panel__heading"><div><p>// REVIEW QUEUE</p><h2>最新待审核</h2></div><button className="text-button" onClick={() => onNavigate("reviews")}>全部审核 <ArrowRight size={16} weight="bold" /></button></div><div className="review-list">{reviews.filter((item) => item.status === "pending").slice(0, 3).map((item, index) => <button key={item.id} onClick={() => onNavigate("reviews")}><span className="queue-index">0{index + 1}</span><div><strong>{item.title}</strong><span>{item.author} · {item.department}</span></div><em title={item.submittedAt}>{reviewDate(item.submittedAt)}</em><ArrowRight size={17} weight="bold" /></button>)}{reviews.every((item) => item.status !== "pending") && <div className="empty-state empty-state--compact"><Check size={26} /><strong>审核队列已清空</strong><span>新的用户投稿会显示在这里。</span></div>}</div></article>
      <article className="panel quota-alerts"><div className="panel__heading"><div><p>// QUOTA ALERTS</p><h2>额度预警</h2></div><button className="text-button" onClick={() => onNavigate("users")}>管理用户 <ArrowRight size={16} weight="bold" /></button></div>{users.filter((user) => user.monthlyLimit > 0 && user.monthlyUsed / user.monthlyLimit >= 0.7).slice(0, 3).map((user) => { const ratio = Math.round((user.monthlyUsed / user.monthlyLimit) * 100); return <div className="quota-alert" key={user.id}><div className="avatar avatar--outline">{user.initials}</div><div className="quota-alert__info"><strong>{user.name}</strong><span>{user.monthlyUsed} / {user.monthlyLimit} 额度</span></div><div className="quota-alert__meter"><div><i style={{ width: `${ratio}%` }} /></div><span>{ratio}%</span></div><button className="small-button" onClick={() => onEditQuota(user)}>调整</button></div>; })}{!users.some(user=>user.monthlyLimit>0&&user.monthlyUsed/user.monthlyLimit>=0.7)&&<p className="audit-panel-empty">当前没有接近月额度上限的用户。</p>}</article>
    </section>
  </div>;
}

const USERS_PAGE_SIZE = 8;

function UsersPage({ users, onEditQuota, onToggleStatus, selectedIds, onSelectionChange, onOpenBulkQuota, canManageQuota }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [identity, setIdentity] = useState("all");
  const [department, setDepartment] = useState("all");
  const [page, setPage] = useState(1);
  const departments = useMemo(() => [...new Set(users.map((user) => user.department).filter(Boolean))].sort(), [users]);
  const filteredUsers = useMemo(() => users.filter((user) => {
    const matchedQuery = `${user.name}${user.id}${user.department ?? ""}`.toLowerCase().includes(query.toLowerCase());
    const matchedStatus = status === "all" || user.status === status;
    const matchedIdentity = identity === "all" || user.identity === identity;
    const matchedDepartment = department === "all" || user.department === department;
    return matchedQuery && matchedStatus && matchedIdentity && matchedDepartment;
  }), [query, status, identity, department, users]);
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / USERS_PAGE_SIZE));
  const pageUsers = filteredUsers.slice((page - 1) * USERS_PAGE_SIZE, page * USERS_PAGE_SIZE);
  const pageIds = pageUsers.map((user) => user.id);
  const pageFullySelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  useEffect(() => setPage(1), [query, status, identity, department]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  useEffect(() => onSelectionChange((current) => new Set([...current].filter((id) => users.some((user) => user.id === id)))), [onSelectionChange, users]);
  const toggleSelection = (id) => onSelectionChange((current) => { const next = new Set(current); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const togglePageSelection = () => onSelectionChange((current) => { const next = new Set(current); pageFullySelected ? pageIds.forEach((id) => next.delete(id)) : pageIds.forEach((id) => next.add(id)); return next; });
  return <div className="page-content">
    <section className="page-intro"><div><p>// USER DIRECTORY</p><h1>用户与 API 额度</h1><span>共 {users.length} 个账户 · 支持按用户限制日额度、月额度和并发任务数</span></div>{canManageQuota && <button className="primary-button" disabled={!selectedIds.size} onClick={onOpenBulkQuota}><Users size={18} weight="bold" /> 批量设置额度{selectedIds.size ? `（${selectedIds.size}）` : ""}</button>}</section>
    <section className="table-panel">
      <div className="table-tools"><label><MagnifyingGlass size={18} weight="bold" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索姓名、编号或院系" /></label><div className="segmented" aria-label="用户状态筛选">{[["all", "全部"], ["active", "正常"], ["limited", "额度用尽"], ["suspended", "已停用"]].map(([value, label]) => <button key={value} className={status === value ? "is-active" : ""} onClick={() => setStatus(value)}>{label}</button>)}</div><label className="select-tool"><span>身份</span><select value={identity} onChange={(event) => setIdentity(event.target.value)}><option value="all">全部身份</option><option value="学生">学生</option><option value="教师">教师</option><option value="运营">运营</option><option value="管理员">管理员</option></select></label><label className="select-tool"><span>院系</span><select value={department} onChange={(event) => setDepartment(event.target.value)}><option value="all">全部院系</option>{departments.map((item) => <option key={item} value={item}>{item}</option>)}</select></label></div>
      <div className="user-table-wrap"><table className="user-table"><thead><tr>{canManageQuota && <th><input type="checkbox" aria-label="选择本页全部用户" checked={pageFullySelected} onChange={togglePageSelection} /></th>}<th>用户</th><th>身份</th><th>API 额度</th><th>本月使用</th><th>状态</th><th>最近活跃</th><th><span className="sr-only">操作</span></th></tr></thead><tbody>{pageUsers.map((user) => { const ratio = user.monthlyLimit ? Math.min(100, Math.round(user.monthlyUsed / user.monthlyLimit * 100)) : 0; return <tr key={user.id}>{canManageQuota && <td><input type="checkbox" aria-label={`选择${user.name}`} checked={selectedIds.has(user.id)} onChange={() => toggleSelection(user.id)} /></td>}<td><div className="user-cell"><div className="avatar avatar--outline">{user.initials}</div><div><strong>{user.name}</strong><span>{user.id} · {user.department}</span></div></div></td><td><span className="identity-chip">{user.identity}</span></td><td><strong>{formatQuotaLimit(user.dailyLimit, "日")}</strong><span className="sub-value">{formatQuotaLimit(user.monthlyLimit, "月")} · 并发 {user.concurrentLimit ?? "不限制"}</span></td><td><div className="table-meter"><div><i style={{ width: `${ratio}%` }} /></div><span>{user.monthlyLimit === null ? "—" : `${ratio}%`}</span></div></td><td><span className={`status-chip status-chip--${user.status}`}><i />{statusLabel[user.status]}</span></td><td title={user.lastActive}>{formatLastActive(user.lastActive)}</td><td><div className="row-actions">{canManageQuota ? <><button onClick={() => onEditQuota(user)}>额度</button><button onClick={() => onToggleStatus(user)}>{user.status === "suspended" ? "启用" : "停用"}</button></> : <span className="sub-value">仅管理员可调整</span>}</div></td></tr>; })}</tbody></table></div>
      {/* 窄屏保留相同的额度和管理操作，但改用可纵向阅读的用户卡片。 */}
      <div className="user-mobile-list">
        {canManageQuota && pageUsers.length > 0 && <label className="user-mobile-list__select-all"><input type="checkbox" checked={pageFullySelected} onChange={togglePageSelection} /> 选择本页全部用户</label>}
        {pageUsers.map((user) => {
          const ratio = user.monthlyLimit ? Math.min(100, Math.round(user.monthlyUsed / user.monthlyLimit * 100)) : 0;
          return <article className="user-mobile-card" key={user.id}>
            <div className="user-mobile-card__head">
              {canManageQuota && <input type="checkbox" aria-label={`选择${user.name}`} checked={selectedIds.has(user.id)} onChange={() => toggleSelection(user.id)} />}
              <div className="avatar avatar--outline">{user.initials}</div>
              <div className="user-mobile-card__identity"><strong>{user.name}</strong><span>{user.id} · {user.department}</span></div>
              <span className={`status-chip status-chip--${user.status}`}><i />{statusLabel[user.status]}</span>
            </div>
            <div className="user-mobile-card__details">
              <div><span>身份</span><strong>{user.identity}</strong></div>
              <div><span>API 额度</span><strong>{formatQuotaLimit(user.dailyLimit, "日")}</strong><small>{formatQuotaLimit(user.monthlyLimit, "月")} · 并发 {user.concurrentLimit ?? "不限制"}</small></div>
              <div><span>本月使用</span><strong>{user.monthlyLimit === null ? "不限制" : `${ratio}%`}</strong><div className="user-mobile-card__meter"><i style={{ width: `${ratio}%` }} /></div></div>
              <div><span>最近活跃</span><strong title={user.lastActive}>{formatLastActive(user.lastActive)}</strong></div>
            </div>
            {canManageQuota && <div className="user-mobile-card__actions"><button onClick={() => onEditQuota(user)}>设置额度</button><button onClick={() => onToggleStatus(user)}>{user.status === "suspended" ? "启用账户" : "停用账户"}</button></div>}
          </article>;
        })}
      </div>
      {filteredUsers.length === 0 && <div className="empty-state"><Users size={34} /><strong>没有匹配的用户</strong><span>尝试调整搜索关键词或筛选条件。</span></div>}
      <div className="table-footer"><span>显示 {pageUsers.length} / {filteredUsers.length} 个账户 · 第 {page} / {totalPages} 页</span><div><button disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>上一页</button><button className="is-active">{page}</button><button disabled={page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>下一页</button></div></div>
    </section>
  </div>;
}

function BulkQuotaDrawer({ count, onClose, onSave }) {
  const root=useRef(null),close=useRef(onClose);close.current=onClose;const stableClose=useRef(()=>close.current());
  useDialogFocus(root,stableClose.current);
  const [daily, setDaily] = useState(30); const [monthly, setMonthly] = useState(600); const [concurrent, setConcurrent] = useState(2);
  return <div className="drawer-layer" role="presentation"><button className="drawer-scrim" onClick={onClose} aria-label="关闭批量额度设置" /><aside ref={root} className="drawer" role="dialog" aria-modal="true" aria-label="批量 API 额度设置"><div className="drawer__header"><div><p>// BULK QUOTA POLICY</p><h2>批量设置额度</h2></div><button className="icon-button" aria-label="关闭批量额度设置" onClick={onClose}><X size={21} weight="bold" /></button></div><p className="bulk-quota-summary">将为 <strong>{count}</strong> 个已选用户应用同一套额度策略。</p><form onSubmit={(event) => { event.preventDefault(); onSave({ dailyLimit: Number(daily), monthlyLimit: Number(monthly), concurrentLimit: Number(concurrent) }); }}><div className="field-group"><label htmlFor="bulk-daily">每日额度上限</label><div className="number-field"><input id="bulk-daily" type="number" min="0" value={daily} onChange={(event) => setDaily(event.target.value)} /><span>额度 / 日</span></div></div><div className="field-group"><label htmlFor="bulk-monthly">每月额度上限</label><div className="number-field"><input id="bulk-monthly" type="number" min="0" value={monthly} onChange={(event) => setMonthly(event.target.value)} /><span>额度 / 月</span></div></div><div className="field-group"><label htmlFor="bulk-concurrent">并发任务数</label><div className="number-field"><input id="bulk-concurrent" type="number" min="0" max="100" value={concurrent} onChange={(event) => setConcurrent(event.target.value)} /><span>个任务</span></div></div><div className="policy-note"><Warning size={20} weight="fill" /><p><strong>设置为 0 将立即停止新任务</strong><span>保存后会为每个账户写入独立审计记录。</span></p></div><div className="drawer__actions"><button type="button" className="outline-button" onClick={onClose}>取消</button><button type="submit" className="primary-button">应用到 {count} 个用户 <ArrowRight size={17} /></button></div></form></aside></div>;
}

function ReviewsPage({ reviews, selectedReview, onSelectReview, canManageContent, showToast, onChanged, actor, onLearningNavigate, atomicPending, onAtomicPending }) {
  const [mode,setMode] = useState('review');
  const canEditContent = actor.roles.some(role=>['admin','teacher'].includes(role));
  const switchMode = next => {
    if (next === mode) return;
    const resume = () => setMode(next);
    if (window.dispatchEvent(new CustomEvent('artedu:before-navigate', { cancelable: true, detail: { resume } }))) resume();
  };
  const [filter, setFilter] = useState("pending");
  const [query, setQuery] = useState("");
  const visibleReviews = reviews.filter((item) => (filter === "all" || item.status === filter) && `${item.id}${item.title}${item.author}${item.department ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page-content reviews-page">
    <section className="review-page-heading"><div><p>CONTENT MODERATION</p><h1>内容审核</h1><span>分开处理作品与学习内容，核对正文、附件、来源和学习关联。</span></div><span className="review-pending-count"><Clock size={18} />{atomicPending+reviews.filter(item => item.status === "pending").length} 项待处理</span></section>
    <nav className="admin-content-mode" aria-label="内容审核与管理">
      <button aria-pressed={mode === 'review'} onClick={() => switchMode('review')}>作品审核队列</button>
      <button aria-pressed={mode === 'atomic'} onClick={() => switchMode('atomic')}>学习内容审核 · {atomicPending}</button>
      {canEditContent && <button aria-pressed={mode === 'manage'} onClick={() => switchMode('manage')}>原子与课程管理</button>}
      {(canEditContent || canManageContent) && <button aria-pressed={mode === 'content'} onClick={() => switchMode('content')}>案例管理 / 回收站</button>}
      {canManageContent && <button aria-pressed={mode === 'tools'} onClick={() => switchMode('tools')}>工具推荐审核</button>}
    </nav>
    {['atomic','manage'].includes(mode)&&<p className="admin-publish-note">教师和管理员可直接发布教学原子与组合课程。学习心得需要审核，已发布的原子和课程请到「原子与课程管理」维护。原有试学课程在「课程资源」中管理。</p>}
    {mode==='tools'?<ToolRecommendationReview showToast={showToast}/>:mode==='atomic'||mode==='manage'?
      <Suspense fallback={<p role="status">正在读取学习内容…</p>}><AtomicReviewPanel key={mode} library={mode==='manage'?'manage':'review'} account={actor} onNavigate={onLearningNavigate} onReviewTotal={onAtomicPending} onReviewed={onChanged}/></Suspense>:
      mode === 'content' ? <AdminCaseManager showToast={showToast} onChanged={onChanged} canEdit={canEditContent}/> : <section className="review-workspace"><div className="review-queue">
      <div className="review-queue-toolbar"><div className="review-tabs" aria-label="审核状态筛选">{[["pending", "待审核"], ["approved", "已通过"], ["rejected", "已驳回"], ["all", "全部"]].map(([value, label]) => <button key={value} aria-pressed={filter === value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>{label}<span>{value === "all" ? reviews.length : reviews.filter(item => item.status === value).length}</span></button>)}</div><label className="queue-search"><MagnifyingGlass size={18} /><input aria-label="搜索审核作品" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索标题、作者或投稿编号" /></label></div>
      <div className="review-queue-caption"><span>{visibleReviews.length} 件作品</span><span>点击作品，打开完整审核工作区</span></div>
      <div className="queue-items">{visibleReviews.map(item => { const image = item.assetLinks?.find(asset => asset.mimeType?.startsWith("image/")); return <button key={item.id} className={selectedReview?.id === item.id ? "is-active" : ""} onClick={() => onSelectReview(item, visibleReviews)}><div className="file-tile">{image ? <img src={image.url} alt="" loading="lazy" /> : <FileImage size={25} />}</div><div className="queue-item__main"><span>{item.kind} · {reviewDate(item.submittedAt)}</span><strong>{item.title}</strong><small>{item.author} / {item.department || "未填写院系"}</small></div><div className="queue-item__meta"><span className={`review-status is-${item.status}`}>{reviewStatusLabels[item.status]}</span><small>{item.status==='approved'?'发布已生效 · 历史检测见详情':item.machineStatus}</small>{item.status==='pending'&&item.editorialIssues?.length > 0 && <em className="is-warning">待核对 {item.editorialIssues.length} 项</em>}</div><CaretDown className="review-queue-arrow" size={18} /></button>; })}{visibleReviews.length === 0 && <div className="empty-state"><ShieldCheck size={32} /><strong>{query ? "没有匹配的作品" : filter === "pending" ? "暂无待审核作品" : "暂无此状态的作品"}</strong><span>{query ? "试试其他标题或作者，或清除搜索条件。" : "切换状态可查看已处理作品。"}</span>{query && <button type="button" onClick={() => setQuery("")}>清除搜索</button>}</div>}</div>
    </div></section>}
  </div>;
}

function ReportsPage({ reports, onDecision }) {
  const [filter, setFilter] = useState("pending");
  const visible = reports.filter((item) => filter === "all" || item.status === filter);
  const labels = { violence: "暴力内容", pornography: "色情内容", harassment: "辱骂/骚扰", spam: "广告/垃圾信息", other: "其他" };
  return <div className="page-content"><section className="page-intro"><div><p>// COMMUNITY REPORTS</p><h1>举报处理</h1><span>举报不会自动下架；请结合原内容和举报说明作出处理。</span></div><div className="review-summary"><Flag size={19} weight="bold" /><div><strong>{reports.filter((item) => item.status === "pending").length} 项待处理</strong><span>可保留、隐藏内容或驳回举报</span></div></div></section><section className="panel"><div className="review-tabs">{[["pending", "待处理"], ["resolved", "已处理"], ["dismissed", "已驳回"], ["all", "全部"]].map(([value, label]) => <button key={value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>{label}</button>)}</div><div className="report-list">{visible.map((item) => <article key={item.id} className="report-item"><div><span>{item.targetType === "work" ? "作品" : "评论"} · {labels[item.reason]}</span><h3>{item.title || "原内容已删除"}</h3><p>{item.excerpt}</p><small>举报人：{item.reporter}　说明：{item.description}</small></div>{item.status === "pending" ? <div className="report-item__actions"><button onClick={() => onDecision(item.id, { status: "dismissed", contentAction: "keep" })}>驳回举报</button><button onClick={() => onDecision(item.id, { status: "resolved", contentAction: "keep" })}>处理并保留</button><button className="reject-button" onClick={() => onDecision(item.id, { status: "resolved", contentAction: "hide" })}>隐藏内容</button></div> : <em>{item.status === "resolved" ? (item.contentAction === "hide" ? "已隐藏内容" : "已保留内容") : "已驳回举报"}</em>}</article>)}{!visible.length && <div className="empty-state"><Check size={32} /><strong>暂无举报</strong><span>用户提交的举报会显示在这里。</span></div>}</div></section></div>;
}

function QuotaDrawer({ user, onClose, onSave }) {
  const root=useRef(null),close=useRef(onClose);close.current=onClose;const stableClose=useRef(()=>close.current());
  useDialogFocus(root,stableClose.current,Boolean(user));
  const [draft,setDraft]=useState(()=>quotaDraft(user));
  useEffect(()=>setDraft(quotaDraft(user)),[user?.id,user?.dailyLimit,user?.monthlyLimit,user?.concurrentLimit]);
  if (!user) return null;
  const monthly=quotaInputValue(draft.monthlyLimit);
  const usedPercent=monthly?Math.min(100,Math.round(user.monthlyUsed/monthly*100)):0;
  const changes=quotaDraftChanges(user,draft),valid=validQuotaDraft(draft);
  const label=value=>value==null?'未设上限':value;
  return <div className="drawer-layer" role="presentation">
    <button className="drawer-scrim" onClick={onClose} aria-label="关闭额度设置"/>
    <aside ref={root} className="drawer" role="dialog" aria-modal="true" aria-label={`${user.name}的 API 额度设置`}>
      <div className="drawer__header"><div><p>// QUOTA POLICY</p><h2>调整 API 额度</h2></div><button className="icon-button" aria-label="关闭额度设置窗口" onClick={onClose}><X size={21}/></button></div>
      <div className="drawer__user"><div className="avatar avatar--outline">{user.initials}</div><div><strong>{user.name}</strong><span>{user.id} · {user.department} · {user.identity}</span></div></div>
      <div className="current-usage"><div><span>本月当前使用</span><strong>{user.monthlyUsed}<small> / {label(monthly)}</small></strong></div><em>{monthly===null?'—':`${usedPercent}%`}</em><div className="wide-meter"><i style={{width:`${usedPercent}%`}}/></div></div>
      <form onSubmit={event=>{event.preventDefault();if(!valid||!changes.length)return;onSave(user.id,Object.fromEntries(Object.entries(draft).map(([key,value])=>[key,quotaInputValue(value)])));}}>
        <p className="quota-input-help">空白表示当前未设上限，不会自动套用默认值。当前调整接口要求明确填写全部上限后才可保存。</p>
        {[["dailyLimit","daily","每日额度上限","额度 / 日",100000],["monthlyLimit","monthly","每月额度上限","额度 / 月",1000000],["concurrentLimit","concurrent","并发任务数","个任务",100]].map(([key,id,title,unit,max])=><div className="field-group" key={key}><label htmlFor={id}>{title}</label><div className="number-field"><input id={id} required type="number" min="0" max={max} step="1" value={draft[key]} placeholder="当前未设上限" onChange={event=>setDraft(current=>({...current,[key]:event.target.value}))}/><span>{unit}</span></div></div>)}
        <div className="quota-change-summary"><strong>{changes.length?'即将应用的调整':'额度尚未修改'}</strong>{changes.map(([title,before,after])=><span key={title}>{title}：{label(before)} → <b>{label(after)}</b></span>)}</div>
        <div className="policy-note"><Warning size={20}/><p><strong>设置为 0 将立即停止新任务</strong><span>保存前仍需确认，调整记录会写入管理员审计日志。</span></p></div>
        <div className="drawer__actions"><button type="button" className="outline-button" onClick={onClose}>取消</button><button type="submit" className="primary-button" disabled={!valid||!changes.length}>保存额度策略<ArrowRight size={17}/></button></div>
      </form>
    </aside>
  </div>;
}

export function AdminDashboard({ actor, onBack, onNavigate = () => {}, onLearningNavigate, initialSection = "overview", workflowEditId = "", onWorkflowNavigate }) {
  const operatorOnly = actor?.role === "operator";
  const [reviewQueue, setReviewQueue] = useState([]);
  const [atomicPending,setAtomicPending]=useState(0);
  const canManageQuota = actor?.role === "admin" || actor?.roles?.includes("admin");
  const availableNavItems = operatorOnly ? navItems.filter((item) => item.id === "reviews" || item.id === "reports") : navItems;
  const [section, setSection] = useState(initialSection); const [sidebarOpen, setSidebarOpen] = useState(false); const [users, setUsers] = useState([]); const [reviews, setReviews] = useState([]); const [reports, setReports] = useState([]); const [dashboard, setDashboard] = useState(null); const [quotaUser, setQuotaUser] = useState(null); const [selectedUserIds, setSelectedUserIds] = useState(new Set()); const [bulkQuotaOpen, setBulkQuotaOpen] = useState(false); const [selectedReview, setSelectedReview] = useState(null); const [adminLoading, setAdminLoading] = useState(true); const [adminLoadError, setAdminLoadError] = useState("");
  const { notify: showToast, confirmAction } = useFeedback();
  useEffect(() => setSection(initialSection), [initialSection, operatorOnly]);
  const changeSection = (nextSection) => { setSection(nextSection); onNavigate(nextSection); };
  const loadAdminData = useCallback(async () => {
    setAdminLoading(true); setAdminLoadError("");
    const [userResult, reviewResult, reportResult, dashboardResult, atomicResult] = await Promise.allSettled([operatorOnly ? Promise.resolve(null) : getAdminUsers(), getAdminReviews(), getAdminReports(), operatorOnly ? Promise.resolve(null) : getAdminDashboard(), atomicRequest('/catalog?view=review&page=1')]);
    const failures = [];
    if (userResult.status === "fulfilled" && userResult.value) setUsers(userResult.value.items ?? []); else if (!operatorOnly) failures.push("用户数据");
    if (reviewResult.status === "fulfilled") setReviews(reviewResult.value.items ?? []); else failures.push("审核数据");
    if(atomicResult.status==='fulfilled')setAtomicPending(atomicResult.value.total);else failures.push('原子与心得审核');
    if (reportResult.status === "fulfilled") setReports(reportResult.value.items ?? []); else failures.push("举报数据");
    if (dashboardResult.status === "fulfilled" && dashboardResult.value) setDashboard(dashboardResult.value); else if (!operatorOnly) failures.push("统计数据");
    if (failures.length) { const message = `${failures.join("、")}加载失败`; setAdminLoadError(message); showToast(message, "error"); }
    setAdminLoading(false);
  }, [operatorOnly, showToast]);
  useEffect(() => { void loadAdminData(); }, [loadAdminData]);
  const saveQuota = async (id, values) => {
    const confirmed = await confirmAction({ title: "确认调整 API 额度", message: `将每日上限设为 ${values.dailyLimit}、每月上限设为 ${values.monthlyLimit}、并发任务上限设为 ${values.concurrentLimit}。设置为 0 会停止对应的新任务，确认应用吗？`, confirmLabel: "确认应用" });
    if (!confirmed) return;
    try { const updated = await updateUserQuota(id, values); setUsers((current) => current.map((user) => user.id === id ? updated : user)); setQuotaUser(null); showToast("API 额度策略已更新"); } catch (error) { showToast(error.message, "error"); }
  };
  const saveBulkQuota = async (values) => {
    const userIds = [...selectedUserIds];
    if (!userIds.length) return;
    const confirmed = await confirmAction({ title: "批量应用额度策略", message: `确认将新的日、月及并发额度应用到 ${userIds.length} 个账户吗？`, confirmLabel: "确认应用" });
    if (!confirmed) return;
    try {
      const result = await updateUsersQuota(userIds, values);
      const updated = new Map((result.items ?? []).map((user) => [user.id, user]));
      setUsers((current) => current.map((user) => updated.get(user.id) ?? user));
      setSelectedUserIds(new Set()); setBulkQuotaOpen(false); showToast(`已更新 ${updated.size} 个账户的额度策略`);
    } catch (error) { showToast(error.message); }
  };
  const toggleUserStatus = async (target) => { const status = target.status === "suspended" ? "active" : "suspended"; const confirmed = await confirmAction({ title: status === "active" ? "重新启用账户" : "停用用户账户", message: status === "active" ? `确认恢复“${target.name}”的登录与创作权限吗？` : `确认停用“${target.name}”吗？该用户将无法继续登录或创建任务。`, confirmLabel: status === "active" ? "确认启用" : "确认停用", danger: status !== "active" }); if (!confirmed) return; try { const updated = await updateUserStatus(target.id, status); setUsers((current) => current.map((user) => user.id === target.id ? updated : user)); showToast(status === "active" ? "用户账户已重新启用" : "用户账户已停用"); } catch (error) { showToast(error.message); } };
  const decideReview = async (id, status, note) => { if (status === "rejected" && !note.trim()) { showToast("驳回作品前请填写修改原因", "error"); return; } const confirmed = await confirmAction({ title: status === "approved" ? "通过并发布作品" : "驳回作品", message: status === "approved" ? "作品通过后会立即出现在案例社区，确认继续吗？" : "作品将退回作者修改，审核原因会同步给作者。", confirmLabel: status === "approved" ? "确认发布" : "确认驳回", danger: status === "rejected" }); if (!confirmed) return; try { const updated = await reviewSubmission(id, { status, note }); setReviews((current) => current.map((item) => item.id === id ? updated : item)); setSelectedReview(null); showToast(status === "approved" ? "作品已通过并发布到资源库" : "作品已驳回并退回作者修改"); } catch (error) { showToast(error.message); } };
  const resolveReport = async (id, decision) => { try { const updated = await decideReport(id, decision); setReports((current) => current.map((item) => item.id === id ? updated : item)); showToast(decision.contentAction === "hide" ? "已隐藏被举报内容" : "举报已处理"); } catch (error) { showToast(error.message); } };
  const selectedReviewIndex = reviewQueue.findIndex(item => item.id === selectedReview?.id);
  return <div className="admin-shell">
    <Sidebar section={section} onSectionChange={changeSection} open={sidebarOpen} onClose={() => setSidebarOpen(false)} pendingCount={atomicPending+reviews.filter((item) => item.status === "pending").length} items={availableNavItems} actor={actor} onBack={onBack} dashboard={dashboard} />
    <div className="admin-main"><Topbar section={section} onOpenMenu={() => setSidebarOpen(true)} actor={actor} onBack={onBack} users={users} reviews={reviews} atomicPending={atomicPending} dashboard={dashboard} onNavigate={changeSection} /><main><RuntimeStatus /><div key={section} className="route-transition">
      {(adminLoading || adminLoadError) && <div className={`admin-load-state ${adminLoadError ? "is-error" : ""}`} aria-busy={adminLoading}><span>{adminLoading ? "正在同步管理数据…" : adminLoadError}</span>{!adminLoading && <button onClick={loadAdminData}>重新加载</button>}</div>}
      {section === "overview" && <Overview users={users} reviews={reviews} dashboard={dashboard} onNavigate={changeSection} onEditQuota={setQuotaUser} />}
      {section === "users" && <UsersPage users={users} onEditQuota={setQuotaUser} onToggleStatus={toggleUserStatus} selectedIds={selectedUserIds} onSelectionChange={setSelectedUserIds} onOpenBulkQuota={() => setBulkQuotaOpen(true)} canManageQuota={canManageQuota} />}
      {section === "knowledge" && <KnowledgeAdmin showToast={showToast} onNavigate={onLearningNavigate} />}
      {section === "courses" && <AdminCourses showToast={showToast} canManageContent={canManageQuota} canReviewCourses={canManageQuota} onNavigate={onLearningNavigate} />}
      {section === "workflows" && <><ComfyFeatureControl actor={actor} showToast={showToast}/><WorkflowAdmin showToast={showToast} initialWorkflowId={workflowEditId} onWorkflowNavigate={onWorkflowNavigate} /></>}
      {section === "reviews" && <ReviewsPage actor={actor} onLearningNavigate={onLearningNavigate} atomicPending={atomicPending} onAtomicPending={setAtomicPending} reviews={reviews} selectedReview={selectedReview} canManageContent={canManageQuota || operatorOnly} showToast={showToast} onChanged={loadAdminData} onSelectReview={(item, queue) => { setSelectedReview(item); setReviewQueue(queue); }} />}
      {section === "reports" && <ReportsPage reports={reports} onDecision={resolveReport} />}
    </div></main></div>
    <QuotaDrawer user={quotaUser} onClose={() => setQuotaUser(null)} onSave={saveQuota} />
    {bulkQuotaOpen && <BulkQuotaDrawer count={selectedUserIds.size} onClose={() => setBulkQuotaOpen(false)} onSave={saveBulkQuota} />}
    <ReviewDialog review={selectedReview} onClose={() => setSelectedReview(null)} onDecision={decideReview} position={selectedReviewIndex} total={reviewQueue.length} onPrevious={selectedReviewIndex > 0 ? () => setSelectedReview(reviewQueue[selectedReviewIndex - 1]) : null} onNext={selectedReviewIndex + 1 < reviewQueue.length ? () => setSelectedReview(reviewQueue[selectedReviewIndex + 1]) : null} />
  </div>;
}
