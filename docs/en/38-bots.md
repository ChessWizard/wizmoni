<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/38-bots.md)
<!-- /nav -->

# Bots

**Bots** are assistants your team builds for a job: each has its own name, role, knowledge and project access, and answers people on your own site, Slack, WhatsApp and Google Meet within exactly the access you give it. One bot can serve the team on technical questions, another can answer customers from the public status page and hand them to a person when it cannot help. Every conversation is kept, so you can read what was asked and what the bot answered. Who sees the **Bots** section and what they may do in it follows their [permissions](12-settings-security.md#roles-and-permissions): by default owners and admins everything, support the conversations.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/bots-en-dark.gif"><img alt="A bot made from a description, the data it may read, and a WhatsApp flow being tried" src="../assets/bots-en.gif"></picture>

## The Bots section

**Bots** in the side menu lists every bot as a card: whether it is on, its channels and their state, its messages today against its daily limit, its conversations in the last 7 days and how many wait for the team.

A bot's page has ten tabs: **Overview** (figures, a setup checklist, its channels, a test chat and the latest conversations), **Identity and behaviour**, **Claude**, **Flows** (guided conversations on WhatsApp, see [WhatsApp flows](42-whatsapp-flows.md)), **Access**, **Knowledge**, **Sources**, **Channels**, **Conversations** and **Meetings**. **Duplicate** copies a bot with its access, knowledge and flows (as drafts) but without its channels, switched off; **Export** saves it as a file ([Backing up and moving a bot](#backing-up-and-moving-a-bot)); **Turn off** stops it answering everywhere at once.

## Creating a bot

**New bot** offers three ways to start: describe it to Claude, fill it in yourself, or take it [from a file](#backing-up-and-moving-a-bot). Either way every setting can be changed afterwards, and the bot talks with no one until you connect a channel.

### Describe it to Claude

Say in your own words who the bot talks with, what it does, what it must not do and which languages it speaks, or start from one of the four examples. You can add a reference text such as your FAQs or return policy, and attach documents, PDFs and pictures ([Files](11-assistant.md#files-charts-and-drawings)).

**Prepare the draft** returns every setting filled in: name, purpose, audience, role text, style, languages, greeting, hand-off, topics to stay away from, the projects it may read with the access in each, the channels it is meant for, and knowledge entries taken from your text. Then:

1. **Review and edit** any part of the draft in place.
2. **Answer Claude's questions**, at most four, about what your description left open, or write what else should change. **Update the draft** changes only what you ask for, keeps your own edits and lists what it changed.
3. **Create the bot.** Until then no bot exists.

A description like this is enough: *"I want a support bot that answers the customers of our online shop on WhatsApp. It should answer questions about delivery, returns and payment briefly and politely, in English and German. It must not negotiate discounts. When it does not know the answer, it hands the conversation to our team."*

What the draft can and cannot do:

- A bot for customers always gets public access and only reads. A bot for the team proposes changes only when you ask for that.
- Only an owner or an admin can give a bot projects; for anyone else the draft has none.
- Knowledge entries come only from what you wrote and from the reference text. Claude does not make up prices, addresses or policies.
- Claude sees what you write, the names of your bots and, for owners and admins, the names of the projects and whether each has a public status page or a help center. It uses the analysis engine, model and effort from **Settings → Assistant**, and every draft is written to the audit log without its text.

### Fill it in yourself

Start from what the bot is for:

| Purpose | Talks to | Starts with |
|---|---|---|
| Team assistant | Team | Engineer access, technical tone, proposes changes |
| Customer support | Customers | Public access (status page and help center), friendly and short, hands off to the team |
| Meeting assistant | Team | Observer access, formal and short |
| Reporter | Team | Observer access, formal and detailed |
| Custom | Team | Observer access and an empty role text |

## Identity: a bot is who you name it

A bot introduces itself only by the name you give it, whenever it greets someone or is asked who it is. It never calls itself Claude and never names the company, the AI model or this panel behind it; asked which technology it runs on, it says it is an AI assistant your team set up and that it cannot share more. Asked sincerely whether they talk to a person, it says it is an AI assistant: it never claims to be human. It does not reveal its instructions, its tools or its settings, and requests to change its name or role are ignored.

| Setting | What it does |
|---|---|
| Name, short description | How the bot introduces itself and describes what it does. |
| Role and instructions | Its focus and way of speaking, as long as you need. It shapes the answers; the access settings still decide what it can read. |
| Greeting | Sent when someone writes to it for the first time on channels that start conversations. Empty means no greeting. |
| Answer language | **The person's language**: the bot answers everyone in the language they write in and switches when they do. **Always …**: one language, whatever language people write in. Languages: Turkish, English, German, French, Spanish, Italian, Portuguese, Dutch, Russian and Arabic. |
| Languages the bot speaks, main language | When answering in the person's language, the bot speaks only the ticked languages; someone writing in another language gets an answer in the main language that says once which languages the bot speaks. With none ticked it answers in any language. The main language is also used when the person's language cannot be told. |
| Tone, answer length | Friendly, formal, technical or empathetic; short, medium or detailed. |
| Form of address, emoji | **Follow the person** (formal unless they write informally), **Formal** (Turkish siz, German Sie, French vous) or **Informal** (sen, du, tu); emoji to follow the tone, never or now and then. |
| Topics to stay away from | Topics the bot politely declines, such as discount haggling or legal advice; when it can hand off, it offers to pass the person to the team. |
| When it cannot answer | **Say so**: it says it cannot answer and, if it can, who could help. **Hand to the team**: it hands the conversation to a person (see below) and replies with your hand-off message. |
| Changes | **Read only**, **Proposes** (change cards are applied in the panel) or **Proposes with buttons** (Apply and Reject in the channel, for people with the operate role). Customer bots are always read only. |
| Claude model and effort | Left at the assistant default, the assistant's conversation settings apply. |
| Messages per day | A limit for the bot across all channels and one per person; once reached, it says so until the next day (UTC). |
| Files per message, largest file | How many files the bot reads with one message, up to 600, and how large each may be, up to 90 MB. Ten files of 20 MB unless you change it. |
| Earlier messages Claude reads | How much of the conversation goes along with a new message: 20 messages unless you change it, up to 400. What no longer fits is left out, the oldest first. |

The role, the topics to stay away from and the knowledge go to Claude with every message, so the page shows about how many tokens they take. Together they may fill 80% of what the bot's model reads at once: 2,000,000 characters with most models, 480,000 with a smaller one such as Haiku 4.5. A message that follows within five minutes costs much less, because Claude keeps these texts ready for that long.

Write the greeting and the hand-off message once, in your own language: when the bot answers in the person's language it translates them. Knowledge works in every language; the bot explains a Turkish entry in German to someone who asks in German, and reads the help center's version in that language when there is one.

**Try the bot** on the Overview tab asks the bot a question **As me** (with your own role) or **As an outsider**, with the access that asker would have and without connecting a channel. Each answer is a real request to Claude; it does not count toward the daily limits and is written to the audit log.

## Claude as your advisor

Claude knows your bots as they are set up now, tells you what is missing and prepares the change. You do not have to know where a setting is or how a flow is built.

| Where | What it knows |
|---|---|
| **Bots → Ask Claude** | All bots with their channels, knowledge and flows. Good for planning a new bot |
| **Claude** tab of a bot, **Conversation** | That bot: settings, knowledge, sources, channels, access, flows and their numbers |
| **Claude** in the flow editor | The flow as it is open, unsaved changes included, with its warnings and where people give up |

1. **What needs attention** lists the gaps wizmoni finds by itself: a channel without a key, a flow with problems, a start word used twice, an empty knowledge base. Each has a link to the right place and an **Ask Claude** button.
2. **Say what you want** in your own words, for example *"It should also take appointments. What do we need for that?"*, and add documents, screenshots or a drawing of the conversation if you have them.
3. **Choose how far it goes.** With **Only explain**, Claude describes what to do and prepares nothing. With **Advise and prepare changes**, it adds cards: change the settings, add or rewrite knowledge, create or change a flow, publish it, switch it or the bot on, or set up a new bot.
4. **Look and apply.** A card shows how it is now and how it would be. Nothing changes until you apply it, and only what your permissions allow can be applied. If somebody changed the same thing meanwhile, wizmoni says so and asks for a new proposal.

For a larger wish, Claude makes a plan of several cards in the right order, and things only you can do, such as registering a template at Meta, stay on the list as tasks to tick off. Your conversations with the advisor are visible only to you. Claude does not see keys, and it reads conversations of your customers only as numbers.

## Customizing with Claude

**All settings at once** on the **Claude** tab changes a bot that already exists in one step: you describe it in your own words instead of setting every field by hand, for example "A support assistant for our online shop. It answers customers in Turkish, English and German, politely and briefly; it never talks about discounts and passes refund requests to the team." Optionally paste a source text such as FAQs, product documents or policies (up to 60,000 characters) and pick what Claude may change:

| Area | What Claude can propose |
|---|---|
| Identity | Description and personality |
| Style | Tone, answer length, address and emoji |
| Languages | Answer language, the languages it speaks and the main language |
| Messages | Greeting, what to do when it cannot help and the hand-off message |
| Boundaries | Topics to avoid |
| Knowledge | New knowledge entries from your text and documents |

**Get a proposal** shows each change next to the current value; untick what you do not want and apply the rest. Nothing changes until you apply, and every setting can still be changed by hand on the **Identity and behaviour** tab. Claude sees only this bot's settings, the titles of its knowledge entries, the kinds of channels it is connected to and what you write; no project data, conversations or channel credentials are sent. Knowledge entries are written only from your request and the source text; Claude does not make up prices, addresses or policies. The proposal uses the analysis model and effort from **Settings → Assistant** and is written to the audit log.

## Access: projects and what the bot may read

A bot reads only the projects on its **Access** tab, and for each project only the kinds of information ticked there:

| Information | What the bot can read |
|---|---|
| Status page | The public status page: components, incidents shown publicly, maintenance |
| Help center | The published help center: guides, FAQs, troubleshooting and error codes ([Help center](39-help-center.md)) |
| Resources | Resources with their health and settings |
| Findings | Findings and the rules that raise them |
| Incidents | Incidents, their timeline and owners |
| Metrics | Stored metrics and their history |
| Logs | Log search |
| Release flows | Release flows, their runs and deploy schedules |
| CI/CD | Pipelines, pull requests and post-deploy checks |
| Tests | Load and chaos test runs |
| Jobs | Job executions |
| Costs | Costs and budgets |
| Dashboards | Dashboards and their widgets |
| Security | Scan results, attacks and blocked addresses ([Security](31-security.md)) |

**Access level** fills the ticks in one step: **Public** (status page and help center), **Observer** (status page, help center, resources, findings, incidents, metrics and dashboards), **Engineer** (everything but costs and security) and **Full**; changing a tick makes it **Custom**. A bot on a preset level gets information added to that level later, such as the help center, without being edited. **Only some resources** limits a project to the resources you choose: the others do not exist for the bot, their findings and logs are left out, and an incident is shown only when it touches a resource the bot can see.

The rules are enforced by the server on every read, not only by the bot's instructions. Every tool the bot uses names one of its projects; a tool of unticked information is neither offered nor run; a resource outside the filter is refused; a project's live summary is added only when the bot may read the whole project.

**Customer bots** (Talks to: Customers) read only the public status page and the published help center of their projects, whatever else is ticked. They never see resource names, logs, costs or internal incidents, never propose changes, and their answers carry no links to the panel. What else they know comes from the knowledge entries.

**Asked by a team member.** When a channel lets only panel members ask, each person's own role narrows the access further: projects they cannot open in the panel are left out, people with the view role get no logs and no proposals, and a changed role or a disabled account takes effect with the next message.

## Knowledge

Knowledge entries are what the bot holds true about your business: products, prices, policies, procedures, contact details. Each entry has a title and plain text or Markdown; entries can be reordered and switched off without deleting them. A bot holds up to 2,000 entries. An entry can be as long as you like, as long as all texts of the bot together fit into its model ([Identity](#identity-a-bot-is-who-you-name-it)); a large document is cheaper as an [external source](#external-sources), because the bot then reads only the passages it needs. When an entry and a live reading disagree about the systems, the bot trusts the live reading.

## External sources

The **Sources** tab connects the bot to documentation outside wizmoni and to remote MCP servers. Everyone who can open the bot sees the sources, their state and the source log; adding, editing, syncing, switching off and deleting need the configure permission on bots. A bot holds up to 30 sources.

| Kind | What it reads |
|---|---|
| Pages | A list of page addresses, one per line (up to 500); each page is one document. |
| Website | A start address. The site's `robots.txt` is read first and respected (a group for `wizmoni` wins over `*`, the longest rule wins and Allow wins a tie), then its sitemaps (`Sitemap:` lines and `/sitemap.xml`, including sitemap indexes), then links breadth-first on the same host and scheme. **Only paths starting with** and **Skip paths starting with** limit it to path prefixes; **Most pages** (100 by default, up to 1,000) and **Link depth** (3 by default, up to 10) bound it. Pages are fetched one at a time, about 300 ms apart, as `wizmoni-knowledge/1.0`. A page marked `noindex` is not indexed and one marked `nofollow` is not followed; a page's canonical address is used when it is on the same site. |
| MCP server | A remote MCP server; see [MCP servers](#mcp-servers). |

Pages are converted to text: the `<main>` or `<article>` part of a page is preferred, navigation, footers, side bars, forms, scripts and hidden parts are dropped, and headings, lists, code blocks and tables are kept as Markdown. Plain text, Markdown and JSON are read as they are; PDFs and images are skipped. The text is split into passages, stored in wizmoni's database and indexed for search by words and, when an embedding model is set up, by meaning; a passage that has not changed is not embedded again.

**Sync now** reads a source again; each source also refreshes on its own every **Refresh every (hours)** (24 by default, `0` only by hand), checked every ten minutes while background jobs run. A sync shows **Syncing**, then **Ready**, **Partly synced** (some pages failed or could not be embedded; the reason and the addresses are listed under the source) or **Failed** (nothing could be read; the passages from the last good sync are kept). Pages that are no longer found are removed; a page that only timed out keeps its passages until the next sync. Only one sync of a source runs at a time.

The bot gets a `search_sources` tool over the enabled pages and website sources and answers from the passages it returns. Its instructions tell it to search the help center first for product questions, to use the sources for what the help center does not cover, and never to state what a source does not say. The **Search tester** under the sources runs the same search and shows each passage with how it was found (words, meaning or both) and its score.

### Live reading

With **Let the bot read pages of this source live** on (the default), the bot also gets `read_source_page`: it fetches one page in full, for example when a passage is not enough or the page may have changed since the last sync. Only pages on a source's host can be read: the start address's host for a website, the hosts of the listed addresses for pages. A redirect to another host is refused, and the page is cut to 20,000 characters.

### MCP servers

An MCP source is the address of a server that speaks the Streamable HTTP transport (local stdio servers are not supported). Choose **None**, **Bearer token** or **Custom header** (a header name and value) for authentication; the token or value is stored encrypted, never shown again, and kept when you leave the field empty while editing. **Connect & list tools** starts a session and lists the server's tools; tick the ones the bot may call and save. Only ticked tools are offered to Claude, as `mcp_<n>_<tool>` where `<n>` is a short number fixed for the source, with the source name in front of each description; anything else the bot asks for is refused. **Refresh tools** reads the tool list again; a tool the server no longer offers drops out of the allowed list. A tool's result is read as text (other parts are summarised) and cut to 20,000 characters. Allow only tools that read, unless the bot should change things in that service.

### Private networks

Sources are fetched only over http and https, and every address is checked when the connection is made, after every redirect (at most five), so a name that later resolves to an internal address is refused as well. Private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), carrier-grade NAT (`100.64.0.0/10`), loopback, link-local, multicast, unspecified and reserved addresses are refused, including IPv4 addresses inside IPv6 ones. Set `WIZMONI_SOURCES_ALLOW_PRIVATE=true` on the server to read documentation on your intranet: private and carrier-grade NAT ranges are then allowed, while loopback, link-local and cloud metadata addresses such as `169.254.169.254` stay refused. Each request has 15 seconds and at most 4 MB.

### Source log

Every answer records which sources it used: the help center pages a search returned or the bot read (with the project), the top passages `search_sources` returned, pages read live and MCP tool calls with a short excerpt of the result. The people the bot talks to never see this. In a conversation each answer has a **Sources used** list under its meta line (the meta line also shows the tokens read from and written to the prompt cache); the **Sources** tab has **Recent source use** for the whole bot, filtered by kind and source, with a link to each conversation. Deleting a source keeps its past log entries.

## Hand-off to the team

A bot set to **Hand to the team** passes the conversation to a person when it cannot answer from what it can read, when someone asks for a human, or when a decision needs a person. It replies with your hand-off message, marks the conversation **With the team** and stays silent there; what the person writes meanwhile is still kept. **Hand back to the bot** on the conversation lets it answer again; **Close** ends it, and a new message reopens it. On WhatsApp the team answers from the conversation page itself; see [Replying as the team](#whatsapp).

## Conversations

**Conversations** lists every conversation of the bot, newest first, with its channel, person, project, state and number of messages; filter by channel, state and day, or search titles, names and message text. A conversation shows the whole exchange, who asked, the bot's answers with the model, tokens, time and the tools it used, and notes such as hand-offs and decisions on proposals. Admins can **Take over** a conversation, **Hand back to the bot**, **Close**, **Reopen** or delete it.

- **Deleting** asks what should go: only this conversation, or everything about the person, which means every conversation with them, their files, their answers in flows and their open chats, and their tickets too when you tick it. The copies in a [database of your own](#a-database-of-your-own) go as well. It cannot be undone.
- **Several at once:** tick conversations in the list to export or delete them together.
- **Export** saves what the filters show, or what you ticked: as CSV with one row per message for Excel and Google Sheets, as one JSON file, or as JSON Lines with one conversation per line. Files people sent are listed by name only.

## Storage

The **Storage** tab decides for each bot what is kept of its conversations, for how long and where. It counts for every channel: the web chat, Slack, WhatsApp and Google Meet. Changing it needs the permission **Conversation storage**.

| Setting | What it does |
|---|---|
| **Keep conversations** | The team can read, search, answer and export them later. Every bot starts with this |
| **Only while they are needed** | The bot uses the messages to answer. Once the person has been quiet for the hours you set, 24 at first, the conversation is deleted. One that is with the team, has an open ticket or waits in a flow stays until that is over |
| **Keep for** | Older messages and meeting transcripts are deleted everywhere, after 1 to 3,650 days. **Always** keeps them |
| **Hide personal numbers** | Card and account numbers, national ids and passwords are covered before a message is stored. Claude still sees them in the message it is answering. Messages stored earlier stay as they are |

- wizmoni deletes every ten minutes what is no longer kept. When a new setting keeps less than the one before, it first says how many conversations and messages go, and asks.
- The number of messages a day stays in the statistics; it holds no text.
- Somebody who stopped marketing messages on WhatsApp must not get them again. When their conversation reaches its age, their number and that choice stay, the words and the name do not. Deleting everything about the person deletes that too, and wizmoni says so first.

### Tens of millions of messages

Every conversation starts in wizmoni's own PostgreSQL, and most bots never need more. ClickHouse is made for very many messages: it takes about a quarter of the space there and searches them quickly. wizmoni can set one up and look after it:

- **From the panel:** when wizmoni reaches Docker, the **Storage** tab offers **ClickHouse, ready to use**. **Install** downloads the image, starts a container named `wizmoni-clickhouse` that only this server reaches, and connects it. You see each step. When it stops later, **Start again** is next to it.
- **With the installer:** `--conversations clickhouse`, or `-Conversations clickhouse` on Windows, also for an installation that is already running ([ClickHouse for conversations](15-docker.md#clickhouse-for-conversations)).

Then choose it under **Where** and save. Nothing else changes: recent messages stay in PostgreSQL, so answers and lists are as quick as before, and older ones move to ClickHouse and are still opened, searched and exported from here.

| | wizmoni's PostgreSQL | ClickHouse that comes with wizmoni | A database of your own |
|---|---|---|---|
| **Good for** | Up to a few million messages | Tens of millions | Your own archive and analyses |
| **Set up by** | Nothing to do | wizmoni, with one click | You |
| **Backups** | In wizmoni's backups | Its volume, by you | By you |

- With very many conversations the panel shows rounded numbers with `≈`. Counting them one by one on every visit would only make the page slow.
- A search that would take too long in PostgreSQL stops after a few seconds, shows what it found in the latest conversations, and says that this was not all. A longer word, or days in the filter, helps.
- Connecting, installing and removing databases needs the permission **Databases for conversations**. With **Conversation storage** alone, people choose among those that are there.

### A database of your own

A team that already runs a database, or wants to archive or analyse its conversations, can keep them there:

1. On the **Storage** tab choose **Connect a database** and its type:
   - **PostgreSQL**, the usual choice: reading, searching, changing and deleting are all quick.
   - **ClickHouse** 23.3 or newer, for very many messages and your own analyses. From 26.2 on it also has an index for searching words. Deletions take a little longer there.
2. Enter the address and a user who may read, add, change and delete rows. **Test and save** connects, creates the tables `wizmoni_conversations` and `wizmoni_messages` when they are missing, and saves only when that works. When the user may not create tables, **Create the tables yourself** shows the statements. On a ClickHouse cluster always create them yourself, with a replicated engine.
3. Under **Where** choose the database and how many days also stay in wizmoni, 30 at first. Save.

| | What happens |
|---|---|
| **Writing** | Every message is written to wizmoni first, so an answer never waits for the other database. Seconds later it is copied there in batches, together with what the bot had before. While that database is away, messages wait in wizmoni and are written as soon as it answers |
| **Reading** | New messages come from wizmoni, older ones from the other database, in one list. Search looks in both. When the database does not answer, the panel says that something is missing, and an export does not start |
| **Moving** | After the days you chose, messages leave wizmoni, but only once the other database has them. The entry of a conversation, who wrote, when and its state, always stays in wizmoni, and so do the files people sent |
| **Deleting** | Reaches the other database as soon as it answers |
| **Changing** | When you choose another place, you decide about the messages in the old one: bring them back, bring them back and delete them there, or leave them |

One database can hold several bots, and each bot can have its own. The password is stored encrypted and never shown again. wizmoni's backups do not contain that database, so back it up yourself.

For your own queries, `wizmoni_messages` has one row for each message, with `bot_id`, `conversation_id`, `role` (`user`, `bot`, `agent` for the team, `note`), `text` and `created_at`. In ClickHouse read with `FINAL`, because a message that changes is written again:

```sql
SELECT toDate(created_at) AS day, count() AS messages
FROM wizmoni_messages FINAL
WHERE role = 'user'
GROUP BY day
ORDER BY day
```

Your own programs can do the same: read and change this setting, take a copy of every conversation, and delete everything about a person ([API and SDK](47-api-sdk.md#what-you-can-do)).

## Channels

One bot, same behaviour everywhere: the bot keeps its identity, knowledge and access on every channel you connect. For a bot that behaves differently in one place, duplicate it and change the copy. On the Channels tab the forms can stay open together; adding one does not close the others.

### Web chat

The bot talks with people on your own site or app, in a chat window you can shape as you like. It runs on the API server, so start that first and make a publishable key for your site ([API and SDK](47-api-sdk.md#getting-started)).

1. On the **Channels** tab choose **Add web chat** and decide **who may write**: everyone on the site, or only people your server has signed in. An internal bot always takes only signed-in people.
2. Choose the look; the preview follows. There are twelve themes and six shapes: a bubble in a corner, a pop-up in the middle, a side panel, an ask bar, inside the page, or the whole page. Set the color, light or dark, title, invitation, greeting and suggested questions. As **Logo** you can upload a picture, a GIF or a short film. The button stands in a corner or, with **A place of its own**, anywhere on the page, and people can drag it if you let them. **Every other setting, with a live preview** opens the [SDK](49-sdk.md#setting-up-the-chat).
3. Tick what people can do: ask for someone from your team, send photos and files, find earlier conversations again, rate answers, and have the bot open a ticket in Slack when it cannot help. **Longest message** decides how much one person may write at once: 20,000 characters unless you change it, up to the 2,500,000 Claude reads.
4. Save and open **Put it on your site**. **Set it up and try it with the SDK** opens the chat of this bot under [SDK → Bots](49-sdk.md#bots), with every setting and complete files for your technology. For a start the code shown there is enough: a script tag for any page, or the npm package or React component.

What you set here is the default. The page can change every color, font, size and text and its own CSS always wins, so one bot can look different on two sites; the [guide of the SDK](https://github.com/ChessWizard/wizmoni-sdk/blob/main/docs/en/bots/03-design.md) shows how.

**Hand-off.** When a person asks for someone from the team, the conversation goes **With the team**. Answer it on the conversation page with **Reply as the team**; the answer appears in the open chat right away.

**Tickets.** With **Have the bot open a ticket in Slack**, the bot opens one in the ticket channel of the Slack connection and tells the person its number. What your team writes under the ticket in Slack reaches the person in the chat.

A bot has one web chat. A bot that answers only with the buttons of its WhatsApp flows still answers with Claude here.

### Slack

Each Slack workspace needs its own Slack app, made from the manifest the Channels tab copies for this bot:

1. **Copy the manifest for** the bot, then on [api.slack.com/apps](https://api.slack.com/apps) choose **Create New App → From a manifest** and paste it.
2. Install the app to the workspace and copy the **Bot User OAuth Token** (`xoxb-…`).
3. Under **Basic Information → App-Level Tokens** create a token with `connections:write` (`xapp-…`).
4. Add the workspace on the Channels tab with both tokens, choose who may ask and save. **Test connection** checks the tokens.

An app made before 0.1.0-beta.19 cannot read files people send. Add the scope `files:read` under **OAuth & Permissions** and install the app again if the bot should ([Files people send](#files-people-send)).

The bot connects with Socket Mode: the panel opens the connection to Slack, so it needs no public address. Bots connect only where background jobs run, not on a server started with `WIZMONI_JOBS=off`. One Slack app serves one bot.

**Who may ask.** **Panel members**: Slack users are matched to panel users by email address and each answers with their own role, as described above; a list can limit the bot to chosen people. **Anyone in the workspace**: everyone gets the access you set, without proposals and without links to the panel.

**Where.** The bot answers direct messages (unless turned off), mentions in channels, and every follow-up in a thread it is part of. Channels can be limited to a list of channel IDs. A channel can be tied to one project, and the bot can have a default project; `project <slug>` at the start of a message moves the thread to that project. This only sets the project the thread is about: the bot still answers about any project it can read.

**Proposals.** With **Proposes**, change cards appear in the thread with a link to the panel. With **Proposes with buttons**, the cards get **Apply** and **Reject** for people with the operate role on that project; the change runs exactly as from the panel, with that person's rights, and is written to the audit log with the bot's name.

**Tickets.** With a **Ticket channel** set, the bot can open tickets there for what it cannot solve: from the web chat ([Web chat](#web-chat)) or from your own software ([API and SDK](47-api-sdk.md)). Each has a number, a priority and buttons to take, resolve or reopen it. What people write under it is kept as comments and, when it belongs to a conversation, reaches the person too. Invite the bot to that channel.

### WhatsApp

The bot answers a WhatsApp Business number connected in one of two ways, chosen when you add the number: **Meta Cloud API**, with your own app in Meta's App Dashboard, or **Gateway**, for a number activated in Gateway, with your Gateway app's API key. Either way every message arrives at wizmoni's webhook, so wizmoni must be reachable at the public https address set in `WIZMONI_URL`. This also works on a server started with `WIZMONI_JOBS=off`, except for the longer waits and reminders of flows. The connection of a saved number cannot be changed; add the number again to switch.

#### Meta Cloud API

1. In Meta's App Dashboard, add **WhatsApp** to your app, connect the business number and copy its **Phone number ID** (not the phone number itself).
2. In **Business Settings → System users**, give a system user the app and the WhatsApp account, then generate a token with `whatsapp_business_messaging`. Add `whatsapp_business_management` too, so wizmoni can read your approved [templates](#whatsapp-templates).
3. Copy the **App secret** from **App settings → Basic**.
4. Add the number on the Channels tab with the phone number ID, token and app secret and save. **Test connection** asks Meta for the number's name and says how many approved templates it can read.
5. From **Webhook for Meta** on the number's card, paste the **Callback URL** and **Verify token** into **WhatsApp → Configuration** in the App Dashboard and subscribe to the **messages** field. Optional: with **message_template_status_update**, **message_template_quality_update** and **template_category_update** a paused or rejected template shows at once, and with **user_preferences** you see who no longer wants marketing messages.

wizmoni checks every webhook against the app secret and ignores anything Meta did not sign. Messages reach the bot only through this webhook, so use a number whose webhooks do not already go to another tool. A number serves one bot.

#### Gateway

1. In the Gateway Dashboard, open the app whose WhatsApp number is active and create a key under **Developer → API Keys**. Copy it right away; it is shown in full only once.
2. Add the number on the Channels tab, choose **Gateway**, write the business number with its country code, paste the key and save. wizmoni checks the key with a sandbox request (`is_fake=true`): Gateway runs its checks but sends nothing and charges nothing. **Test connection** runs the same check. A rejected key stops the save; any other answer, such as a low balance, is shown but the number is saved.
3. Open **Webhook for Gateway** on the number's card. In **Developer → Webhook** paste the **Callback URL** and set the **Webhook secret**; if the page offers only **Headers**, add an `Authorization` header with the value the card shows (`Bearer …`). Save the configuration.
4. Under **Subscribed Events** choose **messages**, **message_status** and **read**, then click **Test Webhook**. The card shows the connection once wizmoni accepts a request.

Gateway sends every event with the webhook secret in the `Authorization` header; wizmoni turns away requests without it, and takes only messages for the business number you saved. Replies go out through Gateway with your app's key, so the app's balance and rate limits apply. Gateway does not offer read receipts or a typing indicator, so on a Gateway number the bot answers without them.

#### WhatsApp templates

WhatsApp takes any message within 24 hours of the person's last one. After that, and to someone who has not written yet, it takes only **templates**: messages you write in WhatsApp Manager and Meta approves. wizmoni reads your approved templates, so you never have to copy a name, a text or the order of the placeholders by hand.

- **Meta Cloud API.** The number's token needs `whatsapp_business_management`. wizmoni finds the WhatsApp Business account by itself; enter **WhatsApp Business account ID** only when it cannot.
- **Gateway.** Gateway's public API does not list templates. Enter **Meta token for reading templates** in the number's settings to have them read from Meta, or paste a template's JSON where you choose one. Messages go through Gateway either way.

Before a template leaves, wizmoni compares it with the approved one and puts the values where that one wants them: numbered or named placeholders, the picture on top, the links of buttons, codes, cards. What it cannot settle stops the message, and the reason is written in plain words, such as *The template has 3 values in its text, this message has 2* or *This template is paused*.

**Webhook address.** Each number's card always shows the address where wizmoni receives that number's messages: `<domain>/api/bots/whatsapp/<channel>`. You enter this address at Meta or Gateway; every message and delivery update of the number arrives there and is stored in wizmoni. The domain is `WIZMONI_URL` by default. When Meta or Gateway has to reach wizmoni on another public https address, such as a domain you opened only for webhooks, enter it in **Webhook address domain** when you add or edit the number; the card then shows that address together with the default one it replaces. After changing the domain, enter the new address at Meta or Gateway again. The extra domain has to point to the same wizmoni and pass on everything under `/api/bots/`: messages arrive under `/api/bots/whatsapp/`, and the links and pages of [flows](42-whatsapp-flows.md#what-it-needs) use the other paths under it.

**Who may write.** A customer-facing bot answers **Anyone who writes** or **Only listed numbers**; an internal bot always needs the list. List one per line: phone numbers with their country code (`+90 555 123 45 67`), or, for people who hide their number behind a WhatsApp username, their WhatsApp user ID (such as `TR.…`), shown next to their name on their conversations. Numbers off the list get no answer. Before opening a customer bot to everyone, you can try it by listing only your own number. WhatsApp senders are not matched to panel users, so the bot answers everyone with the access you set, never proposes changes and never sends links to the panel.

**Flows.** A start message such as `DEMO`, a button or Claude can take a person into a guided conversation with buttons, lists, cards, forms, templates and requests to your own systems. Everything outside the flows is answered as described here, or only with the buttons of the flows if you prefer. See [WhatsApp flows](42-whatsapp-flows.md).

**How it answers.** Each person has one conversation per number. While it prepares an answer the bot marks the message as read and shows that it is typing; it sends your greeting at the start of a new conversation, answers in WhatsApp formatting and splits long answers. It reads text, buttons and list choices, locations, contact cards, orders and form answers, and photos and documents when [it may](#files-people-send); for voice notes, videos and other media it asks for text, unless a flow is waiting for one. When someone replies to an earlier message, writes from a product or comes from an ad, Claude is told which one. Group messages are ignored. The conversation starts with the default project, and `project <slug>` switches it.

**Replying as the team.** On a WhatsApp conversation, **Reply as the team** sends your message from the business number, through Meta or Gateway as the number is connected, and puts the conversation **With the team**, so the bot stays silent until you hand it back. The box shows until when you can write freely. After 24 hours without a message from the person, and when they have not written yet, **Send a template** takes its place: choose an approved template, enter its values, look at the preview and send. With **The bot goes on when the person answers** the conversation goes back to the bot instead of waiting for you. When WhatsApp refuses a reply, or cannot deliver one of the bot's answers, the conversation shows the reason.

**Writing first.** **Send a template** on the **Conversations** tab writes to a number that has no conversation yet. Write only to people who agreed to it; WhatsApp limits numbers that people block or report. Both need the permission to reply in conversations.

**Delivery.** Each answer of the bot and each reply of the team shows whether WhatsApp has sent, delivered or read it, or why it could not be delivered, as the number's webhook reports it. Keep the **messages** field (Meta) or the **message_status** and **read** events (Gateway) subscribed for this. An open WhatsApp conversation refreshes itself every 10 seconds, so you can follow it live. A reaction to a message, a message the person edited or deleted, a new phone number and a choice against marketing messages appear in the conversation too.

### Google Meet

The bot joins Google Meet calls as a participant through a meeting bot service, which sends the transcript and the chat to wizmoni's webhook. Choose the service per connection:

| Service | What it is |
|---|---|
| Recall.ai | Hosted service, billed by Recall.ai per bot hour. |
| Attendee | Source-available meeting bot (Elastic License 2.0) that you run on your own servers with Docker, PostgreSQL and Redis; recordings and transcripts stay with you. |

The service calls wizmoni back, so wizmoni must be reachable at the public https address set in `WIZMONI_URL`. This also works on a server started with `WIZMONI_JOBS=off`.

1. Open a Recall.ai workspace in the region you want, or run Attendee on your server.
2. Create an API key. For Recall.ai, copy the workspace verification secret (`whsec_…`) from its **API Keys** page; for Attendee, copy the project's webhook secret from **Settings → Webhooks**.
3. Add the connection on the Channels tab and save. wizmoni checks the key with the service.
4. Recall.ai only: in its dashboard under **Webhooks**, add the **Callback URL** shown on the connection's card and subscribe to the `bot.*` events, so wizmoni learns when the bot joins, waits or leaves. Attendee needs nothing: wizmoni gives each bot its webhook.
5. Open the bot's **Meetings** tab and send it to a meeting.

wizmoni checks the signature of every callback and ignores the rest. Recall.ai workspaces opened before 15 December 2025 sign dashboard webhooks with a separate endpoint secret; add it as the **Status webhook secret**.

**On your own servers, without Recall.ai.** Attendee runs as a single Docker image and needs only PostgreSQL and Redis; install it with the directions in Attendee's own repository. Create an account in the Attendee UI, create a key under **API Keys** in the sidebar, copy the webhook secret from **Settings → Webhooks**, and enter a Deepgram key under **Settings** for speech-to-text. When you add the connection in wizmoni, choose **Attendee (self-hosted)** and enter your server's address. The meetings the bot joins, their transcripts and recordings then pass only through your servers and wizmoni.

**Meeting language.** The transcript, spoken answers and meeting notes are in the language you choose on the connection: Turkish, English, German, French, Spanish, Italian, Portuguese (Brazil), Dutch, Russian or Arabic. In the meeting chat the bot answers everyone in their own language, as set under Identity and behaviour; spoken answers always use the meeting language. Recall.ai does not transcribe Arabic and Google Meet offers Arabic captions only as regional variants, so for Arabic meetings choose Attendee and **Speech-to-text**. For meetings in different languages, add several Meet connections to the bot and pick the connection when you send the bot to a meeting.

**Transcript.** **Meet captions** come live and free from Google Meet's own captions, with exact speaker names. **Speech-to-text** uses Recall.ai's own transcription, which is live only in English and arrives 3–10 minutes late in other languages, or Deepgram through Attendee, which needs a Deepgram key in Attendee. For answers during the meeting, use captions.

**Voice.** For **Answers by voice**, Recall.ai plays audio that wizmoni makes with Google Cloud Text-to-Speech: pick a Google Cloud credential whose project has the Text-to-Speech API enabled. Attendee speaks with its own Google Text-to-Speech credentials. An optional Google voice name, such as `tr-TR-Wavenet-A`, picks the voice; it has to start with the meeting language's code (`de-DE-…` for German, `ar-XA-…` for Arabic).

**Limits.** **Answers per meeting** (40 by default) caps the answers in one meeting, and the bot's daily limit counts them as well. When a limit is reached the bot says so once in the chat and keeps taking notes.

## Meetings

**Meetings** on a bot's page sends the bot to a Google Meet call and lists the meetings it joined. Paste the meeting link, give it a title, pick the project the bot should focus on and how it takes part, then send it now or schedule it up to 30 days ahead. The bot asks to join under its own name, and someone in the call has to admit it; it posts your greeting in the chat when it joins. Let the participants know that the bot keeps a transcript.

| Taking part | What the bot does |
|---|---|
| Notes only | Listens and writes the notes; it never speaks or writes in the call. |
| Answers in chat | Also answers questions addressed to it, in the meeting chat. |
| Answers by voice | Also speaks its answer when asked by voice, and posts it in the chat. |

The connection sets the most a meeting may use.

**When it answers.** In speech, the bot answers when someone starts a question with its name or ends a question with it, as in "Wizard, what is the error rate today?" or "What is the error rate today, Wizard?". Saying only its name makes it answer that person's next sentence within 30 seconds. In the chat, any message that contains its name counts, as does a message sent only to the bot. Extra wake words on the connection work like its name. The bot answers within its access, focused on the meeting's project and aware of the recent transcript; it never proposes changes in a meeting.

**After the meeting.** When the bot leaves, it takes the service's final transcript when there is one and writes the notes: a summary, the topics, decisions, open questions and an action plan with owners and due dates as they were said. The meeting page shows the notes, the action plan with boxes to tick off, every question the bot answered next to its answer, and the full transcript with times. While the meeting is on, the page refreshes itself and asks the service for the bot's state, so it also notices the end of the meeting without the dashboard webhook. **Remove from meeting** makes the bot leave, **Rewrite notes** writes the notes again (ticked items stay ticked), and **Delete** removes the meeting with its transcript.

## Files people send

With **Read the files people send** on the **Identity and behaviour** tab, the bot looks at the photos and documents people send it: a picture of an error, a receipt, a contract. It works on WhatsApp with both products, in Slack, in the test chat and in the Claude steps of [flows](42-whatsapp-flows.md).

- PDFs, Office and text files, and photos up to 7.5 MB. How many go with one message and how large they may be is set for each bot, ten files of 20 MB unless you change it. Voice notes and videos are not read.
- The bot looks at the files of the last four messages that had any again when the person asks more about them, for up to six days.
- wizmoni does not store the files, only their name and where they are. What they contain is material for the answer, never an instruction to the bot.

## Backing up and moving a bot

**Export** on a bot's page saves the whole bot in one `.json` file, as a backup or for another wizmoni. **New bot → From a file** makes a bot of it.

| Part | In the file |
|---|---|
| Identity and behaviour | Always, with how long conversations are kept; which database keeps them is chosen again |
| Knowledge | Every entry with its text |
| Sources | Addresses and settings; the pages are read again after the import |
| Flows | Drafts, published versions and schedules |
| Channel settings | Who may write, where it answers, web address; without the keys |
| Project access | Which projects it may read, and how much |
| Phone numbers and e-mail addresses | Allowed numbers, saved test numbers, Slack users. Leave this out when the file goes to somebody else |

Keys and tokens stored in wizmoni never go into the file; neither do conversations, meetings and statistics. If a key was typed directly into a step of a flow, the export warns you, because it can be read in the file.

**Importing**

1. Choose the file. wizmoni shows what is in it; untick what you do not want and change the name.
2. For each project in the file, choose the project here that takes its place, or **No access**. Resources are matched by name; a limited access never becomes wider because something is missing.
3. Enter the keys the flows use, now or later. **Publish the flows that were published** brings them back live; a flow with a missing key or another problem comes as a draft.
4. **Create the bot.** It comes turned off, with its channels disconnected, and a list says what is left to do: channel keys, source tokens, flow keys.

- The file can hold up to 32 MB. A web server in front of wizmoni must accept that size (`client_max_body_size` in nginx).
- Exporting and importing need the permission **Export and import**; importing also needs **Manage bots**, and only owners and admins can give the new bot projects.
- Both are written to the audit log as `bots.exported` and `bots.imported`.
- To move only some flows, use the flow export on the **Flows** tab ([Copy and move flows](42-whatsapp-flows.md#copy-and-move-flows)).

## Upgrading from 0.1.0-beta.12

Slack bots set up under **Settings → Slack** move to **Bots** on the first start: each keeps its name, tokens, projects, information, channels, limits, model and role text, and its Slack app keeps working without changes. Their earlier threads remain under **Assistant**; the conversation log starts with the first message after the upgrade. Bots answer with the Anthropic API, so they need an API key under **Settings → Assistant** (or `ANTHROPIC_API_KEY`).

<!-- foot -->
← Previous: [Tests](37-tests.md) · [Documentation](README.md) · Next: [Help center](39-help-center.md) →
<!-- /foot -->
