export const AGENT_KINDS = ['browser', 'search', 'ai', 'social', 'seo', 'monitor', 'library', 'scanner', 'empty', 'other'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

const NAMED: readonly [AgentKind, RegExp, string?][] = [
  ['scanner', /sqlmap/i, 'sqlmap'],
  ['scanner', /nikto/i, 'Nikto'],
  ['scanner', /\bnmap\b|nmap scripting engine/i, 'Nmap'],
  ['scanner', /masscan/i, 'masscan'],
  ['scanner', /zgrab/i, 'ZGrab'],
  ['scanner', /nuclei/i, 'Nuclei'],
  ['scanner', /wpscan/i, 'WPScan'],
  ['scanner', /dirbuster|dirb\b/i, 'DirBuster'],
  ['scanner', /gobuster/i, 'Gobuster'],
  ['scanner', /\bffuf\b|fuzz faster/i, 'ffuf'],
  ['scanner', /feroxbuster/i, 'feroxbuster'],
  ['scanner', /wfuzz/i, 'Wfuzz'],
  ['scanner', /acunetix/i, 'Acunetix'],
  ['scanner', /nessus|tenable/i, 'Nessus'],
  ['scanner', /openvas|greenbone/i, 'OpenVAS'],
  ['scanner', /qualys/i, 'Qualys'],
  ['scanner', /burp ?(suite|collaborator)/i, 'Burp Suite'],
  ['scanner', /owasp ?zap|zaproxy|\bzap\//i, 'OWASP ZAP'],
  ['scanner', /arachni/i, 'Arachni'],
  ['scanner', /w3af/i, 'w3af'],
  ['scanner', /\bhydra\b/i, 'Hydra'],
  ['scanner', /whatweb/i, 'WhatWeb'],
  ['scanner', /projectdiscovery|httpx - open-source/i, 'httpx'],
  ['scanner', /l9explore|l9tcpid|leakix/i, 'LeakIX'],
  ['scanner', /censys/i, 'Censys'],
  ['scanner', /shodan/i, 'Shodan'],
  ['scanner', /expanse|paloaltonetworks/i, 'Palo Alto Expanse'],
  ['scanner', /internet-?measurement/i, 'InternetMeasurement'],
  ['scanner', /zmeu|morfeus|jorgee|commix|fimap|havij|xray\/|jaeles/i, 'exploit kit'],
  ['ai', /gptbot/i, 'GPTBot'],
  ['ai', /oai-searchbot/i, 'OAI-SearchBot'],
  ['ai', /chatgpt-user/i, 'ChatGPT-User'],
  ['ai', /claudebot|claude-web|claude-user|claude-searchbot|anthropic-ai/i, 'ClaudeBot'],
  ['ai', /perplexity/i, 'PerplexityBot'],
  ['ai', /bytespider/i, 'Bytespider'],
  ['ai', /ccbot/i, 'CCBot'],
  ['ai', /amazonbot/i, 'Amazonbot'],
  ['ai', /meta-externalagent|facebookbot/i, 'Meta AI'],
  ['ai', /cohere-ai|diffbot|timpibot|youbot|ai2bot/i, 'AI crawler'],
  ['search', /googlebot|google-inspectiontool|adsbot-google|mediapartners-google|googleother/i, 'Googlebot'],
  ['search', /bingbot|bingpreview|msnbot/i, 'Bingbot'],
  ['search', /yandex/i, 'YandexBot'],
  ['search', /baiduspider/i, 'Baiduspider'],
  ['search', /duckduck/i, 'DuckDuckBot'],
  ['search', /applebot/i, 'Applebot'],
  ['search', /petalbot/i, 'PetalBot'],
  ['search', /slurp|sogou|seznambot|qwantify/i, 'search crawler'],
  ['social', /facebookexternalhit/i, 'Facebook'],
  ['social', /twitterbot/i, 'X (Twitter)'],
  ['social', /linkedinbot/i, 'LinkedIn'],
  ['social', /slackbot|slack-imgproxy/i, 'Slack'],
  ['social', /discordbot/i, 'Discord'],
  ['social', /telegrambot/i, 'Telegram'],
  ['social', /whatsapp/i, 'WhatsApp'],
  ['social', /pinterest|redditbot|skypeuripreview|embedly/i, 'link preview'],
  ['seo', /ahrefs/i, 'AhrefsBot'],
  ['seo', /semrush/i, 'SemrushBot'],
  ['seo', /mj12bot/i, 'MJ12bot'],
  ['seo', /dotbot|rogerbot/i, 'Moz'],
  ['seo', /dataforseo|blexbot|serpstat|screaming frog/i, 'SEO crawler'],
  ['monitor', /kube-probe/i, 'Kubernetes probe'],
  ['monitor', /googlehc/i, 'Google health check'],
  ['monitor', /elb-healthchecker/i, 'AWS health check'],
  ['monitor', /uptimerobot/i, 'UptimeRobot'],
  ['monitor', /pingdom/i, 'Pingdom'],
  ['monitor', /better ?(uptime|stack)|statuscake|site24x7|newrelicpinger|datadog|prometheus|blackbox|healthcheck|wizmoni|uptime-kuma/i, 'monitoring'],
  ['library', /headlesschrome|puppeteer|playwright|phantomjs|selenium|webdriver/i, 'headless browser'],
  ['library', /^curl\//i, 'curl'],
  ['library', /^wget/i, 'Wget'],
  ['library', /python-requests|python-urllib|aiohttp|python-httpx|scrapy/i, 'Python'],
  ['library', /go-http-client|fasthttp|resty/i, 'Go'],
  ['library', /okhttp|java\/|apache-httpclient|jersey/i, 'Java'],
  ['library', /node-fetch|axios|undici|got \(|^node$/i, 'Node.js'],
  ['library', /libwww-perl|lwp::/i, 'Perl'],
  ['library', /guzzle|php\//i, 'PHP'],
  ['library', /postmanruntime|insomnia|httpie|bruno/i, 'API client'],
  ['library', /ruby|faraday/i, 'Ruby'],
  ['library', /grpc-/i, 'gRPC'],
  ['other', /bot\b|crawler|spider|scan/i, 'other bot'],
];

const BROWSERS: readonly [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/YaBrowser\//, 'Yandex Browser'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

export function classifyAgent(agent: string): { kind: AgentKind; name: string } {
  const text = agent.trim();
  if (!text || text === '-') return { kind: 'empty', name: '—' };
  for (const [kind, pattern, name] of NAMED) if (pattern.test(text)) return { kind, name: name ?? text.slice(0, 60) };
  if (/^Mozilla\//.test(text)) {
    for (const [pattern, name] of BROWSERS) if (pattern.test(text)) return { kind: 'browser', name };
  }
  return { kind: 'other', name: text.split(/[\s/]/)[0].slice(0, 60) || '—' };
}

export function isAutomated(kind: AgentKind): boolean {
  return kind !== 'browser';
}
