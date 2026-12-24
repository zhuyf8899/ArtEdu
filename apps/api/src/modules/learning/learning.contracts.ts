import { z } from "zod";

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式必须为 YYYY-MM-DD");

export const createLearningTaskSchema = z.object({
  title: z.string().trim().min(1, "任务名称不能为空").max(120),
  taskType: z.enum(["course", "workflow", "review", "note", "custom", "atom"]).default("custom"),
  targetId: z.string().trim().max(160).optional(),
  targetRevision: z.number().int().positive().optional(),
  dueDate: dateOnlySchema.optional(),
});

export const updateLearningTaskSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  dueDate: dateOnlySchema.nullable().optional(),
  status: z.enum(["pending", "completed"]).optional(),
}).refine((input) => Object.keys(input).length > 0, "至少需要更新一个字段");

export const createLearningNoteSchema = z.object({
  title: z.string().trim().min(1, "笔记标题不能为空").max(120),
  content: z.string().trim().min(1, "笔记内容不能为空").max(6000),
  courseId: z.string().trim().max(160).optional(),
  lessonId: z.string().trim().max(160).optional(),
});

export const updateLearningNoteSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  content: z.string().trim().min(1).max(6000).optional(),
}).refine((input) => Object.keys(input).length > 0, "至少需要更新一个字段");

export type CreateLearningTaskInput = z.infer<typeof createLearningTaskSchema>;
export type UpdateLearningTaskInput = z.infer<typeof updateLearningTaskSchema>;
export type CreateLearningNoteInput = z.infer<typeof createLearningNoteSchema>;
export type UpdateLearningNoteInput = z.infer<typeof updateLearningNoteSchema>;

export const atomicPlanSchema = z.object({
  title: z.string().trim().min(1).max(80),
  steps: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
    revision: z.number().int().positive().max(2147483647),
  }).strict()).min(1).max(50),
}).strict().refine(plan => new Set(plan.steps.map(s => s.id)).size === plan.steps.length, '同一原子只能添加一次');
export type AtomicPlan = z.infer<typeof atomicPlanSchema>;

const bookmarkTarget=z.object({
  kind:z.enum(['atom','tool']),id:z.string().trim().min(1).max(160),
}).strict();
export const bookmarkChange=z.object({
  saved:z.boolean(),targets:z.array(bookmarkTarget).min(1).max(100),
}).strict();
export const copyId=z.string().uuid();
export const conversationCopy=z.object({
 title:z.string().trim().min(1).max(160),
 messages:z.array(z.object({
   role:z.enum(['user','assistant']),text:z.string().trim().min(1).max(60000)
 }).strict()).min(1).max(100),
}).strict().refine(value=>Buffer.byteLength(JSON.stringify(value))<=256*1024,'文字超过 256 KiB，请先导出到本地');
export type ConversationCopy=z.infer<typeof conversationCopy>;
export type BookmarkChange=z.infer<typeof bookmarkChange>;
