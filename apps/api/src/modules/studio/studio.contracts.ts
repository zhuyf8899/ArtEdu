import { z } from "zod";
import { workflowLearningSchema } from "../../common/learning-bindings";
import { caseStorySchema } from "./case-story";
import { additionalPlatformNodeTypes } from './workflow-text-nodes';

export const catalogQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  discipline: z.string().trim().max(100).optional(),
  // 只有「设计工作台」的目录会带上这个开关：作者要能看到自己的草稿并试运行。
  includeDrafts: z.enum(["1", "true"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const workflowInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(2000),
  category: z.string().trim().min(1).max(100),
  entryType: z.enum(["chat", "workbench", "external_tool"]).default("chat"),
  entryUrl: z.string().trim().max(1000).refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "入口地址必须是无凭据的 HTTP(S) 地址").optional(),
});

export const workflowUpdateSchema = workflowInputSchema.extend({entryType:workflowInputSchema.shape.entryType.unwrap()}).partial();

const workflowStepSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1200).default(""),
  instruction: z.string().trim().max(4000).default(""),
  exampleInput: z.string().trim().max(4000).default(""),
  exampleOutput: z.string().trim().max(4000).default(""),
  parameterDescription: z.string().trim().max(2000).default(""),
  estimatedMinutes: z.number().int().min(0).max(1440).default(10),
});

const graphPointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

const workflowNodeSchema = z.object({
  id: z.string().trim().min(1).max(80),
  // 节点名是平台稳定的执行契约；执行器可按能力忽略未支持节点，但不得把未知节点当作模型调用。
  type: z.enum(["comfy", "input", "prompt", "negative_prompt", "prompt_merge", "skill", "model", "text_generate", "preview", "note", "load_checkpoint", "text_encode", "empty_latent", "ksampler", "vae_decode", "load_image", "save_image", "lora", "controlnet", "upscale", ...additionalPlatformNodeTypes]),
  position: graphPointSchema,
  data: z.object({
    label: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1200).default(""),
    value: z.string().max(10000).optional(),
    exampleInput: z.string().trim().max(4000).default(""),
    exampleOutput: z.string().trim().max(4000).default(""),
    parameterDescription: z.string().trim().max(2000).default(""),
    separator: z.string().max(100).optional(),
    find: z.string().max(1000).optional(),
    replacement: z.string().max(10000).optional(),
    selection: z.enum(['a', 'b']).optional(),
    field: z.enum(['text','prompt','negativePrompt','error']).optional(),
    operator: z.enum(['contains','equals','not_empty']).optional(),
    iterations: z.number().int().min(1).max(20).optional(),
    operation: z.enum(['text_template','text_replace','text_generate']).optional(),
    until: z.string().max(1000).optional(),
  }).passthrough(),
});

const workflowEdgeSchema = z.object({
  id: z.string().trim().min(1).max(120),
  source: z.string().trim().min(1).max(80),
  sourceHandle: z.string().trim().min(1).max(80).optional(),
  target: z.string().trim().min(1).max(80),
  targetHandle: z.string().trim().min(1).max(80).optional(),
});

const workflowGroupSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#9ed85b"),
  nodeIds: z.array(z.string().trim().min(1).max(80)).min(2).max(80),
});

export const workflowDefinitionSchema = z.object({
  learning: workflowLearningSchema.optional(),
  schemaVersion: z.literal(2).default(2),
  engine: z.enum(['platform','comfyui']).optional(),
  comfyExchange: z.object({format:z.enum(['ui','api']),collapsedReroutes:z.array(z.string().max(80)).max(80).optional(),source:z.record(z.string(),z.unknown()).optional(),edges:z.array(z.record(z.string(),z.unknown())).max(160).optional(),groups:z.array(z.record(z.string(),z.unknown())).max(20).optional()}).optional(),
  comfyPrompt: z.record(z.string(), z.object({class_type:z.string().min(1).max(160),inputs:z.record(z.string(),z.unknown()),_meta:z.object({title:z.string().max(160)}).optional()})).optional(),
  nodes: z.array(workflowNodeSchema).min(1).max(80),
  edges: z.array(workflowEdgeSchema).max(160).default([]),
  // 视觉分组随版本保存，但不参与节点执行。
  groups: z.array(workflowGroupSchema).max(20).default([]),
  viewport: z.object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().positive().max(4) }).default({ x: 0, y: 0, zoom: 1 }),
}).superRefine((definition, context) => {
  if (definition.engine === 'comfyui' && definition.nodes.some(n=>n.type!=='comfy')) context.addIssue({code:z.ZodIssueCode.custom,message:'原生工作流只能包含 ComfyUI 节点'});
  if (definition.engine !== 'comfyui' && definition.nodes.some(n=>n.type==='comfy')) context.addIssue({code:z.ZodIssueCode.custom,message:'ComfyUI 节点必须使用原生执行引擎'});
  const nodeIds = new Set<string>();
  for (const node of definition.nodes) {
    if (nodeIds.has(node.id)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["nodes"], message: "节点 ID 不能重复" });
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  const newInputs = new Set<string>();
  for (const edge of definition.edges) {
    if (edgeIds.has(edge.id)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["edges"], message: "连线 ID 不能重复" });
    edgeIds.add(edge.id);
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["edges"], message: "连线必须连接到已有节点" });
    if (edge.source === edge.target) context.addIssue({ code: z.ZodIssueCode.custom, path: ["edges"], message: "节点不能连接到自身" });
    if (definition.nodes.find(node => node.id === edge.target)?.type === 'prompt_merge') {
      const sourceType = definition.nodes.find(node => node.id === edge.source)?.type;
      if ((edge.targetHandle === 'positive' && ['negative_prompt', 'text_to_negative'].includes(sourceType ?? '')) || (edge.targetHandle === 'negative' && ['input', 'prompt', 'skill', 'text_generate', 'text_to_prompt'].includes(sourceType ?? ''))) context.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: '正向与负向提示词必须连接到合并节点对应的端口' });
    }
    const target = definition.nodes.find(node => node.id === edge.target);
    if (target && (additionalPlatformNodeTypes as readonly string[]).includes(target.type)) {
      const ports = target.type === 'text_constant' ? [] : ['text_join', 'result_select'].includes(target.type) ? ['a', 'b'] : ['input'];
      const port = edge.targetHandle ?? 'input';
      const key = JSON.stringify([edge.target, port, edge.sourceHandle === 'error' ? 'error' : 'normal']);
      if (!ports.includes(port) || newInputs.has(key)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: '节点输入端口不存在或重复连接' });
      newInputs.add(key);
    }
    const source = definition.nodes.find(node => node.id === edge.source);
    if (source && source.type !== 'comfy' && edge.sourceHandle && !(source.type === 'condition' ? ['true','false','error'] : ['output','error']).includes(edge.sourceHandle)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: '节点输出端口不存在' });
  }
  if (definition.engine === 'comfyui') {
    for (const node of definition.nodes) {
      if (typeof node.data.classType !== 'string' || !node.data.classType || !node.data.widgets || typeof node.data.widgets !== 'object' || Array.isArray(node.data.widgets)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes'], message: 'ComfyUI 节点参数无效' });
    }
    const connected = new Set<string>();
    for (const edge of definition.edges) {
      const key = JSON.stringify([edge.target, edge.targetHandle]);
      if (!/^\d+$/.test(edge.sourceHandle ?? '') || !edge.targetHandle || connected.has(key)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: 'ComfyUI 连线端口无效或输入重复连接' });
      connected.add(key);
    }
    const active = new Set<string>(), visited = new Set<string>();
    const visit = (id: string): boolean => {
      if (active.has(id)) return true;
      if (visited.has(id)) return false;
      active.add(id);
      if (definition.edges.filter(e => e.target === id).some(e => visit(e.source))) return true;
      active.delete(id); visited.add(id); return false;
    };
    if ([...nodeIds].some(visit)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: 'ComfyUI 工作流不能包含循环连接' });
  }
  const groupIds = new Set<string>();
  for (const group of definition.groups) {
    if (groupIds.has(group.id)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["groups"], message: "分组 ID 不能重复" });
    groupIds.add(group.id);
    if (new Set(group.nodeIds).size !== group.nodeIds.length || group.nodeIds.some((id) => !nodeIds.has(id))) context.addIssue({ code: z.ZodIssueCode.custom, path: ["groups"], message: "分组只能包含不重复的现有节点" });
  }
  const outgoing = new Map([...nodeIds].map((id) => [id, [] as string[]]));
  for (const edge of definition.edges) outgoing.get(edge.source)?.push(edge.target);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const found = (outgoing.get(id) ?? []).some(hasCycle);
    visiting.delete(id);
    visited.add(id);
    return found;
  };
  if ([...nodeIds].some(hasCycle)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["edges"], message: "工作流不能包含循环连接" });
});

export const workflowVersionInputSchema = z.object({
  definition: workflowDefinitionSchema.optional(),
  // 兼容已发布的线性教学工作流；新版本一律以 definition 保存节点图。
  steps: z.array(workflowStepSchema).min(1).max(30).optional(),
  promptTemplate: z.string().trim().max(10000).optional(),
  publish: z.boolean().default(false),
}).superRefine((input, context) => {
  if (!input.definition && !input.steps) context.addIssue({ code: z.ZodIssueCode.custom, message: "工作流版本必须包含节点图或结构化步骤" });
});

export const workflowRunInputSchema = z.object({
  versionId: z.string().trim().min(1).max(160).optional(),
  context: z.record(z.string(), z.unknown()).default({}),
});

export const workflowRunProgressSchema = z.object({
  stepIndex: z.number().int().min(0),
  action: z.enum(["complete", "skip", "note"]),
  note: z.string().trim().max(2000).optional(),
});

export const workInputSchema = z.object({
  atomIds: z.array(z.string().trim().min(1).max(100)).max(12).optional(),
  story: caseStorySchema.omit({ collection: true }).optional(),
  title: z.string().trim().min(2).max(160),
  summary: z.string().trim().min(2).max(3000),
  discipline: z.string().trim().min(1).max(100),
  workflowIds: z.array(z.string().trim().min(1)).max(10).default([]),
  tagNames: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
}).strict();

export const commentInputSchema = z.object({
  content: z.string().trim().min(1).max(2000),
});

const toolDirectoryHrefSchema = z.string().trim().max(1000).refine((value) => {
  // 平台内入口只允许根路径相对地址；外部入口必须是无凭据 HTTP(S) 地址。
  // 这样管理员可把课程、案例等站内功能放入同一目录，同时不开放 javascript: 等协议。
  if (/^\/(?!\/)/.test(value)) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch { return false; }
}, "链接必须是站内路径或无凭据的 HTTP(S) 地址");

const toolDirectoryCoverSchema = z.string().trim().max(1000).refine((value) => {
  if (/^\/(?!\/)/.test(value)) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch { return false; }
}, "背景图必须是站内路径或无凭据的 HTTP(S) 地址");

export const toolDirectoryLinkSchema = z.object({
  category: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(80),
  detail: z.string().trim().min(2).max(240),
  href: toolDirectoryHrefSchema,
  coverImageUrl: toolDirectoryCoverSchema.optional().or(z.literal("")),
  iconKey: z.enum(["design", "image", "idea", "learning", "ai", "code", "link"]).default("link"),
  launchMode: z.enum(["new_tab", "same_tab"]).default("new_tab"),
  featured: z.boolean().default(false),
});

export const toolDirectoryLinkUpdateSchema = toolDirectoryLinkSchema.extend({
  status: z.enum(["active", "archived"]).default("active"),
});

/** 执行器只接受平台保存的节点图；浏览器不能传任意供应商参数或工作流 JSON。 */
export const workflowRunExecuteSchema = z.object({
  prompt: z.string().trim().min(1).max(10000).optional(),
  negativePrompt: z.string().trim().max(1500).optional(),
  // 仅接收临时素材服务签发的 ID；实际文件归属、类型和过期时间由服务端再次校验。
  referenceFileId: z.string().trim().min(1).max(160).optional(),
  maskFileId: z.string().trim().min(1).max(160).optional(),
});

export const reportInputSchema = z.object({
  reason: z.enum(["violence", "pornography", "harassment", "spam", "other"]),
  description: z.string().trim().min(2).max(1000),
});

export type CatalogQuery = z.infer<typeof catalogQuerySchema>;
export type ToolDirectoryLinkInput = z.infer<typeof toolDirectoryLinkSchema>;
export type ToolDirectoryLinkUpdateInput = z.infer<typeof toolDirectoryLinkUpdateSchema>;
export type WorkflowInput = z.infer<typeof workflowInputSchema>;
export type WorkflowVersionInput = z.infer<typeof workflowVersionInputSchema>;
export type WorkflowRunInput = z.infer<typeof workflowRunInputSchema>;
export type WorkflowRunProgressInput = z.infer<typeof workflowRunProgressSchema>;
export type WorkflowRunExecuteInput = z.infer<typeof workflowRunExecuteSchema>;
export type WorkInput = z.infer<typeof workInputSchema>;
export type ReportInput = z.infer<typeof reportInputSchema>;
