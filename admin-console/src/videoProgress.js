import {useEffect,useRef,useState} from 'react';

export function videoKey(accountId,kind,id){
  return accountId && id ? ['artedu','video',accountId,kind,id].map(encodeURIComponent).join(':') : '';
}

export function validPosition(seconds,duration){
  return Number.isFinite(duration)&&Number.isFinite(seconds)&&seconds>=5&&seconds<duration-5
    ? Math.floor(seconds) : 0;
}

export function useVideoProgress(accountId,kind,id){
  const key=videoKey(accountId,kind,id);
  const ref=useRef(null);
  const [offset,setOffset]=useState(0);
  useEffect(()=>{
    const video=ref.current;
    if(!key||!video)return;
    let last=0,started=false;
    const load=()=>{
      started=false;
      setOffset(0);
      try{setOffset(validPosition(Number(localStorage.getItem(key)),video.duration));}catch{}
    };
    const save=()=>{
      if(!started||!Number.isFinite(video.duration)||video.error)return;
      const pos=validPosition(video.currentTime,video.duration);
      try{
        if(pos&&!video.ended)localStorage.setItem(key,String(pos));
        else localStorage.removeItem(key);
      }catch{/* Playback still works with storage disabled. */}
      last=Date.now();
    };
    const start=()=>{started=true;setOffset(0);};
    const events={loadedmetadata:load,play:start,seeked:()=>{start();save();},
      timeupdate:()=>{if(Date.now()-last>4000)save();},pause:save,ended:save};
    if(video.readyState>=1)load();
    for(const [event,handler] of Object.entries(events))video.addEventListener(event,handler);
    window.addEventListener('pagehide',save);
    return ()=>{
      save();
      window.removeEventListener('pagehide',save);
      for(const [event,handler] of Object.entries(events))video.removeEventListener(event,handler);
    };
  },[key]);
  function resume(){
    const video=ref.current;
    if(!video||!offset)return;
    video.currentTime=offset;
    video.play().catch(()=>video.focus());
  }
  return {ref,resume,label:offset?'从 '+Math.floor(offset/60)+':'+String(offset%60).padStart(2,'0')+' 继续播放':''};
}
