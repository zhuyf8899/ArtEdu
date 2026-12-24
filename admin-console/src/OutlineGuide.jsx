import {lessonFor} from './outlineLessons.js';

export function OutlineGuide({initial,payload,onApply}){
  const draft=lessonFor(initial);
  const fields=['summary','content','objective','minutes','exercise','title'];
  const changed=fields.some(k=>payload[k]!==initial[k]);
  const original=initial.content.includes('详细内容待补充')&&!initial.exercise;
  return <details className="outline-guide">
    <summary>{draft?'预览平台补充练习 · 待教师核对':'大纲补全清单'}</summary>
    <p>写明学生能完成的任务，用实例演示步骤，说明提交要求和判断标准。核对来源、用时、附件及完成方式后，再勾选正文已补齐。</p>
    {draft&&<>
      <strong>{initial.title} · 建议 20 分钟</strong>
      <p>{draft.objective}</p><p style={{whiteSpace:'pre-wrap'}}>{draft.content}</p>
      <p>此练习由平台另行编写。填入后请更新大纲来源说明，核对署名和示例。如需学生提交练习，请另选练习完成方式。</p>
      {original&&!changed?<button className="atomic-button secondary" type="button" onClick={()=>onApply({...payload,...draft})}>填入目标、简介、正文、练习与用时</button>
       :<small>已保留编辑区内容，可从上方选取文字补充。</small>}
    </>}
  </details>;
}
