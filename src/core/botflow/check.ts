import { fitTemplate } from '../whatsapp/template-fit';
import type { TemplateDefinition, TemplateStatus } from '../whatsapp/templates';
import { knownLanguage } from '../whatsapp/templates';
import { loginOut, plainTemplate, templateTexts } from './compose-template';
import type { OutTemplate, TemplateGapPart } from './message';
import type { FlowCard, FlowDefinition, FlowHeader, FlowOption, FlowStep, FlowView, StepOf, TemplateButton, TemplateButtonType } from './model';
import { SYSTEM_VARS, WA, exitsOf, isJump, linkedFlows, optionsOf, reachable, savedVariables, stepById, takesOrders, waitsForAnswer, waitsForChoice } from './model';
import { namesIn, numberPlaces, numbered, strayPlaces, templateText, wordKey, writeTemplate } from './text';

export type IssueLevel = 'error' | 'warn' | 'info';

export interface FlowIssue {
  level: IssueLevel;
  step: string | null;
  key: string;
  params: Record<string, string | number>;
}

export interface KnownFlow {
  name: string;
  enabled: boolean;
  words?: readonly string[];
  saves?: readonly string[];
  links?: readonly string[];
}

export interface KnownTemplates {
  number: string;
  templates: readonly TemplateDefinition[];
  partial?: boolean;
}

export interface CheckContext {
  self?: string;
  flows?: ReadonlyMap<string, KnownFlow>;
  secrets?: readonly string[];
  gateway?: boolean;
  claude?: boolean;
  publicUrl?: boolean;
  templates?: readonly KnownTemplates[] | null;
}

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const EXAMPLE_HOST = /^https?:\/\/(?:[a-z0-9-]+\.)*example\.(?:com|org|net)(?=[/?#:]|$)/i;
const UNPLAIN = /[*_~`\n]|\p{Extended_Pictographic}/u;

type Add = (level: IssueLevel, key: string, params?: Record<string, string | number>) => void;

export function urlProblem(raw: string): 'missing' | 'invalid' | 'host' | null {
  const value = raw.trim();
  if (!value) return 'missing';
  const origin = /^https?:\/\/[^/?#]*/i.exec(value)?.[0] ?? '';
  if (!origin) return 'invalid';
  if (origin.includes('{{')) return 'host';
  try {
    const url = new URL(numbered(value).text.replace(/\{\{\d+\}\}/g, 'x'));
    return url.hostname.includes('.') || url.hostname === 'localhost' ? null : 'invalid';
  } catch {
    return 'invalid';
  }
}

export function mediaProblem(raw: string): ReturnType<typeof urlProblem> {
  const value = raw.trim();
  if (!/^\{\{[^{}]*\}\}$/.test(value)) return urlProblem(value);
  return namesIn(value).some((name) => !name.startsWith('secret.')) ? null : 'invalid';
}

export function isPublicBase(raw: string): boolean {
  try {
    const { protocol, hostname } = new URL(raw);
    return protocol === 'https:' && hostname.includes('.') && !hostname.endsWith('.localhost');
  } catch {
    return false;
  }
}

export function isExampleUrl(raw: string): boolean {
  return EXAMPLE_HOST.test(raw.trim());
}

function checkUrl(raw: string, add: Add, what: string, problem = urlProblem(raw)): void {
  if (problem) add('error', `botflow.issue.url.${problem}`, { what });
  else if (isExampleUrl(raw)) add('warn', 'botflow.issue.url.example', { what });
}

function checkText(text: string, max: number, add: Add, required = true): void {
  if (!text.trim()) {
    if (required) add('error', 'botflow.issue.textEmpty');
  } else if (text.length > max) add('error', 'botflow.issue.textLong', { max, count: text.length });
}

function checkHeader(header: FlowHeader, add: Add): void {
  if (header.kind === 'none') return;
  if (header.kind === 'text') {
    if (header.text.length > WA.header) add('error', 'botflow.issue.headerLong', { max: WA.header, count: header.text.length });
    return;
  }
  checkUrl(header.url, add, header.kind, mediaProblem(header.url));
}

function checkFooter(footer: string, add: Add): void {
  if (footer.length > WA.footer) add('error', 'botflow.issue.footerLong', { max: WA.footer, count: footer.length });
}

function checkLabels(options: readonly FlowOption[], max: number, add: Add): void {
  const seen = new Set<string>();
  options.forEach((option, index) => {
    const label = option.label.trim();
    if (!label) add('error', 'botflow.issue.labelEmpty', { number: index + 1 });
    else if (label.length > max && !label.includes('{{')) add('error', 'botflow.issue.labelLong', { label, max, count: label.length });
    const key = wordKey(label) || label;
    if (label && seen.has(key)) add('error', 'botflow.issue.labelTwice', { label });
    seen.add(key);
  });
}

function checkCards(cards: readonly FlowCard[], links: boolean, template: boolean, add: Add): void {
  if (cards.length < WA.cardsMin || cards.length > WA.cardsMax) add('error', 'botflow.issue.cardCount', { min: WA.cardsMin, max: WA.cardsMax, count: cards.length });
  cards.forEach((card, index) => {
    const number = index + 1;
    if (mediaProblem(card.url)) add('error', 'botflow.issue.cardMedia', { number });
    if (card.text.length > WA.cardText) add('error', 'botflow.issue.cardText', { number, max: WA.cardText, count: card.text.length });
    if (links) {
      if (!card.linkLabel.trim()) add('error', 'botflow.issue.cardLabel', { number });
      else if (card.linkLabel.trim().length > WA.button) add('error', 'botflow.issue.labelLong', { label: card.linkLabel.trim(), max: WA.button, count: card.linkLabel.trim().length });
      if (urlProblem(card.linkUrl)) add('error', 'botflow.issue.cardLink', { number });
      return;
    }
    const buttons = card.options.length + (template && card.linkUrl.trim() ? 1 : 0);
    if (!buttons || (template && card.linkUrl.trim() && !card.linkLabel.trim())) add('error', 'botflow.issue.cardLabel', { number });
    if (template && card.linkUrl.trim() && urlProblem(card.linkUrl)) add('error', 'botflow.issue.cardLink', { number });
    if (buttons > WA.cardButtons) add('error', 'botflow.issue.cardButtons', { number, max: WA.cardButtons });
    for (const option of card.options) {
      const label = option.label.trim();
      if (!label) add('error', 'botflow.issue.cardLabel', { number });
      else if (label.length > (template ? WA.cardButton : WA.button)) add('error', 'botflow.issue.labelLong', { label, max: template ? WA.cardButton : WA.button, count: label.length });
    }
  });
  if (cards.some((card) => isExampleUrl(card.url) || isExampleUrl(card.linkUrl))) add('warn', 'botflow.issue.url.example', { what: 'cards' });
  if (!links && new Set(cards.map((card) => card.options.length)).size > 1) add('error', 'botflow.issue.cardSame');
  if (template && new Set(cards.map((card) => Boolean(card.text.trim()))).size > 1) add('error', 'botflow.issue.cardTexts');
}

function checkMessage(step: StepOf<'message'>, context: CheckContext, add: Add): void {
  const { action } = step;
  checkHeader(step.header, add);
  checkFooter(step.footer, add);
  const media = step.header.kind !== 'none' && step.header.kind !== 'text';
  if (action.type === 'none') {
    checkText(step.text, WA.text, add, !media);
    if (context.gateway && step.header.kind === 'video') add('info', 'botflow.issue.gateway', { what: 'video' });
    return;
  }
  checkText(step.text, action.type === 'list' ? WA.text : WA.body, add);
  if (action.type === 'buttons') {
    if (!action.options.length || action.options.length > WA.buttons) add('error', 'botflow.issue.buttonCount', { max: WA.buttons, count: action.options.length });
    checkLabels(action.options, WA.button, add);
  } else if (action.type === 'list') {
    const rows = action.sections.flatMap((section) => section.options);
    if (!rows.length || rows.length > WA.rows) add('error', 'botflow.issue.rowCount', { max: WA.rows, count: rows.length });
    if (!action.button.trim()) add('error', 'botflow.issue.listButton');
    else if (action.button.trim().length > WA.button) add('error', 'botflow.issue.labelLong', { label: action.button.trim(), max: WA.button, count: action.button.trim().length });
    checkLabels(rows, WA.rowTitle, add);
    for (const row of rows) if (row.text.length > WA.rowText) add('error', 'botflow.issue.rowText', { label: row.label, max: WA.rowText, count: row.text.length });
    if (action.sections.length > 1 && action.sections.some((section) => !section.title.trim())) add('error', 'botflow.issue.sectionTitle');
    for (const section of action.sections) if (section.title.length > WA.sectionTitle) add('error', 'botflow.issue.labelLong', { label: section.title, max: WA.sectionTitle, count: section.title.length });
  } else if (action.type === 'link') {
    if (!action.label.trim()) add('error', 'botflow.issue.linkLabel');
    else if (action.label.trim().length > WA.button) add('error', 'botflow.issue.labelLong', { label: action.label.trim(), max: WA.button, count: action.label.trim().length });
    checkUrl(action.url, add, 'link');
    if (action.track && context.publicUrl === false) add('error', 'botflow.issue.publicUrl');
    if (context.gateway) add('info', 'botflow.issue.gateway', { what: 'link' });
  } else if (action.type === 'cards') {
    checkCards(action.cards, action.links, false, add);
    if (context.gateway) add('info', 'botflow.issue.gateway', { what: 'cards' });
  } else {
    if (!/^\d{5,}$/.test(action.catalog.trim())) add('error', 'botflow.issue.catalog');
    if (action.view !== 'catalog' && !action.items.some((item) => item.id.trim())) add('error', 'botflow.issue.products');
    if (action.items.length > WA.products) add('error', 'botflow.issue.productCount', { max: WA.products });
    if (action.view === 'list' && !step.header.text.trim()) add('error', 'botflow.issue.productHeader');
    if (context.gateway) add('info', 'botflow.issue.gateway', { what: 'products' });
  }
}

function checkForm(step: StepOf<'form'>, context: CheckContext, add: Add): void {
  checkFooter(step.footer, add);
  checkHeader(step.header, add);
  const fields = step.screens.flatMap((screen) => screen.fields);
  if (step.mode === 'native') {
    checkText(step.text, WA.body, add);
    if (!/^\d{5,}$/.test(step.formId.trim())) add('error', 'botflow.issue.formId');
    if (!step.button.trim()) add('error', 'botflow.issue.formButton');
    else if (step.button.trim().length > WA.formButton) add('error', 'botflow.issue.labelLong', { label: step.button.trim(), max: WA.formButton, count: step.button.trim().length });
    if (!fields.length) add('warn', 'botflow.issue.formNoFields');
    if (context.gateway) add('info', 'botflow.issue.gateway', { what: 'form' });
  } else {
    checkText(step.text, WA.text, add, false);
    if (!fields.length) add('error', 'botflow.issue.formEmpty');
  }
  const names = new Set<string>();
  for (const field of fields) {
    if (!field.label.trim()) add('error', 'botflow.issue.fieldLabel', { name: field.id });
    if (names.has(field.id)) add('error', 'botflow.issue.fieldTwice', { name: field.id });
    names.add(field.id);
    if (field.type === 'choice' || field.type === 'choices') {
      if (field.options.length < 2) add('error', 'botflow.issue.fieldOptions', { label: field.label || field.id });
      if (field.type === 'choice' && field.options.length + (field.required ? 0 : 1) > WA.rows) add('error', 'botflow.issue.fieldMany', { label: field.label || field.id, max: WA.rows });
      if (field.options.some((option) => !option.label.trim())) add('error', 'botflow.issue.fieldOptionEmpty', { label: field.label || field.id });
      if (step.mode === 'native') for (const option of field.options) if (option.label.trim().length > WA.formOption) add('warn', 'botflow.issue.labelLong', { label: option.label.trim(), max: WA.formOption, count: option.label.trim().length });
    }
  }
}

const OWN_GAPS = new Set<TemplateGapPart>(['copy', 'code', 'media', 'cardMedia']);
const SINGLE_BUTTONS: readonly TemplateButtonType[] = ['copy', 'phone', 'form', 'contact', 'call', 'catalog', 'products'];
const UNNAMED_BUTTONS: readonly TemplateButtonType[] = ['copy', 'contact', 'catalog', 'products', 'other'];

function checkNumbers(texts: readonly string[], named: boolean, add: Add): void {
  for (const text of texts) {
    const numbers = numberPlaces(text);
    if (!numbers.length) continue;
    if (named) {
      add('error', 'botflow.issue.templateNumbers', { places: numbers.map((number) => `{{${number}}}`).join(', ') });
      continue;
    }
    const keys = new Set(templateText(text, false).places.map((place) => Number(place.key)));
    const missing = Array.from({ length: Math.max(...keys) }, (_, index) => index + 1).filter((number) => !keys.has(number));
    if (missing.length) add('error', 'botflow.issue.templateSkipped', { places: missing.map((number) => `{{${number}}}`).join(', ') });
  }
}

const PASSING: ReadonlySet<TemplateStatus> = new Set(['PENDING', 'PAUSED', 'IN_APPEAL']);

function checkApproved(out: OutTemplate, context: CheckContext, add: Add): void {
  const lists = (context.templates ?? []).filter((list) => !list.partial || list.templates.some((template) => template.name === out.name));
  if (!lists.length || !out.name) return;
  const known = lists.filter((list) => list.templates.some((template) => template.name === out.name));
  if (!known.length) {
    add('error', 'botflow.fit.missing', { name: out.name });
    return;
  }
  const absent = lists.filter((list) => !known.includes(list));
  if (absent.length) add('warn', 'botflow.issue.templateElsewhere', { numbers: absent.map((list) => list.number).join(', ') });
  const fits = known.map((list) => fitTemplate(list.templates, out));
  const told = new Set<string>();
  for (const { definition, problems } of fits) {
    for (const { key, params } of problems) {
      const text = JSON.stringify([key, params]);
      if (!told.has(text)) add(key === 'status' && definition && PASSING.has(definition.status) ? 'warn' : 'error', `botflow.fit.${key}`, params);
      told.add(text);
    }
  }
  if (!told.size && fits.some((fit) => fit.changes.length)) add('info', 'botflow.issue.templateDiffers');
}

function checkTemplate(step: StepOf<'template'>, context: CheckContext, add: Add): void {
  const out = plainTemplate(step);
  if (!TEMPLATE_NAME.test(step.template.trim())) add('error', 'botflow.issue.templateName');
  if (!knownLanguage(step.language)) add('error', 'botflow.issue.templateLanguage', { language: step.language || '–' });
  if (step.category === 'authentication') {
    if (!step.code.trim()) add('error', 'botflow.issue.templateCode');
    return checkApproved(out, context, add);
  }
  if (step.header.kind === 'location' || step.header.kind === 'product') {
    if (step.header.kind === 'product' && step.header.catalog.trim() && !/^\d{5,}$/.test(step.header.catalog.trim())) add('error', 'botflow.issue.catalog');
  } else checkHeader({ ...step.header, kind: step.header.kind }, add);
  checkFooter(step.footer, add);
  const offer = Boolean(step.offer.trim() || step.offerMinutes);
  checkText(step.text, offer ? WA.offerBody : WA.body, add);
  for (const gap of out.gaps ?? []) if (!OWN_GAPS.has(gap.part)) add('error', `botflow.gap.${gap.part}`, { name: gap.name });
  checkNumbers([step.header.kind === 'text' ? step.header.text : '', step.text], step.named, add);
  checkNumbers(step.cards.map((card) => card.text), false, add);
  const body = templateText(step.text.trim(), step.named);
  const head = step.header.kind === 'text' ? templateText(step.header.text.trim(), step.named) : null;
  if (body.places.length && (typeof body.parts[0] !== 'string' || typeof body.parts.at(-1) !== 'string')) add('warn', 'botflow.issue.templateEdge');
  const names = [...(head?.places ?? []), ...body.places].filter((place) => place.name);
  if (step.named && (body.spots.length > body.places.length || names.some((place) => !/^[a-z_]+$/.test(place.name)))) add('error', 'botflow.issue.templateNamed');
  if (head && head.places.length > 1) add('error', 'botflow.issue.templateHeader');
  if (head && UNPLAIN.test(writeTemplate(head.parts, () => ''))) add('warn', 'botflow.issue.templateHeaderPlain');
  if (templateText(step.footer, false).places.length) add('error', 'botflow.issue.templateFooter');
  if ((offer || step.cards.length) && step.category !== 'marketing') add('error', 'botflow.issue.templateMarketing');
  const count = (type: TemplateButtonType) => step.buttons.filter((button) => button.type === type).length;
  if (offer) {
    if (!step.offer.trim() || !step.offerMinutes) add('error', 'botflow.issue.offerMinutes');
    if (step.offer.trim().length > WA.offerText) add('error', 'botflow.issue.labelLong', { label: step.offer.trim(), max: WA.offerText, count: step.offer.trim().length });
    if (step.header.kind !== 'none' && step.header.kind !== 'image' && step.header.kind !== 'video') add('error', 'botflow.issue.offerHeader');
    if (step.footer.trim()) add('error', 'botflow.issue.offerFooter');
    if (!count('link') || (count('copy') && step.buttons[0].type !== 'copy')) add('error', 'botflow.issue.offerButtons');
  }
  if (step.cards.length && (step.header.kind !== 'none' || step.footer.trim() || step.buttons.length)) add('error', 'botflow.issue.cardsOnly');
  if (step.buttons.length > WA.templateButtons) add('error', 'botflow.issue.templateButtons', { max: WA.templateButtons });
  if (count('link') > 2) add('error', 'botflow.issue.templateOnly', { what: 'link', max: 2 });
  for (const type of SINGLE_BUTTONS) if (count(type) > 1) add('error', 'botflow.issue.templateOnly', { what: type, max: 1 });
  if (count('contact') && step.buttons.length > 1) add(count('copy') || count('form') ? 'error' : 'warn', 'botflow.issue.templateContact');
  const groups = step.buttons.map((button) => button.type === 'reply').filter((reply, index, all) => index === 0 || all[index - 1] !== reply);
  if (groups.length > 2) add('error', 'botflow.issue.templateOrder');
  step.buttons.forEach((button, index) => checkTemplateButton(button, index, step, context, add));
  if (step.cards.length) checkCards(step.cards, false, true, add);
  checkApproved(out, context, add);
}

function checkTemplateButton(button: TemplateButton, index: number, step: StepOf<'template'>, context: CheckContext, add: Add): void {
  const label = button.label.trim();
  if (!label && !UNNAMED_BUTTONS.includes(button.type)) add('error', 'botflow.issue.labelEmpty', { number: index + 1 });
  const max = button.type === 'form' ? WA.formTrigger : WA.templateButton;
  if (label.length > max) add('error', 'botflow.issue.labelLong', { label, max, count: label.length });
  if (button.type === 'copy' && !button.value.trim()) add('error', 'botflow.issue.templateCopy');
  if (button.type === 'form' && button.formId.trim() && !/^\d{5,}$/.test(button.formId.trim())) add('error', 'botflow.issue.formId');
  if (button.type === 'phone' && button.phone.replace(/\D/g, '').length < 7) add('error', 'botflow.issue.templatePhone');
  if (button.type === 'products') {
    const items = step.products.filter((item) => item.id.trim());
    if (items.length > WA.products) add('error', 'botflow.issue.productCount', { max: WA.products });
    if (items.some((item) => !item.section.trim())) add('error', 'botflow.issue.sectionTitle');
  }
  if (button.type !== 'link') return;
  checkUrl(button.url, add, 'link');
  if (button.track) {
    if (context.publicUrl === false) add('error', 'botflow.issue.publicUrl');
    return;
  }
  const { parts, spots } = templateText(button.url.trim(), step.named);
  if (spots.length > 1 || (spots.length === 1 && typeof parts.at(-1) === 'string')) add('error', 'botflow.issue.templateUrl');
}

function checkPlaces(step: FlowStep, add: Add): void {
  const texts = step.kind === 'template' ? [step.text, step.header.text, step.footer, ...step.cards.map((card) => card.text), ...step.buttons.map((button) => button.url), ...templateTexts(step)] : textsOf(step);
  const strays = new Set(texts.flatMap(strayPlaces));
  if (step.kind !== 'template') for (const text of texts) for (const number of numberPlaces(text)) strays.add(`{{${number}}}`);
  if (strays.size) add(step.kind === 'template' ? 'error' : 'warn', 'botflow.issue.stray', { places: [...strays].slice(0, 5).join(', ') });
}

function checkStep(step: FlowStep, definition: FlowDefinition, context: CheckContext, add: Add): void {
  switch (step.kind) {
    case 'message':
      return checkMessage(step, context, add);
    case 'ask':
      checkText(step.text, step.type === 'location' ? WA.body : WA.text, add);
      if (!step.saveAs) add('warn', 'botflow.issue.askSave');
      if (step.min !== null && step.max !== null && step.min > step.max) add('error', 'botflow.issue.askLimits');
      if (context.gateway && step.type === 'location') add('info', 'botflow.issue.gateway', { what: 'location' });
      return;
    case 'form':
      return checkForm(step, context, add);
    case 'template':
      return checkTemplate(step, context, add);
    case 'branch':
      if (!step.rules.length) add('error', 'botflow.issue.branchEmpty');
      step.rules.forEach((rule, index) => {
        if (!rule.when.length || rule.when.some((condition) => !condition.name)) add('error', 'botflow.issue.ruleEmpty', { number: index + 1 });
      });
      return;
    case 'set':
      if (!step.values.length || step.values.some((value) => !value.name)) add('error', 'botflow.issue.setName');
      return;
    case 'request': {
      checkUrl(step.url, add, 'request');
      const plain = numbered(step.body).text.replace(/\{\{\d+\}\}/g, '0').replace(/\{\{\s*secret\.[A-Za-z0-9_]+\s*\}\}/g, '0');
      if (step.method !== 'GET' && step.method !== 'DELETE' && plain.trim() && !isJson(plain)) add('error', 'botflow.issue.requestBody');
      for (const name of secretsIn(step)) if (context.secrets && !context.secrets.includes(name)) add('error', 'botflow.issue.requestSecret', { name });
      if (step.sample.trim() && !isJson(step.sample)) add('warn', 'botflow.issue.requestSample');
      return;
    }
    case 'claude':
      if (step.use !== 'answer' && !step.instruction.trim()) add('error', 'botflow.issue.claudeInstruction');
      if (step.use === 'pick') {
        if (step.options.length < 2) add('error', 'botflow.issue.claudeOptions');
        checkLabels(step.options, 200, add);
      }
      if (context.claude === false) add('warn', 'botflow.issue.claudeKey');
      return;
    case 'wait':
      if (step.until === 'open' && !definition.steps.some((other) => (other.kind === 'message' && other.action.type === 'link' && other.action.track) || (other.kind === 'template' && other.buttons.some((button) => button.type === 'link' && button.track)))) add('error', 'botflow.issue.waitOpen');
      if (step.until === 'event' && context.publicUrl === false) add('error', 'botflow.issue.publicUrl');
      if (step.until === 'time' && step.unit === 'hours' && step.amount >= 24 && step.next && stepById(definition, step.next)?.kind !== 'template') add('warn', 'botflow.issue.waitWindow');
      return;
    case 'verify':
      if (step.template.trim() && !TEMPLATE_NAME.test(step.template.trim())) add('error', 'botflow.issue.templateName');
      if (step.template.trim() && !knownLanguage(step.language)) add('error', 'botflow.issue.templateLanguage', { language: step.language || '–' });
      if (step.template.trim()) checkApproved(loginOut(step.template, step.language, '', '000000'), context, add);
      if (step.button.trim().length > WA.button) add('error', 'botflow.issue.labelLong', { label: step.button.trim(), max: WA.button, count: step.button.trim().length });
      if (context.publicUrl === false) add('error', 'botflow.issue.publicUrl');
      return;
    case 'notify':
      return checkText(step.text, WA.body, add);
    case 'flow': {
      if (!step.flow) return add('error', 'botflow.issue.flowEmpty');
      const other = context.flows?.get(step.flow);
      if (context.flows && !other) add('error', 'botflow.issue.flowMissing');
      else if (other && !other.enabled) add('warn', 'botflow.issue.flowOff', { name: other.name });
      return;
    }
    default:
      return;
  }
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function secretsIn(step: StepOf<'request'>): string[] {
  const all = [step.url, step.body, ...step.headers.map((header) => header.value)].join('\n');
  return [...new Set([...all.matchAll(/\{\{\s*secret\.([A-Za-z0-9_]+)\s*\}\}/g)].map((match) => match[1]))];
}

function pauses(step: FlowStep): boolean {
  if (step.kind === 'ask' || step.kind === 'form' || step.kind === 'verify' || step.kind === 'handoff') return true;
  if (step.kind === 'wait') return step.until !== 'time';
  if (step.kind === 'message') return waitsForChoice(step) || takesOrders(step);
  if (step.kind === 'template') return waitsForChoice(step) || waitsForAnswer(step);
  return false;
}

export function endlessSteps(definition: FlowDefinition): string[] {
  const state = new Map<string, 'open' | 'done'>();
  const found = new Set<string>();
  const resolve = (to: string) => (to === '@start' ? definition.start : to === '@menu' ? definition.settings.menuTo || definition.start : isJump(to) ? '' : to);
  const visit = (id: string, path: string[]) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') {
      for (const item of path.slice(path.indexOf(id))) found.add(item);
      return;
    }
    const step = stepById(definition, id);
    if (!step || pauses(step)) return;
    state.set(id, 'open');
    for (const exit of exitsOf(step)) {
      const next = resolve(exit.to);
      if (next) visit(next, [...path, id]);
    }
    state.set(id, 'done');
  };
  for (const step of definition.steps) visit(step.id, []);
  return [...found];
}

function textsOf(step: FlowStep): string[] {
  if (step.kind === 'template') return templateTexts(step);
  const out: string[] = [];
  const read = (value: unknown, key: string) => {
    if (typeof value === 'string') {
      if (!['id', 'kind', 'to', 'next', 'onFail', 'late', 'saveAs', 'sample', 'name', 'flow'].includes(key)) out.push(value);
    } else if (Array.isArray(value)) for (const item of value) read(item, key);
    else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) read(item, name);
  };
  read(step, '');
  return out;
}

export function knownFlow(flow: Pick<FlowView, 'name' | 'definition'>, enabled: boolean): Required<KnownFlow> {
  return { name: flow.name, enabled, words: flow.definition.settings.words, saves: savedVariables(flow.definition), links: linkedFlows(flow.definition) };
}

export function sharedVariables(definition: FlowDefinition, context: Pick<CheckContext, 'self' | 'flows'>): Map<string, string> {
  const flows = context.flows ?? new Map<string, KnownFlow>();
  const own = new Set(savedVariables(definition));
  const near = new Set(linkedFlows(definition).filter((id) => flows.has(id)));
  for (const [id, flow] of flows) if (context.self && flow.links?.includes(context.self)) near.add(id);
  for (const id of near) for (const [other, flow] of flows) if (flows.get(id)?.links?.includes(other) || flow.links?.includes(id)) near.add(other);
  const out = new Map<string, string>();
  for (const id of near) for (const name of flows.get(id)?.saves ?? []) if (!own.has(name) && !out.has(name)) out.set(name, flows.get(id)?.name ?? '');
  return out;
}

export function checkFlow(definition: FlowDefinition, context: CheckContext = {}): FlowIssue[] {
  const issues: FlowIssue[] = [];
  const adder =
    (step: string | null): Add =>
    (level, key, params = {}) => {
      if (!issues.some((issue) => issue.step === step && issue.key === key && JSON.stringify(issue.params) === JSON.stringify(params))) issues.push({ level, step, key, params });
    };
  const add = adder(null);
  const { settings } = definition;
  if (!definition.steps.length) {
    add('error', 'botflow.issue.empty');
    return issues;
  }
  if (!stepById(definition, definition.start)) add('error', 'botflow.issue.start');
  if (settings.menuTo && !stepById(definition, settings.menuTo)) add('error', 'botflow.issue.menu');
  if (!settings.words.length && !settings.when.trim() && !settings.offer) add('info', 'botflow.issue.trigger');
  for (const word of settings.words)
    for (const other of context.flows?.values() ?? []) if (other.words?.some((item) => wordKey(item) === wordKey(word))) add('warn', 'botflow.issue.wordTaken', { word, name: other.name });
  if (settings.label.trim().length > WA.button) add('error', 'botflow.issue.labelLong', { label: settings.label.trim(), max: WA.button, count: settings.label.trim().length });
  const ids = new Set<string>();
  for (const step of definition.steps) {
    if (ids.has(step.id)) adder(step.id)('error', 'botflow.issue.idTwice', { id: step.id });
    ids.add(step.id);
  }
  const known = new Set<string>([...SYSTEM_VARS, ...savedVariables(definition), ...sharedVariables(definition, context).keys()]);
  const open = reachable(definition);
  const endless = new Set(endlessSteps(definition));
  const foreign = definition.steps.some((step) => (step.kind === 'wait' && step.until === 'event') || step.kind === 'flow' || (step.kind === 'form' && step.mode === 'native' && !step.screens.length) || (step.kind === 'template' && step.buttons.some((button) => button.type === 'form')));
  for (const step of definition.steps) {
    const put = adder(step.id);
    checkStep(step, definition, context, put);
    checkPlaces(step, put);
    for (const exit of exitsOf(step)) if (exit.to && !isJump(exit.to) && !ids.has(exit.to)) put('error', 'botflow.issue.target', { to: exit.to });
    if (!open.has(step.id)) put('warn', 'botflow.issue.unreachable');
    if (endless.has(step.id)) put('error', 'botflow.issue.endless');
    if (optionsOf(step).some((option) => !option.to) && (step.kind === 'message' || step.kind === 'template')) put('info', 'botflow.issue.optionEnds', { labels: optionsOf(step).filter((option) => !option.to).map((option) => option.label || option.id).join(', ') });
    const names = [...new Set([...textsOf(step).flatMap(namesIn), ...(step.kind === 'branch' ? step.rules.flatMap((rule) => rule.when.map((condition) => condition.name).filter(Boolean)) : [])])];
    for (const name of names) if (!name.startsWith('secret.') && !known.has(name)) put(foreign ? 'info' : 'warn', 'botflow.issue.variable', { name });
  }
  return issues;
}

export function blocking(issues: readonly FlowIssue[]): FlowIssue[] {
  return issues.filter((issue) => issue.level === 'error');
}
