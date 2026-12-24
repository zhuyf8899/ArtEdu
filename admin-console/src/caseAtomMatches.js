const normalize=text=>String(text||'').toLowerCase().replace(/\s/g,'');
export function rankCaseAtoms(items,form,labels,search=''){
  const keyword=normalize(search);
  const body=normalize([form.title,form.summary,form.tags,labels.methods,labels.tools].join(' '));
  const tokens=[...new Set([form.tags,labels.methods,labels.tools].join('，').split(/[,，、;；\n]/).map(normalize).filter(t=>t.length>=2))];
  return items.filter(a=>a.kind==='teaching'&&a.revision>0&&a.publishedRevision===a.revision&&!form.atomIds.includes(a.id))
   .map(a=>{
     const text=normalize([a.title,a.knowledge,a.tools,a.direction,a.teacherName,a.author].join(' '));
     const reasons=tokens.filter(t=>text.includes(t));
     const exact=normalize(a.title).length>=2&&body.includes(normalize(a.title));
     const related=a.direction&&a.direction===form.discipline;
     const score=(exact?10:0)+reasons.length*3+(related?1:0);
     return {...a,score,reasons:exact?['标题匹配']:reasons.length?reasons:related?[a.direction]:[],matches:text.includes(keyword)};
   }).filter(a=>keyword?a.matches:a.score>0).sort((a,b)=>b.score-a.score);
}
