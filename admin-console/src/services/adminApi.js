/**
 * 【前端 API 适配层】页面调用这里的函数，由它们向后端发 HTTP 请求。先读 request 的地址、Cookie 和错误处理，再找 getCurrentUser、getCourses 等具体函数。文件虽叫 adminApi，也服务学生门户；上传、流式和文件接口有各自处理方式。
 */
import { responseError } from "./httpFeedback.js";
import { uploadFile } from "./uploadFile.js";
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");

async function request(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: "include",
      headers: {
        ...(options.body !== undefined && !isFormData ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      ...options,
    });
  } catch (error) {
    // 主动暂停时 fetch 抛的是 AbortError，必须原样上抛：它不是网络故障，
    // 调用方要据此显示「已暂停」而不是「无法连接服务」。
    if (error?.name === "AbortError") throw error;
    const networkError = new Error("无法连接服务，请确认 API 已启动后重试");
    networkError.code = "NETWORK_ERROR";
    throw networkError;
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw responseError(response.status, data, path);
  }
  return data ?? {};
}

export const getAdminUsers = () => request("/admin/users");
export const getToolRecommendations=(managed=false)=>request(managed?'/admin/tool-recommendations':'/me/tool-recommendations');
export const submitToolRecommendation=input=>request('/me/tool-recommendations',{method:'POST',body:JSON.stringify(input)});
export const decideToolRecommendation=(id,input)=>request('/admin/tool-recommendations/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(input)});
export const atomicRequest = (path, method = 'GET', body) => request(`/atomic${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
export const uploadAtomicFile = (id, revision, file, options = {}) => uploadFile(`${API_BASE_URL}/atomic/nodes/${encodeURIComponent(id)}/assets?revision=${revision}`, file, options);
export const getAdminReviews = () => request("/admin/reviews");
export const getManagedCases = () => request('/admin/content/works');
export const changeContentLifecycle = (kind, id, input) => request(`/admin/content/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/lifecycle`, { method: 'POST', body: JSON.stringify(input) });
export const getAdminDashboard = () => request("/admin/dashboard");
export const getApiHealth = () => request("/health");
export const getCurrentUser = () => request("/auth/me");
export const loginLocal = (username, password) => request("/auth/login", {
  method: "POST",
  body: JSON.stringify({ username, password }),
});
export const logoutLocal = () => request("/auth/logout", { method: "POST" });
export const getPortalHome = () => request("/portal/home");
export const searchPortal = (query, type = "all", tag = "") => {
  const params = new URLSearchParams({ query, type });
  if (tag) params.set("tag", tag);
  return request(`/portal/search?${params.toString()}`);
};
export const getCourses = (query = "") => request(`/courses${query ? `?query=${encodeURIComponent(query)}` : ""}`);
export const getCourse = (courseId) => request(`/courses/${courseId}`);
export const enrollCourse = (courseId) => request(`/courses/${courseId}/enroll`, { method: "POST" });
export const updateLessonProgress = (courseId, lessonId, progressPercent, options = {}) => request(`/courses/${courseId}/lessons/${lessonId}/progress`, {
  method: "PUT",
  body: JSON.stringify({ progressPercent, ...options }),
});
export const submitLessonWork = (courseId, lessonId, input) => request(`/courses/${courseId}/lessons/${lessonId}/submissions`, {
  method: "POST",
  body: JSON.stringify(input),
});
export const getMyLearning = () => request("/me/learning-progress");
export const getLearningSpace = () => request("/me/learning-space");
export const getRecentCourseResources = () => request("/me/recent-resources");
export const saveAtomicPlan = input => request('/me/learning-space/atomic-plan', {
  method: 'POST', body: JSON.stringify(input),
});
export const createLearningTask = (input) => request("/me/learning-space/tasks", {
  method: "POST",
  body: JSON.stringify(input),
});
export const updateLearningTask = (taskId, input) => request(`/me/learning-space/tasks/${taskId}`, {
  method: "PATCH",
  body: JSON.stringify(input),
});
export const deleteLearningTask = (taskId) => request(`/me/learning-space/tasks/${taskId}`, { method: "DELETE" });
export const createLearningNote = (input) => request("/me/learning-space/notes", {
  method: "POST",
  body: JSON.stringify(input),
});
export const updateLearningNote = (noteId, input) => request(`/me/learning-space/notes/${noteId}`, {
  method: "PATCH",
  body: JSON.stringify(input),
});
export const deleteLearningNote = (noteId) => request(`/me/learning-space/notes/${noteId}`, { method: "DELETE" });

export const getAdminCourses = () => request("/admin/courses");
export const getAdminCourse = (courseId) => request(`/admin/courses/${encodeURIComponent(courseId)}`);
export const updateCourseKnowledgeBindings = (courseId, input) => request(`/admin/courses/${encodeURIComponent(courseId)}/knowledge-bindings`, {
  method: "PUT", body: JSON.stringify(input),
});
export const createAdminCourse = (input) => request("/admin/courses", {
  method: "POST",
  body: JSON.stringify(input),
});
export const updateAdminCourse = (courseId, input) => request(`/admin/courses/${encodeURIComponent(courseId)}`, {
  method: "PUT",
  body: JSON.stringify(input),
});
export const submitCourseReview = (courseId) => request(`/admin/courses/${courseId}/submit-review`, { method: "POST" });
export const getCourseReviews = () => request("/admin/course-reviews");
export const decideCourseReview = (reviewId, decision) => request(`/admin/course-reviews/${reviewId}/decision`, {
  method: "POST",
  body: JSON.stringify(decision),
});
export const uploadCourseResource = (courseId, file, metadata) => {
  const form = new FormData();
  form.append("metadata", JSON.stringify(metadata));
  form.append("file", file);
  return request(`/admin/courses/${encodeURIComponent(courseId)}/resources`, { method: "POST", body: form });
};
export const updateCourseResource = (courseId, resourceId, metadata) => request(`/admin/courses/${encodeURIComponent(courseId)}/resources/${encodeURIComponent(resourceId)}`, {
  method: "PATCH",
  body: JSON.stringify(metadata),
});
export const uploadCourseCover = (courseId, file) => {
  const form = new FormData();
  form.append("file", file);
  return request(`/admin/courses/${encodeURIComponent(courseId)}/cover`, { method: "POST", body: form });
};
export const uploadCourseResourceCover = (courseId, resourceId, file) => {
  const form = new FormData();
  form.append("file", file);
  return request(`/admin/courses/${encodeURIComponent(courseId)}/resources/${encodeURIComponent(resourceId)}/cover`, { method: "POST", body: form });
};

export const createGenerationJob = (input) => request("/generation-jobs", {
  method: "POST",
  body: JSON.stringify(input),
});

export const runGenerationJob = (input, options = {}) => request("/generation-jobs/run", {
  method: "POST",
  body: JSON.stringify(input),
  signal: options.signal,
});

export const createAgentRun = (input, options = {}) => request("/agent-runs", {
  method: "POST",
  body: JSON.stringify(input),
  signal: options.signal,
});
export const getAgentRun = (runId,options={})=>request(`/agent-runs/${encodeURIComponent(runId)}`,options);

export const executeAgentRun = (runId, input = {}, options = {}) => request(`/agent-runs/${encodeURIComponent(runId)}/execute`, {
  method: "POST",
  body: JSON.stringify({ mode: "server", ...input }),
  signal: options.signal,
});

/**
 * 流式执行：POST /agent-runs/:id/execute-stream，逐帧解析 SSE。
 * 正文增量经 options.onDelta 实时回调；最终返回的 run 对象与 executeAgentRun
 * 完全同构（放在 done 事件里），所以调用方的映射逻辑不用区分是否流式。
 * 服务端或反代不支持流式时自动退回一次性调用，行为一致（只是没有增量）。
 */
export const executeAgentRunStream = async (runId, input = {}, options = {}) => {
  const { onDelta, onProgress, signal } = options;
  const response = await fetch(`${API_BASE_URL}/agent-runs/${encodeURIComponent(runId)}/execute-stream`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ mode: "server", ...input }),
    signal,
  });
  // Only a route-level rejection proves that execution has not started.
  if ([404, 405, 501].includes(response.status)) return executeAgentRun(runId, input, { signal });
  if (!response.ok) throw responseError(response.status, await response.json().catch(() => null), '/agent-runs/execute-stream');
  if (!response.body || !String(response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    throw new Error('服务未返回流式结果，请查看执行记录；为避免重复生成，没有自动重发请求');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = /^event:\s*(.+)$/m.exec(frame)?.[1]?.trim() ?? "message";
      const payloadText = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("");
      if (payloadText) {
        let payload = null;
        try { payload = JSON.parse(payloadText); } catch { payload = null; }
        if (event === "delta" && typeof payload?.text === "string") onDelta?.(payload.text);
        else if (event === "progress" && payload?.id && payload?.status) onProgress?.(payload);
        else if (event === "temporary_workflow" && payload?.workflow?.id) onProgress?.({kind:"temporary_workflow",workflow:payload.workflow});
        else if (event === "done") completed = payload?.run ?? null;
        else if (event === "error") throw new Error(payload?.message || "生成失败");
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
  if (!completed) throw new Error("生成未完成：连接已中断");
  return completed;
};

export const getTemporaryCreationFiles = () => request("/creation-files");
export const deleteTemporaryCreationFile = (fileId) => request(`/creation-files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
export const uploadTemporaryCreationFile = (file, conversationLocalId) => {
  const form = new FormData(); form.append("file", file);
  return request(`/creation-files${conversationLocalId ? `?conversationLocalId=${encodeURIComponent(conversationLocalId)}` : ""}`, { method: "POST", body: form });
};

/**
 * 工作流目录。设计工作台会带上 includeDrafts：作者能看到自己的草稿去试运行，
 * 草稿可见性由服务端权限控制；该业务接口要求登录，不能作为匿名公开目录使用。
 * page/pageSize 由目录自己控制，配合后端返回的 total 决定要不要显示「加载更多」。
 */
export const getWorkflows = (query = "", options = {}) => {
  const params = new URLSearchParams();
  if (query) params.set("query", query);
  if (options.includeDrafts) params.set("includeDrafts", "1");
  if (options.page) params.set("page", String(options.page));
  if (options.pageSize) params.set("pageSize", String(options.pageSize));
  const search = params.toString();
  return request(`/workflows${search ? `?${search}` : ""}`);
};
export const getWorkflow = (workflowId) => request(`/workflows/${workflowId}`);
export const getToolDirectoryLinks = () => request("/tool-directory-links");
export const getManagedToolDirectoryLinks = () => request("/admin/tool-directory-links");
export const createToolDirectoryLink = (input) => request("/admin/tool-directory-links", { method: "POST", body: JSON.stringify(input) });
export const updateToolDirectoryLink = (toolLinkId, input) => request(`/admin/tool-directory-links/${encodeURIComponent(toolLinkId)}`, { method: "PATCH", body: JSON.stringify(input) });
export const getAdminWorkflows = (query = "", options = {}) => {
  const params = new URLSearchParams();
  if (query) params.set("query", query);
  if (options.page) params.set("page", String(options.page));
  if (options.pageSize) params.set("pageSize", String(options.pageSize));
  const search = params.toString();
  return request(`/admin/workflows${search ? `?${search}` : ""}`);
};
export const getAdminWorkflow = (workflowId) => request(`/admin/workflows/${workflowId}`);
export const createWorkflow = (input) => request("/workflows", { method: "POST", body: JSON.stringify(input) });
export const updateWorkflow = (workflowId, input) => request(`/admin/workflows/${workflowId}`, { method: "PUT", body: JSON.stringify(input) });
export const createWorkflowVersion = (workflowId, input) => request(`/workflows/${workflowId}/versions`, { method: "POST", body: JSON.stringify(input) });
export const startWorkflowRun = (workflowId, context = {}, versionId) => request(`/workflows/${workflowId}/runs`, {
  method: "POST",
  body: JSON.stringify({ context, versionId }),
});
export const getMyWorkflowRuns = () => request("/me/workflow-runs");
export const getWorkflowRun = (runId) => request(`/workflow-runs/${encodeURIComponent(runId)}`);
export const updateWorkflowRun = (runId, input) => request(`/workflow-runs/${runId}/progress`, {
  method: "PATCH",
  body: JSON.stringify(input),
});
export const executeWorkflowRun = (runId, input = {}) => request(`/workflow-runs/${runId}/execute`, {
  method: "POST",
  body: JSON.stringify(input),
});

export const getWorks = (query = "", page = 1, pageSize = 20) => {
  const params = new URLSearchParams({page:String(page),pageSize:String(pageSize)});
  if(query) params.set('query',query);
  return request('/works?' + params);
};

export function getCommunityWorks({ query = '', category = '', page = 1, pageSize = 24 } = {}) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (query) params.set('query', query);
  if (category) params.set('category', category);
  return request('/works?' + params);
}
export const getMyWorks = () => request("/me/works");
export const getWork = (workId) => request(`/works/${workId}`);
export const setWorkCollection = (workId, collection) => request(`/admin/works/${encodeURIComponent(workId)}/collection`, { method: "PATCH", body: JSON.stringify({ collection }) });
export const createWork = (input) => request("/works", {
  method: "POST",
  body: JSON.stringify(input),
});
export const submitWork = (workId) => request(`/works/${workId}/submit`, { method: "POST" });
export const updateWork = (workId, input) => request(`/works/${workId}`, { method: "PUT", body: JSON.stringify(input) });
export const getWorkUploadPolicy = () => request('/work-upload-policy');
export const getRuntimeStatus = () => request('/health/runtime');
export const uploadWorkAsset = (workId, file, options) => uploadFile(`${API_BASE_URL}/works/${encodeURIComponent(workId)}/assets`, file, options);
export const addWorkComment = (workId, content) => request(`/works/${workId}/comments`, {
  method: "POST",
  body: JSON.stringify({ content }),
});
export const reportWork = (workId, input) => request(`/works/${workId}/reports`, { method: "POST", body: JSON.stringify(input) });
export const reportComment = (commentId, input) => request(`/comments/${commentId}/reports`, { method: "POST", body: JSON.stringify(input) });
export const toggleWorkReaction = (workId, reaction) => request(`/works/${workId}/${reaction}`, { method: "POST" });

export const updateUserQuota = (userId, quota) => request(`/admin/users/${userId}/quota`, {
  method: "PUT",
  body: JSON.stringify(quota),
});

export const updateUsersQuota = (userIds, quota) => request("/admin/users/quota/bulk", {
  method: "POST",
  body: JSON.stringify({ userIds, quota }),
});

export const updateUserStatus = (userId, status) => request(`/admin/users/${userId}/status`, {
  method: "PATCH",
  body: JSON.stringify({ status }),
});

export const reviewSubmission = (reviewId, decision) => request(`/admin/reviews/${reviewId}/decision`, {
  method: "POST",
  body: JSON.stringify(decision),
});
export const getAdminReports = () => request("/admin/reports");
export const decideReport = (reportId, decision) => request(`/admin/reports/${reportId}/decision`, { method: "POST", body: JSON.stringify(decision) });

export const getComfyCatalog=()=>request('/comfy/catalog');
export const getComfyQueue=()=>request('/comfy/queue');
export const getComfyJob=id=>request(`/comfy/jobs/${encodeURIComponent(id)}`);
export const cancelComfyJob=id=>request(`/comfy/jobs/${encodeURIComponent(id)}/cancel`,{method:'POST'});

export const retryComfyJob=id=>request(`/comfy/jobs/${encodeURIComponent(id)}/retry`,{method:'POST'});

export const getKnowledgeMap=()=>request('/me/knowledge-map');
export const getAbilityPortrait=()=>request('/me/ability-portrait');
export const getToolTrail=()=>request('/me/tool-trail');
export const getGrowthRecord=()=>request('/me/growth-record');
export const saveKnowledgePath=input=>request('/me/knowledge-path',{method:'PUT',body:JSON.stringify(input)});
export const recordKnowledgeActivity=input=>request('/me/knowledge-activities',{method:'POST',body:JSON.stringify(input)});
export const getManagedKnowledgeMap=()=>request('/admin/knowledge-map');
export const syncKnowledgeLabels=()=>request('/admin/knowledge-map/sync-labels',{method:'POST'});
export const createKnowledgeNode=input=>request('/admin/knowledge-nodes',{method:'POST',body:JSON.stringify(input)});
export const updateKnowledgeNode=(id,input)=>request('/admin/knowledge-nodes/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(input)});
export const saveKnowledgeLinks=(id,input)=>request('/admin/knowledge-nodes/'+encodeURIComponent(id)+'/links',{method:'PUT',body:JSON.stringify(input)});
export const createAbilityGoal=input=>request('/admin/ability-goals',{method:'POST',body:JSON.stringify(input)});
export const updateAbilityGoal=(id,input)=>request('/admin/ability-goals/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(input)});

export const recordKnowledgeToolUsage=toolId=>request('/me/tool-usage',{method:'POST',body:JSON.stringify({toolId})});

// Temporary workflows: graphs and files are held only in process memory.
export const getTemporaryWorkflow = id => request(`/temporary-workflows/${encodeURIComponent(id)}`);
export const removeTemporaryWorkflow = id => request(`/temporary-workflows/${encodeURIComponent(id)}`,{method:'DELETE'});
export const restoreTemporaryWorkflow = input => request('/temporary-workflows/restore',{method:'POST',body:JSON.stringify(input)});
export const startTemporaryWorkflow = (id,input) => request(`/temporary-workflows/${encodeURIComponent(id)}/execute`,{method:'POST',body:JSON.stringify(input)});
export const saveTemporaryWorkflowDraft = (id,revision) => request(`/temporary-workflows/${encodeURIComponent(id)}/save-draft`,{method:'POST',body:JSON.stringify({revision})});
export const bindTemporaryWorkflowImage = (id,node,input) => request(`/temporary-workflows/${encodeURIComponent(id)}/bindings/${encodeURIComponent(node)}`,{method:'PUT',body:JSON.stringify(input)});
export const uploadTemporaryWorkflowImage = (id,file) => {const form=new FormData();form.append('file',file);return request(`/temporary-workflows/${encodeURIComponent(id)}/assets`,{method:'POST',body:form});};

export const rerunWorkflowNode = (runId, nodeId) => request(`/workflow-runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}/rerun`, {method:'POST'});

export const getComfyFeature=()=>request("/platform/comfyui-feature");
export const setComfyFeature=enabled=>request("/admin/comfyui-feature",{method:"PUT",body:JSON.stringify({enabled})});

export const getKnowledgeNetwork=()=>request("/me/knowledge-network");

function learningRequest(accountId,path,method='GET',data){
  const headers={'X-Learning-Account':encodeURIComponent(accountId)};
  if(data)headers['Content-Type']='application/json';
  return request('/me/learning-space/'+path,{method,headers,body:JSON.stringify(data),cache:'no-store'});
}
export const fetchBookmarks=accountId=>learningRequest(accountId,'bookmarks');
export const changeBookmarks=(accountId,targets,saved)=>learningRequest(accountId,'bookmarks','POST',{targets,saved});
export const listCloudCopies=accountId=>learningRequest(accountId,'conversation-copies');
export const saveCloudCopy=(accountId,copy)=>learningRequest(accountId,'conversation-copies','POST',copy);
export const readCloudCopy=(accountId,id)=>learningRequest(accountId,'conversation-copies/'+encodeURIComponent(id));
export const removeCloudCopy=(accountId,id)=>learningRequest(accountId,'conversation-copies/'+encodeURIComponent(id),'DELETE');
