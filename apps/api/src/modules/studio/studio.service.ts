import { workImagePreview } from './workImagePreview';
import { requiredNodes, activeEdge, matchesCondition, assertControlParameters } from './workflow-control';
import {cacheExpired} from '../cloud-cache/cache-policy';
import { assertTextNodeParameters, textProcessingTypes } from './workflow-text-nodes';
import { ComfyService } from './comfy.service';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { resolveByteRange } from "../../common/byte-range";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import type { Actor } from "../auth/auth.service";
import { AuthService } from "../auth/auth.service";
import { DatabaseService } from "../database/database.service";
import { getEnvironment } from "../../common/environment";
import { GenerationService } from "../generation/generation.service";
import { ModelRegistry } from "../generation/model-registry";
import { CreationStorageService } from "../creation-storage/creation-storage.service";
import { storePrivateUpload, workAssetMimeTypes } from "./private-upload";
import { resolveWorkAssetPath } from "./work-asset-path";
import { caseUploadPolicy } from "../../common/upload-policy";
import { assertCaseCover, assertCasePublication, caseStorySchema, visibleCaseStory, type CaseStory } from "./case-story";
import { assertCaseEditorial } from "./case-editorial";
import { extractImageText, findOcrRiskKeywords } from "./content-moderation";
import type {
  CatalogQuery,
  WorkflowInput,
  WorkflowRunInput,
  WorkflowRunProgressInput,
  WorkflowRunExecuteInput,
  WorkflowVersionInput,
  WorkInput, ReportInput, ToolDirectoryLinkInput, ToolDirectoryLinkUpdateInput,
} from "./studio.contracts";

interface WorkRow {
  story_json: Partial<CaseStory>;
  id: string;
  title: string;
  summary: string | null;
  discipline: string | null;
  tags: string[] | null;
  status: string;
  author_id: string;
  author: string;
  published_at: Date | null;
  created_at: Date;
  like_count: number;
  favorite_count: number;
  liked: boolean;
  favorited: boolean;
  preview_url: string | null;
}

const WORKFLOW_PUBLISH_ROLES = ["admin", "teacher", "operator"];

@Injectable()
export class StudioService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auth: AuthService,
    private readonly generation?: GenerationService,
    private readonly models?: ModelRegistry,
    private readonly creationStorage?: CreationStorageService,
    private readonly comfy?: ComfyService,
  ) {}

  async listToolDirectoryLinks() {
    const result = await this.database.query(
      "SELECT id,category,name,detail,href,cover_image_url,icon_key,launch_mode,is_featured,sort_order,status,catalog_json FROM tool_directory_links WHERE status='active' ORDER BY CASE WHEN category='平台工具' THEN 1 ELSE 0 END,category,sort_order,created_at",
    );
    return { items: result.rows.map((row) => this.mapToolDirectoryLink(row)) };
  }

  async listManagedToolDirectoryLinks(actor: Actor) {
    if (!actor.roles.includes("admin")) throw new ForbiddenException("仅管理员可以管理设计工具目录");
    const result = await this.database.query(
      "SELECT id,category,name,detail,href,cover_image_url,icon_key,launch_mode,is_featured,sort_order,status,catalog_json FROM tool_directory_links ORDER BY category,sort_order,created_at",
    );
    return { items: result.rows.map((row) => this.mapToolDirectoryLink(row)) };
  }

  async createToolDirectoryLink(actor: Actor, input: ToolDirectoryLinkInput) {
    if (!actor.roles.includes("admin")) throw new ForbiddenException("仅管理员可以添加设计工具栏目");
    const id = `tool-link-${randomUUID()}`;
    const order = await this.database.query<{ next_order: number }>("SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM tool_directory_links WHERE category=$1", [input.category]);
    await this.database.query(
      "INSERT INTO tool_directory_links (id,category,name,detail,href,cover_image_url,icon_key,launch_mode,is_featured,sort_order,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [id, input.category, input.name, input.detail, input.href, input.coverImageUrl || null, input.iconKey, input.launchMode, input.featured, order.rows[0]?.next_order ?? 1, actor.id],
    );
    return { id, ...input, status: "active", sortOrder: order.rows[0]?.next_order ?? 1 };
  }

  async updateToolDirectoryLink(actor: Actor, toolLinkId: string, input: ToolDirectoryLinkUpdateInput) {
    if (!actor.roles.includes("admin")) throw new ForbiddenException("仅管理员可以管理设计工具目录");
    const result = await this.database.query(
      "UPDATE tool_directory_links SET category=$2,name=$3,detail=$4,href=$5,cover_image_url=$6,icon_key=$7,launch_mode=$8,is_featured=$9,status=$10,updated_by=$11,updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING id,category,name,detail,href,cover_image_url,icon_key,launch_mode,is_featured,sort_order,status,catalog_json",
      [toolLinkId, input.category, input.name, input.detail, input.href, input.coverImageUrl || null, input.iconKey, input.launchMode, input.featured, input.status, actor.id],
    );
    if (!result.rowCount) throw new NotFoundException("设计工具条目不存在");
    return this.mapToolDirectoryLink(result.rows[0]);
  }

  async listWorkflows(query: CatalogQuery, actor: Actor | null = null) {
    // includeDrafts 只在「设计工作台」目录里打开：作者能看到并试运行自己的草稿，
    // 其他人（含未登录）依旧只看到已发布工作流。
    const withDrafts = Boolean(actor) && query.includeDrafts !== undefined;
    const values: unknown[] = [];
    const where = [withDrafts ? "(w.status = 'published' OR w.created_by = $1)" : "w.status = 'published'"];
    if (withDrafts) values.push(actor!.id);
    if (query.query) {
      values.push(`%${query.query}%`);
      where.push(`(w.name ILIKE $${values.length} OR w.description ILIKE $${values.length})`);
    }
    if (query.category) {
      values.push(query.category);
      where.push(`w.category = $${values.length}`);
    }
    // 总条数必须在加 LIMIT/OFFSET 之前算：目录要能告诉用户「共 N 条」，并据此决定还显示不显示「加载更多」。
    // 这里不能再带 LATERAL 取版本，只数工作流行，避免同一份定义被重复展开。
    const counted = await this.database.query(
      `SELECT COUNT(*)::int AS total FROM workflows w WHERE ${where.join(" AND ")}`, values);
    const total = Number(counted.rows[0]?.total ?? 0);
    const pageValues = [...values, query.pageSize, (query.page - 1) * query.pageSize];
    const result = await this.database.query(`
      SELECT w.id, w.name, w.description, w.category, w.entry_type, w.entry_url, w.status,
        latest.id AS version_id, latest.version_number, latest.definition_json,
        latest.published_at,(SELECT MAX(pv.version_number) FROM workflow_versions pv WHERE pv.workflow_id=w.id AND pv.published_at IS NOT NULL) AS published_version_number,
        COALESCE(jsonb_array_length(latest.definition_json->'nodes'), jsonb_array_length(latest.definition_json->'steps'), 0)::int AS step_count
      FROM workflows w
      LEFT JOIN LATERAL (
        SELECT id, version_number, definition_json, published_at FROM workflow_versions
        WHERE workflow_id = w.id AND (published_at IS NOT NULL OR ${withDrafts ? "w.created_by = $1" : "FALSE"})
        ORDER BY version_number DESC LIMIT 1
      ) latest ON TRUE
      WHERE ${where.join(" AND ")}
      ORDER BY w.is_featured DESC, w.featured_rank NULLS LAST, w.updated_at DESC
      LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}
    `, pageValues);
    return { items: result.rows.map((row) => this.mapWorkflow(row)), page: query.page, pageSize: query.pageSize, total };
  }

  async getWorkflow(workflowId: string, actor: Actor | null = null) {
    // 作者本人可以直接打开自己还没发布的草稿去试运行；其他人只能打开已发布版本。
    const values: unknown[] = [workflowId];
    const visibility = actor ? "w.status = 'published' OR w.created_by = $2" : "w.status = 'published'";
    if (actor) values.push(actor.id);
    const result = await this.database.query(`
      SELECT w.id, w.name, w.description, w.category, w.entry_type, w.entry_url, w.status,
        latest.id AS version_id, latest.version_number, latest.definition_json, latest.prompt_template,
        latest.published_at,
        COALESCE(jsonb_array_length(latest.definition_json->'nodes'), jsonb_array_length(latest.definition_json->'steps'), 0)::int AS step_count
      FROM workflows w
      LEFT JOIN LATERAL (
        SELECT * FROM workflow_versions
        WHERE workflow_id = w.id AND (published_at IS NOT NULL OR ${actor ? "w.created_by = $2" : "FALSE"})
        ORDER BY version_number DESC LIMIT 1
      ) latest ON TRUE
      WHERE w.id = $1 AND (${visibility})
    `, values);
    if (!result.rows[0]) throw new NotFoundException("工作流不存在或尚未发布");
    return this.mapWorkflow(result.rows[0]);
  }

  async createWorkflow(actor: Actor, input: WorkflowInput) {
    const id = `workflow-${randomUUID()}`;
    await this.database.query(`
      INSERT INTO workflows (id, name, description, category, entry_type, entry_url, status, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,'draft',$7)
    `, [id, input.name, input.description, input.category, input.entryType, input.entryUrl ?? null, actor.id]);
    return { id, ...input, status: "draft" };
  }

  async listManagedWorkflows(actor: Actor, query: CatalogQuery) {
    const values: unknown[] = [];
    const where = ["1=1"];
    if (!actor.roles.includes("admin")) {
      values.push(actor.id);
      where.push(`w.created_by = $${values.length}`);
    }
    if (query.query) {
      values.push(`%${query.query}%`);
      where.push(`(w.name ILIKE $${values.length} OR COALESCE(w.description, '') ILIKE $${values.length})`);
    }
    // 管理页同样要能翻页：先数总数，再取当前页；否则工作流一多，后面的记录在列表里就再也点不到。
    const counted = await this.database.query(
      `SELECT COUNT(*)::int AS total FROM workflows w WHERE ${where.join(" AND ")}`, values);
    const total = Number(counted.rows[0]?.total ?? 0);
    const pageValues = [...values, query.pageSize, (query.page - 1) * query.pageSize];
    const result = await this.database.query(`
      SELECT w.id,w.name,w.description,w.category,w.entry_type,w.entry_url,w.status,w.created_by,
        w.created_at,w.updated_at,creator.display_name AS creator_name,
        latest.id AS version_id,latest.version_number,latest.definition_json,latest.prompt_template,
        latest.published_at,(SELECT MAX(pv.version_number) FROM workflow_versions pv WHERE pv.workflow_id=w.id AND pv.published_at IS NOT NULL) AS published_version_number,
        COALESCE(jsonb_array_length(latest.definition_json->'nodes'), jsonb_array_length(latest.definition_json->'steps'), 0)::int AS step_count
      FROM workflows w
      LEFT JOIN users creator ON creator.id = w.created_by
      LEFT JOIN LATERAL (
        SELECT * FROM workflow_versions WHERE workflow_id = w.id
        ORDER BY version_number DESC LIMIT 1
      ) latest ON TRUE
      WHERE ${where.join(" AND ")}
      ORDER BY w.updated_at DESC
      LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}
    `, pageValues);
    return { items: result.rows.map((row) => this.mapManagedWorkflow(row)), page: query.page, pageSize: query.pageSize, total };
  }

  async getManagedWorkflow(actor: Actor, workflowId: string) {
    const workflow = await this.database.query(`
      SELECT w.*, creator.display_name AS creator_name
      FROM workflows w LEFT JOIN users creator ON creator.id = w.created_by
      WHERE w.id = $1
    `, [workflowId]);
    if (!workflow.rows[0]) throw new NotFoundException("工作流不存在");
    this.requireWorkflowAccess(actor, workflow.rows[0].created_by);
    const versions = await this.database.query(`
      SELECT id,version_number,definition_json,prompt_template,published_at,created_at
      FROM workflow_versions WHERE workflow_id = $1 ORDER BY version_number DESC
    `, [workflowId]);
    return { ...this.mapManagedWorkflow(workflow.rows[0]), versions: versions.rows.map((version) => {
      const definition = this.normalizeWorkflowDefinition(version.definition_json);
      return {
        id: version.id,
        versionNumber: version.version_number,
        definition,
        nodes: definition.nodes,
        edges: definition.edges,
        steps: this.definitionToSteps(definition),
        promptTemplate: version.prompt_template ?? "",
        published: Boolean(version.published_at),
        createdAt: version.created_at,
      };
    }) };
  }

  async updateWorkflow(actor: Actor, workflowId: string, input: Partial<WorkflowInput>) {
    const current = await this.database.query<{ created_by: string; status: string }>("SELECT created_by,status FROM workflows WHERE id=$1", [workflowId]);
    if (!current.rows[0]) throw new NotFoundException("工作流不存在");
    this.requireWorkflowAccess(actor, current.rows[0].created_by);
    if (current.rows[0].status === "archived") throw new ConflictException("已归档工作流不能编辑");
    const fields = Object.entries(input).filter(([, value]) => value !== undefined);
    if (!fields.length) return this.getManagedWorkflow(actor, workflowId);
    const values = fields.map(([, value]) => value === "" ? null : value);
    const assignments = fields.map(([key], index) => `${this.workflowColumn(key)}=$${index + 2}`);
    await this.database.query(`UPDATE workflows SET ${assignments.join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=$1`, [workflowId, ...values]);
    return this.getManagedWorkflow(actor, workflowId);
  }

  async createWorkflowVersion(actor: Actor, workflowId: string, input: WorkflowVersionInput) {
    const workflow = await this.database.query<{ created_by: string }>("SELECT created_by FROM workflows WHERE id = $1", [workflowId]);
    if (!workflow.rows[0]) throw new NotFoundException("工作流不存在");
    if (!actor.roles.includes("admin") && workflow.rows[0].created_by !== actor.id) throw new ForbiddenException("只能编辑自己创建的工作流");
    if (input.publish) this.auth.requireAnyRole(actor, WORKFLOW_PUBLISH_ROLES);
    const definition = input.definition ?? this.legacyStepsToDefinition(input.steps ?? []);
    if (definition.engine === 'comfyui' && input.publish) {
      if (!this.comfy) throw new BadRequestException('缺少原生工作流执行服务');
      definition.comfyPrompt = await this.comfy.validateGraph(actor, definition);
    } else if (definition.engine === 'comfyui') {
      // A draft may have missing models or disconnected inputs. Never retain a
      // client-supplied executable prompt; publication and execution recompile.
      delete definition.comfyPrompt;
    } else if (input.publish) this.assertExecutableDefinition(definition);
    const version = await this.database.transaction(async (client) => {
      await client.query('SELECT id FROM workflows WHERE id=$1 FOR UPDATE', [workflowId]);
      const expectedVersionId=(input as WorkflowVersionInput & {expectedVersionId?:string}).expectedVersionId;
      if(expectedVersionId){const latest=await client.query('SELECT id,published_at FROM workflow_versions WHERE workflow_id=$1 ORDER BY version_number DESC LIMIT 1',[workflowId]);if(latest.rows[0]?.id!==expectedVersionId||latest.rows[0]?.published_at)throw new ConflictException('正式草稿已变化，请重新载入后保存');}

      const next = await client.query<{ number: number }>("SELECT COALESCE(MAX(version_number), 0)::int + 1 AS number FROM workflow_versions WHERE workflow_id = $1", [workflowId]);
      const id = `workflow-version-${randomUUID()}`;
      await client.query(`
        INSERT INTO workflow_versions (id, workflow_id, version_number, definition_json, prompt_template, published_at, created_by)
        VALUES ($1,$2,$3,$4::jsonb,$5,CASE WHEN $6 THEN CURRENT_TIMESTAMP ELSE NULL END,$7)
      `, [id, workflowId, next.rows[0].number, JSON.stringify(definition), input.promptTemplate ?? null, input.publish, actor.id]);
      if (input.publish) await client.query("UPDATE workflows SET status = 'published', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [workflowId]);
      return { id, versionNumber: next.rows[0].number, published: input.publish };
    });
    return { ...version, definition, nodes: definition.nodes, edges: definition.edges, steps: this.definitionToSteps(definition) };
  }

  async startWorkflow(actor: Actor, workflowId: string, input: WorkflowRunInput) {
    // 试运行与发布解耦：作者本人（以及教师/运营/管理员）可以直接跑最新版本，
    // 包括还没发布的草稿；其它人仍然只能跑已发布版本。
    const canTrialDraft = Boolean(input.versionId) && WORKFLOW_PUBLISH_ROLES.some((role) => actor.roles.includes(role));
    const result = await this.database.query(`
      SELECT w.id,w.name,w.description,w.category,w.entry_type,w.entry_url,w.status,w.created_by,
        latest.id AS version_id,latest.version_number,latest.definition_json,latest.prompt_template,latest.published_at,
        COALESCE(jsonb_array_length(latest.definition_json->'nodes'), jsonb_array_length(latest.definition_json->'steps'), 0)::int AS step_count
      FROM workflows w
      LEFT JOIN LATERAL (
        SELECT * FROM workflow_versions
        WHERE workflow_id=w.id AND (published_at IS NOT NULL OR w.created_by=$2 OR $3::boolean)
          AND ($4::text IS NULL OR id=$4)
        ORDER BY version_number DESC LIMIT 1
      ) latest ON TRUE
      WHERE w.id=$1 AND (w.status='published' OR w.created_by=$2 OR $3::boolean) AND w.status<>'archived'
    `, [workflowId, actor.id, canTrialDraft, input.versionId ?? null]);
    if (!result.rows[0]) throw new NotFoundException("工作流不存在或尚未发布");
    const workflow = this.mapWorkflow(result.rows[0]);
    if (!workflow.versionId) throw new ConflictException("工作流还没有可运行版本");
    if (workflow.definition.engine === 'comfyui') {
      if (!this.comfy) throw new ConflictException('ComfyUI 执行服务尚未配置');
      workflow.definition.comfyPrompt = await this.comfy.validateGraph(actor, workflow.definition);
    } else this.assertExecutableDefinition(workflow.definition);
    const initialPrompt = typeof input.context.prompt === "string" ? input.context.prompt.trim().slice(0, 10000) : "";
    const initialSize = typeof input.context.size === "string" && /^\d{3,4}x\d{3,4}$/.test(input.context.size) ? input.context.size : "1024x1024";
    // 这次运行跑的是草稿还是已发布版本，前端要据此标注「草稿试运行」。
    const trialRun = !result.rows[0].published_at;
    const runContext = { engine: workflow.definition.engine ?? 'platform', initialPrompt, initialSize, size: initialSize, trialRun, versionNumber: workflow.versionNumber, nodeResults: {}, nodeStates: {} };
    const id = `workflow-run-${randomUUID()}`;
    await this.database.transaction(async (client) => {
      await client.query(`
        INSERT INTO workflow_runs (id,user_id,workflow_id,workflow_version_id,total_steps,context_json)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb)
      `, [id, actor.id, workflowId, workflow.versionId, workflow.stepCount, JSON.stringify(runContext)]);
      await client.query("INSERT INTO workflow_run_events (id,run_id,step_index,event_type) VALUES ($1,$2,0,'start')", [`workflow-event-${randomUUID()}`, id]);
    });
    if (workflow.definition.engine === 'comfyui') {
      try { await this.comfy!.enqueue(actor,id,workflow.definition.comfyPrompt!); }
      catch(error) { await this.database.query("UPDATE workflow_runs SET status='cancelled' WHERE id=$1",[id]); throw error; }
    }
    return this.getRun(actor, id);
  }

  async listMyRuns(actor: Actor) {
    const result = await this.database.query(`
      SELECT r.*, w.name AS workflow_name, w.category, v.version_number, v.published_at
      FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
      JOIN workflow_versions v ON v.id = r.workflow_version_id
      WHERE r.user_id = $1 ORDER BY r.updated_at DESC
    `, [actor.id]);
    // Pass the mapper through an arrow function so it keeps the service
    // instance required by normalizeWorkflowDefinition().
    return { items: result.rows.map((row) => this.mapRun(row)) };
  }

  async getWorkflowRun(actor: Actor, runId: string) { return this.getRun(actor, runId); }

  async updateRun(actor: Actor, runId: string, input: WorkflowRunProgressInput) {
    const current = await this.getRun(actor, runId) as Record<string, any>;
    if(current.startedAt&&cacheExpired(current.startedAt))throw new ConflictException('临时执行上下文已过期（20分钟），请重新发起任务');
    if (current.status !== "in_progress") throw new ConflictException("该工作流执行已结束");
    if (input.stepIndex !== current.currentStep) throw new ConflictException("只能处理当前步骤");
    const currentNode = current.nodes.find((node: Record<string, any>) => node.id === current.steps[current.currentStep]?.id);
    if (input.action !== "note" && currentNode?.type !== "note") throw new ConflictException("可执行节点必须由服务端实际执行，不能手动跳过");
    if (input.action !== 'note') return this.executeRun(actor, runId, {});
    await this.database.transaction(async (client) => {
      await client.query(`
        INSERT INTO workflow_run_events (id,run_id,step_index,event_type,note) VALUES ($1,$2,$3,$4,$5)
      `, [`workflow-event-${randomUUID()}`, runId, input.stepIndex, input.action, input.note ?? null]);
    });
    return this.getRun(actor, runId);
  }

  /** 按连接关系传递上游状态；生成节点通过平台统一模型服务计费和归档。 */
  async executeRun(actor: Actor, runId: string, input: WorkflowRunExecuteInput) {
    const current = await this.getRun(actor, runId) as Record<string, any>;
    if(current.startedAt&&cacheExpired(current.startedAt))throw new ConflictException('临时执行上下文已过期（20分钟），请重新发起任务');
    if (current.status !== "in_progress") throw new ConflictException("该工作流执行已结束");
    if (current.definition.engine === 'comfyui') throw new ConflictException('原生工作流由 GPU Worker 执行，请查看队列状态');
    const step = current.steps[current.currentStep];
    const node = current.nodes.find((item: Record<string, any>) => item.id === step?.id);
    if (!node) throw new ConflictException("当前节点不存在，无法执行");
    const executionToken = randomUUID();
    const claimed = await this.database.query(`UPDATE workflow_runs
      SET context_json=jsonb_set(context_json, '{executing}', jsonb_build_object('step', current_step, 'at', CURRENT_TIMESTAMP, 'token', $4::text), true)
      WHERE id=$1 AND user_id=$2 AND status='in_progress' AND current_step=$3
        AND (context_json->'executing' IS NULL OR (context_json->'executing'->>'at')::timestamptz < CURRENT_TIMESTAMP - INTERVAL '10 minutes')
      RETURNING id`, [runId, actor.id, current.currentStep, executionToken]);
    if (!claimed.rowCount) throw new ConflictException("该节点正在执行，或执行进度已更新");
    try {
    const saved = this.workflowContext(current.context);
    delete (saved as any).executing;
    const allIncoming = current.edges.filter((edge: Record<string, any>) => edge.target === node.id);
    if (allIncoming.some((e: any) => !saved.nodeResults[e.source])) throw new ConflictException('上游节点尚未全部执行');
    const incoming = allIncoming.filter((edge: Record<string, any>) => activeEdge(edge, saved.nodeResults));
    const cached = saved.nodeResults[node.id] as any;
    const shouldSkip = !requiredNodes(current.definition).has(node.id) || (allIncoming.length > 0 && incoming.length === 0);
    let parents = incoming.map((edge: Record<string, any>) => edge.source);
    if (node.type === 'result_select') {
      const chosen = incoming.filter((edge: Record<string, any>) => edge.targetHandle === (node.data?.selection ?? 'a'));
      if (!shouldSkip && chosen.length !== 1) throw new BadRequestException('结果选择需要在所选端口连接一路上游结果');
      parents = chosen.map((edge: any) => edge.source);
    }
    if (!shouldSkip && node.type === 'text_join') parents = ['a', 'b'].map(port => {
      const matches = incoming.filter((edge: Record<string, any>) => edge.targetHandle === port);
      if (matches.length !== 1) throw new BadRequestException('文本拼接的 A、B 端口各需要连接一路文字');
      return matches[0].source;
    });
    // 起跑时约定的需求为空时要留空（undefined），不能写成空字符串：
    // 空字符串会让输入节点判空失败，把「节点里已经配好默认值」的草稿试运行挡在门外。
    const receivesInitialPrompt = node.type === 'input' || (!current.nodes.some((item: Record<string, any>) => item.type === 'input') && ['prompt', 'skill'].includes(node.type));
    const context = cached && cached.kind !== 'skipped' ? this.workflowContext(saved.nodeStates[node.id]) : !shouldSkip && parents.length
      ? this.mergeNodeStates(saved, parents, node.type === 'text_join')
      : this.workflowContext({ prompt: receivesInitialPrompt ? saved.initialPrompt || undefined : undefined, size: saved.initialSize });
    context.inputNodeIds = parents;
    if (input.prompt && node.type !== "input") throw new BadRequestException("只可在输入节点填写创作需求");
    if (input.negativePrompt !== undefined && node.type !== "negative_prompt") throw new BadRequestException("只可在负向提示词节点填写排除内容");
    if (input.maskFileId && (node.type !== "load_image" || !input.referenceFileId)) throw new BadRequestException("遮罩需要在图片输入节点与原图一起提交");
    if (input.referenceFileId && node.type !== "load_image") throw new BadRequestException("只可在参考素材节点上传图片");
    if (input.prompt) context.prompt = input.prompt;
    if (input.negativePrompt !== undefined) { context.negativePrompt = input.negativePrompt; context.negativePromptParts = { [node.id]: input.negativePrompt }; }
    if (input.referenceFileId) { context.referenceFileId = input.referenceFileId; context.maskFileId = input.maskFileId; }
    let output: any;
    if (cached && cached.kind !== 'skipped') output = cached;
    else if (shouldSkip) output = {kind:'skipped', reason:'未选择的分支'};
    else {
      try { output = await this.executeNode(actor, node, context); }
      catch (error) {
        if (!current.edges.some((e: any) => e.source === node.id && e.sourceHandle === 'error')) throw error;
        context.error = error instanceof Error ? error.message : '节点执行失败';
        context.text = context.error;
        context.fieldSources ??= {}; context.fieldSources.text = node.id;
        output = {kind:'failed',error:context.error};
      }
    }
    saved.nodeResults[node.id] = output;
    saved.nodeStates[node.id] = this.snapshotNodeState(context);
    if (!shouldSkip) Object.assign(saved, this.snapshotNodeState(context));
    const nextStep = Math.min(current.currentStep + 1, current.totalSteps);
    const completed = nextStep >= current.totalSteps;
    await this.database.transaction(async (client) => {
      const persisted = await client.query(`UPDATE workflow_runs SET context_json=$2::jsonb,current_step=$3,status=$4,
        completed_at=CASE WHEN $4='completed' THEN CURRENT_TIMESTAMP ELSE NULL END,updated_at=CURRENT_TIMESTAMP
        WHERE id=$1 AND user_id=$5 AND status='in_progress' AND current_step=$6 AND context_json->'executing'->>'token'=$7`,
        [runId, JSON.stringify(saved), nextStep, completed ? "completed" : "in_progress", actor.id, current.currentStep, executionToken],
      );
      if (!persisted.rowCount) throw new ConflictException('执行记录已过期或被其他执行更新，请重新读取任务');
      await client.query(
        "INSERT INTO workflow_run_events (id,run_id,step_index,event_type,note) VALUES ($1,$2,$3,'execute',$4)",
        [`workflow-event-${randomUUID()}`, runId, current.currentStep, this.executionNote(node, output)],
      );
    });
    return this.getRun(actor, runId);
    } catch (error) {
      await this.database.query("UPDATE workflow_runs SET context_json=context_json-'executing' WHERE id=$1 AND user_id=$2 AND current_step=$3 AND context_json->'executing'->>'token'=$4", [runId, actor.id, current.currentStep, executionToken]);
      throw error;
    }
  }

  async rerunNode(actor: Actor, runId: string, nodeId: string) {
    const current = await this.getRun(actor,runId) as Record<string,any>;
    if(current.expired || current.definition.engine === 'comfyui') throw new ConflictException('该运行无法节点重跑，请重新发起平台任务');
    const index = current.steps.findIndex((s:any)=>s.id===nodeId);
    if(index<0) throw new BadRequestException('节点不存在');
    if(index>current.currentStep) throw new ConflictException('只能重跑已执行或当前节点');
    const saved=this.workflowContext(current.context);
    const invalid=new Set<string>([nodeId]);
    let changed=true;
    while(changed){changed=false;for(const e of current.edges)if(invalid.has(e.source)&&!invalid.has(e.target)){invalid.add(e.target);changed=true;}}
    for(const id of invalid){delete saved.nodeResults[id];delete saved.nodeStates[id];}
    delete (saved as any).executing;
    // Restore output from the nearest still valid predecessor; stale artifacts must disappear.
    for(const key of ['text','prompt','negativePrompt','artifact','error','promptParts','negativePromptParts','fieldSources','lineage']) delete (saved as any)[key];
    const result=await this.database.query(`UPDATE workflow_runs SET context_json=$3::jsonb,current_step=$4,status='in_progress',completed_at=NULL,updated_at=CURRENT_TIMESTAMP
      WHERE id=$1 AND user_id=$2 AND current_step=$5 AND status=$6 AND (context_json->'executing' IS NULL OR (context_json->'executing'->>'at')::timestamptz<CURRENT_TIMESTAMP-INTERVAL '10 minutes') RETURNING id`,
      [runId,actor.id,JSON.stringify(saved),index,current.currentStep,current.status]);
    if(!result.rowCount)throw new ConflictException('运行正在执行或进度已变化，请刷新后重试');
    await this.database.query("INSERT INTO workflow_run_events(id,run_id,step_index,event_type,note) VALUES($1,$2,$3,'note',$4)",[`workflow-event-${randomUUID()}`,runId,index,`重跑节点 ${nodeId}，已清除下游结果`]);
    return this.getRun(actor,runId);
  }

  private assertExecutableDefinition(definition: { nodes: Array<Record<string, any>>; edges: Array<Record<string, any>> }) {
    if (!definition.nodes.length) throw new BadRequestException("工作流至少需要一个节点");
    const unsupported = definition.nodes.find((node) => ["lora", "controlnet", "upscale", "text_encode", "load_checkpoint", "vae_decode"].includes(node.type));
    if (unsupported) throw new BadRequestException(`“${unsupported.data?.label ?? unsupported.type}”尚无真实执行服务（API 能力未接入），不能发布`);
    if (definition.nodes.every((node) => node.type === "note")) return;
    if (!definition.nodes.some((node) => ['preview', 'save_image', 'text_preview'].includes(node.type))) throw new BadRequestException("可执行工作流需要成果预览或保存节点");
    const available = new Map<string, Set<string>>();
    for (const step of this.definitionToSteps(definition)) {
      const node = definition.nodes.find(n => n.id === step.id)!;
      const incoming = definition.edges.filter(e => e.target === node.id);
      const parents = incoming.filter(e => node.type !== 'result_select' || e.targetHandle === (node.data?.selection ?? 'a')).map(e => e.source);
      const fields = new Set(parents.flatMap(id => [...(available.get(id) ?? [])]));
      if (incoming.some(e => e.sourceHandle === 'error')) fields.add('text');
      const value = String(node.data?.value ?? '').trim();
      const need = (field: string, message: string) => { if (!fields.has(field)) throw new BadRequestException(`“${node.data?.label ?? node.id}”${message}`); };
      assertTextNodeParameters(node); assertControlParameters(node);
      if (node.type === 'text_constant') fields.add('text');
      if (['text_join', 'result_select'].includes(node.type) && ['a', 'b'].some(port => incoming.filter(e => e.targetHandle === port).length !== 1)) throw new BadRequestException(`“${node.data?.label ?? node.id}”的 A、B 端口需要各连接一路输入`);
      if (node.type === 'text_join') {
        if (parents.some(id => !['text', 'prompt'].some(field => available.get(id)?.has(field)))) throw new BadRequestException('文本拼接的每一路输入都需要文字或正向提示词');
        fields.add('text');
      }
      if (textProcessingTypes.includes(node.type)) {
        if (node.type !== 'text_template' && !fields.has('text') && !fields.has('prompt')) throw new BadRequestException(`“${node.data?.label ?? node.id}”需要连接文字或正向提示词`);
        if (node.type === 'text_template') {
          for (const [placeholder, field] of [['text', 'text'], ['prompt', 'prompt'], ['negative', 'negativePrompt']]) if (value.includes(`{${placeholder}}`)) need(field, `的 {${placeholder}} 占位符缺少上游数据`);
        }
        if (node.type === 'text_to_prompt') { fields.delete('text'); fields.add('prompt'); }
        else if (node.type === 'text_to_negative') { fields.delete('text'); fields.delete('prompt'); fields.add('negativePrompt'); }
        else fields.add('text');
      }
      if (node.type === 'loop') { if (!fields.has('text') && !fields.has('prompt')) throw new BadRequestException('循环节点需要上游文字'); fields.add('text'); fields.add('prompt'); }
      if (node.type === 'negative_prompt') fields.add('negativePrompt');
      if (node.type === 'reroute' && incoming.length !== 1) throw new BadRequestException('数据转接需要且只能连接一路输入');
      if (['prompt', 'skill'].includes(node.type) && !value) throw new BadRequestException(`“${node.data?.label ?? node.id}”需要填写提示词或创作约束`);
      if (['input', 'prompt', 'skill'].includes(node.type)) fields.add('prompt');
      if (node.type === 'text_generate') { need('prompt', '需要连接创作输入或正向提示词'); fields.add('prompt'); fields.add('text'); }
      if (node.type === 'ksampler') { need('prompt', '需要连接正向提示词或合并后的生成条件'); fields.add('artifact'); }
      if (node.type === 'save_image') need('artifact', '需要连接图片生成节点的输出');
      if (node.type === 'prompt_merge' && !parents.length) throw new BadRequestException('提示词合并节点需要连接上游提示词');
      available.set(node.id, fields);
    }
  }

  async listWorks(actor: Actor, query: CatalogQuery) {
    const values: unknown[] = [actor.id];
    const where = ["w.status = 'approved'", "$1::text IS NOT NULL"];
    if (query.query) {
      values.push(`%${query.query}%`);
      where.push(`(w.title ILIKE $${values.length} OR w.summary ILIKE $${values.length}
        OR author.display_name ILIKE $${values.length} OR w.story_json->>'creators' ILIKE $${values.length}
        OR w.story_json->>'tools' ILIKE $${values.length} OR w.story_json->>'methods' ILIKE $${values.length}
        OR EXISTS (SELECT 1 FROM work_tags wt JOIN tags t ON t.id=wt.tag_id WHERE wt.work_id=w.id AND t.name ILIKE $${values.length}))`);
    }
    if (query.discipline) {
      values.push(query.discipline);
      where.push(`w.discipline = $${values.length}`);
    }
    if (query.category) {
      values.push(query.category);
      where.push(`(w.discipline = $${values.length}
        OR COALESCE(w.story_json->'tools','[]'::jsonb) ? $${values.length}
        OR COALESCE(w.story_json->'methods','[]'::jsonb) ? $${values.length}
        OR EXISTS (SELECT 1 FROM work_tags wt JOIN tags t ON t.id=wt.tag_id WHERE wt.work_id=w.id AND t.name=$${values.length}))`);
    }
    const [result, count, facets] = await Promise.all([
      this.database.query<WorkRow>(`${this.workSelect("$1")}
        WHERE ${where.join(" AND ")} GROUP BY w.id, author.display_name
        ORDER BY w.is_featured DESC, w.featured_rank NULLS LAST, w.published_at DESC,w.id
        LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.pageSize, (query.page - 1) * query.pageSize]),
      this.database.query<{total: number}>(`SELECT count(*)::int AS total FROM works w
        JOIN users author ON author.id=w.author_id WHERE ${where.join(" AND ")}`, values),
      query.page === 1 ? this.database.query<{group_name: string; label: string}>(`
        SELECT DISTINCT '大类' AS group_name, discipline AS label FROM works WHERE status='approved'
        UNION SELECT DISTINCT '使用工具类', jsonb_array_elements_text(COALESCE(story_json->'tools','[]'::jsonb)) FROM works WHERE status='approved'
        UNION SELECT DISTINCT '设计类', jsonb_array_elements_text(COALESCE(story_json->'methods','[]'::jsonb)) FROM works WHERE status='approved'
        UNION SELECT DISTINCT '艺术类', t.name FROM work_tags wt JOIN tags t ON t.id=wt.tag_id JOIN works w ON w.id=wt.work_id WHERE w.status='approved'
      `) : Promise.resolve({rows: []}),
    ]);
    const labelGroups: Record<string, string[]> = {};
    for (const row of facets.rows) if (row.label) (labelGroups[row.group_name] ??= []).push(row.label);
    const total = count.rows[0].total;
    return { items: result.rows.map(this.mapWork), page: query.page, pageSize: query.pageSize,
      total, hasMore: query.page * query.pageSize < total, ...(query.page === 1 ? {labelGroups} : {}) };
  }

  async listMyWorks(actor: Actor) {
    const result = await this.database.query<WorkRow>(`${this.workSelect("$2")}
      WHERE w.author_id = $1 GROUP BY w.id, author.display_name ORDER BY w.updated_at DESC
    `, [actor.id, actor.id]);
    return { items: result.rows.map(this.mapWork) };
  }

  async getWork(actor: Actor, workId: string) {
    const result = await this.database.query<WorkRow>(`${this.workSelect("$4")}
      WHERE w.id = $1 AND (w.status = 'approved' OR w.author_id = $2 OR $3::boolean)
      GROUP BY w.id, author.display_name
    `, [workId, actor.id, this.canReview(actor), actor.id]);
    if (!result.rows[0]) throw new NotFoundException("作品不存在");
    // 只有作者本人和审核角色能看到审核轨迹（驳回理由、审核历史）。
    const [assets, tags, workflows, comments, reviewEvents, relatedTools, relatedAtoms] = await Promise.all([
      this.database.query("SELECT id,file_name,mime_type,asset_type,external_url,alt_text,sort_order,preview_text FROM work_assets WHERE work_id=$1 ORDER BY sort_order,created_at", [workId]),
      this.database.query("SELECT t.name,t.slug FROM tags t JOIN work_tags wt ON wt.tag_id=t.id WHERE wt.work_id=$1 ORDER BY t.name", [workId]),
      this.database.query("SELECT wf.id,wf.name,wf.category FROM workflows wf JOIN work_workflows ww ON ww.workflow_id=wf.id WHERE ww.work_id=$1", [workId]),
      this.database.query("SELECT c.id,c.content,c.created_at,u.display_name AS author FROM comments c JOIN users u ON u.id=c.author_id WHERE c.work_id=$1 AND c.status='published' ORDER BY c.created_at", [workId]),
      (result.rows[0].author_id === actor.id || this.canReview(actor))
        ? this.database.query<{ action: string; reason: string | null; created_at: Date; reviewer: string | null }>(`
          SELECT ar.action, ar.reason, ar.created_at, reviewer.display_name AS reviewer
          FROM audit_records ar
          LEFT JOIN users reviewer ON reviewer.id = ar.reviewer_id
          WHERE ar.target_type = 'work' AND ar.target_id = $1
            AND ar.action IN ('submit', 'approve', 'reject', 'publish')
          ORDER BY ar.created_at DESC
          LIMIT 30
        `, [workId])
        : Promise.resolve({ rows: [] }),
      this.database.query<{ id: string; name: string }>(
        "SELECT id, name FROM tool_directory_links WHERE status = 'active' AND catalog_json->'relatedWorks' @> $1::jsonb ORDER BY name, id",
        [JSON.stringify([{ id: workId }])],
      ),
      this.database.query<{ id: string; title: string }>(`
        SELECT n.id,n.kind, v.payload->>'title' AS title FROM atomic_case_links link
        JOIN atomic_nodes n ON n.id=link.atom_id AND n.archived_at IS NULL
        JOIN atomic_versions v ON v.node_id=n.id AND v.revision=n.published_revision AND v.status='published'
        WHERE link.work_id=$1 ORDER BY title,n.id`, [workId]),

    ]);
    const privileged = result.rows[0].author_id === actor.id || this.canReview(actor);
    const story = caseStorySchema.parse(result.rows[0].story_json ?? {});
    const visibleAssets = assets.rows.map(asset => ({ ...asset,
      url: asset.external_url && /^https?:\/\//i.test(asset.external_url) ? asset.external_url : `/api/works/${encodeURIComponent(workId)}/assets/${encodeURIComponent(asset.id)}/download`,
      canDownload: !asset.external_url && (asset.asset_type !== "document" || privileged || story.allowDocumentDownload),
    }));
    const reviewHistory = reviewEvents.rows.map(event => ({ action: event.action, reason: event.reason ?? "", createdAt: event.created_at, reviewer: event.reviewer ?? "审核人员" }));
    const latestRejection = reviewHistory.find(event => event.action === "reject") ?? null;
    return { ...this.mapWork(result.rows[0]), story: visibleCaseStory(story, privileged), assets: visibleAssets, tags: tags.rows, workflows: workflows.rows, relatedTools: relatedTools.rows, relatedAtoms: relatedAtoms.rows, comments: comments.rows, reviewHistory, latestRejection };
  }

  async createWork(actor: Actor, input: WorkInput) {
    const id = `work-${randomUUID()}`;
    await this.database.transaction(async (client) => {
      if (input.story?.coverAssetId || input.story?.steps.some(step => step.assetIds.length) || input.story?.blocks?.some(b => 'assetId' in b) || input.story?.plates?.some(p => p.assetIds.length)) throw new BadRequestException("请先保存草稿并上传文件，再关联案例图片");
      await client.query("INSERT INTO works (id,author_id,title,summary,discipline,status,story_json) VALUES ($1,$2,$3,$4,$5,'draft',$6::jsonb)", [id, actor.id, input.title, input.summary, input.discipline, JSON.stringify({ ...input.story, collection: "community" })]);
      await this.replaceWorkRelations(client, id, input, actor);
    });
    return this.getWork(actor, id);
  }

  async submitWork(actor: Actor, workId: string) {
    const result = await this.database.transaction(async (client) => {
      const work = await client.query<{ title: string; summary: string; status: string; author_id: string; story_json: CaseStory }>("SELECT title,summary,status,author_id,story_json FROM works WHERE id=$1 FOR UPDATE", [workId]);
      if (!work.rows[0]) throw new NotFoundException("作品不存在");
      if (work.rows[0].author_id !== actor.id) throw new ForbiddenException("只能提交自己的作品");
      const direct = actor.roles.some(role => role === "admin" || role === "teacher");
      if (!["draft", "rejected"].includes(work.rows[0].status) && !(direct && work.rows[0].status === "pending")) {
        throw new ConflictException("当前作品不能重复提交");
      }
      try {
        const story = caseStorySchema.parse(work.rows[0].story_json ?? {});
        assertCasePublication(story);
        assertCaseEditorial({ title: work.rows[0].title, summary: work.rows[0].summary, story });
      }
      catch (error) { throw new BadRequestException((error as Error).message); }
      // 提交审核要求至少一张图片作为封面：社区卡片没有封面就没有"所见即所得"的效果。
      const assets = await client.query<{ image_count: number }>("SELECT COUNT(*)::int AS image_count FROM work_assets WHERE work_id=$1 AND asset_type='image'", [workId]);
      try { assertCaseCover(Number(assets.rows[0]?.image_count ?? 0)); }
      catch (error) { throw new BadRequestException((error as Error).message); }
      await client.query(`UPDATE works SET status=$2,
        published_at=CASE WHEN $2='approved' THEN CURRENT_TIMESTAMP ELSE NULL END,
        updated_at=CURRENT_TIMESTAMP WHERE id=$1`, [workId, direct ? "approved" : "pending"]);
      if (direct) await client.query("UPDATE work_assets SET moderation_status='approved' WHERE work_id=$1", [workId]);
      await client.query("INSERT INTO audit_records (id,target_type,target_id,reviewer_id,action,reason) VALUES ($1,'work',$2,$3,$4,$5)", [
        `audit-${randomUUID()}`, workId, actor.id, direct ? "publish" : "submit", direct ? "教师或管理员直接发布案例" : "用户提交作品审核",
      ]);
      return true;
    });
    if (!result) throw new ConflictException("提交失败");
    return this.getWork(actor, workId);
  }

  async updateWork(actor: Actor, workId: string, input: WorkInput) {
    await this.database.transaction(async client => {
      const result = await client.query("SELECT author_id,status,story_json FROM works WHERE id=$1 FOR UPDATE", [workId]);
      const work = result.rows[0];
      if (!work) throw new NotFoundException("作品不存在");
      this.requireEditableWork(actor, work);
      if (input.story) {
        const assets = await client.query("SELECT id,asset_type FROM work_assets WHERE work_id=$1", [workId]);
        const ids = new Set(assets.rows.filter(asset => asset.asset_type === "image").map(asset => asset.id));
        const referenced = [input.story.coverAssetId, ...input.story.steps.flatMap(step => step.assetIds), ...(input.story.blocks ?? []).flatMap(b => 'assetId' in b ? [b.assetId] : []), ...(input.story.plates ?? []).flatMap(p => p.assetIds)].filter(Boolean);
        if (referenced.some(id => !ids.has(id))) throw new BadRequestException("封面与步骤只能引用本案例的图片");
      }
      // 作者更新内容不能修改或清掉由管理员维护的模块归属。
      const storyForUpdate = input.story ? { ...input.story,
        blocks: input.story.blocks ?? work.story_json?.blocks,
        plates: input.story.plates ?? work.story_json?.plates,
        collection: work.story_json?.collection ?? "community" } : null;
      if (work.status === "approved") {
        const previousStory = caseStorySchema.parse(work.story_json ?? {});
        const story = caseStorySchema.parse(storyForUpdate ?? previousStory);
        try {
          // Legacy published cases may lack source metadata. Check any new source or rights changes.
          if (previousStory.origin !== "unspecified" || story.origin !== "unspecified") assertCasePublication(story);
          assertCaseEditorial({ title: input.title, summary: input.summary, story });
        } catch (error) { throw new BadRequestException((error as Error).message); }
      }
      await client.query("UPDATE works SET title=$2,summary=$3,discipline=$4,story_json=COALESCE($5::jsonb,story_json),updated_at=CURRENT_TIMESTAMP WHERE id=$1", [workId, input.title, input.summary, input.discipline, storyForUpdate ? JSON.stringify(storyForUpdate) : null]);
      await this.replaceWorkRelations(client, workId, input, actor);
    });
    return this.getWork(actor, workId);
  }

  async uploadWorkAsset(actor: Actor, workId: string, request: FastifyRequest) {
    const environment = getEnvironment();
    if (!environment.fileUploadsEnabled) throw new ForbiddenException("文件上传未启用");
    const current = await this.database.query<{ status: string; author_id: string; title: string }>("SELECT status,author_id,title FROM works WHERE id=$1", [workId]);
    const work = current.rows[0];
    if (!work) throw new NotFoundException("作品不存在");
    this.requireEditableWork(actor, work);
    const policy = caseUploadPolicy();
    const part = await request.file({ limits: { fileSize: policy.videoBytes } });
    if (!part) throw new BadRequestException("请选择一个文件");
    const upload = await storePrivateUpload(part, environment.uploadRoot, workAssetMimeTypes, `users/${work.author_id}/works/${workId}`, policy.videoBytes);
    let committed = false;
    try {
      const asset = await this.database.transaction(async (client) => {
        const locked = await client.query<{ status: string; author_id: string }>("SELECT status,author_id FROM works WHERE id=$1 FOR UPDATE", [workId]);
        if (!locked.rows[0] || locked.rows[0].author_id !== work.author_id || locked.rows[0].status !== work.status) throw new ConflictException("作品状态已变化，请刷新后重试");
        this.requireEditableWork(actor, locked.rows[0]);
        const moderationStatus = work.status === "approved" ? "approved" : "pending";
        // A lost response or cancellation may occur after commit. Retrying identical bytes
        // must reuse the asset, under the same work lock, instead of consuming another slot.
        const existing = await client.query("SELECT id,file_name,mime_type,file_size FROM work_assets WHERE work_id=$1 AND sha256=$2 LIMIT 1", [workId, upload.sha256]);
        if (existing.rows[0]) {
          const row = existing.rows[0];
          return { id: row.id, fileName: row.file_name, mimeType: row.mime_type, sizeBytes: Number(row.file_size), status: moderationStatus, reused: true };
        }
        const count = await client.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM work_assets WHERE work_id=$1", [workId]);
        if (count.rows[0].count >= 10) throw new BadRequestException("每个作品最多上传 10 个文件");
        const id = `work-asset-${randomUUID()}`;
        await client.query(`
          INSERT INTO work_assets (id,work_id,file_name,mime_type,storage_key,external_url,file_size,sha256,asset_type,alt_text,sort_order,moderation_status)
          VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,$10,$11)
        `, [id, workId, upload.fileName, upload.mimeType, upload.storageKey, upload.sizeBytes, upload.sha256, upload.assetType, work.title, count.rows[0].count, moderationStatus]);
        return { id, fileName: upload.fileName, mimeType: upload.mimeType, sizeBytes: upload.sizeBytes, status: moderationStatus };
      });
      committed = true;
      if ("reused" in asset) await import("node:fs/promises").then(({ rm }) => rm(path.join(environment.uploadRoot, upload.storageKey), { force: true }));
      else if (upload.assetType === "image") await this.autoModerateImageAsset(asset.id, upload.storageKey, actor.id, workId);
      return asset;
    } catch (error) {
      // OCR auditing happens after commit. Its failure must not delete a persisted asset.
      if (!committed) await import("node:fs/promises").then(({ rm }) => rm(path.join(environment.uploadRoot, upload.storageKey), { force: true }));
      throw error;
    }
  }

  async openWorkAsset(actor: Actor, workId: string, assetId: string, request: { range?: string; head?: boolean; ifRange?: string; preview?: boolean } = {}) {
    const result = await this.database.query<{ storage_key: string; file_name: string; mime_type: string; status: string; author_id: string; moderation_status: string; asset_type: string; story_json: Partial<CaseStory> }>(`
      SELECT asset.storage_key,asset.file_name,asset.mime_type,asset.asset_type,asset.moderation_status,work.status,work.author_id,work.story_json
      FROM work_assets asset JOIN works work ON work.id=asset.work_id
      WHERE asset.id=$1 AND asset.work_id=$2
    `, [assetId, workId]);
    const asset = result.rows[0];
    if (!asset) throw new NotFoundException("作品资源不存在");
    const canReview = this.canReview(actor);
    const canRead = asset.author_id === actor.id || canReview || (asset.status === "approved" && asset.moderation_status === "approved");
    if (!canRead) throw new ForbiddenException("无权访问该文件");
    if (asset.asset_type === "document" && asset.author_id !== actor.id && !canReview && !asset.story_json?.allowDocumentDownload) throw new ForbiddenException("作者未开放原件下载");
    const storageKey = asset.storage_key;
    let filePath = await resolveWorkAssetPath(getEnvironment().uploadRoot, storageKey, asset.author_id, workId);
    if (request.preview && asset.asset_type === 'image') {
      try {
        filePath = await workImagePreview(filePath, getEnvironment().uploadRoot);
        asset.mime_type = 'image/webp';
      } catch { /* Unsupported or oversized images keep their authorized original. */ }
    }
    // Authorize and validate the owner/work path before exposing even the file size.
    const size = (await stat(filePath)).size;
    // No validator is advertised: If-Range must fall back to a full response.
    const range = resolveByteRange(size, request.head || request.ifRange ? undefined : request.range);
    return {
      fileName: asset.file_name, mimeType: asset.mime_type, size, range,
      // HEAD/416 never open a stream; large videos are streamed, not buffered in RAM.
      stream: request.head || range.status === 416 ? undefined : createReadStream(filePath,
        range.status === 206 ? { start: range.start, end: range.end } : undefined),
    };
  }

  async addComment(actor: Actor, workId: string, content: string) {
    await this.requireApprovedWork(workId);
    const id = `comment-${randomUUID()}`;
    await this.database.query("INSERT INTO comments (id,work_id,author_id,content) VALUES ($1,$2,$3,$4)", [id, workId, actor.id, content]);
    return { id, content, author: actor.displayName, createdAt: new Date().toISOString() };
  }

  async reportWork(actor: Actor, workId: string, input: ReportInput) {
    const result = await this.database.query<{ author_id: string }>("SELECT author_id FROM works WHERE id=$1 AND status='approved'", [workId]);
    if (!result.rows[0]) throw new NotFoundException("已发布作品不存在");
    if (result.rows[0].author_id === actor.id) throw new BadRequestException("不能举报自己的作品");
    return this.createReport(actor.id, "work", workId, input);
  }

  async reportComment(actor: Actor, commentId: string, input: ReportInput) {
    const result = await this.database.query<{ author_id: string }>("SELECT c.author_id FROM comments c JOIN works w ON w.id=c.work_id WHERE c.id=$1 AND c.status='published' AND w.status='approved'", [commentId]);
    if (!result.rows[0]) throw new NotFoundException("可举报的评论不存在");
    if (result.rows[0].author_id === actor.id) throw new BadRequestException("不能举报自己的评论");
    return this.createReport(actor.id, "comment", commentId, input);
  }

  async toggleReaction(actor: Actor, workId: string, reaction: string) {
    await this.requireApprovedWork(workId);
    const table = reaction === "like" ? "work_likes" : reaction === "favorite" ? "work_favorites" : null;
    if (!table) throw new BadRequestException("不支持的互动类型");
    const result = await this.database.query(`DELETE FROM ${table} WHERE work_id=$1 AND user_id=$2 RETURNING work_id`, [workId, actor.id]);
    if (result.rowCount) return { active: false };
    await this.database.query(`INSERT INTO ${table} (work_id,user_id) VALUES ($1,$2)`, [workId, actor.id]);
    return { active: true };
  }

  private async createReport(reporterId: string, targetType: "work" | "comment", targetId: string, input: ReportInput) {
    const id = `report-${randomUUID()}`;
    const result = await this.database.query<{ id: string; status: string }>(`
      INSERT INTO content_reports (id,target_type,target_id,reporter_id,reason,description)
      VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (target_type,target_id,reporter_id) DO UPDATE SET
        reason=EXCLUDED.reason,description=EXCLUDED.description,status='pending',content_action='keep',handled_by=NULL,handled_note='',handled_at=NULL,updated_at=CURRENT_TIMESTAMP
      RETURNING id,status
    `, [id, targetType, targetId, reporterId, input.reason, input.description]);
    return { id: result.rows[0].id, status: result.rows[0].status };
  }

  private async autoModerateImageAsset(assetId: string, storageKey: string, authorId: string, workId: string) {
    let result: "approved" | "manual_review" = "approved";
    let reason = "OCR 未发现暴力或色情风险词";
    try {
      const filePath = await resolveWorkAssetPath(getEnvironment().uploadRoot, storageKey, authorId, workId);
      const matches = findOcrRiskKeywords(await extractImageText(filePath));
      if (matches.length) {
        result = "manual_review";
        reason = `OCR 命中高风险词：${matches.map((match) => `${match.category}/${match.keyword}`).join("、")}`;
      }
    } catch {
      // OCR 故障不阻断用户上传，但必须显式进入管理员的人工复核队列。
      result = "manual_review";
      reason = "OCR 未完成，需要人工核验图片内容";
    }
    await this.database.query(`
      INSERT INTO asset_moderation_records (id,asset_type,asset_id,result,reason)
      VALUES ($1,'work_asset',$2,$3,$4)
    `, [`asset-ocr-${randomUUID()}`, assetId, result, reason]);
  }

  private async getRun(actor: Actor, runId: string) {
    const result = await this.database.query(`
      SELECT r.*,w.name AS workflow_name,w.category,v.definition_json,v.version_number,v.published_at
      FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id
      JOIN workflow_versions v ON v.id=r.workflow_version_id
      WHERE r.id=$1 AND r.user_id=$2
    `, [runId, actor.id]);
    if (!result.rows[0]) throw new NotFoundException("工作流执行记录不存在");
    return this.mapRun(result.rows[0]);
  }

  private async replaceWorkRelations(client: PoolClient, workId: string, input: WorkInput, actor:Actor) {
    if(input.atomIds!==undefined){
      if(!actor.roles.some(role=>role==='admin'||role==='teacher'))throw new ForbiddenException('仅教师或管理员可维护教学关联');
      const ids=[...new Set(input.atomIds)];
      const nodes=await client.query(`SELECT n.id FROM atomic_nodes n JOIN atomic_versions v
        ON v.node_id=n.id AND v.revision=n.published_revision AND v.status='published'
        WHERE n.kind='teaching' AND n.archived_at IS NULL AND n.id=ANY($1::text[]) ORDER BY n.id FOR SHARE OF n,v`,[ids]);
      if(nodes.rows.length!==ids.length)throw new BadRequestException('关联原子已下架或未发布，请重新选择');
      // Preserve inaccessible links and other node types when editing existing cases.
      await client.query(`DELETE FROM atomic_case_links link USING atomic_nodes n, atomic_versions v
        WHERE link.work_id=$1 AND link.atom_id=n.id AND n.kind='teaching' AND n.archived_at IS NULL
        AND v.node_id=n.id AND v.revision=n.published_revision AND v.status='published'
        AND NOT(n.id=ANY($2::text[]))`,[workId,ids]);
      await client.query(`INSERT INTO atomic_case_links(work_id,atom_id)
        SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,[workId,ids]);
    }
    if (input.workflowIds.length) {
      const workflows = await client.query("SELECT id FROM workflows WHERE id=ANY($1::text[]) AND status='published'", [input.workflowIds]);
      if (workflows.rowCount !== input.workflowIds.length) throw new BadRequestException("引用的工作流不存在或尚未发布");
    }
    // 创建与更新都会走这里，同一关联可能被写入两次；没有 ON CONFLICT 时
    // 第二次插入会撞 work_workflows 主键并抛出 500，表现为"作品保存失败"。
    for (const workflowId of input.workflowIds) await client.query("INSERT INTO work_workflows (work_id,workflow_id) VALUES ($1,$2) ON CONFLICT (work_id,workflow_id) DO NOTHING", [workId, workflowId]);
    for (const tagName of [...new Set(input.tagNames)]) {
      const slug = this.slugify(tagName);
      const tag = await client.query<{ id: string }>(`
        INSERT INTO tags (id,name,slug) VALUES ($1,$2,$3)
        ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id
      `, [`tag-${randomUUID()}`, tagName, slug]);
      await client.query("INSERT INTO work_tags (work_id,tag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [workId, tag.rows[0].id]);
    }
  }

  private workSelect(actorParameter: string) {
    return `SELECT w.id,w.title,w.summary,w.discipline,w.status,w.author_id,w.story_json,author.display_name AS author,w.published_at,w.created_at,
      COUNT(DISTINCT likes.user_id)::int AS like_count,COUNT(DISTINCT favorites.user_id)::int AS favorite_count,
      BOOL_OR(likes.user_id=${actorParameter}) AS liked,BOOL_OR(favorites.user_id=${actorParameter}) AS favorited,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT case_tags.name), NULL) AS tags,
      COALESCE((SELECT '/api/works/' || w.id || '/assets/' || cover.id || '/download' FROM work_assets cover
        WHERE cover.work_id=w.id AND cover.asset_type='image' AND cover.storage_key IS NOT NULL
        AND (w.status<>'approved' OR cover.moderation_status='approved')
        ORDER BY (cover.id=COALESCE(w.story_json->>'coverAssetId','')) DESC,cover.sort_order,cover.created_at LIMIT 1),
        MIN(assets.external_url) FILTER (WHERE assets.asset_type='image')) AS preview_url
      FROM works w JOIN users author ON author.id=w.author_id
      LEFT JOIN work_likes likes ON likes.work_id=w.id LEFT JOIN work_favorites favorites ON favorites.work_id=w.id
      LEFT JOIN work_tags case_relation ON case_relation.work_id=w.id LEFT JOIN tags case_tags ON case_tags.id=case_relation.tag_id
      LEFT JOIN work_assets assets ON assets.work_id=w.id`;
  }

  private mapWorkflow(row: Record<string, any>) {
    const definition = this.normalizeWorkflowDefinition(row.definition_json);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      entryType: row.entry_type,
      entryUrl: row.entry_url,
      status: row.status ?? null,
      versionId: row.version_id,
      versionNumber: row.version_number,
      // A newer private draft does not replace the public release.
      publishedVersionNumber: row.published_version_number??null,
      // null = 这次查询没带版本发布状态（例如管理端列表自己另算），
      // false = 最新版本还是草稿，true = 最新版本已发布。
      publishedAt: row.published_at ?? null,
      versionPublished: row.published_at === undefined ? null : Boolean(row.published_at),
      stepCount: Number(row.step_count ?? definition.nodes.length),
      definition,
      nodes: definition.nodes,
      edges: definition.edges,
      steps: this.definitionToSteps(definition),
      promptTemplate: row.prompt_template ?? "",
    };
  }

  private normalizeWorkflowDefinition(definition: Record<string, any> | null | undefined) {
    if (Array.isArray(definition?.nodes)) {
      return {
        schemaVersion: 2,
        learning: definition.learning ?? { knowledgePoints: [], tools: [], abilityGoals: [] },
        engine: definition.engine, comfyPrompt: definition.comfyPrompt, comfyExchange: definition.comfyExchange,
        nodes: definition.nodes,
        edges: Array.isArray(definition.edges) ? definition.edges : [],
        groups: Array.isArray(definition.groups) ? definition.groups : [],
        viewport: definition.viewport ?? { x: 0, y: 0, zoom: 1 },
      };
    }
    return this.legacyStepsToDefinition(Array.isArray(definition?.steps) ? definition.steps : []);
  }

  private legacyStepsToDefinition(steps: Array<Record<string, any>>) {
    const nodes = steps.map((step, index) => ({
      id: step.id || `legacy-step-${index + 1}`,
      type: "note",
      position: { x: 90 + index * 270, y: 180 },
      data: { label: step.title || `步骤 ${index + 1}`, description: step.description ?? "", value: step.instruction ?? "", estimatedMinutes: step.estimatedMinutes ?? 10 },
    }));
    const edges = nodes.slice(1).map((node, index) => ({ id: `legacy-edge-${index + 1}`, source: nodes[index].id, sourceHandle: "output", target: node.id, targetHandle: "input" }));
    return { schemaVersion: 2, engine: undefined as 'platform' | 'comfyui' | undefined, comfyPrompt: undefined as Record<string,any> | undefined, nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } };
  }

  private definitionToSteps(definition: { nodes: Array<Record<string, any>>; edges?: Array<Record<string, any>> }) {
    const nodes = definition.nodes;
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const indegree = new Map(nodes.map((node) => [node.id, 0]));
    const next = new Map(nodes.map((node) => [node.id, [] as string[]]));
    for (const edge of definition.edges ?? []) {
      if (!byId.has(edge.source) || !byId.has(edge.target) || edge.source === edge.target) continue;
      next.get(edge.source)?.push(edge.target);
      indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    }
    const order = nodes.map((node) => node.id);
    const ready = order.filter((id) => indegree.get(id) === 0);
    const orderedIds: string[] = [];
    while (ready.length) {
      const id = ready.shift();
      if (!id) break;
      orderedIds.push(id);
      for (const target of next.get(id) ?? []) {
        const remaining = (indegree.get(target) ?? 1) - 1;
        indegree.set(target, remaining);
        if (remaining === 0) ready.push(target);
      }
    }
    const executionOrder = orderedIds.length === nodes.length ? orderedIds : order;
    return executionOrder.map((id, index) => {
      const node = byId.get(id) ?? nodes[index];
      return {
      id: node.id,
      title: node.data?.label ?? `节点 ${index + 1}`,
      description: node.data?.description ?? "",
      instruction: node.data?.value ?? "",
      exampleInput: node.data?.exampleInput ?? "",
      exampleOutput: node.data?.exampleOutput ?? "",
      parameterDescription: node.data?.parameterDescription ?? "",
      estimatedMinutes: Number(node.data?.estimatedMinutes ?? 10),
      };
    });
  }

  private mapManagedWorkflow(row: Record<string, any>) {
    const mapped = this.mapWorkflow(row);
    return {
      ...mapped,
      status: row.status,
      creatorId: row.created_by,
      creatorName: row.creator_name ?? "平台",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      publishedAt: row.published_at,
    };
  }

  private requireWorkflowAccess(actor: Actor, creatorId: string | null) {
    if (!actor.roles.includes("admin") && creatorId !== actor.id) throw new ForbiddenException("只能管理自己创建的工作流");
  }

  private workflowColumn(key: string) {
    const columns: Record<string, string> = { name: "name", description: "description", category: "category", entryType: "entry_type", entryUrl: "entry_url" };
    const column = columns[key];
    if (!column) throw new BadRequestException("包含不支持的工作流字段");
    return column;
  }

  private mapRun(row: Record<string, any>) {
    const definition = this.normalizeWorkflowDefinition(row.definition_json);
    // 试运行跑的是草稿还是已发布版本：运行页据此显示「草稿试运行」。
    const versionPublished = row.published_at === undefined ? null : Boolean(row.published_at);
    const expired = Boolean(row.started_at && cacheExpired(row.started_at));
    const context = expired ? {} : row.context_json ?? {};
    return {
      id: row.id, workflowId: row.workflow_id, workflowName: row.workflow_name, category: row.category,
      status: expired && row.status === 'in_progress' ? 'cancelled' : row.status, expired,
      currentStep: Number(row.current_step), totalSteps: Number(row.total_steps),
      context, definition, nodes: definition.nodes, edges: definition.edges, steps: this.definitionToSteps(definition),
      versionId: row.workflow_version_id ?? null,
      versionNumber: row.version_number ?? null,
      versionPublished,
      trialRun: context.trialRun === true || versionPublished === false,
      startedAt: row.started_at, completedAt: row.completed_at, updatedAt: row.updated_at,
    };
  }

  private workflowContext(value: Record<string, any> | null | undefined) {
    const context = value && typeof value === "object" ? structuredClone(value) : {} as Record<string, any>;
    context.nodeResults ??= {};
    context.nodeStates ??= {};
    context.adapters ??= [];
    context.size ??= "1024x1024";
    return context as {
      error?: string; prompt?: string; negativePrompt?: string; initialPrompt?: string; initialSize?: string; text?: string; size: string; modelConfigId?: string;
      promptParts?: Record<string, string>; negativePromptParts?: Record<string, string>;
      fieldSources?: Record<string, string>; lineage?: string[];
      inputNodeIds?: string[];
      trialRun?: boolean; versionNumber?: number;
      adapters: Array<{ type: string; value: string }>;
      referenceFileId?: string;
      maskFileId?: string;
      artifact?: { downloadUrl?: string; fileName?: string; mimeType?: string; fileSize?: number };
      nodeResults: Record<string, unknown>;
      nodeStates: Record<string, Record<string, any>>;
    };
  }

  private snapshotNodeState(context: ReturnType<StudioService["workflowContext"]>) {
    return {
      error: context.error, prompt: context.prompt, negativePrompt: context.negativePrompt, text: context.text, size: context.size,
      modelConfigId: context.modelConfigId, referenceFileId: context.referenceFileId, maskFileId: context.maskFileId,
      artifact: context.artifact, adapters: context.adapters,
      promptParts: context.promptParts, negativePromptParts: context.negativePromptParts,
      fieldSources: context.fieldSources, lineage: context.lineage,
    };
  }

  private mergeNodeStates(saved: ReturnType<StudioService["workflowContext"]>, parents: string[], joiningText = false) {
    const states = parents.map((id) => saved.nodeStates[id]).filter(Boolean);
    if (states.length !== parents.length) throw new ConflictException("上游节点尚未全部执行");
    const merged = this.workflowContext({});
    merged.nodeResults = saved.nodeResults;
    merged.nodeStates = saved.nodeStates;
    // Preserve independent prompt contributions and deduplicate common ancestors.
    for (const [field, parts] of [['prompt', 'promptParts'], ['negativePrompt', 'negativePromptParts']] as const) {
      const contributions: Record<string, string> = {};
      states.forEach((state, index) => Object.assign(contributions, state[parts] ?? (state[field] ? { [`legacy:${parents[index]}:${state[field]}`]: state[field] } : {})));
      merged[parts] = contributions;
      merged[field] = Object.keys(contributions).length ? [...new Set(Object.values(contributions).filter(Boolean))].join('\n') : undefined;
    }
    merged.fieldSources = {};
    merged.lineage = [...new Set(states.flatMap(state => state.lineage ?? []))];
    for (const key of ['error', 'text', 'size', 'modelConfigId', 'referenceFileId', 'maskFileId', 'artifact'] as const) {
      if (joiningText && key === 'text') continue;
      let candidates = states.filter(state => state[key] !== undefined || state.fieldSources?.[key]);
      const explicit = candidates.filter(state => state.fieldSources?.[key]);
      if (explicit.length) candidates = explicit;
      // An explicit downstream setting supersedes its ancestor's setting.
      candidates = candidates.filter(state => !candidates.some(other => other.fieldSources?.[key] !== state.fieldSources?.[key] && state.fieldSources?.[key] && other.lineage?.includes(state.fieldSources[key])));
      if (new Set(candidates.map(state => JSON.stringify(state[key]))).size > 1) throw new ConflictException(`上游分支的${({ error: '错误信息', text: '生成文字', size: '图片尺寸', modelConfigId: '图片模型', referenceFileId: '参考图片', maskFileId: '图片遮罩', artifact: '图片产物' })[key]}冲突，请明确选择一个来源`);
      if (candidates.length) {
        (merged as any)[key] = candidates[0][key];
        if (candidates[0].fieldSources?.[key]) merged.fieldSources[key] = candidates[0].fieldSources[key];
      }
    }
    merged.adapters = [...new Map(states.flatMap(state => state.adapters ?? []).map(item => [JSON.stringify(item), item])).values()] as typeof merged.adapters;
    return merged;
  }

  validateTemporaryDefinition(definition: any) {
    if (definition.engine === 'comfyui' || definition.nodes.some((n:any)=>n.type==='comfy')) throw new BadRequestException('临时执行只支持平台 API 节点图');
    this.assertExecutableDefinition(definition);
    return definition;
  }

  async executeTemporaryGraph(actor: Actor, definition: any, bindings: Record<string,any>, invoke: (input:any, state:any)=>Promise<any>, progress: (id:string, state:any)=>void, signal: AbortSignal) {
    this.validateTemporaryDefinition(definition);
    const saved=this.workflowContext({});
    for(const step of this.definitionToSteps(definition)) {
      signal.throwIfAborted();
      const node=definition.nodes.find((n:any)=>n.id===step.id);
      const allIncoming=definition.edges.filter((e:any)=>e.target===node.id);
      const incoming=allIncoming.filter((e:any)=>activeEdge(e,saved.nodeResults));
      if (!requiredNodes(definition).has(node.id) || (allIncoming.length && !incoming.length)) {
        saved.nodeResults[node.id]={kind:'skipped'}; progress(node.id,saved); continue;
      }
      const parents=(node.type==='result_select'?incoming.filter((e:any)=>e.targetHandle===(node.data.selection??'a')):node.type==='text_join'?['a','b'].flatMap(port=>incoming.filter((e:any)=>e.targetHandle===port)):incoming).map((e:any)=>e.source);
      const state=parents.length?this.mergeNodeStates(saved,parents,node.type==='text_join'):this.workflowContext({});
      state.inputNodeIds=parents;
      if(node.type==='load_image') {state.referenceFileId=bindings[node.id]?.referenceFileId;state.maskFileId=bindings[node.id]?.maskFileId;}
      let output:any;
      try { output=await this.executeNode(actor,node,state,input=>{signal.throwIfAborted();return invoke(input,state);}); }
      catch(error) {
        signal.throwIfAborted();
        if(!definition.edges.some((e:any)=>e.source===node.id&&e.sourceHandle==='error')) throw error;
        state.error=error instanceof Error?error.message:'节点执行失败';state.text=state.error;state.fieldSources??={};state.fieldSources.text=node.id;
        output={kind:'failed',error:state.error};
      }
      signal.throwIfAborted();
      saved.nodeResults[node.id]=output;saved.nodeStates[node.id]=this.snapshotNodeState(state);
      Object.assign(saved,this.snapshotNodeState(state));progress(node.id,saved);
    }
    return saved;
  }

  private async executeNode(actor: Actor, node: Record<string, any>, context: ReturnType<StudioService["workflowContext"]>, invoke?: (input: any) => Promise<any>) {
    const value = String(node.data?.value ?? "").trim();
    const label = String(node.data?.label ?? node.type);
    context.lineage = [...new Set([...(context.lineage ?? []), node.id])];
    context.fieldSources ??= {};
    const appendPrompt = (piece: string) => {
      context.promptParts ??= context.prompt ? { inherited: context.prompt } : {};
      context.promptParts[node.id] = piece;
      context.prompt = Object.values(context.promptParts).filter(Boolean).join('\n').trim();
    };
    const inputText = () => {
      const text = context.text ?? context.prompt;
      if (text === undefined) throw new BadRequestException(`${label} 需要上游文字或正向提示词`);
      return text;
    };
    const setText = (text: string) => {
      if (text.length > 10000) throw new BadRequestException('节点处理后的文字不能超过 10000 字');
      context.text = text;
      context.fieldSources!.text = node.id;
      return { kind: 'text', text };
    };
    assertTextNodeParameters(node); assertControlParameters(node);
    switch (node.type) {
      case 'condition':
        return {kind:'condition',matched:matchesCondition(node.data,context)};
      case 'loop': {
        let text = inputText();
        const outputs: string[] = [];
        for (let index = 1; index <= node.data.iterations; index++) {
          if (node.data.operation === 'text_replace') text = text.split(node.data.find).join(node.data.replacement ?? '');
          else if (node.data.operation === 'text_template') text = String(node.data.value).replace(/\{(text|index)\}/g, (_: string, key: string) => key === 'text' ? text : String(index));
          else {
            const state = this.workflowContext({...this.snapshotNodeState(context), prompt:text, promptParts:{[node.id]:text}});
            await this.executeNode(actor, {...node,type:'text_generate'},state,invoke);
            text = state.text ?? '';
          }
          if (text.length > 10000) throw new BadRequestException('循环结果不能超过 10000 字');
          outputs.push(text);
          if (node.data.until && text.includes(node.data.until)) break;
        }
        setText(text); context.prompt = text; context.promptParts = {[node.id]:text};
        return {kind:'loop',text,iterations:outputs.length,outputs};
      }
      case 'text_constant':
        return setText(String(node.data?.value ?? ''));
      case 'text_join': {
        const pieces = (context.inputNodeIds ?? []).map(id => {
          const state = context.nodeStates[id];
          const text = state?.text ?? state?.prompt;
          if (typeof text !== 'string') throw new BadRequestException('文本拼接的每一路输入都需要文字或正向提示词');
          return text;
        });
        if (pieces.length !== 2) throw new BadRequestException('文本拼接需要 A、B 两路文字');
        return setText(pieces.join(node.data?.separator ?? '\n'));
      }
      case 'text_replace':
        return setText(inputText().split(node.data.find).join(node.data.replacement ?? ''));
      case 'text_template': {
        const text = String(node.data?.value ?? '').replace(/\{(text|prompt|negative)\}/g, (_match, key: string) => {
          const replacement = key === 'negative' ? context.negativePrompt : key === 'prompt' ? context.prompt : context.text;
          if (replacement === undefined) throw new BadRequestException(`模板的 {${key}} 占位符缺少上游数据`);
          return replacement;
        });
        return setText(text);
      }
      case 'text_to_prompt': {
        const text = inputText().trim();
        if (!text) throw new BadRequestException('正向提示词不能为空');
        context.prompt = text;
        context.promptParts = { [node.id]: text };
        delete context.text; delete context.fieldSources.text;
        return { kind: 'prompt', prompt: text };
      }
      case 'text_to_negative': {
        const text = inputText().trim();
        if (text.length > 1500) throw new BadRequestException('负向提示词不能超过 1500 字');
        context.negativePrompt = text;
        context.negativePromptParts = { [node.id]: text };
        delete context.prompt; delete context.promptParts;
        delete context.text; delete context.fieldSources.text;
        return { kind: 'negative_prompt', negativePrompt: text };
      }
      case 'text_preview':
        return { ...setText(inputText()), kind: 'text_preview' };
      case 'reroute':
        return { kind: 'passthrough', text: context.text, prompt: context.prompt, artifact: context.artifact };
      case 'result_select':
        return { kind: 'selected_result', selection: node.data?.selection ?? 'a', sourceNodeId: context.inputNodeIds?.[0], text: context.text, artifact: context.artifact };
      case "input":
        // 输入节点是"可选的用户需求"。工作流自己带着正向提示词时，使用者什么都不填
        // 也应该能一路跑到出图，不再当成错误拦住（提示词由后面的 prompt 节点补齐）。
        context.prompt ??= value;
        context.promptParts = { [node.id]: context.prompt ?? '' };
        return { kind: "input", prompt: context.prompt ?? "" };
      case "load_image":
        if (!context.referenceFileId) throw new BadRequestException("请上传一张已获授权的参考图片");
        context.fieldSources.referenceFileId = node.id;
        return { kind: "reference", source: context.referenceFileId };
      case "prompt": case "text_encode":
        if (!value) throw new BadRequestException(`${label} 需要填写提示词`);
        appendPrompt(value);
        return { kind: "prompt", prompt: context.prompt };
      case "negative_prompt":
        if (value.length > 1500) throw new BadRequestException("负向提示词不能超过 1500 字");
        context.negativePromptParts ??= context.negativePrompt ? { inherited: context.negativePrompt } : {};
        if (!(node.id in context.negativePromptParts)) context.negativePromptParts[node.id] = value;
        context.negativePrompt = Object.values(context.negativePromptParts).filter(Boolean).join('\n');
        return { kind: "negative_prompt", negativePrompt: context.negativePrompt };
      case 'prompt_merge':
        return { kind: 'generation_conditions', prompt: context.prompt ?? '', negativePrompt: context.negativePrompt ?? '', size: context.size };
      case "skill":
        if (!value) throw new BadRequestException("Skill 节点需要填写可执行的创作约束");
        appendPrompt(value);
        return { kind: "skill", applied: value };
      case "model":
        // 留空表示使用服务端为 image 能力配置的内部默认模型，避免把供应商选择暴露给学生。
        context.modelConfigId = value || undefined;
        context.fieldSources.modelConfigId = node.id;
        return { kind: "model", modelConfigId: value || "internal-default" };
      case "text_generate": {
        if (!context.prompt) throw new BadRequestException("文本生成节点需要连接创作输入");
        if (!this.generation || !this.models) throw new ConflictException("文本生成服务尚未装配");
        const modelConfigId = this.models.getForJob({ jobType: "chat" }).id;
        const generated = await (invoke ?? ((input:any)=>this.generation!.runJob(actor,input)))({
          jobType: "chat", prompt: value ? `${value}\n\n用户需求：${context.prompt}` : context.prompt,
          modelConfigId, parameters: { source: "workflow-canvas", workflowNodeId: node.id },
        });
        context.text = generated.output.content;
        context.fieldSources.text = node.id;
        context.prompt = context.text;
        context.promptParts = { [node.id]: context.text ?? '' };
        return { kind: "generated_text", jobId: generated.job.id, text: context.text };
      }
      case "load_checkpoint":
        if (!value) throw new BadRequestException(`${label} 需要填写服务端模型配置 ID`);
        context.modelConfigId = value;
        return { kind: "model", modelConfigId: value };
      case "lora": case "controlnet":
        throw new BadRequestException(`${label} 尚未接入对应的 API 运算能力，请移除该节点后运行`);
      case "empty_latent": {
        context.size = /^\d{3,4}x\d{3,4}$/.test(value) ? value : context.size;
        if (value && !/^\d{3,4}x\d{3,4}$/.test(value)) throw new BadRequestException('图片尺寸格式应为 1024x1024');
        if (value) context.fieldSources.size = node.id;
        return { kind: "latent", size: context.size };
      }
      case "ksampler": {
        if (!context.prompt) throw new BadRequestException("KSampler 前必须连接输入或提示词节点");
        if (!this.generation) throw new ConflictException("生成服务尚未装配");
        const generated = await (invoke ?? ((input:any)=>this.generation!.runJob(actor,input)))({
          jobType: "image", prompt: context.prompt,
          modelConfigId: context.modelConfigId,
          parameters: { referenceFileId: context.referenceFileId, maskFileId: context.maskFileId, size: context.size, negativePrompt: context.negativePrompt, source: "workflow-canvas", workflowNodeId: node.id, adapters: context.adapters },
        });
        if (!generated.artifact) throw new ConflictException("图片服务未返回可保存产物");
        context.artifact = generated.artifact;
        context.fieldSources.artifact = node.id;
        return { kind: "generation", jobId: generated.job.id, artifact: generated.artifact };
      }
      case "vae_decode":
        if (!context.artifact) throw new BadRequestException("VAE 解码前必须先完成 KSampler 生成");
        return { kind: "decoded_image", artifact: context.artifact };
      case "upscale":
        throw new BadRequestException("超分节点尚未接入对应的 API 运算能力，请移除该节点后运行");
      case "preview":
        return { kind: "preview", artifact: context.artifact ?? null, text: context.text ?? context.prompt ?? "" };
      case "save_image":
        if (!context.artifact) throw new BadRequestException("保存图片前必须先完成图片生成");
        return { kind: "saved_asset", artifact: context.artifact };
      case "note":
        return { kind: "note", text: value || node.data?.description || "" };
      default:
        throw new BadRequestException(`暂不支持执行节点类型 ${node.type}`);
    }
  }

  private executionNote(node: Record<string, any>, output: Record<string, any>) {
    return `${node.data?.label ?? node.type}：${output.kind === "generation" ? `生成任务 ${output.jobId}` : output.kind}`.slice(0, 2000);
  }

  private mapWork(row: WorkRow) {
    return { id: row.id, title: row.title, summary: row.summary ?? "", discipline: row.discipline ?? "未分类", status: row.status, collection: row.story_json?.collection ?? "community", authorId: row.author_id, author: row.author, creators: row.story_json?.creators ?? [], tools: row.story_json?.tools ?? [], methods: row.story_json?.methods ?? [], tags: row.tags ?? [], origin: row.story_json?.origin ?? "unspecified", likeCount: Number(row.like_count ?? 0), favoriteCount: Number(row.favorite_count ?? 0), liked: Boolean(row.liked), favorited: Boolean(row.favorited), previewUrl: row.preview_url, publishedAt: row.published_at, createdAt: row.created_at };
  }

  // 对外只暴露目录展示所需字段；不返回维护者身份，避免把后台账号信息带到学生端。
  private mapToolDirectoryLink(row: Record<string, any>) {
    return {
      catalog: row.catalog_json ?? null,
      id: row.id,
      category: row.category,
      name: row.name,
      detail: row.detail,
      href: row.href,
      coverImageUrl: row.cover_image_url ?? "",
      iconKey: row.icon_key ?? "link",
      launchMode: row.launch_mode ?? "new_tab",
      featured: Boolean(row.is_featured),
      status: row.status,
      sortOrder: Number(row.sort_order),
    };
  }

  private canReview(actor: Actor) { return actor.roles.some((role) => ["admin", "operator", "teacher"].includes(role)); }
  private requireEditableWork(actor: Actor, work: { author_id: string; status: string }) {
    const admin = actor.roles.includes("admin");
    const owned = work.author_id === actor.id;
    if (!admin && !owned) throw new ForbiddenException("只能编辑自己提交的案例");
    if (["draft", "rejected"].includes(work.status)) return;
    if (["approved", "pending"].includes(work.status) && (admin || actor.roles.includes("teacher"))) return;
    throw new ConflictException("当前案例状态不允许修改");
  }
  private async requireApprovedWork(workId: string) { const result = await this.database.query("SELECT id FROM works WHERE id=$1 AND status='approved'", [workId]); if (!result.rowCount) throw new NotFoundException("已发布作品不存在"); }
  private slugify(value: string) { const ascii = value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-|-$/g, ""); return `${ascii || "tag"}-${randomUUID().slice(0, 8)}`; }
}
