import type { Connection, MadeFile, SessionServer, Step } from './model';
import { lines, quoted } from './print';

export const SESSION_URL = '/api/wizmoni-session';
export const SECRET_PLACEHOLDER = 'wzsk_YOUR_SECRET_KEY';

export interface SessionRequest {
  server: SessionServer;
  typed: boolean;
  connection: Connection;
  /** Shown once by the console, right after it was made. */
  secretKey?: string | null;
}

const PERSON = 'Promise<{ id: string; name: string; email: string } | null>';

const OWN_WORDS: Partial<Record<SessionServer, string>> = { wordpress: '/wp-admin/admin-ajax.php?action=wizmoni_session' };

/** The address the page asks who is signed in. */
export const sessionUrlOf = (server: SessionServer | null): string => (server && OWN_WORDS[server]) || SESSION_URL;

const ENV_FILE: Partial<Record<SessionServer, string>> = { next: '.env.local' };

export function envFile(connection: Connection, { secretKey, path = '.env', withPage = true }: { secretKey?: string | null; path?: string; withPage?: boolean } = {}): MadeFile {
  return { path, about: 'env', code: lines(`WIZMONI_API_URL=${connection.apiUrl}`, `WIZMONI_SECRET_KEY=${secretKey || SECRET_PLACEHOLDER}`, withPage && `WIZMONI_PUBLISHABLE_KEY=${connection.publishableKey}`, '') };
}

const js = (typed: boolean) => (typed ? 'ts' : 'js');

function endpoint({ server, typed, connection }: SessionRequest): MadeFile {
  const { bot, publishableKey } = connection;
  const id = quoted(bot);
  const about = 'session' as const;
  const python = (text: string) => JSON.stringify(text);
  switch (server) {
    case 'next':
      return {
        path: `app/api/wizmoni-session/route.${js(typed)}`,
        about,
        code: lines(
          "import { Wizmoni } from '@wizmoni/sdk';",
          '',
          'const wizmoni = new Wizmoni();',
          '',
          typed ? `async function currentUser(request: Request): ${PERSON} {` : 'async function currentUser(request) {',
          '  return null;',
          '}',
          '',
          `export const POST = wizmoni.bot(${id}).sessions.handler(async (request) => {`,
          '  const user = await currentUser(request);',
          '  return user && { user };',
          '});',
          '',
        ),
      };
    case 'nuxt':
      return {
        path: `server/api/wizmoni-session.post.${js(typed)}`,
        about,
        code: lines(
          "import { Wizmoni } from '@wizmoni/sdk';",
          typed && "import type { H3Event } from 'h3';",
          '',
          `const bot = new Wizmoni().bot(${id});`,
          '',
          typed ? `async function currentUser(event: H3Event): ${PERSON} {` : 'async function currentUser(event) {',
          '  return null;',
          '}',
          '',
          'export default defineEventHandler(async (event) => {',
          '  const user = await currentUser(event);',
          '  if (!user) throw createError({ statusCode: 401 });',
          '  return bot.sessions.create({ user });',
          '});',
          '',
        ),
      };
    case 'sveltekit':
      return {
        path: `src/routes/api/wizmoni-session/+server.${js(typed)}`,
        about,
        code: lines(
          "import { env } from '$env/dynamic/private';",
          "import { Wizmoni } from '@wizmoni/sdk';",
          typed && "import type { RequestEvent, RequestHandler } from './$types';",
          '',
          'const wizmoni = new Wizmoni({ apiUrl: env.WIZMONI_API_URL, secretKey: env.WIZMONI_SECRET_KEY, publishableKey: env.WIZMONI_PUBLISHABLE_KEY });',
          '',
          typed ? `async function currentUser(event: RequestEvent): ${PERSON} {` : 'async function currentUser(event) {',
          '  return null;',
          '}',
          '',
          `export const POST${typed ? ': RequestHandler' : ''} = (event) =>`,
          '  wizmoni',
          `    .bot(${id})`,
          '    .sessions.handler(async () => {',
          '      const user = await currentUser(event);',
          '      return user && { user };',
          '    })(event.request);',
          '',
        ),
      };
    case 'astro':
      return {
        path: `src/pages/api/wizmoni-session.${js(typed)}`,
        about,
        code: lines(
          "import { Wizmoni } from '@wizmoni/sdk';",
          typed && "import type { APIContext, APIRoute } from 'astro';",
          "import { getSecret } from 'astro:env/server';",
          '',
          'export const prerender = false;',
          '',
          "const wizmoni = new Wizmoni({ apiUrl: getSecret('WIZMONI_API_URL'), secretKey: getSecret('WIZMONI_SECRET_KEY'), publishableKey: getSecret('WIZMONI_PUBLISHABLE_KEY') });",
          '',
          typed ? `async function currentUser(context: APIContext): ${PERSON} {` : 'async function currentUser(context) {',
          '  return null;',
          '}',
          '',
          `export const POST${typed ? ': APIRoute' : ''} = (context) =>`,
          '  wizmoni',
          `    .bot(${id})`,
          '    .sessions.handler(async () => {',
          '      const user = await currentUser(context);',
          '      return user && { user };',
          '    })(context.request);',
          '',
        ),
      };
    case 'express':
      return {
        path: `src/wizmoni-session.${js(typed)}`,
        about,
        code: lines(
          "import { Wizmoni } from '@wizmoni/sdk';",
          typed && "import type { Request } from 'express';",
          "import { Router } from 'express';",
          '',
          `const bot = new Wizmoni().bot(${id});`,
          '',
          typed ? `async function currentUser(request: Request): ${PERSON} {` : 'async function currentUser(request) {',
          '  return null;',
          '}',
          '',
          'export const wizmoniSession = Router();',
          '',
          `wizmoniSession.post('${SESSION_URL}', async (request, response, next) => {`,
          '  try {',
          '    const user = await currentUser(request);',
          '    if (user) response.json(await bot.sessions.create({ user }));',
          '    else response.sendStatus(401);',
          '  } catch (error) {',
          '    next(error);',
          '  }',
          '});',
          '',
        ),
      };
    case 'hono':
      return {
        path: `src/wizmoni-session.${js(typed)}`,
        about,
        code: lines(
          "import { Wizmoni } from '@wizmoni/sdk';",
          "import { Hono } from 'hono';",
          '',
          'const wizmoni = new Wizmoni();',
          '',
          typed ? `async function currentUser(request: Request): ${PERSON} {` : 'async function currentUser(request) {',
          '  return null;',
          '}',
          '',
          `const session = wizmoni.bot(${id}).sessions.handler(async (request) => {`,
          '  const user = await currentUser(request);',
          '  return user && { user };',
          '});',
          '',
          `export const wizmoniSession = new Hono().post('${SESSION_URL}', (context) => session(context.req.raw));`,
          '',
        ),
      };
    case 'fastapi':
      return {
        path: 'wizmoni_session.py',
        about,
        code: lines(
          'import os',
          '',
          'import httpx',
          'from fastapi import APIRouter, HTTPException, Request',
          '',
          'API_URL = os.environ["WIZMONI_API_URL"]',
          'SECRET_KEY = os.environ["WIZMONI_SECRET_KEY"]',
          '',
          'router = APIRouter()',
          '',
          '',
          'async def current_user(request: Request) -> dict | None:',
          '    return None',
          '',
          '',
          `@router.post("${SESSION_URL}")`,
          'async def wizmoni_session(request: Request):',
          '    user = await current_user(request)',
          '    if user is None:',
          '        raise HTTPException(status_code=401)',
          '    async with httpx.AsyncClient(timeout=15) as client:',
          '        response = await client.post(',
          `            f"{API_URL}/v1/bots/${bot}/sessions",`,
          '            headers={"Authorization": f"Bearer {SECRET_KEY}"},',
          `            json={"publishableKey": ${python(publishableKey)}, "user": {"id": user["id"], "name": user["name"], "email": user["email"]}},`,
          '        )',
          '    if response.is_error:',
          '        raise HTTPException(status_code=502)',
          '    return response.json()',
          '',
        ),
      };
    case 'laravel':
      return {
        path: 'app/Http/Controllers/WizmoniSessionController.php',
        about,
        code: lines(
          '<?php',
          '',
          'namespace App\\Http\\Controllers;',
          '',
          'use Illuminate\\Http\\JsonResponse;',
          'use Illuminate\\Http\\Request;',
          'use Illuminate\\Support\\Facades\\Http;',
          '',
          'class WizmoniSessionController extends Controller',
          '{',
          '    public function __invoke(Request $request): JsonResponse',
          '    {',
          '        $user = $request->user();',
          '',
          '        if (! $user) {',
          '            return response()->json(null, 401);',
          '        }',
          '',
          "        $response = Http::withToken(config('services.wizmoni.secret'))",
          '            ->timeout(15)',
          `            ->post(config('services.wizmoni.url').${quoted(`/v1/bots/${bot}/sessions`)}, [`,
          `                'publishableKey' => ${quoted(publishableKey)},`,
          "                'user' => ['id' => (string) $user->getAuthIdentifier(), 'name' => $user->name, 'email' => $user->email],",
          '            ]);',
          '',
          '        return response()->json($response->json(), $response->successful() ? 200 : 502);',
          '    }',
          '}',
          '',
        ),
      };
    case 'go':
      return {
        path: 'chat/session.go',
        about,
        code: lines(
          'package chat',
          '',
          'import (',
          '\t"bytes"',
          '\t"encoding/json"',
          '\t"io"',
          '\t"net/http"',
          '\t"os"',
          '\t"time"',
          ')',
          '',
          'type Person struct {',
          '\tID    string `json:"id"`',
          '\tName  string `json:"name"`',
          '\tEmail string `json:"email"`',
          '}',
          '',
          'var client = &http.Client{Timeout: 15 * time.Second}',
          '',
          'func currentUser(r *http.Request) *Person {',
          '\treturn nil',
          '}',
          '',
          'func Session(w http.ResponseWriter, r *http.Request) {',
          '\tuser := currentUser(r)',
          '\tif user == nil {',
          '\t\tw.WriteHeader(http.StatusUnauthorized)',
          '\t\treturn',
          '\t}',
          `\tbody, err := json.Marshal(map[string]any{"publishableKey": ${JSON.stringify(publishableKey)}, "user": user})`,
          '\tif err != nil {',
          '\t\tw.WriteHeader(http.StatusInternalServerError)',
          '\t\treturn',
          '\t}',
          `\trequest, err := http.NewRequestWithContext(r.Context(), http.MethodPost, os.Getenv("WIZMONI_API_URL")+${JSON.stringify(`/v1/bots/${bot}/sessions`)}, bytes.NewReader(body))`,
          '\tif err != nil {',
          '\t\tw.WriteHeader(http.StatusInternalServerError)',
          '\t\treturn',
          '\t}',
          '\trequest.Header.Set("Authorization", "Bearer "+os.Getenv("WIZMONI_SECRET_KEY"))',
          '\trequest.Header.Set("Content-Type", "application/json")',
          '\tresponse, err := client.Do(request)',
          '\tif err != nil {',
          '\t\tw.WriteHeader(http.StatusBadGateway)',
          '\t\treturn',
          '\t}',
          '\tdefer response.Body.Close()',
          '\tif response.StatusCode >= http.StatusMultipleChoices {',
          '\t\tw.WriteHeader(http.StatusBadGateway)',
          '\t\treturn',
          '\t}',
          '\tw.Header().Set("Content-Type", "application/json")',
          '\tw.Header().Set("Cache-Control", "no-store")',
          '\t_, _ = io.Copy(w, response.Body)',
          '}',
          '',
        ),
      };
    case 'aspnet':
      return {
        path: 'WizmoniSession.cs',
        about,
        code: lines(
          'using System.Net.Http.Headers;',
          'using System.Net.Http.Json;',
          'using System.Security.Claims;',
          '',
          'public static class WizmoniSession',
          '{',
          '    public static void MapWizmoniSession(this WebApplication app)',
          '    {',
          `        app.MapPost("${SESSION_URL}", async (HttpContext context, IHttpClientFactory clients, IConfiguration configuration, CancellationToken stop) =>`,
          '        {',
          '            var user = context.User;',
          '            if (user.Identity?.IsAuthenticated != true) return Results.StatusCode(401);',
          '',
          `            using var request = new HttpRequestMessage(HttpMethod.Post, configuration["WIZMONI_API_URL"] + ${JSON.stringify(`/v1/bots/${bot}/sessions`)});`,
          '            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", configuration["WIZMONI_SECRET_KEY"]);',
          '            request.Content = JsonContent.Create(new',
          '            {',
          `                publishableKey = ${JSON.stringify(publishableKey)},`,
          '                user = new { id = user.FindFirstValue(ClaimTypes.NameIdentifier), name = user.Identity.Name ?? "", email = user.FindFirstValue(ClaimTypes.Email) ?? "" },',
          '            });',
          '',
          '            using var response = await clients.CreateClient().SendAsync(request, stop);',
          '            if (!response.IsSuccessStatusCode) return Results.StatusCode(502);',
          '            return Results.Content(await response.Content.ReadAsStringAsync(stop), "application/json");',
          '        });',
          '    }',
          '}',
          '',
        ),
      };
    case 'spring':
      return {
        path: 'src/main/java/com/example/chat/WizmoniSessionController.java',
        about,
        code: lines(
          'package com.example.chat;',
          '',
          'import java.security.Principal;',
          'import java.util.Map;',
          'import org.springframework.beans.factory.annotation.Value;',
          'import org.springframework.http.MediaType;',
          'import org.springframework.http.ResponseEntity;',
          'import org.springframework.web.bind.annotation.PostMapping;',
          'import org.springframework.web.bind.annotation.RestController;',
          'import org.springframework.web.client.RestClient;',
          'import org.springframework.web.client.RestClientException;',
          '',
          '@RestController',
          'public class WizmoniSessionController {',
          '',
          '    private final RestClient api;',
          '',
          '    public WizmoniSessionController(@Value("${WIZMONI_API_URL}") String apiUrl, @Value("${WIZMONI_SECRET_KEY}") String secretKey) {',
          '        this.api = RestClient.builder().baseUrl(apiUrl).defaultHeader("Authorization", "Bearer " + secretKey).build();',
          '    }',
          '',
          `    @PostMapping("${SESSION_URL}")`,
          '    public ResponseEntity<String> open(Principal user) {',
          '        if (user == null) {',
          '            return ResponseEntity.status(401).build();',
          '        }',
          '        try {',
          '            String session = api.post()',
          `                .uri("/v1/bots/{bot}/sessions", ${JSON.stringify(bot)})`,
          '                .contentType(MediaType.APPLICATION_JSON)',
          `                .body(Map.of("publishableKey", ${JSON.stringify(publishableKey)}, "user", Map.of("id", user.getName(), "name", user.getName())))`,
          '                .retrieve()',
          '                .body(String.class);',
          '            return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(session);',
          '        } catch (RestClientException error) {',
          '            return ResponseEntity.status(502).build();',
          '        }',
          '    }',
          '}',
          '',
        ),
      };
    case 'rails':
      return {
        path: 'app/controllers/wizmoni_sessions_controller.rb',
        about,
        code: lines(
          'require "net/http"',
          '',
          'class WizmoniSessionsController < ApplicationController',
          '  skip_forgery_protection',
          '',
          '  def create',
          '    return head :unauthorized unless current_user',
          '',
          `    address = URI("#{ENV.fetch("WIZMONI_API_URL")}/v1/bots/${bot}/sessions")`,
          '    headers = { "Authorization" => "Bearer #{ENV.fetch("WIZMONI_SECRET_KEY")}", "Content-Type" => "application/json" }',
          `    body = { publishableKey: ${JSON.stringify(publishableKey)}, user: { id: current_user.id.to_s, name: current_user.name, email: current_user.email } }`,
          '    response = Net::HTTP.post(address, body.to_json, headers)',
          '    return head :bad_gateway unless response.is_a?(Net::HTTPSuccess)',
          '',
          '    render json: response.body',
          '  end',
          'end',
          '',
        ),
      };
    case 'wordpress':
      return { path: '', about, code: '' };
  }
}

/** What else each server needs to know the new address. */
function wiring(server: SessionServer, typed: boolean): Step['code'] | null {
  switch (server) {
    case 'express':
      return { lang: js(typed), name: `src/server.${js(typed)}`, code: lines("import express from 'express';", `import { wizmoniSession } from './wizmoni-session${typed ? '' : '.js'}';`, '', 'const app = express();', '', 'app.use(wizmoniSession);', 'app.listen(3000);', '') };
    case 'hono':
      return { lang: js(typed), name: `src/index.${js(typed)}`, code: lines("import { Hono } from 'hono';", `import { wizmoniSession } from './wizmoni-session${typed ? '' : '.js'}';`, '', "const app = new Hono().route('/', wizmoniSession);", '', 'export default app;', '') };
    case 'fastapi':
      return { lang: 'python', name: 'main.py', code: lines('from fastapi import FastAPI', '', 'from wizmoni_session import router', '', 'app = FastAPI()', 'app.include_router(router)', '') };
    case 'laravel':
      return {
        lang: 'php',
        name: 'routes/web.php · config/services.php · bootstrap/app.php',
        code: lines(
          "Route::post('/api/wizmoni-session', \\App\\Http\\Controllers\\WizmoniSessionController::class);",
          '',
          "'wizmoni' => ['url' => env('WIZMONI_API_URL'), 'secret' => env('WIZMONI_SECRET_KEY')],",
          '',
          '->withMiddleware(function (Middleware $middleware): void {',
          "    $middleware->validateCsrfTokens(except: ['api/wizmoni-session']);",
          '})',
          '',
        ),
      };
    case 'go':
      return { lang: 'go', name: 'main.go', code: lines(`http.HandleFunc("POST ${SESSION_URL}", chat.Session)`, '') };
    case 'aspnet':
      return { lang: 'csharp', name: 'Program.cs', code: lines('builder.Services.AddHttpClient();', '', 'app.MapWizmoniSession();', '') };
    case 'spring':
      return { lang: 'java', name: 'SecurityConfig.java', code: lines(`http.csrf(csrf -> csrf.ignoringRequestMatchers("${SESSION_URL}"));`, '') };
    case 'rails':
      return { lang: 'ruby', name: 'config/routes.rb', code: lines(`post "${SESSION_URL}", to: "wizmoni_sessions#create"`, '') };
    default:
      return null;
  }
}

/** Servers that know who is signed in from what the framework gives; the others get a function to fill in. */
export const KNOWS_PEOPLE: readonly SessionServer[] = ['laravel', 'aspnet', 'spring', 'rails', 'wordpress'];

export function sessionIntegration(request: SessionRequest): { files: MadeFile[]; steps: Step[] } {
  const { server, typed, connection, secretKey } = request;
  if (server === 'wordpress') return { files: [], steps: [{ id: 'env', code: { lang: 'php', name: 'wp-config.php', code: `define( 'WIZMONI_SECRET_KEY', '${secretKey || SECRET_PLACEHOLDER}' );\n` } }] };
  const file = endpoint(request);
  const isNode = ['next', 'nuxt', 'sveltekit', 'astro', 'express', 'hono'].includes(server);
  const env = envFile(connection, { secretKey, path: ENV_FILE[server] ?? '.env', withPage: isNode });
  const code = wiring(server, typed);
  return {
    files: [file, env],
    steps: [
      { id: 'session', files: [file.path], ...(code ? { code } : {}) },
      ...(KNOWS_PEOPLE.includes(server) ? [] : [{ id: 'who', files: [file.path] } satisfies Step]),
      { id: 'env', files: [env.path] },
    ],
  };
}
