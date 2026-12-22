import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, BookOpenText, Check, Clock, Plus, X } from "@phosphor-icons/react";
import {
  createAdminCourse, decideCourseReview, getAdminCourse, getAdminCourses, getCourseReviews,
  submitCourseReview, updateAdminCourse, updateCourseResource, uploadCourseResource,
  uploadCourseCover, uploadCourseResourceCover,
  updateCourseKnowledgeBindings,
} from "./services/adminApi.js";
import { coverImageFor, prepareCoverFile } from "./coverImages.js";
import { LearningBindingFields } from "./LearningBindingFields.jsx";
import { normalizeLearningBindings } from "./learningBindings.js";
import { ADMIN_COURSE_FILTERS, filterAdminCourses } from './adminCourseCatalog.js';
import { useUnsavedChanges } from './useUnsavedChanges.js';
import { ContentLifecycleDialog } from './AdminContentTools.jsx';

const statusNames = { draft: "草稿", pending_review: "待审核", published: "已发布", rejected: "已驳回", archived: "已归档" };
const editable = (course) => ["draft", "rejected"].includes(course.status);
const emptyLesson = () => ({
  title: "", summary: "", lessonType: "lesson", estimatedMinutes: 30, workflowId: "", modelConfigIds: [],
  // 学习闭环：分步学习、练习任务、完成标准与作品门槛都由教师在建课时配置。
  learningSteps: [], practiceTask: "", completionCriteria: "", requiresWorkSubmission: false,
});
const splitTags = (value) => value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);

export function AdminCourses({ showToast, canManageContent = false, canReviewCourses = false,onNavigate }) {
  const [courses, setCourses] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [courseEditor, setCourseEditor] = useState(null);
  const [resourceCourse, setResourceCourse] = useState(null);
  const [resourceEditor, setResourceEditor] = useState(null);
  const [bindingCourse, setBindingCourse] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lifecycleTarget, setLifecycleTarget] = useState(null);
  const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[category,setCategory]=useState('all');
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  const request=useRef(0);
  const filtered=filterAdminCourses(courses,{query,status:filter,category});
  const categories=[...new Set(courses.map(course=>course.category).filter(Boolean))].sort();

  const load = async () => {
    const requestId=++request.current;setLoading(true);setLoadError('');
    const [courseResult, reviewResult] = await Promise.allSettled([getAdminCourses(), canReviewCourses ? getCourseReviews() : Promise.resolve({items:[]})]);
    if(requestId!==request.current)return;
    if (courseResult.status === "fulfilled") setCourses(courseResult.value.items ?? []);
    if (reviewResult.status === "fulfilled") setReviews(reviewResult.value.items ?? []);
    const errors=[courseResult.status==='rejected'&&'课程目录暂时无法加载',reviewResult.status==='rejected'&&'发布审核记录暂时无法加载'].filter(Boolean);
    setLoadError(errors.join('；'));setLoading(false);
  };
  useEffect(() => { void load();return()=>{request.current++;}; }, []);
  const run = async (work, success) => {
    setBusy(true);
    try { await work(); await load(); showToast(success); }
    catch (error) { showToast(error.message); }
    finally { setBusy(false); }
  };
  const openCourse = async (course, target) => {
    setBusy(true);
    try {
      const detail = await getAdminCourse(course.id);
      if (target === "course") setCourseEditor(detail);
      else if (target === "bindings") setBindingCourse(detail);
      else setResourceCourse(detail);
    } catch (error) { showToast(error.message); }
    finally { setBusy(false); }
  };

  return <div className="page-content">
    <section className="page-intro"><div><p>// COURSE OPERATIONS</p><h1>课程资源管理</h1><span>新课程通过已发布原子编排；下方保留既有课程及资料管理。</span></div><button className="primary-button" onClick={()=>onNavigate?.('/learning?library=courses&compose=1')}><Plus size={18} weight="bold" /> 编排完整课程</button></section>
    <section className="audit-course-transition"><p>原有试学课程保留历史进度，已发布版本只读。原课程修改走下方发布审核。整理出的教学原子草稿由教师或管理员核对后直接发布，可再编排为完整课程。</p><button onClick={()=>onNavigate?.('/learning?library=atoms')}>整理与管理学习原子 ↗</button><details><summary>维护旧式课时课程</summary><p>仅用于兼容旧课时结构。新课程建议使用上方原子编排。</p><button onClick={() => setCourseEditor({ new: true, lessons: [emptyLesson()] })}>创建旧式课程草稿</button></details></section>
    {loadError&&<p className="catalog-inline-warning" role="alert">{loadError}。已加载的记录仍保留。<button disabled={loading} onClick={load}>重新加载</button></p>}
    <section className="course-admin-grid">
      <article className="table-panel course-admin-list">
        <div className="panel__heading course-admin-heading"><div><p>// COURSE LIBRARY</p><h2>课程列表</h2></div><span role="status">{loading?'正在同步…':`${filtered.length} / ${courses.length} 门课程`}</span></div>
        <div className="admin-course-filters" role="search" aria-label="管理课程筛选"><label>搜索课程<input aria-label="搜索管理课程" value={query} onChange={event=>setQuery(event.target.value)} placeholder="标题、编号或授课作者"/></label><label>内容状态<select aria-label="管理课程状态" value={filter} onChange={event=>setFilter(event.target.value)}>{ADMIN_COURSE_FILTERS.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>课程方向<select aria-label="管理课程方向" value={category} onChange={event=>setCategory(event.target.value)}><option value="all">全部方向</option>{categories.map(value=><option key={value}>{value}</option>)}</select></label><button onClick={()=>{setQuery('');setFilter('all');setCategory('all');}}>重置筛选</button></div>
        {filtered.map((course) => <div className="course-admin-row" key={course.id}>
          <div className="course-admin-icon"><BookOpenText size={22} weight="bold" /></div>
          <div><span>{course.category} · {course.lessonCount} 个课时 · {course.estimatedMinutes} 分钟</span><strong>{course.title}</strong><small>{course.teacherName ? "授课教师：" : "课程作者："}{course.teacherName || course.catalog?.authorLabel || course.creatorName || "作者待确认"} · 版本 {course.versionNumber}</small></div>
          <em className={`course-state course-state--${course.status}`}>{course.catalog?.bundleId&&course.status==='published'?(course.availability==='trial'?'试学 · 教研待审':'目录 · 筹备中'):statusNames[course.status] ?? course.status}</em>
          <div className="course-admin-actions">
            {course.catalog?.bundleId&&<a href={`/learning?course=${encodeURIComponent(course.id)}`} target="_blank" rel="noopener noreferrer">预览目录 / 试学讲义</a>}
            <button title={!editable(course)?(course.status==='archived'?'课程已归档，恢复至草稿后编辑':'公开版本不可直接改写，请整理为原子草稿后核对发布'):undefined} disabled={busy || !editable(course)} onClick={() => openCourse(course, "course")}>编辑课程</button>
            <button disabled={busy || !["draft", "rejected", "published"].includes(course.status)} onClick={() => openCourse(course, "bindings")}>图谱配置</button>
            <button disabled={busy} onClick={() => openCourse(course, "resources")}>管理资料</button>
            <button title={!editable(course)?'只有草稿或退回版本可以提交审核':undefined} disabled={busy || !editable(course)} onClick={() => run(() => submitCourseReview(course.id), "课程已提交发布审核")}>提交审核 <ArrowRight size={15} weight="bold" /></button>
            {!editable(course)&&<small className="admin-course-lock-reason">{course.status==='archived'?'已归档：恢复为草稿后可编辑。':'公开版本只读；新内容请整理为原子草稿后核对发布。'}</small>}
            {canManageContent && <button className="content-remove" disabled={busy} aria-label={`${course.status === 'archived' ? '恢复' : '删除或下架'}课程：${course.title}`} onClick={() => setLifecycleTarget(course)}>{course.status === 'archived' ? '恢复至草稿' : '删除 / 下架'}</button>}
          </div>
        </div>)}
        {loading&&!courses.length?<div className="empty-state" role="status">正在加载课程…</div>:!filtered.length&&<div className="empty-state"><BookOpenText size={34} /><strong>{courses.length?'没有匹配的课程':loadError?'目录暂时不可用':'尚无课程'}</strong><span>{courses.length?'调整关键词或重置筛选，已归档课程不会删除。':loadError?'请使用上方重新加载入口重试。':'点击“新建课程”建立第一门正式课程。'}</span></div>}
      </article>
      {canReviewCourses && <article className="table-panel course-review-list" data-pending={reviews.some(item=>item.status==='pending')}>
        <div className="panel__heading course-admin-heading"><div><p>// PUBLISH REVIEW</p><h2>课程发布审核</h2></div><span>{reviews.filter((item) => item.status === "pending").length} 项待处理</span></div>
        {reviews.slice(0, 8).map((review) => <div className="course-review-row" key={review.id}>
          <div><span><Clock size={13} /> {new Date(review.submittedAt).toLocaleString("zh-CN")}</span><strong>{review.courseTitle}</strong><small>{review.teacherName && `授课教师：${review.teacherName} · `}{review.submitterName} · 版本 {review.snapshotVersion}</small></div>
          {review.status === "pending" ? <div><button disabled={busy} onClick={() => run(() => decideCourseReview(review.id, { status: "rejected", note: "请补充课时说明后重新提交" }), "课程审核已驳回")}>驳回</button><button disabled={busy} className="approve" onClick={() => run(() => decideCourseReview(review.id, { status: "approved", note: "审核通过" }), "课程已审核发布")}><Check size={15} /> 发布</button></div> : <em className={`course-state course-state--${review.status === "approved" ? "published" : "rejected"}`}>{review.status === "approved" ? "已通过" : "已驳回"}</em>}
        </div>)}
        {!reviews.length && <div className="empty-state"><Check size={34} /><strong>暂无审核记录</strong><span>课程提交后会出现在这里。</span></div>}
      </article>}
    </section>
    {lifecycleTarget && <ContentLifecycleDialog item={lifecycleTarget} kind="course" onClose={() => setLifecycleTarget(null)} onRefresh={() => { setLifecycleTarget(null); void load(); }} onDone={async () => { setLifecycleTarget(null); await load(); showToast('课程状态已更新，学习进度与历史资料已保留'); }} />}
    {bindingCourse && <CourseKnowledgeEditor key={bindingCourse.id} course={bindingCourse} busy={busy} onClose={() => { if (!busy) setBindingCourse(null); }} onSave={(input) => run(async () => {
      await updateCourseKnowledgeBindings(bindingCourse.id, input);
      setBindingCourse(null);
    }, "图谱配置已保存；学习记录保持不变")} />}
    {courseEditor && <CourseEditor key={courseEditor.id ?? "new"} course={courseEditor} busy={busy} onClose={() => setCourseEditor(null)} onSave={(input, coverFile) => run(async () => {
      const preparedCover = coverFile ? await prepareCoverFile(coverFile) : null;
      const saved = courseEditor.new ? await createAdminCourse(input) : await updateAdminCourse(courseEditor.id, input);
      if (courseEditor.new) { setCourseEditor(await getAdminCourse(saved.id)); await load(); }
      if (preparedCover) await uploadCourseCover(saved.id, preparedCover);
      setCourseEditor(null);
    }, courseEditor.new ? "课程草稿已创建" : "课程草稿已更新")} />}
    {resourceCourse && <ResourceManager course={resourceCourse} busy={busy} onClose={() => setResourceCourse(null)} onAdd={() => setResourceEditor({ new: true })} onEdit={setResourceEditor} />}
    {resourceCourse && resourceEditor && <ResourceEditor key={resourceEditor.id ?? "new"} course={resourceCourse} resource={resourceEditor} busy={busy} onClose={() => setResourceEditor(null)} onSave={(file, metadata, coverFile) => run(async () => {
      const preparedCover = coverFile ? await prepareCoverFile(coverFile, 480, 270) : null;
      const saved = resourceEditor.new
        ? await uploadCourseResource(resourceCourse.id, file, metadata)
        : await updateCourseResource(resourceCourse.id, resourceEditor.id, metadata);
      if (resourceEditor.new) {
        setResourceCourse(await getAdminCourse(resourceCourse.id));
        setResourceEditor({ ...metadata, id: saved.id, new: false });
      }
      if (preparedCover) await uploadCourseResourceCover(resourceCourse.id, resourceEditor.new ? saved.id : resourceEditor.id, preparedCover);
      setResourceCourse(await getAdminCourse(resourceCourse.id));
      setResourceEditor(null);
    }, resourceEditor.new ? "课程资料已上传" : "资料信息已更新")} />}
  </div>;
}

function CourseKnowledgeEditor({ course, busy, onClose: closeEditor, onSave }) {
  const [knowledgePoints, setKnowledgePoints] = useState(course.knowledgePoints ?? []);
  const [lessons, setLessons] = useState(course.lessons ?? []);
  const baseline=useRef(JSON.stringify({knowledgePoints,lessons}));
  const requestLeave=useUnsavedChanges(JSON.stringify({knowledgePoints,lessons})!==baseline.current,{busy,label:'课程知识配置'});
  const onClose=()=>{void requestLeave(closeEditor);};
  const [error, setError] = useState("");
  const save = (event) => {
    event.preventDefault();
    try {
      const input = { knowledgePoints: normalizeLearningBindings({ knowledgePoints }).knowledgePoints,
        lessons: lessons.map((lesson) => ({ lessonId: lesson.id, knowledgePoints: normalizeLearningBindings(lesson).knowledgePoints })) };
      setError(""); onSave(input);
    } catch (problem) { setError(problem.message); }
  };
  return <Modal title={`${course.title} · 图谱配置`} subtitle="// KNOWLEDGE BINDINGS" onClose={onClose} className="course-modal--wide course-modal--bindings">
    <form onSubmit={save}><p className="learning-binding-note">课程知识点描述学习范围，课时知识点关联学习记录。已发布课程也可在此配置。</p>
      <h3>课程涉及的知识</h3><LearningBindingFields knowledgeOnly disabled={busy} value={{ knowledgePoints }} onChange={(_, value) => setKnowledgePoints(value)} />
      <h3>将知识落实到课时</h3>{lessons.map((lesson, index) => <fieldset key={lesson.id} className="course-lesson-editor"><legend>{index + 1}. {lesson.title}</legend>
        <LearningBindingFields knowledgeOnly disabled={busy} value={lesson} onChange={(_, value) => setLessons((current) => current.map((item) => item.id === lesson.id ? { ...item, knowledgePoints: value } : item))} />
      </fieldset>)}{!lessons.length && <p>请先创建课时，再绑定具体知识点。</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <footer><button type="button" className="outline-button" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="primary-button" disabled={busy}>{busy ? "正在保存…" : "保存图谱配置"}</button></footer>
    </form>
  </Modal>;
}

function Modal({ title, subtitle, onClose, children, className = "" }) {
  return createPortal(<div className="course-modal-layer"><button className="drawer-scrim" aria-label="关闭" onClick={onClose} /><section className={`course-modal ${className}`} role="dialog" aria-modal="true" aria-label={title}>
    <header><div><p>{subtitle}</p><h2>{title}</h2></div><button type="button" aria-label="关闭窗口" onClick={onClose}><X size={20} /></button></header>
    {children}
  </section></div>, document.body);
}

function CourseEditor({ course, busy, onClose: closeEditor, onSave }) {
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState("");
  useEffect(() => {
    if (!coverFile) { setCoverPreview(""); return; }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);
  const [form, setForm] = useState({
    title: course.title ?? "", summary: course.summary ?? "", category: course.category ?? "",
    teacherName: course.teacherName ?? "",
    difficulty: course.difficulty ?? "beginner", coverUrl: course.coverUrl ?? "",
    coverAssetKey: course.coverAssetKey ?? "", isFeatured: course.isFeatured ?? false,
    lessons: course.lessons?.length ? course.lessons : [emptyLesson()],
  });
  const baseline=useRef(JSON.stringify(form));
  const requestLeave=useUnsavedChanges(Boolean(coverFile)||JSON.stringify(form)!==baseline.current,{busy,label:'课程草稿'});
  const onClose=()=>{void requestLeave(closeEditor);};
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const setLesson = (index, field, value) => setForm((current) => ({ ...current, lessons: current.lessons.map((lesson, position) => position === index ? { ...lesson, [field]: value } : lesson) }));
  const totalMinutes = form.lessons.reduce((sum, lesson) => sum + (Number(lesson.estimatedMinutes) || 0), 0);
  const save = (event) => {
    event.preventDefault();
    onSave({ title: form.title.trim(), teacherName: form.teacherName.trim(), summary: form.summary.trim(), category: form.category.trim(), difficulty: form.difficulty,
      coverUrl: form.coverUrl.trim() || null, coverAssetKey: form.coverAssetKey.trim() || null, isFeatured: form.isFeatured,
      lessons: form.lessons.map((lesson) => ({ ...lesson, title: lesson.title.trim(), summary: lesson.summary.trim(),
        estimatedMinutes: Number(lesson.estimatedMinutes), workflowId: lesson.workflowId?.trim() || null,
        modelConfigIds: typeof lesson.modelConfigIds === "string" ? splitTags(lesson.modelConfigIds) : lesson.modelConfigIds ?? [],
        learningSteps: (Array.isArray(lesson.learningSteps) ? lesson.learningSteps.join("\n") : lesson.learningSteps ?? "")
          .split("\n").map((step) => step.trim()).filter(Boolean),
        practiceTask: (lesson.practiceTask ?? "").trim(),
        completionCriteria: (lesson.completionCriteria ?? "").trim(),
        requiresWorkSubmission: Boolean(lesson.requiresWorkSubmission) })) }, coverFile);
  };
  return <Modal title={course.new ? "新建课程草稿" : "编辑课程草稿"} subtitle="// COURSE DETAILS" onClose={onClose} className="course-modal--wide">
    <form onSubmit={save}>
      <div className="course-form-grid">
        <label>课程名称<input required minLength="2" maxLength="120" value={form.title} onChange={(event) => set("title", event.target.value)} /></label>
        <label>学科分类<input required maxLength="40" value={form.category} onChange={(event) => set("category", event.target.value)} /></label>
        <label className="course-form-full">教师姓名／团队（选填）<input maxLength={200} value={form.teacherName} onChange={(event) => set("teacherName", event.target.value)} placeholder="填写授课教师或团队，多人可用逗号分隔" /></label>
        <label className="course-form-full">课程简介<textarea maxLength="2000" value={form.summary} onChange={(event) => set("summary", event.target.value)} /></label>
        <label>难度<select value={form.difficulty} onChange={(event) => set("difficulty", event.target.value)}><option value="beginner">入门</option><option value="intermediate">进阶</option><option value="advanced">高级</option></select></label>
        <label>封面图片链接（HTTPS）<input type="url" pattern="https://.*" maxLength="2000" value={form.coverUrl} onChange={(event) => set("coverUrl", event.target.value)} placeholder="https://example.com/cover.jpg" /></label>
        <label>封面资源键（可选）<input maxLength="500" value={form.coverAssetKey} onChange={(event) => set("coverAssetKey", event.target.value)} placeholder="对象存储中的相对路径" /></label>
        <label>上传封面图片（JPG、PNG、WebP）<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setCoverFile(event.target.files?.[0] ?? null)} /><small>会裁切为 640 × 360，未上传时使用白底黑字标题封面。</small></label>
        <div className="course-form-full course-cover-preview"><img src={coverPreview || (form.coverUrl !== (course.coverUrl ?? "") ? form.coverUrl : course.coverImageUrl) || coverImageFor({ title: form.title })} alt="课程封面预览" /></div>
        <label className="course-check"><input type="checkbox" checked={form.isFeatured} onChange={(event) => set("isFeatured", event.target.checked)} /> 设为推荐课程</label>
      </div>
      <div className="course-lessons-heading"><div><h3>课时设置</h3><p>总预计时长：{totalMinutes} 分钟</p></div><button type="button" onClick={() => set("lessons", [...form.lessons, emptyLesson()])} disabled={form.lessons.length >= 100}><Plus size={15} /> 添加课时</button></div>
      {form.lessons.map((lesson, index) => <fieldset className="course-lesson-editor" key={lesson.id ?? index}><legend>第 {index + 1} 课时</legend>
        <div className="course-form-grid">
          <label>课时名称<input required maxLength="120" value={lesson.title} onChange={(event) => setLesson(index, "title", event.target.value)} /></label>
          <label>类型<select value={lesson.lessonType} onChange={(event) => setLesson(index, "lessonType", event.target.value)}><option value="lesson">课程</option><option value="practice">练习</option><option value="assignment">作业</option><option value="workflow">工作流</option></select></label>
          <label className="course-form-full">课时说明<textarea maxLength="1000" value={lesson.summary ?? ""} onChange={(event) => setLesson(index, "summary", event.target.value)} /></label>
          <label>预计时长（分钟）<input type="number" min="0" max="1440" required value={lesson.estimatedMinutes} onChange={(event) => setLesson(index, "estimatedMinutes", event.target.value)} /></label>
          <label className="course-form-full">学习步骤（每行一步）<textarea maxLength="2000" value={Array.isArray(lesson.learningSteps) ? lesson.learningSteps.join("\n") : lesson.learningSteps ?? ""} onChange={(event) => setLesson(index, "learningSteps", event.target.value.split("\n"))} placeholder={"观察参考图\n提取形态\n完成一次练习"} /></label>
          <label className="course-form-full">练习任务<textarea maxLength="2000" value={lesson.practiceTask ?? ""} onChange={(event) => setLesson(index, "practiceTask", event.target.value)} placeholder="例如：围绕一个传统纹样完成两种配色方案" /></label>
          <label className="course-form-full">完成标准<textarea maxLength="1000" value={lesson.completionCriteria ?? ""} onChange={(event) => setLesson(index, "completionCriteria", event.target.value)} placeholder="例如：提交两种方案，并说明选色依据" /></label>
          <label className="course-check course-form-full"><input type="checkbox" checked={Boolean(lesson.requiresWorkSubmission)} onChange={(event) => setLesson(index, "requiresWorkSubmission", event.target.checked)} /> 完成此课时前必须关联一项我的作品</label>
          <label>关联工作流 ID（可选）<input maxLength="100" value={lesson.workflowId ?? ""} onChange={(event) => setLesson(index, "workflowId", event.target.value)} /></label>
          <label className="course-form-full">模型配置 ID（逗号分隔，可选）<input value={Array.isArray(lesson.modelConfigIds) ? lesson.modelConfigIds.join(", ") : lesson.modelConfigIds ?? ""} onChange={(event) => setLesson(index, "modelConfigIds", event.target.value)} /></label>
        </div>
        <button type="button" className="course-remove" disabled={form.lessons.length <= 1} onClick={() => set("lessons", form.lessons.filter((_, position) => position !== index))}>移除此课时</button>
      </fieldset>)}
      <footer><button type="button" className="outline-button" onClick={onClose}>取消</button><button disabled={busy} className="primary-button" type="submit">保存课程草稿 <ArrowRight size={16} /></button></footer>
    </form>
  </Modal>;
}

function ResourceManager({ course, busy, onClose, onAdd, onEdit }) {
  return <Modal title={`${course.title} · 课程资料`} subtitle="// COURSE MATERIALS" onClose={onClose} className="course-modal--wide">
    <div className="course-manager-heading"><span>{course.resources.length} / 30 个资料</span><button className="primary-button" disabled={busy || !editable(course) || course.resources.length >= 30} onClick={onAdd}><Plus size={15} /> 上传资料</button></div>
    {course.resources.length ? <div className="course-resource-list">{course.resources.map((resource) => <article key={resource.id}>
      <img src={coverImageFor(resource, 480, 270)} alt="" />
      <div><strong>{resource.title}</strong><p>{resource.summary || resource.fileName}</p><small>{resource.tags?.join(" · ") || "无标签"} · {course.lessons.find((lesson) => lesson.id === resource.lessonId)?.title ?? "未关联课时"}</small></div>
      <button disabled={busy || !editable(course)} onClick={() => onEdit(resource)}>编辑</button>
    </article>)}</div> : <p className="course-modal-empty">暂无资料，可上传 PDF、DOCX、PPTX、MP4 或 WebM。</p>}
  </Modal>;
}

function ResourceEditor({ course, resource, busy, onClose: closeEditor, onSave }) {
  const [file, setFile] = useState(null);
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState("");
  useEffect(() => {
    if (!coverFile) { setCoverPreview(""); return; }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);
  const [form, setForm] = useState({ title: resource.title ?? "", summary: resource.summary ?? "", tags: resource.tags?.join(", ") ?? "", coverUrl: resource.coverUrl ?? "", lessonId: resource.lessonId ?? "" });
  const baseline=useRef(JSON.stringify(form));
  const requestLeave=useUnsavedChanges(Boolean(file||coverFile)||JSON.stringify(form)!==baseline.current,{busy,label:'课程资料'});
  const onClose=()=>{void requestLeave(closeEditor);};
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const save = (event) => {
    event.preventDefault();
    if (resource.new && !file) return;
    onSave(file, { title: form.title.trim(), summary: form.summary.trim(), tags: splitTags(form.tags),
      coverUrl: form.coverUrl.trim() || null, lessonId: form.lessonId || null }, coverFile);
  };
  return <Modal title={resource.new ? "上传课程资料" : "编辑资料信息"} subtitle="// RESOURCE DETAILS" onClose={onClose} className="course-modal--wide course-modal--nested">
    <form onSubmit={save}>
      {resource.new && <label>资料文件（视频限额按服务器配置，其余最多 10 MiB）<input type="file" required accept=".pdf,.docx,.pptx,.mp4,.webm,.jpg,.jpeg,.png,.webp,.gif,.svg,.avif,.bmp,.html,.css,.js,.mjs" onChange={(event) => { const selected = event.target.files?.[0] ?? null; setFile(selected); if (selected && !form.title) set("title", selected.name); }} /></label>}
      <div className="course-form-grid">
        <label>资料标题<input required maxLength="200" value={form.title} onChange={(event) => set("title", event.target.value)} /></label>
        <label>所属课时<select value={form.lessonId} onChange={(event) => set("lessonId", event.target.value)}><option value="">不关联课时</option>{course.lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}</select></label>
        <label className="course-form-full">资料简介<textarea maxLength="2000" value={form.summary} onChange={(event) => set("summary", event.target.value)} /></label>
        <label>标签（逗号分隔，最多 20 个）<input value={form.tags} onChange={(event) => set("tags", event.target.value)} /></label>
        <label>封面图片链接（HTTPS）<input type="url" pattern="https://.*" maxLength="2000" value={form.coverUrl} onChange={(event) => set("coverUrl", event.target.value)} /></label>
        <label>上传封面图片（JPG、PNG、WebP）<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setCoverFile(event.target.files?.[0] ?? null)} /><small>会裁切为 480 × 270，未上传时使用白底黑字标题封面。</small></label>
        <div className="course-form-full course-cover-preview"><img src={coverPreview || (form.coverUrl !== (resource.coverUrl ?? "") ? form.coverUrl : resource.coverImageUrl) || coverImageFor({ title: form.title }, 480, 270)} alt="资料封面预览" /></div>
      </div>
      <footer><button type="button" className="outline-button" onClick={onClose}>取消</button><button disabled={busy || (resource.new && !file)} className="primary-button" type="submit">{resource.new ? "上传资料" : "保存资料信息"} <ArrowRight size={16} /></button></footer>
    </form>
  </Modal>;
}
