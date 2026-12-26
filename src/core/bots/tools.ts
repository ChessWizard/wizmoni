import type { AccessScope, Audience, ProjectAccess } from './model';
import { ACCESS_SCOPES } from './model';
import { READ_SOURCE_TOOL, SEARCH_SOURCES_TOOL } from './sources';

export const SCOPE_TOOLS: Record<AccessScope, readonly string[]> = {
  status: ['get_status_page'],
  help: [],
  resources: ['get_resource'],
  findings: ['list_findings', 'list_rules'],
  incidents: ['list_incidents', 'get_incident'],
  metrics: ['list_metrics', 'metric_history'],
  logs: ['search_logs'],
  automation: ['list_releases'],
  delivery: ['list_pipelines', 'list_pull_requests', 'list_deploy_checks'],
  tests: ['list_test_runs'],
  jobs: ['list_job_runs'],
  costs: ['get_costs'],
  dashboards: ['list_dashboards', 'read_dashboard'],
  security: ['get_security'],
};

export const PUBLIC_STATUS_TOOL = 'get_public_status';
export const HELP_SEARCH_TOOL = 'search_help_center';
export const HELP_READ_TOOL = 'read_help_page';
export const PROPOSE_TOOL = 'propose_change';
export const HAND_OFF_TOOL = 'hand_off';
export const PROJECT_PARAM = 'project';

export const RESOURCE_INPUT_TOOLS: ReadonlySet<string> = new Set(['get_resource', 'search_logs', 'list_metrics', 'metric_history', 'list_findings', 'get_security']);

export function toolNames(access: ProjectAccess, audience: Audience): Set<string> {
  const names = new Set<string>();
  for (const scope of access.scopes) {
    if (scope === 'status') names.add(PUBLIC_STATUS_TOOL);
    if (scope === 'help') {
      names.add(HELP_SEARCH_TOOL);
      names.add(HELP_READ_TOOL);
    }
    if (audience === 'internal') for (const name of SCOPE_TOOLS[scope]) names.add(name);
  }
  if (access.propose && audience === 'internal') names.add(PROPOSE_TOOL);
  return names;
}

export function scopeOfTool(name: string): AccessScope | null {
  if (name === PUBLIC_STATUS_TOOL) return 'status';
  if (name === HELP_SEARCH_TOOL || name === HELP_READ_TOOL) return 'help';
  return ACCESS_SCOPES.find((scope) => SCOPE_TOOLS[scope].includes(name)) ?? null;
}

interface SchemaLike {
  type: 'object';
  properties?: unknown;
  required?: readonly string[] | null;
}

interface DefinitionLike {
  name: string;
  description?: string;
  input_schema: SchemaLike;
}

export function withProject<T extends DefinitionLike>(definition: T, slugs: readonly string[]): T {
  const properties = definition.input_schema.properties && typeof definition.input_schema.properties === 'object' ? (definition.input_schema.properties as Record<string, unknown>) : {};
  return {
    ...definition,
    description: `${definition.description ?? ''} Every call names the project to read in \`${PROJECT_PARAM}\` (its slug).`.trim(),
    input_schema: {
      ...definition.input_schema,
      properties: { [PROJECT_PARAM]: { type: 'string', enum: [...slugs], description: 'The slug of the project to read.' }, ...properties },
      required: [PROJECT_PARAM, ...(definition.input_schema.required ?? []).filter((item) => item !== PROJECT_PARAM)],
    },
  };
}

export const PUBLIC_STATUS_DEFINITION = {
  name: PUBLIC_STATUS_TOOL,
  description:
    "Read a project's public status page exactly as visitors see it: the overall state, each component's state and uptime, the incidents shown now and recently with their public updates, and scheduled maintenance. Use it for every question about whether a service works, an outage, slowness or maintenance.",
  eager_input_streaming: true,
  input_schema: { type: 'object' as const, properties: {} },
};

export const HELP_SEARCH_DEFINITION = {
  name: HELP_SEARCH_TOOL,
  description:
    "Search a project's published help center: its guides, frequently asked questions, troubleshooting pages and error codes. Returns the best matching pages with their address and a short excerpt, and the languages the help center is offered in. Use it before answering any how-to, setup, billing, error-code or problem question, and search again with other words or an error code when nothing fits.",
  eager_input_streaming: true,
  input_schema: {
    type: 'object' as const,
    properties: {
      query: { type: 'string', description: 'Words to look for, in the language you search in, such as the problem in a few words or an error code.' },
      language: { type: 'string', description: "Optional two-letter code of the language to search in, such as en or de: the language of the conversation. Leave it out, or use another offered language, when the help center does not offer it; it is then searched in its default language." },
    },
    required: ['query'],
  },
};

export const HELP_READ_DEFINITION = {
  name: HELP_READ_TOOL,
  description: 'Read one published help center page in full, by the page name a search returned. Answer from what the page says and share its address when it helps the person.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object' as const,
    properties: {
      page: { type: 'string', description: 'The page name (slug) from search_help_center.' },
      language: { type: 'string', description: 'Optional two-letter code of the language to read the page in, as for search_help_center. A page not yet written in that language comes back in the default language; answer in the language of the conversation all the same.' },
    },
    required: ['page'],
  },
};

export const SEARCH_SOURCES_DEFINITION = {
  name: SEARCH_SOURCES_TOOL,
  description:
    "Search the team's external sources: documentation sites and pages the team connected to you, indexed ahead of time. Returns the best matching passages with the source name, page title, address and text. Use it for questions the help center and your knowledge entries do not answer, and search again with other words when nothing fits. Answer only from what the passages say.",
  eager_input_streaming: true,
  input_schema: {
    type: 'object' as const,
    properties: {
      query: { type: 'string', description: 'Words to look for, such as the question in a few words, a product term or an error code.' },
      language: { type: 'string', description: 'Optional two-letter code of the language of the conversation, such as en or de; passages in that language rank higher.' },
    },
    required: ['query'],
  },
};

export const READ_SOURCE_DEFINITION = {
  name: READ_SOURCE_TOOL,
  description:
    'Read one page of an external source live, in full, by its address: a page search_sources returned, or another page on the same site. Only addresses that belong to a source you may read live work. Use it when a passage is not enough or the page may have changed.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object' as const,
    properties: { url: { type: 'string', description: 'The full http or https address of the page.' } },
    required: ['url'],
  },
};

export const HAND_OFF_DEFINITION = {
  name: HAND_OFF_TOOL,
  description:
    'Hand this conversation to a person on the team: they are told and you stop answering here until they hand it back. Call it when you cannot answer from what you can read, when the person asks for a human, or when the request needs a decision only a person can make.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object' as const,
    properties: { reason: { type: 'string', description: 'Why a person is needed, in one line.' } },
    required: ['reason'],
  },
};

export function resourceKey(value: string): string {
  return value.trim().toLowerCase();
}

export function namedResource(input: Record<string, unknown>): string | null {
  const value = input.resource;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function keepFindings<T extends { findings?: unknown }>(result: T, visible: (name: string | null) => boolean): T {
  if (!Array.isArray(result.findings)) return result;
  return { ...result, findings: result.findings.filter((item: { resource?: unknown }) => visible(typeof item?.resource === 'string' ? item.resource : null)) };
}

export function keepIncident<T extends { resources?: unknown; findings?: unknown }>(result: T, visible: (name: string | null) => boolean): T | null {
  const resources = Array.isArray(result.resources) ? (result.resources as { name?: unknown }[]) : [];
  const names = resources.map((item) => (typeof item?.name === 'string' ? item.name : null));
  if (names.length && !names.some((name) => name !== null && visible(name))) return null;
  return {
    ...result,
    resources: resources.filter((item) => typeof item?.name !== 'string' || visible(item.name)),
    ...(Array.isArray(result.findings) ? { findings: (result.findings as { resource?: unknown }[]).filter((item) => visible(typeof item?.resource === 'string' ? item.resource : null)) } : {}),
  };
}
