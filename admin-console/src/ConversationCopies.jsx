import {createPortal} from 'react-dom';
import {useEffect,useRef,useState} from 'react';
import {listCloudCopies,readCloudCopy,removeCloudCopy,saveCloudCopy} from './services/adminApi.js';
import {createConversation,saveConversation} from './conversationStore.js';
import {textCopy} from './conversationCopy.js';
import {useFeedback} from './FeedbackCenter.jsx';

export function ConversationCopies({accountId,current,running,onRestore}){
 const dialog=useRef(null);
 const [visible,setVisible]=useState(false);
 const [rows,setRows]=useState([]);
 const [status,setStatus]=useState('');
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const feedback=useFeedback();
 // The shared confirmation layer must be interactive outside the modal top layer.
 const confirmAction=async options=>{
   const modal=dialog.current;
   modal.close();
   const accepted=await feedback.confirmAction(options);
   if(!modal.isConnected)return false;
   if(!modal.open)modal.showModal();
   return accepted;
 };
 useEffect(()=>{
   if(!visible)return;
   const modal=dialog.current;
   modal.showModal();
   return ()=>modal.close();
 },[visible]);
 async function run(action){
   if(lock.current)return;
   lock.current=true;setBusy(true);setStatus('');
   try{await action();}catch(e){setStatus(e.message);}
   finally{setBusy(false);lock.current=false;}
 }
 const refresh=async()=>setRows((await listCloudCopies(accountId)).items);
 const backup=async()=>{
   const copy=textCopy(current);
   if(!await confirmAction({title:'保存到当前账号？',message:'将上传对话标题和 '+copy.messages.length+' 条文字，包含正文中的链接。附件、生成文件和已压缩摘要不会上传。',confirmLabel:'保存文字副本'}))return;
   await saveCloudCopy(accountId,copy);
   setStatus('已保存，可在另一台设备的创作记录中恢复。');
   await refresh();
 };
 const restore=async id=>{
   const copy=await readCloudCopy(accountId,id);
   const item=createConversation(accountId,'chat',copy.title);
   item.messages=copy.messages.map(({role,text})=>({role,content:text}));
   const saved=await saveConversation(item,{restore:true});
   onRestore(saved);
   setVisible(false);
 };
 const remove=async row=>{
   if(!await confirmAction({title:'删除云端副本？',message:'将删除《'+row.title+'》的这份云端记录，保留各设备上的本地对话。',confirmLabel:'删除副本'}))return;
   await removeCloudCopy(accountId,row.id);
   setRows(items=>items.filter(item=>item.id!==row.id));
   setStatus('已删除云端副本。');
 };
 return <>
  <button type="button" className="continuity-action" onClick={()=>{setVisible(true);run(refresh);}}>跨设备同步文字</button>
  {visible&&createPortal(<dialog className="conversation-copies" aria-label="云端文字副本" ref={dialog} onCancel={e=>{if(busy)e.preventDefault();else setVisible(false);}}>
   <header><h2>云端文字副本</h2><button type="button" disabled={busy} onClick={()=>setVisible(false)}>关闭</button></header>
   <p>仅在你确认时保存当前对话文字。恢复会新建本地对话，保留原记录。删除本机对话不会删除云端副本。</p>
   <button type="button" disabled={busy||!current||current.userId!==accountId||running||!!current.pending} onClick={()=>run(backup)}>{running?'本轮结束后可同步':current?'保存当前对话文字':'请先选择一条对话'}</button>
   <p role="status">{busy?'正在处理…':status}</p>
   <header><h3>我的副本 · {rows.length}/20</h3><button disabled={busy} onClick={()=>run(refresh)}>刷新</button></header>
   {rows.map(row=><article key={row.id}><div><strong>{row.title}</strong><small>{new Date(row.createdAt).toLocaleString('zh-CN')} · {row.count} 条</small></div>
    <button type="button" disabled={busy} onClick={()=>run(()=>restore(row.id))}>恢复</button>
    <button type="button" disabled={busy} onClick={()=>run(()=>remove(row))}>删除</button></article>)}
  </dialog>,document.body)}
 </>;
}
