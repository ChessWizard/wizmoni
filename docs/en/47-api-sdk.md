<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/47-api-sdk.md)
<!-- /nav -->

# API and SDK

Use what wizmoni can do from your own software. Bots are the first feature that is open to it: show a chat on your site, send WhatsApp messages and open Slack tickets from your server, or bring the notes of a meeting into your own system. The SDK [`@wizmoni/sdk`](https://github.com/ChessWizard/wizmoni-sdk) does this for Node.js, browsers and React; from any other language you call the same API directly.

| Part | What it does |
|---|---|
| Console | Where you set up the bots, the keys and the look of the chat. Your software never talks to it. |
| API server | A program of its own on port 3201 that answers the SDK. It is in the same image and uses the same database, so a busy site never slows the console down, and you can run as many copies as you need. |
| SDK | The same for every feature: one package with a section for each. For bots it has a client for your server, the chat for your pages and a React component, all typed. |

## Getting started

**1. Start the API server.** Set `WIZMONI_API=on` in `.env` next to `compose.yaml` and run `docker compose up -d`. **Settings → API** shows **Running** after a few seconds, and **Check the address** tells whether your browser reaches it. Addresses, proxies and more copies are described in [Running on a server](15-docker.md#the-api-server).

**2. Create a key** under **Settings → API → New key**: a publishable key for a page, a secret key for a server.

**3. Use it.** The **SDK** page of the console is the quickest way: choose a section, set up the chat for your site, try every call, and take finished files for what you build with ([The SDK in the console](49-sdk.md)). By hand, install the SDK on your server and ask the bot something:

```bash
npm install @wizmoni/sdk
```

```ts
import { Wizmoni } from '@wizmoni/sdk';

const wizmoni = new Wizmoni({
  apiUrl: 'https://wizmoni.example.com',
  secretKey: process.env.WIZMONI_SECRET_KEY,
});

const answer = await wizmoni.bot('<bot id>').ask('How long does delivery take?');
console.log(answer.text);
```

## What you can do

The bot answers with the same identity, knowledge and access everywhere. What your code can do depends on the channels the bot has:

| Where | From your code |
|---|---|
| Any bot | Ask a question and get the answer at once or word by word; take a copy of every conversation, delete everything about a person, and set how long conversations are kept |
| Web chat | Show the ready chat, with your logo and wherever you want it on the page, or your own design; open it for people your server has signed in; read, answer, hand over and close conversations |
| WhatsApp | Send text, photos, documents, buttons, lists, links and templates; see what was delivered and read; go on with the conversation the person answers in |
| Slack | Post notices with fields and links and change them later; open tickets with a priority, follow who took them, and comment in both directions |
| Google Meet | Send the bot to a call now or at a time; read the transcript, the notes and the action items |
| All of them | Follow what happens as it happens: messages, hand-offs, deletions, tickets, meetings |

The [guide of the SDK](https://github.com/ChessWizard/wizmoni-sdk#readme) shows each of them with code.

## Keys

| | Secret key `wzsk_…` | Publishable key `wzpk_…` |
|---|---|---|
| Where it belongs | Only on your server | In the page that shows the chat |
| What it opens | What you tick, from 15 permissions | Only the chat of the chosen bots |
| What limits it | Permissions, bots, the addresses of your servers, an end date | The sites you list, bots, an end date |
| Shown again | Never; wizmoni keeps only a fingerprint | At any time |

- **Give each program its own key** with only what it needs. **What it may do** offers ready sets, such as **WhatsApp** or **Slack and tickets**; **Choose one by one** shows every permission.
- **A key never does more than the person who makes it.** Somebody who may not read conversations cannot make a key that does.
- **To replace a key**, make a second one, move your program to it, then revoke the first. A revoked key is refused within seconds, and the chats opened with it are closed.
- **Sites** are written exactly as the browser sees them: `https://shop.example.com`, `https://*.example.com` for every subdomain, or `http://localhost:*` to try it on your computer.
- **Keys with the mark Simulator** were made by the [SDK page](49-sdk.md#trying-your-real-bot) to try a real bot. They end by themselves after two hours.
- Keys keep working when the person who made them leaves. Making, changing and revoking a key is written to the audit log.
- Owners and admins manage keys. Others need the permission **API keys** ([Single permissions](12-settings-security.md#single-permissions)).

## People your site has signed in

A visitor who only opens the page is anonymous to the bot. When your site knows who the person is, your server can say so: it asks wizmoni for a **session** with its secret key and hands the session to the page.

```ts
app.post('/api/wizmoni-session', async (request, response) => {
  const session = await wizmoni.bot('<bot id>').sessions.create({
    publishableKey: 'wzpk_…',
    user: { id: request.user.id, name: request.user.name, email: request.user.email },
    attributes: { plan: 'team', customer: 1042 },
  });
  response.json(session);
});
```

- The bot knows the name, the e-mail address and the attributes, and the person finds their conversations again on every device.
- A session opens one person's chat with one bot and nothing else. It lasts an hour unless you say otherwise (up to a day); the SDK asks your server for a new one in time.
- Take the person from your own sign-in, as above, never from what the page sends. Otherwise anybody could read somebody else's conversations.
- When somebody signs out or loses access, `sessions.revokeUser(id)` closes all their chats.

## Calling the API directly

The address is `https://<your domain>/v1`. Every route, its input and its answers are described in OpenAPI 3.1 at `/v1/openapi.json`, and in the repository as [`docs/openapi.json`](../openapi.json).

```bash
curl https://wizmoni.example.com/v1/bots/<bot id>/ask \
  -H "Authorization: Bearer $WIZMONI_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"question": "How long does delivery take?"}'
```

- **Problems** come as `{"error": {"type", "code", "message", "requestId"}}`. Decide by `code`; its list is part of the OpenAPI file.
- **Sending again safely.** Give a request that sends or opens something an `Idempotency-Key` header with a value of your own. Repeated within a day, it is carried out once and gets the first answer again.
- **Lists** answer with `items` and `next`; send `next` back as `cursor` for the following page.
- **Streams** are server-sent events, with a comment every 15 seconds to keep the connection open.

## Limits

| What | Limit |
|---|---|
| Requests of a secret key | 1,200 a minute (`WIZMONI_API_RATE`); a tenth of it for questions |
| New anonymous chats from one address | 30 a minute, 500 a day |
| Messages of one person in the chat | 20 a minute |
| One message in the chat | 20,000 characters and ten files of 20 MB unless the owner of the bot changes it, up to 2,500,000 characters and 90 MB; photos up to 7.5 MB |
| A question to a bot from your server | 2,500,000 characters and 400 earlier turns; the oldest turns are left out when the model cannot read everything at once |
| Other requests | 512 kB |
| A picture or film uploaded for the chat | 15 MB |
| Copies of all conversations taken at the same time | 3 for each key |
| Events | Kept for 7 days |
| Keys in use | 200 |

The limits of the bot (messages a day, for everyone and per person) count here too. A refused request says in `Retry-After` when to try again; the SDK waits and repeats it by itself.

## How it is protected

- Secret keys and sessions are stored only as fingerprints. A secret key that arrives from a browser is refused, so a mistake in a page shows at once.
- The chat answers only pages on the sites of its key. A program can still pretend to be your page, which is why visitors are anonymous to the bot, their number is limited, and account details belong behind a session.
- Customer bots read only the public status page, the published help center and the knowledge you give them ([Access](38-bots.md#access-projects-and-what-the-bot-may-read)). An internal bot never opens to anonymous visitors.
- The page tells the bot which address the person is on, without what follows the `?`. Delete a conversation in the console or with `conversations.delete`, and everything about a person with `contacts.delete`. How long conversations are kept is up to the bot ([Storage](38-bots.md#storage)).
- Pictures you upload for the chat, such as a logo, come from `/v1/pictures/` and are open to everyone who knows their address, because a page loads them without a key. The address cannot be guessed, and nothing inside such a file can run.
- Every request is logged with its route, answer code and time, never with its content or key.

## When something does not work

| What you see | What to do |
|---|---|
| **Not running** in Settings | Set `WIZMONI_API=on` and start the container again; `docker compose logs wizmoni` says why if it stops |
| *has a different AUTH_SECRET* | Give the API server the same `AUTH_SECRET` as the console, otherwise it recognises no key |
| The chat does not appear | Open the browser's console: the SDK writes there what the API answered |
| `origin_not_allowed` | Add the exact address of the page to **Sites** of the key, with its scheme and port |
| `secret_key_in_browser` | A secret key is in a page. Revoke it, use a publishable key there |
| `sign_in_required` | Only signed-in people may write to this bot; open a session from your server |
| `channel_not_ready` | The bot has no such channel, or it is switched off |
| `whatsapp_window_closed` | The person last wrote more than 24 hours ago, or has not written yet; send a template |
| `unavailable` while reading older messages | They are in the bot's own database, and that does not answer. Its state is on the **Storage** tab |
| `room_not_allowed` | Add the Slack channel to the bot's channels and invite the bot to it |

<!-- foot -->
← Previous: [Watching ZITADEL](46-zitadel.md) · [Documentation](README.md) · Next: [Google Cloud, AWS and Azure](48-clouds.md) →
<!-- /foot -->
