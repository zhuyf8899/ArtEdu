// Only explicit user/assistant text travels between devices. Never replay a pending job.
export function textCopy(item){
  const messages=(item.messages||[]).filter(m=>['user','assistant'].includes(m.role)&&
    !m.failed&&!m.streaming&&typeof m.content==='string'&&m.content.trim()).map(m=>{
      const suffix='\n\n📎 已附参考文件：'+m.attachment?.fileName;
      const content=m.attachment?.fileName&&m.content.endsWith(suffix)?m.content.slice(0,-suffix.length):m.content;
      return {role:m.role,text:content.trim()};
    }).filter(m=>m.text);
  if(!messages.length)throw Error('当前对话没有可同步的文字。');
  const result={title:(item.title||'创作对话').slice(0,160),messages};
  if(messages.length>100||messages.some(m=>m.text.length>60000)||new TextEncoder().encode(JSON.stringify(result)).byteLength>262144)
    throw Error('对话文字超出云端副本上限，请改用导出文字对话。');
  return result;
}
