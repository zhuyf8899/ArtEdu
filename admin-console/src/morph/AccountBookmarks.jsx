import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import {changeBookmarks,fetchBookmarks} from '../services/adminApi.js';
import {withReturnTarget} from '../resourceContext.js';
import {atomicUrl} from '../atomicModel.js';
import './continuity.css';

const AccountContext=createContext(null);
const key=item=>item.kind+':'+item.id;
function localItems(accountId) {
  const rows=[];
  try{
    for(const kind of ['atom','tool']){
      const prefix='artedu:'+(kind==='atom'?'atomic':'tool')+'-bookmark:'+accountId+':';
      for(const name of Object.keys(localStorage)){
        if(name.startsWith(prefix)&&localStorage.getItem(name)==='1'){
          const id=name.slice(prefix.length);
          if(id&&id.length<=160)rows.push({kind,id,storageKey:name});
        }
      }
    }
  }catch{/* Remote saves are available even if storage is blocked. */}
  return rows;
}

export function AccountBookmarks({accountId,children}){
  const [items,setItems]=useState([]);
  const [local,setLocal]=useState(()=>localItems(accountId));
  const [error,setError]=useState('');
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const serial=useRef(0),lock=useRef(false);
  const refresh=useCallback(async()=>{
    const n=++serial.current;
    try{
      const data=await fetchBookmarks(accountId);
      if(n===serial.current){setItems(data.items);setLoaded(true);setError('');}
    }catch(e){if(n===serial.current)setError(e.message);}
  },[accountId]);
  useEffect(()=>{
    refresh();
    const sync=()=>{if(!lock.current)refresh();};
    window.addEventListener('focus',sync);
    return ()=>{serial.current++;window.removeEventListener('focus',sync);};
  },[refresh]);
  async function update(targets,saved){
    if(lock.current)return;
    lock.current=true;setBusy(true);serial.current++;
    try{
      let count=0;
      for(let offset=0;offset<targets.length;offset+=100){
        const batch=targets.slice(offset,offset+100);
        const result=await changeBookmarks(accountId,batch.map(({kind,id})=>({kind,id})),saved);
        const done=new Set((result.items||batch).map(key));
        if(!done.size&&!batch[0].storageKey)throw Error('收藏内容已下架或暂不可用');
        count+=done.size;
        for(const row of local)if(done.has(key(row)))try{localStorage.removeItem(row.storageKey);}catch{}
        setLocal(old=>old.filter(row=>!done.has(key(row))));
        if(!saved)setItems(old=>old.filter(t=>!done.has(key(t))));
      }
      await refresh();
      return count;
    }finally{lock.current=false;setBusy(false);}
  }
  return <AccountContext.Provider value={{items,local,loaded,busy,error,refresh,update}}>{children}</AccountContext.Provider>;
}

export function useAccountBookmark(target){
  const store=useContext(AccountContext);
  const [message,setMessage]=useState('');
  const saved=Boolean(store?.items.some(row=>key(row)===key(target)));
  const busy=!store||store.busy||(!store.loaded&&!store.error);
  async function toggle(){
    setMessage('');
    if(!store.loaded||store.error){await store.refresh();return;}
    try{await store.update([target],!saved);}catch(e){setMessage(e.message);}
  }
  return {saved,busy,toggle,saveError:message||(store?.error?'收藏暂不可用，点击重试':'')};
}

export function SavedResources({onNavigate}){
  const store=useContext(AccountContext);
  const [notice,setNotice]=useState('');
  if(!store)return null;
  const {busy,items,error,refresh,local,loaded,update}=store;
  const save=async(rows,add)=>{
    setNotice('');
    try{
      const count=await update(rows,add);
      setNotice(add?'已导入 '+count+' 项。'+(count<rows.length?'其余内容暂不可用，已保留在本机。':''):'已取消收藏。');
    }catch(e){setNotice(e.message);await refresh();}
  };
  return <section className="saved-resources morph-space-section">
    <h2>课程、原子与工具</h2>
    <p>登录同一账号即可在其他设备查看，课程和原子打开最新发布版本。</p>
    {error?<p role="alert">{error} <button onClick={refresh}>重试</button></p>:!loaded?<p role="status">正在读取收藏…</p>:<>
      {!!local.length&&<button disabled={busy} onClick={()=>save(local,true)}>导入本机收藏（{local.length}）</button>}
      {['atom','tool'].map(kind=>{
        const rows=items.filter(item=>item.kind===kind);
        return <section key={kind}><h3>{kind==='atom'?'收藏课程与原子':'收藏工具'} · {rows.length}</h3>
          {rows.map(row=><div className="saved-resource" key={row.id}>
            <button className="morph-text-link" onClick={()=>onNavigate(withReturnTarget(kind==='tool'?'/studio?toolQuery='+encodeURIComponent(row.title):atomicUrl(row.id,row.revision,row.nodeKind==='course'?'courses':'atoms')))}>{row.title} ↗</button>
            <button aria-label={'取消收藏 '+row.title} disabled={busy} onClick={()=>save([row],false)}>取消收藏</button>
          </div>)}
        </section>;
      })}
    </>}
    <p role="status">{notice}</p>
  </section>;
}
