import { z } from 'zod';
import { BOT_LIMIT_RANGE } from '../bots/limits';
import { ANSWER_LENGTHS, AUDIENCES, BOT_PROVIDERS, CONVERSATION_STATUSES } from '../bots/model';
import { KEEP_MODES, LEAVINGS, STORAGE_RANGE } from '../bots/storage';
import { STORE_KINDS, STORE_STATES, readMark } from '../bots/stores/model';
import { MEETING_MODES, MEETING_STATUSES, MEETING_TITLE_MAX, REPORT_STATUSES, UTTERANCE_KINDS } from '../meet/model';
import { NOTICE_TONES, TICKET_BODY_MAX, TICKET_ENTRY_KINDS, TICKET_FIELDS_MAX, TICKET_LABELS_MAX, TICKET_PRIORITIES, TICKET_SOURCES, TICKET_STATUSES, TICKET_TITLE_MAX } from '../slack/tickets';
import { WEB_AVATAR_FITS, WEB_AVATAR_SHAPES, WEB_CORNERS, WEB_DEVICES, WEB_DRAG_PARTS, WEB_LAUNCHERS, WEB_LAUNCHER_MOTIONS, WEB_LAYOUTS, WEB_MESSAGE_MAX, WEB_MODES, WEB_OPENINGS, WEB_PIECES, WEB_PLACE_MEMORIES, WEB_PRESETS, WEB_REPLY_MAX, WEB_SNAPS, WEB_SUBJECT, attributesSchema } from '../webchat/model';
import type { ApiScope } from './keys';
import { API_SCOPES } from './keys';
import { PROBLEM_CODES, PROBLEM_TYPES } from './problems';

export const contract = z.registry<{ id: string; description?: string }>();

function model<S extends z.ZodType>(id: string, description: string, schema: S): S {
  contract.add(schema, { id, description });
  return schema;
}

const text = z.string();
const id = z.string().min(1).max(64);
const instant = z.string().describe('ISO 8601, in UTC.');
const instantOrNull = instant.nullable();
const webAddress = z.string().trim().max(2000).refine((value) => /^https:\/\/[^\s]+$/i.test(value), 'It must be an https:// address.');
const attributes = attributesSchema.describe('Up to 20 short facts, such as a plan or a customer number.');

export const pageQuery = z.object({
  cursor: z.string().max(200).optional().describe('The `next` value of the page before.'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const markedCursor = z
  .string()
  .max(200)
  .refine((value) => readMark(value) !== null, 'Send back the `next` value of the page before, unchanged.')
  .optional()
  .describe('The `next` value of the page before.');

export const problem = model(
  'Problem',
  'What every refused request answers with.',
  z.object({
    error: z.object({
      type: z.enum(PROBLEM_TYPES),
      code: z.enum(PROBLEM_CODES as [string, ...string[]]),
      message: text,
      param: text.optional().describe('The part of the request the problem is about.'),
      detail: text.optional().describe('What Slack, WhatsApp, the meeting service or the assistant said.'),
      requestId: text,
    }),
  }),
);

export const done = model('Done', 'The request was carried out.', z.object({ ok: z.literal(true) }));

export const apiScope = model('Scope', 'What a secret key may do.', z.enum(API_SCOPES));

export const keyInfo = model(
  'KeyInfo',
  'The secret key the request was made with.',
  z.object({ name: text, hint: text, scopes: z.array(apiScope), allBots: z.boolean(), botIds: z.array(text), expiresAt: instantOrNull, server: z.object({ version: text }) }),
);

export const channelType = model('ChannelType', 'Where a bot talks.', z.enum(BOT_PROVIDERS));

export const CAPABILITIES = ['chat', 'sessions', 'files', 'rating', 'person', 'text', 'media', 'buttons', 'list', 'link', 'location', 'template', 'notice', 'ticket', 'join', 'schedule', 'speak', 'transcript', 'report'] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const channel = model(
  'Channel',
  'One place a bot is set up in, and what it can do there.',
  z.object({
    id: text,
    type: channelType,
    label: text.describe('The Slack workspace, the WhatsApp number or the meeting service.'),
    enabled: z.boolean(),
    status: z.enum(['idle', 'connected', 'error']),
    can: z.array(z.enum(CAPABILITIES)),
  }),
);

export const bot = model(
  'Bot',
  'A bot this key may use.',
  z.object({ id: text, name: text, description: text, audience: z.enum(AUDIENCES), enabled: z.boolean(), language: text.describe('A language code, or `auto` when the bot follows the person.'), channels: z.array(channel) }),
);

export const botList = model('BotList', 'The bots this key may use.', z.object({ items: z.array(bot) }));

export const source = model('Source', 'A page an answer was based on.', z.object({ title: text, url: text }));

export const answerUsage = model('AnswerUsage', 'What an answer took.', z.object({ model: text.nullable(), inputTokens: z.number().int(), outputTokens: z.number().int(), milliseconds: z.number().int() }));

export const answer = model(
  'Answer',
  'What the bot answered.',
  z.object({ text: text.describe('Markdown.'), handedOff: z.boolean().describe('The bot left this to a person.'), handoffReason: text.nullable(), sources: z.array(source), usage: answerUsage }),
);

export const askInput = model(
  'AskInput',
  'A question asked from your server. Nothing is kept as a conversation.',
  z.object({
    question: z.string().trim().min(1).max(WEB_MESSAGE_MAX),
    history: z
      .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(WEB_MESSAGE_MAX) }))
      .max(BOT_LIMIT_RANGE.turns.max)
      .default([])
      .describe('Earlier turns, oldest first. When they are more than the model of the bot can read at once, the oldest are left out.'),
    project: z.string().trim().max(120).optional().describe('The slug of the project the question is about.'),
    user: z.object({ id: z.string().trim().regex(WEB_SUBJECT), name: z.string().trim().max(120).default('') }).optional().describe("Whose question it is. Counts towards that person's daily limit."),
    attributes: attributes.optional(),
    length: z.enum(ANSWER_LENGTHS).optional().describe("Overrides the bot's answer length for this question."),
    stream: z.boolean().default(false).describe('Answer as server-sent events of type AskEvent.'),
  }),
);

const streamError = z.object({ type: z.literal('error'), error: z.object({ type: z.enum(PROBLEM_TYPES), code: z.enum(PROBLEM_CODES as [string, ...string[]]), message: text }) });
const activity = z.object({ type: z.literal('activity'), activity: z.enum(['thinking', 'reading']) });
const delta = z.object({ type: z.literal('delta'), text: text.describe('The next piece of the answer.') });

export const askEvent = model('AskEvent', 'One step of a streamed answer.', z.discriminatedUnion('type', [activity, delta, z.object({ type: z.literal('answer'), answer }), streamError]));

export const conversationStatus = model('ConversationStatus', '`open`: the bot answers. `handoff`: a person answers. `closed`: finished; the next message opens it again.', z.enum(CONVERSATION_STATUSES));

export const conversation = model(
  'Conversation',
  'A thread between a person and a bot.',
  z.object({
    id: text,
    botId: text,
    channel: channelType,
    status: conversationStatus,
    title: text,
    contact: z.object({ id: text, name: text }),
    messageCount: z.number().int(),
    createdAt: instant,
    lastMessageAt: instant,
  }),
);

export const conversationFilter = z.object({
  channel: z.enum(BOT_PROVIDERS).optional(),
  status: z.enum(CONVERSATION_STATUSES).optional(),
  contact: z.string().trim().max(200).optional().describe('A phone number on WhatsApp, or the id of your own user on the web.'),
  search: z.string().trim().max(200).optional().describe('Words in the title, the name of the person or the messages.'),
  from: z.iso.datetime({ offset: true }).optional().describe('Only conversations in which something was said at this moment or later.'),
  to: z.iso.datetime({ offset: true }).optional().describe('Only conversations that began before this moment.'),
});

export const conversationQuery = pageQuery.extend({ cursor: markedCursor, ...conversationFilter.shape });

export const conversationPage = model('ConversationPage', 'Conversations, the latest first.', z.object({ items: z.array(conversation), next: text.nullable() }));

export const fileInfo = model('FileInfo', 'A file someone sent.', z.object({ id: text, name: text, mediaType: text, size: z.number().int().nullable(), kind: z.enum(['image', 'document', 'audio', 'video', 'other']) }));

export const MESSAGE_EVENTS = ['greeting', 'handoff', 'reopened', 'closed', 'undelivered', 'other'] as const;

export const message = model(
  'Message',
  'One line of a conversation.',
  z.object({
    id: text,
    conversationId: text,
    role: z.enum(['user', 'assistant', 'agent', 'event']).describe('`assistant` is the bot, `agent` a person from the team, `event` something that happened, such as a hand-off.'),
    author: text,
    text: text.describe('Markdown for the assistant and the team.'),
    event: z.enum(MESSAGE_EVENTS).nullable(),
    files: z.array(fileInfo),
    delivery: z.enum(['sent', 'delivered', 'read', 'failed']).nullable().describe('WhatsApp only.'),
    rating: z.enum(['up', 'down']).nullable(),
    createdAt: instant,
  }),
);

export const messagePage = model('MessagePage', 'Messages in the order that was asked for.', z.object({ items: z.array(message), next: text.nullable() }));

export const messageQuery = pageQuery.extend({ order: z.enum(['asc', 'desc']).default('asc').describe('`asc`: oldest first. `desc`: newest first.') });

export const conversationMessageQuery = messageQuery.extend({ cursor: markedCursor });

export const replyInput = model('ReplyInput', 'An answer from a person of the team. The bot stays quiet until the conversation is opened again.', z.object({ text: z.string().trim().min(1).max(WEB_REPLY_MAX), author: z.string().trim().max(120).default('').describe('Who answers, as the other side sees it.') }));

export const conversationUpdate = model('ConversationUpdate', 'Give a conversation to the bot (`open`), to the team (`handoff`) or finish it (`closed`).', z.object({ status: conversationStatus }));

export const conversationEvent = model(
  'ConversationEvent',
  'What happens in one conversation while you listen.',
  z.discriminatedUnion('type', [z.object({ type: z.literal('conversation'), conversation }), z.object({ type: z.literal('message'), message })]),
);

export const exportEvent = model(
  'ExportEvent',
  'One step of an export: a conversation, then its messages from the oldest on, then the next conversation. Without `done` at the end it is not complete.',
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('conversation'), conversation }),
    z.object({ type: z.literal('messages'), messages: z.array(message) }),
    z.object({ type: z.literal('done'), conversations: z.number().int(), messages: z.number().int() }),
    streamError,
  ]),
);

export const contactDeletion = z.object({
  tickets: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true')
    .describe('Delete the tickets opened from these conversations as well. Needs `tickets:write` too.'),
});

export const contactDeleted = model('ContactDeleted', 'What a bot no longer knows about a person.', z.object({ ok: z.literal(true), conversations: z.number().int(), tickets: z.number().int() }));

export const conversationDatabase = model('ConversationDatabase', 'A database of your own that keeps conversations. It is connected in the console.', z.object({ id: text, name: text, kind: z.enum(STORE_KINDS), status: z.enum(STORE_STATES) }));

const within = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max);
const storageFields = {
  keep: z.enum(KEEP_MODES).describe('`all`: conversations are kept. `needed`: their messages are deleted once the person has been quiet for `quietHours`.'),
  quietHours: within(STORAGE_RANGE.quietHours).describe('Counts with `needed`.'),
  days: within(STORAGE_RANGE.days).describe('Counts with `all`: older messages are deleted everywhere. `0` keeps them always.'),
  localDays: within(STORAGE_RANGE.localDays).describe('Counts with a database of your own: how many days of messages wizmoni holds as well. Older ones are only there.'),
  mask: z.boolean().describe('Card and account numbers, national ids and passwords are hidden before a message is stored.'),
};

export const botStorage = model(
  'BotStorage',
  'What stays of the conversations of a bot, and where.',
  z.object({
    ...storageFields,
    database: conversationDatabase.nullable().describe('`null`: only in wizmoni.'),
    databases: z.array(conversationDatabase).describe('What `databaseId` can be set to.'),
    held: z.object({ conversations: z.number().int(), messages: z.number().int(), estimated: z.boolean().describe('`true`: there are very many, so the numbers are estimates.'), oldestAt: instantOrNull }).describe('What wizmoni itself holds now.'),
    waiting: z.number().int().describe('Conversations with something that is still to be written to the database.'),
  }),
);

export const botStorageUpdate = model(
  'BotStorageUpdate',
  'What you leave out stays as it is. Keeping less deletes what is no longer kept within minutes.',
  z.object({
    keep: storageFields.keep.optional(),
    quietHours: storageFields.quietHours.optional(),
    days: storageFields.days.optional(),
    localDays: storageFields.localDays.optional(),
    mask: storageFields.mask.optional(),
    databaseId: id.nullable().optional().describe('`null`: only in wizmoni.'),
    leaving: z.enum(LEAVINGS).default('bring').describe('What happens to the database the bot leaves. `bring`: what is only there comes back. `delete`: it comes back and is deleted there. `leave`: it stays there, and wizmoni no longer shows it.'),
  }),
);

export const sessionInput = model(
  'SessionInput',
  'Lets a browser of a signed-in person talk to one bot.',
  z.object({
    publishableKey: z.string().trim().min(10).max(200).describe('The key your page uses.'),
    user: z.object({
      id: z.string().trim().regex(WEB_SUBJECT, 'Use letters, digits and . _ : @ + - (at most 128).').describe('Your own id for the person. Their conversations follow it from device to device.'),
      name: z.string().trim().max(120).default(''),
      email: z.string().trim().max(200).default(''),
    }),
    attributes: attributes.optional().describe('Facts the assistant may use, such as a plan or a customer number.'),
    ttlSeconds: z.number().int().min(60).max(86_400).default(3600),
  }),
);

export const session = model('Session', 'Hand `token` to the page; it opens nothing but this person’s chat with this bot.', z.object({ id: text, token: text, expiresAt: instant, botId: text, userId: text }));

export const sessionsRevoked = model('SessionsRevoked', 'How many sessions were closed.', z.object({ revoked: z.number().int() }));

const optionId = z.string().trim().min(1).max(200);
const waHeader = z
  .discriminatedUnion('type', [z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(60) }), z.object({ type: z.enum(['image', 'video', 'document']), url: webAddress, filename: z.string().trim().max(240).optional() })])
  .describe('Shown above the text.');
const waFooter = z.string().trim().max(60);
const placeName = z.string().trim().regex(/^[a-z][a-z0-9_]{0,59}$/);
const placeValue = z.string().trim().min(1).max(1024);
const placeValues = z.union([z.array(placeValue).max(50), z.record(placeName, placeValue)]).default([]);
const templateHeader = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(60), name: placeName.optional().describe('The name of the place, for a template with named places.') }),
    z.object({ type: z.enum(['image', 'video', 'document']), url: webAddress, filename: z.string().trim().max(240).optional() }),
    z.object({ type: z.literal('location'), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), name: z.string().trim().max(200).optional(), address: z.string().trim().max(500).optional() }),
    z.object({ type: z.literal('product'), catalogId: z.string().trim().min(1).max(64), productId: z.string().trim().min(1).max(200) }),
  ])
  .describe('The photo, video or document of the header, the word that fills a text header, a place on the map or a product.');
const buttonPlace = z.number().int().min(0).max(9).describe('Its place on the template, from 0.');
const buttonName = placeName.optional().describe('The name of the place in the link, for a template with named places.');

export const whatsappContent = model(
  'WhatsAppContent',
  'What to send. Outside the 24 hours after the person last wrote, WhatsApp only takes a template.',
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(4096) }),
    z.object({ type: z.literal('media'), media: z.enum(['image', 'video', 'document', 'audio']), url: webAddress, caption: z.string().trim().max(1024).optional(), filename: z.string().trim().max(240).optional() }),
    z.object({ type: z.literal('buttons'), text: z.string().trim().min(1).max(1024), buttons: z.array(z.object({ id: optionId, label: z.string().trim().min(1).max(20) })).min(1).max(3), header: waHeader.optional(), footer: waFooter.optional() }),
    z.object({
      type: z.literal('list'),
      text: z.string().trim().min(1).max(4096),
      button: z.string().trim().min(1).max(20).describe('The words on the button that opens the list.'),
      sections: z.array(z.object({ title: z.string().trim().max(24).default(''), rows: z.array(z.object({ id: optionId, label: z.string().trim().min(1).max(24), description: z.string().trim().max(72).default('') })).min(1).max(10) })).min(1).max(10),
      header: z.string().trim().max(60).optional(),
      footer: waFooter.optional(),
    }),
    z.object({ type: z.literal('link'), text: z.string().trim().min(1).max(1024), label: z.string().trim().min(1).max(20), url: webAddress, header: waHeader.optional(), footer: waFooter.optional() }),
    z.object({ type: z.literal('location'), text: z.string().trim().min(1).max(1024) }).describe('Asks the person to share where they are.'),
    z.object({
      type: z.literal('template'),
      name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/),
      language: z.string().trim().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
      values: placeValues.describe('What fills the text: a list for {{1}}, {{2}} …, or an object for named places such as {{first_name}}.'),
      header: templateHeader.optional(),
      buttons: z
        .array(
          z.object({
            index: buttonPlace,
            type: z.enum(['link', 'reply', 'copy', 'form', 'catalog', 'products']),
            value: z.string().trim().min(1).max(2000).describe('The end of the link, the id you get back, the code to copy, the token of the form, or the product whose photo is shown.'),
            name: buttonName,
            sections: z
              .array(z.object({ title: z.string().trim().max(24).default(''), items: z.array(z.string().trim().min(1).max(200)).min(1).max(30) }))
              .min(1)
              .max(10)
              .optional()
              .describe('The products behind a `products` button.'),
          }),
        )
        .max(10)
        .default([])
        .describe('Only the buttons with a changing part.'),
      cards: z
        .array(
          z.object({
            type: z.enum(['image', 'video']),
            url: webAddress,
            values: placeValues.describe('What fills the text of the card.'),
            buttons: z.array(z.object({ index: buttonPlace, type: z.enum(['link', 'reply']), value: z.string().trim().min(1).max(2000), name: buttonName })).max(2).default([]).describe('Only the buttons with a changing part.'),
          }),
        )
        .min(2)
        .max(10)
        .optional()
        .describe('The cards of a carousel, in the order of the template.'),
      offerEndsAt: z.iso.datetime({ offset: true }).optional().describe('When a limited-time offer ends.'),
      code: z.string().trim().min(1).max(15).optional().describe('The one-time code of an authentication template.'),
      preview: z.string().trim().max(1024).default('').describe('The words to keep in the conversation; the template name when empty.'),
    }),
  ]),
);

export const whatsappInput = model(
  'WhatsAppInput',
  'A WhatsApp message to one person.',
  z.object({
    to: z.string().trim().transform((value) => value.replace(/[\s()+-]/g, '').replace(/^00/, '')).pipe(z.string().regex(/^[1-9]\d{7,14}$/, 'Use the full number with its country code.')).describe('The number with its country code.'),
    name: z.string().trim().max(120).default('').describe('How the conversation is listed.'),
    message: whatsappContent,
    channelId: id.optional().describe('Which number to send from, when the bot has more than one.'),
    ignoreWindow: z.boolean().default(false).describe('Send even when no message from the person was seen in the last 24 hours.'),
  }),
);

export const whatsappSent = model('WhatsAppSent', 'The message was taken by WhatsApp. Whether it arrived is told by its `delivery`.', z.object({ message, conversationId: text, providerId: text.nullable(), windowClosesAt: instantOrNull }));

const slackRoom = z.string().trim().transform((value) => value.toUpperCase()).pipe(z.string().regex(/^[CGD][A-Z0-9]{2,29}$/, 'Use the id of a Slack channel, such as C0123456789.'));
const labelled = z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().max(1000) });
const linked = z.object({ label: z.string().trim().min(1).max(75), url: webAddress });

export const noticeInput = model(
  'NoticeInput',
  'A message the bot posts in a Slack channel it was added to.',
  z.object({
    room: slackRoom.optional().describe("The Slack channel's id. Left out: the ticket channel set for the bot."),
    title: z.string().trim().max(200).default(''),
    text: z.string().trim().max(8000).default('').describe('Markdown.'),
    tone: z.enum(NOTICE_TONES).default('neutral'),
    fields: z.array(labelled).max(20).default([]),
    links: z.array(linked).max(5).default([]),
    footer: z.string().trim().max(300).default(''),
    replyTo: z.string().trim().max(80).optional().describe('The `id` of a notice; this one goes under it, in its thread.'),
    channelId: id.optional().describe('Which Slack workspace, when the bot is in more than one.'),
  }).refine((value) => Boolean(value.title || value.text), { message: 'Give a title or a text.', path: ['text'] }),
);

export const noticeUpdate = model(
  'NoticeUpdate',
  'What the message should say instead.',
  z.object({ title: z.string().trim().max(200).default(''), text: z.string().trim().max(8000).default(''), tone: z.enum(NOTICE_TONES).default('neutral'), fields: z.array(labelled).max(20).default([]), links: z.array(linked).max(5).default([]), footer: z.string().trim().max(300).default(''), channelId: id.optional() }).refine((value) => Boolean(value.title || value.text), { message: 'Give a title or a text.', path: ['text'] }),
);

export const notice = model('Notice', 'Where the message stands.', z.object({ id: text.describe('Use it to change the message or to answer under it.'), room: text, ts: text }));

const requester = z.object({ id: z.string().trim().max(128).default(''), name: z.string().trim().max(120).default(''), email: z.string().trim().max(200).default('') });

export const ticketInput = model(
  'TicketInput',
  'Opens a ticket and posts it to Slack with buttons to take and resolve it.',
  z.object({
    title: z.string().trim().min(1).max(TICKET_TITLE_MAX),
    body: z.string().trim().max(TICKET_BODY_MAX).default('').describe('Markdown.'),
    priority: z.enum(TICKET_PRIORITIES).default('normal'),
    requester: requester.optional(),
    fields: z.array(labelled).max(TICKET_FIELDS_MAX).default([]),
    labels: z.array(z.string().trim().min(1).max(40)).max(TICKET_LABELS_MAX).default([]),
    reference: z.string().trim().min(1).max(200).optional().describe('Your own id. A second ticket with the same reference is refused.'),
    room: slackRoom.optional().describe("The Slack channel's id. Left out: the ticket channel set for the bot."),
    conversationId: id.optional().describe('Ties the ticket to a conversation: what the team writes under it in Slack goes to the person.'),
    channelId: id.optional(),
  }),
);

export const ticket = model(
  'Ticket',
  'A request the team works on in Slack.',
  z.object({
    id: text,
    botId: text,
    number: z.number().int(),
    title: text,
    body: text,
    status: z.enum(TICKET_STATUSES),
    priority: z.enum(TICKET_PRIORITIES),
    assignee: text,
    requester: z.object({ id: text, name: text, email: text }).nullable(),
    fields: z.array(z.object({ label: text, value: text })),
    labels: z.array(text),
    reference: text.nullable(),
    conversationId: text.nullable(),
    room: text,
    createdAt: instant,
    updatedAt: instant,
    resolvedAt: instantOrNull,
  }),
);

export const ticketPage = model('TicketPage', 'Tickets, the newest first.', z.object({ items: z.array(ticket), next: text.nullable() }));

export const ticketUpdate = model(
  'TicketUpdate',
  'What to change. The message in Slack follows.',
  z.object({ title: z.string().trim().min(1).max(TICKET_TITLE_MAX), body: z.string().trim().max(TICKET_BODY_MAX), status: z.enum(TICKET_STATUSES), priority: z.enum(TICKET_PRIORITIES), assignee: z.string().trim().max(120), labels: z.array(z.string().trim().min(1).max(40)).max(TICKET_LABELS_MAX) }).partial().refine((value) => Object.keys(value).length > 0, 'Give at least one thing to change.'),
);

export const ticketEntry = model(
  'TicketEntry',
  'A comment or a change of status. Comments written in the Slack thread are here too, so look at `source` before showing them to a customer.',
  z.object({ id: text, kind: z.enum(TICKET_ENTRY_KINDS), source: z.enum(TICKET_SOURCES), author: text, text, createdAt: instant }),
);

export const ticketEntryPage = model('TicketEntryPage', 'What happened on a ticket, in the order that was asked for.', z.object({ items: z.array(ticketEntry), next: text.nullable() }));

export const ticketCommentInput = model('TicketCommentInput', 'A comment, posted in the Slack thread of the ticket.', z.object({ text: z.string().trim().min(1).max(4000), author: z.string().trim().max(120).default('') }));

export const meetingInput = model(
  'MeetingInput',
  'Sends the bot to a Google Meet call, now or at a time.',
  z.object({
    url: z.string().trim().min(1).max(500).describe('https://meet.google.com/abc-defg-hij'),
    title: z.string().trim().max(MEETING_TITLE_MAX).default(''),
    mode: z.enum(MEETING_MODES).default('notes').describe('`notes` only listens, `chat` answers in the chat, `voice` speaks.'),
    joinAt: z.iso.datetime({ offset: true }).optional().describe('Left out: joins now.'),
    project: z.string().trim().max(120).optional().describe('The slug of the project the meeting is about.'),
    channelId: id.optional(),
  }),
);

const actionItem = model('ActionItem', 'Something a person took on in a meeting.', z.object({ id: text, text, owner: text, due: text, done: z.boolean() }));

export const meeting = model(
  'Meeting',
  'A call the bot was sent to.',
  z.object({
    id: text,
    botId: text,
    title: text,
    url: text,
    status: z.enum(MEETING_STATUSES),
    mode: z.enum(MEETING_MODES),
    joinAt: instantOrNull,
    startedAt: instantOrNull,
    endedAt: instantOrNull,
    answers: z.number().int(),
    report: z.enum(REPORT_STATUSES),
    openItems: z.number().int(),
    error: text.nullable(),
    createdAt: instant,
  }),
);

export const meetingPage = model('MeetingPage', 'Meetings, the newest first.', z.object({ items: z.array(meeting), next: text.nullable() }));

export const meetingReport = model(
  'MeetingReport',
  'The notes written after a meeting.',
  z.object({ summary: text, topics: z.array(z.object({ title: text, notes: z.array(text) })), decisions: z.array(text), openQuestions: z.array(text), writtenAt: instantOrNull }),
);

export const meetingDetail = model(
  'MeetingDetail',
  'A meeting with what was said, the notes and the action items.',
  z.object({ meeting, transcript: z.array(z.object({ id: text, kind: z.enum(UTTERANCE_KINDS), speaker: text, text, at: instant })), report: meetingReport.nullable(), items: z.array(actionItem) }),
);

export const actionItemUpdate = model('ActionItemUpdate', 'Tick an action item, or untick it.', z.object({ done: z.boolean() }));

export const EVENT_TYPES = ['message.created', 'message.updated', 'conversation.updated', 'conversation.deleted', 'ticket.created', 'ticket.updated', 'ticket.commented', 'meeting.updated'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_SCOPE: Record<EventType, ApiScope> = {
  'message.created': 'conversations:read',
  'message.updated': 'conversations:read',
  'conversation.updated': 'conversations:read',
  'conversation.deleted': 'conversations:read',
  'ticket.created': 'tickets:read',
  'ticket.updated': 'tickets:read',
  'ticket.commented': 'tickets:read',
  'meeting.updated': 'meetings:read',
};

/** What a key may hear about: never more than it could read by asking. */
export function eventTypesFor(scopes: readonly string[]): EventType[] {
  return EVENT_TYPES.filter((type) => scopes.includes(EVENT_SCOPE[type]));
}

const eventBase = { id: text.describe('Goes up with every event. Send it back as `after` to go on from there.'), botId: text, createdAt: instant };

export const botEvent = model(
  'BotEvent',
  'Something that happened to a bot.',
  z.discriminatedUnion('type', [
    z.object({ ...eventBase, type: z.literal('message.created'), conversation, message }),
    z.object({ ...eventBase, type: z.literal('message.updated'), conversation, message }).describe('A WhatsApp message was delivered, read or failed, or an answer was rated.'),
    z.object({ ...eventBase, type: z.literal('conversation.updated'), conversation }),
    z.object({ ...eventBase, type: z.literal('conversation.deleted'), conversationId: text, channel: channelType }).describe('Someone deleted it, or it was kept as long as the bot keeps conversations. Delete your own copy too.'),
    z.object({ ...eventBase, type: z.literal('ticket.created'), ticket }),
    z.object({ ...eventBase, type: z.literal('ticket.updated'), ticket }),
    z.object({ ...eventBase, type: z.literal('ticket.commented'), ticket, entry: ticketEntry }),
    z.object({ ...eventBase, type: z.literal('meeting.updated'), meeting }),
  ]),
);

const eventTypes = z
  .string()
  .max(300)
  .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean))
  .pipe(z.array(z.enum(EVENT_TYPES)))
  .optional()
  .describe(`Any of ${EVENT_TYPES.join(', ')}, separated by commas. Left out: all that the key may read. Events about conversations, tickets and meetings also need the permission to read those.`);

const eventCursor = z.string().regex(/^\d{1,19}$/).optional().describe('Go on after this event. Left out: from now on.');

export const eventQuery = z.object({ after: eventCursor, types: eventTypes, bot: id.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
export const eventStreamQuery = eventQuery.omit({ limit: true });

export const eventPage = model('EventPage', 'Events, oldest first. Events are kept for seven days.', z.object({ items: z.array(botEvent), cursor: text.describe('Pass it as `after` next time, also when `items` is empty.'), more: z.boolean() }));

export const chatAppearance = model(
  'ChatAppearance',
  'How the chat looks unless the page says otherwise.',
  z.object({
    preset: z.enum(WEB_PRESETS),
    mode: z.enum(WEB_MODES),
    accent: text,
    layout: z.enum(WEB_LAYOUTS),
    corner: z.enum(WEB_CORNERS),
    draggable: z.boolean(),
    title: text,
    subtitle: text,
    avatarUrl: text,
    teaser: text,
    position: text.optional().describe('Where the closed chat starts, from the left and from the top of the page, such as `85% 40%`. Empty: in its corner.'),
    snap: z.enum(WEB_SNAPS).optional(),
    dragPart: z.enum(WEB_DRAG_PARTS).optional(),
    rememberPlace: z.enum(WEB_PLACE_MEMORIES).optional(),
    resizable: z.boolean().optional(),
    launcher: z.enum(['', ...WEB_LAUNCHERS]).optional().describe('Empty: the one the theme brings.'),
    launcherLabel: text.optional(),
    launcherUrl: text.optional(),
    avatarBusyUrl: text.optional(),
    avatarFit: z.enum(WEB_AVATAR_FITS).optional(),
    avatarShape: z.enum(WEB_AVATAR_SHAPES).optional(),
    launcherMotion: z.enum(WEB_LAUNCHER_MOTIONS).optional(),
    opening: z.enum(WEB_OPENINGS).optional(),
    backgroundUrl: text.optional(),
    hide: z.array(z.enum(WEB_PIECES)).optional(),
    openAfterMs: z.number().int().optional(),
    devices: z.enum(WEB_DEVICES).optional(),
    pages: z.array(text).optional(),
  }),
);

export const chatConfig = model(
  'ChatConfig',
  'What a page needs to show the chat of a bot.',
  z.object({
    bot: z.object({ id: text, name: text, description: text }),
    signIn: z.enum(['required', 'optional']).describe('`required`: only people your server opened a session for may chat.'),
    language: text,
    greeting: text,
    starters: z.array(text),
    features: z.object({ files: z.boolean(), rating: z.boolean(), history: z.boolean(), person: z.boolean() }),
    limits: z.object({
      message: z.number().int().describe('Characters in one message.'),
      files: z.number().int().describe('Files with one message.'),
      imageBytes: z.number().int(),
      fileBytes: z.number().int(),
      totalBytes: z.number().int().optional().describe('All files of one message together.'),
    }),
    privacyUrl: text.nullable(),
    appearance: chatAppearance,
  }),
);

export const chatStart = model('ChatStart', 'Opens a chat for a visitor nobody signed in.', z.object({ name: z.string().trim().max(120).default('') }));

export const chatSession = model('ChatSession', 'A pass to one chat. Keep `token` in the browser; it is worth nothing on another site.', z.object({ token: text, expiresAt: instant, signedIn: z.boolean(), name: text }));

export const chatConversation = model('ChatConversation', 'A conversation of the person in front of the page.', z.object({ id: text, status: conversationStatus, title: text, messageCount: z.number().int(), answering: z.boolean().describe('The bot is writing right now.'), createdAt: instant, lastMessageAt: instant }));

export const chatConversationQuery = pageQuery.extend({ cursor: markedCursor });

export const chatConversationPage = model('ChatConversationPage', 'The conversations of this person, the latest first.', z.object({ items: z.array(chatConversation), next: text.nullable() }));

export const chatSend = model(
  'ChatSend',
  'What the person wrote. With files, send it as multipart/form-data: this object under `message`, each file under `files`.',
  z.object({
    id: z.string().trim().regex(/^[A-Za-z0-9_-]{8,64}$/).describe('A new id for every message. Sending the same one again never answers twice.'),
    text: z.string().trim().max(WEB_MESSAGE_MAX).default('').describe('At most `limits.message` of the chat config, which the owner of the bot sets.'),
    conversationId: id.optional().describe('Left out: starts a new conversation.'),
    page: z.object({ url: z.string().max(2000).default(''), title: z.string().max(300).default('') }).optional().describe('The page the person is on. Its query string is dropped.'),
    locale: z.string().trim().max(20).default(''),
  }),
);

export const chatEvent = model(
  'ChatEvent',
  'What happens after a message is sent, and while the page listens.',
  z.discriminatedUnion('type', [z.object({ type: z.literal('conversation'), conversation: chatConversation }), z.object({ type: z.literal('message'), message }), activity, delta, z.object({ type: z.literal('done') }), streamError]),
);

export const chatRating = model('ChatRating', 'How good an answer was. `null` takes it back.', z.object({ rating: z.enum(['up', 'down']).nullable(), comment: z.string().trim().max(1000).default('') }));

export type ApiMessage = z.infer<typeof message>;
export type ApiConversation = z.infer<typeof conversation>;
export type ApiChatConversation = z.infer<typeof chatConversation>;
export type ApiBot = z.infer<typeof bot>;
export type ApiChannel = z.infer<typeof channel>;
export type ApiAnswer = z.infer<typeof answer>;
export type ApiTicket = z.infer<typeof ticket>;
export type ApiTicketEntry = z.infer<typeof ticketEntry>;
export type ApiMeeting = z.infer<typeof meeting>;
export type ApiBotStorage = z.infer<typeof botStorage>;
export type ApiExportEvent = z.infer<typeof exportEvent>;
export type ApiEventBody = z.infer<typeof botEvent>;
export type ApiChatEvent = z.infer<typeof chatEvent>;
export type ApiChatConfig = z.infer<typeof chatConfig>;
export type WhatsAppContent = z.infer<typeof whatsappContent>;
