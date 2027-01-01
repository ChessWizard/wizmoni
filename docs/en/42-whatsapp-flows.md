<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/42-whatsapp-flows.md)
<!-- /nav -->

# WhatsApp flows

A **flow** leads a person through a WhatsApp conversation step by step: messages with buttons, lists, pictures and swipeable cards, questions whose answers are checked and saved, forms, approved templates, requests to your own systems and a hand-over to your team. It starts with a message such as `DEMO`, with a button, or when Claude sees that it fits; outside its flows the bot goes on as the general assistant it is. Flows work on numbers connected through Meta and through Gateway, and you can build them by hand or by describing them to Claude.

They are on the **Flows** tab of a [bot](38-bots.md).

## How it works

| Word | What it is |
|---|---|
| Flow | Connected steps and the messages that start them. One flow can lead into another. |
| Step | One thing that happens: a message, a question, a condition, a request |
| Exit | Where a step leads: a button, an answer, **If it fails**, **No answer** |
| Saved value | An answer or a result kept under a name and written later as `{{name}}` |
| Run | One person's way through a flow |
| Draft and version | You edit and try the draft; people get the version you published last |

1. **Build it.** Describe it to Claude, start from a ready flow, or put the steps together yourself.
2. **Try it** in the panel. Nothing is sent to WhatsApp.
3. **Create its templates** in WhatsApp Manager, if it uses any.
4. **Publish** it and turn it on.
5. **Share** the link or the QR code that opens the chat with the start message.

## Describe it to Claude

**Build with Claude** turns a description into one or more connected flows. Write it the way you would tell a colleague and add material if you have it: notes, PDFs, Office documents, or pictures such as a drawing of the conversation ([Files](11-assistant.md#files-charts-and-drawings)).

*"When someone writes DEMO, greet them with a picture and three buttons: a tour, prices, talk to us. The tour shows four cards and comes back to the menu. For prices, ask for the company size and the e-mail address and leave a note for the team."*

Claude returns the flows with a summary of what it built and, where your description left something open, up to six questions. You see the steps of each flow, try it right there and read its checks. Answer the questions or write what should be different; the parts you did not mention stay as they are. **Create as drafts** stores the flows. Until then nothing is kept, and nothing goes live by itself.

In the editor, the **Claude** pane explains the flow, says what is missing and prepares changes ([Claude as your advisor](38-bots.md#claude-as-your-advisor)). **Change with Claude** changes one flow in a single step. It marks the steps that are new, changed or removed before you apply them, and **Undo** brings the earlier state back.

Claude sees your text, the material, the settings of the bot, the titles of its knowledge entries, its other flows, the approved [templates](38-bots.md#whatsapp-templates) of its WhatsApp account and the names of its keys, never their values. When one of those templates fits, it takes that one exactly as it was approved. It uses the model and effort for analyses from **Settings → Assistant**. It does not make up addresses, template IDs or prices: what is missing becomes a question, and the checks point at every address that is only an example.

## Build it by hand

**New flow** offers an empty flow, a flow from a file and six ready ones: greeting and menu, contact request, order tracking, appointment, satisfaction survey and phone verification.

The editor shows the flow as a **Map** or as a **List**. On the map, drag from the dot of an exit to another step to connect them, or let go on an empty place to add a new step there; **Tidy up** arranges the steps. The panel beside it has four tabs:

| Tab | What it holds |
|---|---|
| Step | The texts, buttons and exits of the chosen step, with a preview as the person sees it |
| Settings | How the flow starts and what happens during the conversation |
| Checks | What WhatsApp would refuse, what is worth a look and what is good to know |
| Try it | The draft as a conversation |

Unsaved changes stay in your browser until you save them. When someone else saved the flow in the meantime, the editor says so instead of overwriting it.

## How a flow starts

| Way | How it works |
|---|---|
| **Start messages** | A person who sends exactly one of these messages starts the flow. Capital letters, accents and punctuation do not matter. With **Also inside a longer message**, "I would like a DEMO" starts it as well. |
| **Offer it as a button** | The bot shows the flow as a button when it introduces itself or is asked what it can do. |
| **When Claude should start it** | Describe the situation in a sentence. When a person asks for it in their own words, Claude starts the flow, or offers it when it is not sure. |
| **Share link and QR code** | The link opens WhatsApp with the start message ready to send. |
| **Another flow** | A step of another flow leads into it, and comes back when it ends if you want. |

A start message works at any time, also in the middle of another flow.

**Outside the flows** decides what happens with every other message. With **Claude answers** the bot stays a general assistant and starts or offers a flow when it fits. With **Only the flows** it never writes freely: it answers with the buttons of its flows, and needs no Anthropic API key. The time zone set there is used for the dates and times in messages and conditions.

## During the conversation

People can tap or type. A step with choices also takes the text of an option, its number, or a beginning that fits only one of them. When someone writes something else, the flow does what you chose: **Claude answers, then the step is shown again**, **Show the step again** or **Leave the flow**.

- **Words that always work** lead back to the menu, one step back, or stop the flow. They work at every step of the flow and of the flows it opens and returns from. Everything saved so far is kept.
- **Older buttons** in the chat stay usable: the flow goes on from the tapped one, also within 24 hours after it has ended. A button tapped twice in a row counts once.
- **No answer.** A step can send a reminder or take another way after a time you choose. The flow itself ends when nothing comes for 24 hours; you can set this from 5 minutes to 30 days.
- **Mark this step as completed** writes a name into `{{completed}}` when a person reaches the step, so that a last message can list what they have seen.

## Steps

| | Step | What it does |
|---|---|---|
| **Talk** | Message | A text with an optional title, picture, video, audio or document on top, a small text at the bottom, and one of these below it: up to 3 buttons, a list of up to 10 rows, a link, 2 to 10 swipeable cards, or products of your WhatsApp catalog |
| | Question | Asks for one answer: text, number, e-mail, phone, date, web address, photo, location or contact card. It checks the answer, asks again with your own sentence and takes another way after too many wrong ones |
| | Form | Several questions at once: one after another in the chat, or as a WhatsApp Flow with screens |
| | Template | A message WhatsApp approved in advance, the only kind that can be sent more than 24 hours after the person's last message |
| **Decide and wait** | Condition | Takes the first way whose rule fits the saved values |
| | Save a value | Writes a text, a random code, a sum or a moment into a value, or deletes it |
| | Wait | Pauses, or waits until the last message is delivered or read, a link is opened or another system calls |
| | Claude | Answers with the knowledge of the bot, writes a text by your instruction, or reads the last message and picks one of your options |
| **Connect** | Request to a system | Calls your own API and keeps parts of its answer |
| | Verification code | Sends a one-time code that is entered on a page of wizmoni, never in the chat |
| | Note to the team | Leaves a note in the conversation that the person does not see |
| **Finish or move on** | Hand over to a person | Puts the conversation **With the team**; the bot is silent until someone gives it back |
| | Another flow | Goes to another flow and, if you want, comes back afterwards |
| | End | Sends a last message; from then on the bot answers as usual |

An exit leads to a step or to a shortcut: the menu, the first step, one step back, stop or end.

When WhatsApp refuses a rich message, wizmoni sends it in a simpler form: a message without its picture, cards as a list, a link button as a text with the address. Only when that fails too does the step take the way under **If the message cannot be sent**. The same goes for a message that WhatsApp accepts and reports as undeliverable a moment later, for example because it could not load the picture or because the person already gets too many marketing messages.

### Templates and WhatsApp Flows

A template step holds the same text, buttons and cards as the template in WhatsApp Manager: replies, links, a code to copy, a call button, a WhatsApp Flow, a request for contact details, swipeable cards, a limited-time offer with a countdown, or a login code.

There are two ways to fill it in:

- **Choose an approved template** lists the templates of the bot's WhatsApp account and writes the step the way the one you pick was approved: title, text, footer, buttons and cards. You then enter only the values ([WhatsApp templates](38-bots.md#whatsapp-templates)).
- **To create in WhatsApp** is for templates you write here first. It lists every template and form the flow uses with its category, language, texts, examples and the JSON to paste. Meta has to approve the template before it can be sent.

**Values of the template** has a field for every placeholder of the title, the text, the links and the cards. Placeholders may be numbers, `{{1}}`, or names, `{{order_no}}`; write them as the approved template does and put a text or a saved value into each field. The checks name every field that is still empty, and compare the step with the approved template. When the two differ, **Write it as approved** takes over the approved text and keeps your values and ways.

A form can be asked in the chat, which works everywhere, or as a **WhatsApp Flow**: create it once in WhatsApp Manager without an endpoint, paste the JSON, publish it and enter its ID in the step. When the form cannot be sent, the same questions are asked in the chat.

A link whose opening is noticed goes through wizmoni first, so its template button carries the address of the wizmoni that sends it. Copy the template JSON from the installation that will be live, not from a trial one.

### Requests to your systems

A request has a method, an address, headers and a JSON body, all of which can hold saved values. **Use from the answer** keeps parts of a JSON answer by their place, such as `order.status` or `items.0.name`. **Send now** tries the request with example values; **Example answer** is what the trial uses, so nothing reaches your system while you test.

- An answer other than 2xx, or none within 12 seconds, takes the way under **If there is no usable answer**. At most 512 KB are read.
- The host of the address is fixed; only the path and the query can hold values.
- Addresses inside your network are refused unless the server has `WIZMONI_SOURCES_ALLOW_PRIVATE=true` ([Private networks](38-bots.md#private-networks)). Requests carry the name `wizmoni-flow/1.0`.

**Keys** on the Flows tab holds the tokens these requests need. They are stored encrypted, inserted as `{{secret.NAME}}`, never shown again, and never sent to Claude or to the person.

### Waiting for another system

A wait step can hold the flow until your system reports back, for example when a payment has arrived. Send `{{event_link}}` to your system with an earlier request; when it calls that address with `POST`, the flow goes on. A JSON object in the call, up to 64 KB, is saved value by value: `{"paid_amount": 120}` becomes `{{paid_amount}}`. Only names in lowercase letters, digits and underscores are taken.

### Verification codes

The code goes out as a message, or with an approved authentication template that has a copy button. A second message opens the page where the code is entered. You choose its length (4 to 8 digits), how long it is valid (1 to 60 minutes) and how many attempts it allows. The code itself appears neither in the conversation in the panel nor in the runs.

## Saved values

The **Value** button inserts a value into any text. Besides what your steps save, these are always there:

| Value | Holds |
|---|---|
| `{{first_name}}`, `{{name}}`, `{{phone}}` | The person as WhatsApp gives them |
| `{{bot}}` | The name of the bot |
| `{{ref}}` | A random reference number of this run |
| `{{date}}`, `{{time}}`, `{{hour}}`, `{{weekday}}` | Now, in the bot's time zone; the week starts with 1 on Monday |
| `{{answer}}` | The last answer |
| `{{order_note}}` | What the person wrote with an order from your catalog |
| `{{last_status}}`, `{{last_status_time}}`, `{{last_sent_time}}` | Whether the last message was sent, delivered or read, and when |
| `{{completed}}`, `{{completed_count}}` | The marks the person reached |
| `{{event_link}}` | The address another system calls to go on |

`{{name|there}}` writes *there* when the value is empty. Filters change how a value is written: `{{ref|masked}}` shows only its end, `{{code|upper}}` and `{{code|lower}}` change the letters, `{{total|number}}`, `{{due|date}}`, `{{due|time}}` and `{{due|datetime}}` write it in the person's format, and `{{completed|list}}` puts every entry on its own line.

A value marked **Keep it secret** is written as •••• in conversations and runs.

## Try, check and publish

**Preview** plays the draft on the screen, unsaved changes included, and sends nothing. You tap, type, fill in forms and open links as the person would, skip waits, let a time run out and look at the saved values. Claude and your systems are asked only when you turn that on; otherwise the example answers of the steps are used.

**Checks** compares every step with WhatsApp's limits. Points **to fix** stop a flow from being published: a button that is too long, a way that leads to no step, a circle that never waits for the person, a missing key. The rest only informs, for example that Gateway's public documents do not mention a kind of message.

**Publish** makes the draft the live version. People in the middle of the flow go on with the new version. Turning a flow off stops it for everyone; **Return to the published version** drops the changes made since. Flows that lead into one another each have to be published and on.

## Test with real messages

**Real test** beside **Preview** sends the flow to real phones through the number of the bot, with Meta or with Gateway. The flow does not have to be published, and a bot or number that is turned off answers only the people in the test.

1. **What to try.** The whole flow, or only a part: choose the step to start from and the step to stop at, and fill in the values that would come from the steps before it. Add up to ten flows to run one after another; the values a person gave go with them from one flow to the next.
2. **Who gets it.** Write one or more numbers with their country code, one per line; a name may stand in front. Up to 25 numbers in one test. **Keep the new numbers for the next test** saves them.
3. **How it starts.** **Send right away** sends the first step as soon as you confirm. **Wait for the person to write** shows a QR code and a link; the flow starts with the first message from the phone.
4. **Watch.** Each number has its own conversation, with *sent*, *delivered* and *read* and, when WhatsApp refuses a message, the reason and what to do. Go to the next flow, start again or stop, for one number or for all. **Answer for the person** lets you go on from the panel when nobody has the phone in hand.

Good to know:

- These are real messages. WhatsApp may charge for templates, and requests to your systems, calls to Claude and notes to the team in the flow really happen. wizmoni asks before it sends.
- Outside 24 hours after a person's last message, WhatsApp delivers only templates. The test says which numbers this concerns.
- Tests do not count in the statistics of a flow. A test ends by itself after 24 hours; **Recent tests** keeps the earlier ones until you delete them.
- Real tests need the permission **Real test** ([Roles and permissions](12-settings-security.md#roles-and-permissions)).

### On a phone screen

Preview and real test can be shown in a phone: iPhone large and small, Android large and small, or without a frame, in light or dark. **Open in a large window** puts the same conversation in the middle of the screen, without the editor around it, so that you see only what the person sees.

## Schedule and pause

A published flow runs all the time unless you say otherwise. **Schedule** in a flow's menu sets when it may start:

| Setting | What it does |
|---|---|
| **Runs from**, **Runs until** | The first and the last moment, for example for a campaign. Empty means from now on, or without an end |
| **Days and hours** | Up to seven rows, such as Monday to Friday 09:00–18:00. An end before the start runs into the next day |
| **Time zone** | The zone these times are in |
| **People who are in the flow when it closes** | **Can finish**, or **stop with their next message** |
| **Message while it is closed** | Sent to a person who tries to start it. `{{opens\|datetime}}` puts in when it opens again. Empty: the bot answers as if the flow did not exist |

**Pause** closes a flow at once, until you resume it or until the time you choose, and keeps its settings and statistics. The list, the editor and the report show the state of each flow: starts on a date, outside its hours, paused, or its time is over.

## Runs

**Runs** on a flow shows how many people started and finished it in the last 30 days, how far they came, and every run with its state, last step, marks and answers. Filter by state or download them as a CSV file. Every message of a flow is also in the conversation, with the flow and the step that sent it.

## Copy and move flows

In a flow's menu, on the list and in the editor, **Export as a file** saves the flow; when it leads to other flows, **Export with the linked flows** saves the whole set. **Export all** above the list saves every flow of the bot in one file. The file holds each flow as last saved, published or not. From the editor, the flow you are editing goes out with its unsaved changes.

**New flow → From a file** reads any of these files on another bot or another installation. The flows arrive as drafts in the same order, linked to one another as before; a name the bot already has gets a number. They have to fit in the bot's 40 flows. Names of keys are in the file, their values are not; add the keys again where you import it. **Duplicate** on a bot copies its flows as drafts.

## What it needs

- **A public https address.** Links that are noticed, verification pages and `{{event_link}}` use the number's webhook address, or `WIZMONI_URL` when it has none of its own. If a separate domain passes only some paths on to wizmoni, let it pass on everything under `/api/bots/`.
- **Media at a public address.** Pictures, videos and documents are given as https addresses from which WhatsApp can load them.
- **Meta or Gateway.** Gateway's public documents list text, pictures, audio, documents, buttons, lists and templates. The checks mark a step that uses anything else on a Gateway number, such as a video, a link button or cards; try it with your own number first. How wizmoni reads your approved templates on each of them is under [WhatsApp templates](38-bots.md#whatsapp-templates). If it is refused, the simpler form is sent.
- **Background jobs** for everything that happens by itself: waits longer than 20 seconds, reminders and the end of a flow without an answer. A server started with `WIZMONI_JOBS=off` still answers messages and taps, but leaves these to the one that runs the jobs.
- WhatsApp's own prices and limits apply to every message a flow sends.

| Limit | |
|---|---|
| Flows in a bot, steps in a flow | 40, 200 |
| Start messages of a flow | 20 |
| Keys in a bot | 40 |
| Flows Claude builds at once | 8 |
| Numbers in a real test, saved numbers | 25, 50 |
| Flows in one test | 10 |
| Rows of hours in a schedule | 7 |
| Messages from one person a day to a bot with flows | 500 |

Flow messages do not count toward the bot's daily limit; a Claude step does, like any answer of the bot.

<!-- foot -->
← Previous: [Environments and secrets](41-environments-secrets.md) · [Documentation](README.md) · Next: [On-premises customers](43-onprem.md) →
<!-- /foot -->
