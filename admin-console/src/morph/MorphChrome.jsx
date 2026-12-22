import { getQualityMode, setQualityMode } from './displayQuality.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChatCircle, Clock, MagnifyingGlass, Plus, SignOut, Star, X } from '@phosphor-icons/react';
import { canEnterAdmin } from '../testAccounts.js';
import { mountMorphCosmos } from './cosmosEffect.js';
import { dailyQuotaLabel, creationModeDescription } from './morphPresentation.js';
import './source-platform.css';
import './source-dark-home.css';
import './source-account.css';
import './source-ui-system.css';
import './source-gallery.css';
import './source-curriculum.css';
import './integration.css';
import './catalog-controls.css';
import './handoff-details.css';
import './integration-polish.css';
import './november-design.css';
import './learning-updates.css';

const items = [['courses','原子课程','/learning'],['community','案例社区','/community'],['studio','技能工具','/studio']];
export function MorphLink({ href, onNavigate, children, ...props }) {
  return <a {...props} href={href} onClick={e => { if(e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onNavigate(href); }}>{children}</a>;
}
export function MorphNav({ account, section, creation, onNavigate, onSwitchAccount, onEnterAdmin }) {
  const [open,setOpen] = useState(false), [query,setQuery] = useState('');
  const menu = useRef(null);
  const closeMenu = () => menu.current?.close();
  const visit = href => { closeMenu(); onNavigate(href); };
  const root = useRef(null), trigger = useRef(null);
  useEffect(() => {
    const click = e => { if(!root.current?.contains(e.target)) setOpen(false); };
    const key = e => { if(e.key === 'Escape' && open) { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown',click); document.addEventListener('keydown',key);
    return () => { document.removeEventListener('pointerdown',click); document.removeEventListener('keydown',key); };
  },[open]);
  useEffect(() => { setOpen(false); },[section]);
  const [quality,setQuality] = useState(getQualityMode);
  const remaining = dailyQuotaLabel(creation?.quota);
  return <nav className="site-nav morph-nav" aria-label="主导航">
    <div className="nav-left"><MorphLink className="brand" href="/" onNavigate={onNavigate}><img className="morph-wordmark" src="/assets/morph-wordmark-dark.png" alt="MORPH 洛图" fetchPriority="high" decoding="async" width="190" height="32" /></MorphLink><div className="nav-links">{items.map(([id,label,href])=><MorphLink key={id} className={section===id?'active':''} aria-current={section===id?'page':undefined} href={href} onNavigate={onNavigate}>{label}</MorphLink>)}</div></div>
    <button className="compact-trigger" type="button" aria-haspopup="dialog" aria-controls="compact-navigation" onClick={()=>{setOpen(false);menu.current.showModal();}}>菜单</button>
    <dialog ref={menu} id="compact-navigation" aria-label="站点导航" onClick={e=>{if(e.target===menu.current)closeMenu();}}>
      <div><button onClick={closeMenu}>关闭菜单 <X size={18}/></button>
      {[...items,['creation','对话空间','/create'],['history','历史','/create?history=1'],['favorites','收藏','/my-learning?view=favorites'],['space','我的空间','/my-learning']].map(([id,label,href])=><MorphLink key={id} href={href} onNavigate={visit} aria-current={section===id?'page':undefined}>{label}<ArrowRight size={18}/></MorphLink>)}</div>
    </dialog>
    <div className="morph-nav-right">
      <div className="morph-nav-utilities">
        <MorphLink href="/create" onNavigate={onNavigate} aria-current={section==='creation'?'page':undefined}><ChatCircle size={17}/>对话空间</MorphLink>
        <MorphLink href="/create?history=1" onNavigate={onNavigate}><Clock size={17}/>历史</MorphLink>
        <MorphLink href="/my-learning?view=favorites" onNavigate={onNavigate}><Star size={17}/>收藏</MorphLink>
        <MorphLink className="morph-nav-publish" href="/community?publish=1" onNavigate={onNavigate}><Plus size={18}/>发布</MorphLink>
      </div>
      <div ref={root} className="morph-account"><button ref={trigger} type="button" className="account account-trigger" aria-label="打开我的空间菜单" aria-expanded={open} aria-controls="morph-account-panel" onClick={()=>setOpen(!open)}><span className="avatar">{account.shortName.slice(0,1)}</span><span className="account-name">{account.name}</span></button>{open&&<section className="account-dialog" id="morph-account-panel" aria-label="我的账户"><header className="account-panel-head"><h2>我的空间 · 个人信息</h2><button className="account-close" aria-label="关闭账户菜单" onClick={()=>{setOpen(false);trigger.current?.focus();}}><X size={16}/></button></header>
      <form className="morph-nav-search" onSubmit={e=>{e.preventDefault();if(query.trim()){setOpen(false);onNavigate('/search?query='+encodeURIComponent(query.trim()));}}}><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索课程、工具、案例" aria-label="全站搜索关键词" /><button aria-label="全站搜索" disabled={!query.trim()}><MagnifyingGlass size={17}/></button></form><label className="morph-quality-control">显示质量 <select aria-label="显示质量" value={quality} onChange={e=>{setQuality(e.target.value);setQualityMode(e.target.value);}}><option value="auto">自动（按设备性能）</option><option value="light">轻量 · 静态背景</option><option value="balanced">均衡</option><option value="high">高质量</option></select></label><section className="account-identity"><span className="avatar">{account.shortName.slice(0,1)}</span><div><strong>{account.name}</strong><p>{account.roleLabel}</p></div></section><section className="account-tokens"><h3>生成额度</h3><strong>{remaining}</strong><p>{creationModeDescription(creation)}</p></section><MorphLink className="account-space" href="/my-learning" onNavigate={onNavigate}><span><strong>进入我的空间</strong><small>专业画像 · 学习记录 · 我的作品</small></span><ArrowRight size={20}/></MorphLink>{canEnterAdmin(account)&&<button className="morph-account-action" onClick={onEnterAdmin}>进入管理后台 <ArrowRight size={17}/></button>}<button className="morph-account-action" onClick={onSwitchAccount}>退出登录 <SignOut size={17}/></button></section>}</div></div>
  </nav>;
}
export function MorphHero({ children }) {
  const root = useRef(null);
  const [method, setMethod] = useState('chat');
  const isChat = method === 'chat';
  useEffect(()=>mountMorphCosmos(root.current),[]);
  return <section className="cosmos" id="explore" ref={root} data-mode={isChat ? "chat" : "image"} data-visual={isChat ? "network" : "eye"} aria-label="星空创意空间"><div className="mist" aria-hidden="true"/><div className="glow warm"><img src="/morph-v17/assets/dark-home/warm.svg" alt=""/></div><div className="glow cool"><img src="/morph-v17/assets/dark-home/cool.svg" alt=""/></div><canvas id="universe" aria-hidden="true"/><canvas id="word-dust" aria-hidden="true"/><div className="eyebrow">DIGITAL EXPLORATION</div><div className="right-label">ART × AI × DESIGN</div><h1 id="hero-title"><span id="title-line-1">让创意生长于</span><br/><span id="title-line-2">艺术与智能之间</span></h1><p className="hero-description">探索案例、学习原子课程、调用技能工具，<br/>让每一次尝试成为新的创造。</p><button className="scene-hit" id="scene-next" type="button" aria-label={isChat ? "切换到生图模式" : "切换到对话模式"} onClick={() => setMethod(isChat ? "ui" : "chat")}/><div className="floating-words" aria-hidden="true">{Array.from({length:9},(_,i)=><span key={i}/>)}</div>{children(method, setMethod)}</section>;
}
export function MorphFooter({onNavigate}) { return <footer className="footer unified-footer"><div className="container"><MorphLink className="footer-brand" href="/" onNavigate={onNavigate}><img className="morph-wordmark" src="/assets/morph-wordmark-light.png" alt="MORPH 洛图" width="170" height="28" /></MorphLink><span>© 2026 MORPH LAB · ArtEdu</span></div></footer>; }
