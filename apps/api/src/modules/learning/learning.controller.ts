import { ConflictException, Body, Controller, Delete, Get, Param, Patch, Post, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { parseInput } from "../../common/validation";
import { AuthService } from "../auth/auth.service";
import {
  bookmarkChange, conversationCopy, copyId,
  atomicPlanSchema,
  createLearningNoteSchema,
  createLearningTaskSchema,
  updateLearningNoteSchema,
  updateLearningTaskSchema,
} from "./learning.contracts";
import type {
  CreateLearningNoteInput,
  CreateLearningTaskInput,
  UpdateLearningNoteInput,
  UpdateLearningTaskInput,
} from "./learning.contracts";
import { LearningService } from "./learning.service";

@Controller("me/learning-space")
export class LearningController {
  constructor(private readonly learning: LearningService, private readonly auth: AuthService) {}

  @Get()
  async dashboard(@Req() request: FastifyRequest) {
    return this.learning.getDashboard(await this.auth.getActor(request));
  }

  // A cookie can change when another tab signs into a different account.
  private async currentAccount(req:FastifyRequest) {
    const actor=await this.auth.getActor(req);
    if(req.headers['x-learning-account']!==encodeURIComponent(actor.id)){
      throw new ConflictException('登录账号已切换，请刷新页面后重试');
    }
    return actor;
  }

  @Get("bookmarks")
  async bookmarks(@Req() req:FastifyRequest) {
    return this.learning.bookmarks(await this.currentAccount(req));
  }

  @Post("bookmarks")
  async changeBookmarks(@Req() req:FastifyRequest,@Body() body:unknown) {
    return this.learning.changeBookmarks(await this.currentAccount(req),parseInput(bookmarkChange,body));
  }

  @Get("conversation-copies")
  async copies(@Req() req:FastifyRequest) {
    return this.learning.copies(await this.currentAccount(req));
  }

  @Post("conversation-copies")
  async saveCopy(@Req() req:FastifyRequest,@Body() body:unknown) {
    return this.learning.saveCopy(await this.currentAccount(req),parseInput(conversationCopy,body));
  }

  @Get("conversation-copies/:id")
  async openCopy(@Req() req:FastifyRequest,@Param("id") id:string) {
    return this.learning.openCopy(await this.currentAccount(req),parseInput(copyId,id));
  }

  @Delete("conversation-copies/:id")
  async removeCopy(@Req() req:FastifyRequest,@Param("id") id:string) {
    return this.learning.removeCopy(await this.currentAccount(req),parseInput(copyId,id));
  }

  @Post("atomic-plan")
  async saveAtomicPlan(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.learning.saveAtomicPlan(await this.auth.getActor(request), parseInput(atomicPlanSchema, body));
  }

  @Post("tasks")
  async createTask(@Req() request: FastifyRequest, @Body() body: CreateLearningTaskInput) {
    const input = parseInput(createLearningTaskSchema, body);
    return this.learning.createTask(await this.auth.getActor(request), { ...input, taskType: input.taskType ?? "custom" });
  }

  @Patch("tasks/:taskId")
  async updateTask(@Req() request: FastifyRequest, @Param("taskId") taskId: string, @Body() body: UpdateLearningTaskInput) {
    return this.learning.updateTask(await this.auth.getActor(request), taskId, parseInput(updateLearningTaskSchema, body));
  }

  @Delete("tasks/:taskId")
  async deleteTask(@Req() request: FastifyRequest, @Param("taskId") taskId: string) {
    return this.learning.deleteTask(await this.auth.getActor(request), taskId);
  }

  @Post("notes")
  async createNote(@Req() request: FastifyRequest, @Body() body: CreateLearningNoteInput) {
    return this.learning.createNote(await this.auth.getActor(request), parseInput(createLearningNoteSchema, body));
  }

  @Patch("notes/:noteId")
  async updateNote(@Req() request: FastifyRequest, @Param("noteId") noteId: string, @Body() body: UpdateLearningNoteInput) {
    return this.learning.updateNote(await this.auth.getActor(request), noteId, parseInput(updateLearningNoteSchema, body));
  }

  @Delete("notes/:noteId")
  async deleteNote(@Req() request: FastifyRequest, @Param("noteId") noteId: string) {
    return this.learning.deleteNote(await this.auth.getActor(request), noteId);
  }
}
