/**
 * 【后端 HTTP 入口】读取配置 → 创建 NestJS/Fastify 应用 → 注册前缀、上传与全局处理 → 监听端口。NestJS 组织业务模块，Fastify 接收 HTTP 请求。模块总目录见 app.module.ts。
 */
import "reflect-metadata";
import "dotenv/config";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, NestFastifyApplication } from "@nestjs/platform-fastify";
import multipart from "@fastify/multipart";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { caseUploadPolicy, courseUploadPolicy } from "./common/upload-policy";
import { AppModule } from "./app.module";
import { getEnvironment } from "./common/environment";
import { ApiExceptionFilter } from "./common/api-exception.filter";
import { apiRateLimitHook } from "./common/rate-limit";
import { workspaceGrantPath } from "./modules/agent/workspace-preview-grants";

async function bootstrap() {
  // 先验证配置，再创建服务器；配置不完整时尽早失败，避免带着错误参数运行。
  const environment = getEnvironment();
  // multipart 的全局上限必须覆盖所有允许的视频上传路由；具体路由仍以
  // request.file({ limits }) + storePrivateUpload 的类型策略约束非视频为 10 MiB。
  // 否则 Fastify 会在课程路由来得及按视频放宽前先返回 413。
  const maxUploadBytes = Math.max(caseUploadPolicy().videoBytes, courseUploadPolicy().videoBytes);
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: environment.nodeEnv === "test" ? false : {
        serializers: {
          req(request: {url?: string; method?: string; hostname?: string; ip?: string}) {
            const url = request.url?.startsWith(workspaceGrantPath) ? workspaceGrantPath + "[redacted]" : request.url;
            return { method: request.method, url, host: request.hostname, remoteAddress: request.ip };
          },
        },
      },
      bodyLimit: 1_048_576,
      // The cloud API has no public port. Its Nginx gateway supplies the client address.
      trustProxy: process.env.ARTEDU_TRUST_NGINX === "true" ? (_address, hop) => hop === 0 : false,
      genReqId: () => randomUUID(),
    }),
  );

  // Controller 中写 courses，实际访问路径就是 /api/courses。
  app.setGlobalPrefix("api");
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
  // CORS 控制哪些网页来源可在浏览器中调用 API；credentials 支持会话 Cookie。
  app.enableCors({
    origin: environment.corsOrigins,
    credentials: true,
  });

  if (environment.fileUploadsEnabled) {
    await mkdir(environment.uploadRoot, { recursive: true, mode: 0o700 });
    await app.register(multipart, {
      limits: { files: 1, fields: 1, parts: 2, fileSize: maxUploadBytes },
      throwFileSizeLimit: true,
    });
  }

  // Hook 是请求生命周期中的回调：onRequest 在请求开始，onSend 在返回响应前。
  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook("onRequest", async (request, reply) => { reply.header("X-Request-ID", request.id); });
  fastify.addHook("onRequest", async (request, reply) => {
    const isWrite = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    const hasSession = request.headers.cookie?.includes("artedu_session=");
    if (!isWrite || !hasSession) return;
    const origin = request.headers.origin;
    if (!origin || !environment.corsOrigins.includes(origin)) {
      return reply.code(403).send({ statusCode: 403, message: "跨站写请求被拒绝", requestId: request.id });
    }
  });
  fastify.addHook("onRequest", apiRateLimitHook);
  fastify.addHook("onSend", async (_request, reply, payload) => {
    reply.header("Cache-Control", "no-store");
    // 默认策略只覆盖"没有自己声明 CSP"的接口。工作区预览页需要放行同源 CSS/JS，
    // 如果在 onSend 里无条件重设，就会把路由设置的策略覆盖掉——那样沙箱页面
    // 会连自己的样式表和脚本都加载不了，表现为"生成的网页完全没有样式"。
    if (!reply.getHeader("Content-Security-Policy")) {
      reply.header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    }
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!reply.getHeader("Referrer-Policy")) reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    if (environment.nodeEnv === "production") {
      reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    return payload;
  });

  // 到这里才真正开始监听端口，接收浏览器或 Worker 发来的请求。
  await app.listen({ port: environment.port, host: environment.host });
  Logger.log(`ArtEdu API listening on http://${environment.host}:${environment.port}/api`, "Bootstrap");
}

void bootstrap();
