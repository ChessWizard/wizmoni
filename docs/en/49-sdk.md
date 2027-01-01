<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/49-sdk.md)
<!-- /nav -->

# The SDK in the console

**SDK** in the side bar is where the features of wizmoni leave the console and become part of your own product. Each feature you can use from outside is a section of its own; **Bots** is the first. Choose a section, try it on a sample page, a phone or a channel, or describe to Claude what you want, and take finished files for what you build with, with your address and your keys in them. Every published version of [`@wizmoni/sdk`](https://github.com/ChessWizard/wizmoni-sdk) opens here with its own code, so what you see is what you will get.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-en-dark.gif"><img alt="A wish typed to Claude, the chat beside a sample page, the finished code, and the shop of Acme with the chat in it" src="../assets/sdk-en.gif"></picture>

The recordings show **Acme**, a made-up shop. Claude's answers in them are examples written for the recording.

## How it is arranged

| Page | What you find there |
|---|---|
| **Overview** | Every section with its parts, a box to describe what you want, and your saved setups |
| A page for each section, such as **Bots** | Its parts in groups, what you can build with, and **Ready for the real thing?**, which names what your installation still needs |
| **Versions** | The published versions, to open, check and compare |

What a section holds comes from the version of the SDK you have open: each version describes its sections, parts, settings, texts and calls itself. When a new version brings another section, it appears here as a page of its own, without a new wizmoni.

Some things are the same in every section: the version at the top, [Claude](#describing-it-to-claude), [the code](#getting-the-code), [saved setups](#saved-setups) and the keys. What belongs to one section only, such as the bot you choose, is asked for there.

## From nothing to your site

This is the way with the first section, **Bots**:

1. Open **SDK → Bots** and choose **Chat on your site**. At the top are the version and the bot; until you choose one of yours, a made-up shop answers.
2. Set the chat up beside the sample page, or open **Claude** and say how it should look and behave.
3. Try it: write to it, open it on a phone, let the connection drop.
4. Choose **Get the code** and what you build with, then follow the steps. Under **Connection** you allow your site and make the keys without leaving the window.

The first visit from your site appears under **Connection** by itself.

## Bots

Your bots on your own site, in your own software and wherever your people already are.

| Group | Part | What you do there |
|---|---|---|
| On your pages | **Chat on your site** | Shape the ready chat: twelve themes, six layouts, any place on the page, your own logo, and every color, text and behaviour |
| | **A design of your own** | Draw the chat yourself, starting from one of three designs that run beside their code |
| | **Signed-in people** | Let your server say who is writing, so that the bot knows the person |
| In the channels people use | **WhatsApp**, **Slack notices and tickets**, **Google Meet** | Send, post and join from your code, and see what arrives on the other side |
| In your own software | **Ask from your server** | Put a question to a bot and get the answer at once or word by word |
| | **Conversations** | Read, answer, hand over, keep and delete |
| | **Events** | Listen to what happens, as it happens |

### Setting up the chat

The settings are on the left, the sample page on the right, and every change shows at once: the chat opens when you change something inside it, and closes when you change its button or its invitation.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-look-en-dark.gif"><img alt="Three themes, the chat on a phone and in Arabic, and a message that waits until the lost connection is back" src="../assets/sdk-look-en.gif"></picture>

- **The page around it** is a shop, a help page, a web app, an empty page or a picture of your own site; light or dark, in every language of the chat, on a computer, a tablet or a phone.
- **Show the chat as** puts it into a state: just opened, in a talk, with your team, or closed.
- **What if …** plays what is hard to cause: your team answers, the connection drops, the next message is refused, the page is loaded again, somebody signs in or out.
- **What happens** lists the events your code can listen to and the requests the SDK sends, with what was sent and what came back.
- **Find a setting, a color or a text** searches everything there is. What you change is marked, and only that goes into the code. Every step can be undone.
- **Colors** can differ between light and dark. **Your own content** puts HTML of your site into the header, the footer, the empty chat or the button that opens it, and **Names for CSS** start a rule for a single piece. **Do not show** leaves out what you do not need, such as the header, the menu or the times.
- **Where and when it shows** limits the chat to some pages (`/help/*`, or `!/checkout` for every page but that one), to phones or to computers, and can open it by itself once in a tab.
- **Keep with the bot** saves the look with the bot instead of in the code. Every page that shows the bot follows, without new code.

#### Any place on the page

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-place-en-dark.gif"><img alt="The dot in the small page is dragged, the button is placed in the preview, and a visitor drags button and window" src="../assets/sdk-place-en.gif"></picture>

The chat can stand in a corner, or anywhere else. Under **Place** you decide where it starts and what visitors may do with it:

- **A place of its own**: drag the dot in the small page, type the two numbers, or choose **Place it in the preview** and drag the button itself. The place is kept as a share of the window, so it fits every screen.
- **Visitors can drag it anywhere**, with the mouse, a finger, or Alt and the arrow keys: the button, the window or both.
- **Where the button goes when let go**: it stays there, or moves to a side or a corner.
- **How long that place counts**: on every visit, in this tab, or until the next page. **Back to its place** in the menu of the chat undoes it.
- **Visitors can change the size of the window** by pulling its free corner.

On a phone the open chat fills the screen, so only its button can be moved there.

#### Your own logo

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-logo-en-dark.gif"><img alt="An animated lamp is uploaded as the logo, the button gets larger and sends out rings, and the lamp stands beside the answers" src="../assets/sdk-logo-en.gif"></picture>

Under **Logo and button**, upload a picture or give its address. It takes the place of the face on the button, in the header and beside every answer.

- PNG, JPG, WebP, AVIF and SVG work, and so does what moves: a GIF or another animated picture, or a short film as MP4 or WebM. Whoever asked their device for less motion sees it stand still.
- **Logo while it answers** shows another one while the bot thinks and writes, and **Another picture for the button** gives the button its own.
- **Its shape** can be round, rounded, square or only the picture. The button has a size of its own, can carry words, and can float, send out rings, hop or wiggle.
- Themes with an icon on the button, such as Classic and Minimal, keep the icon there. To see your logo instead, choose **Your logo** under **What opens the chat**.
- Uploaded pictures are kept by wizmoni and come from the API server, so your site has to reach it. One can have up to 15 MB; stay under 1 MB if you can, because visitors load it before they see the button. A picture that is still in use cannot be deleted.

### Calls from your server

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-server-en-dark.gif"><img alt="A message sent to a phone on WhatsApp, a ticket opened in Slack, and the code for it in Python, Go and C#" src="../assets/sdk-server-en.gif"></picture>

Every call has a form with an example in it. **Run** sends it to a made-up wizmoni inside the page: nothing leaves your browser, and you see what arrives, such as the message on a phone or the ticket in Slack. The phone is the one from [testing flows](42-whatsapp-flows.md#on-a-phone-screen): an iPhone or an Android, large or small, light or dark, and what you choose counts in both places. Beside it is the code for exactly this call in Node.js, cURL, Python, PHP, Go, C#, Java and Ruby. **More to learn from** has complete examples.

### Trying your real bot

With one of your bots chosen, switch the chat or a call from **Simulated** to **Real bot**:

- The chat talks to your bot through the [API server](15-docker.md#the-api-server). Conversations are kept as usual, and answers use tokens.
- A call that only reads runs at once. One that changes something or reaches people asks first and is written to the audit log. The answer of your bot stands where the example was.
- wizmoni makes the keys for it by itself. They belong to you and this bot, can do no more than you may, and end after two hours. **Settings → API** lists them with the mark **Simulator**.

### A real shop to look at

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-acme-en-dark.gif"><img alt="A signed-in customer asks about an order and for a person, the team answers from the back office of the shop, and wizmoni shows the conversation" src="../assets/sdk-acme-en.gif"></picture>

**Acme** is a small lamp shop with the SDK in it, made to be opened, read and copied from. Its chat knows who is signed in and where their order is, the help page has the chat inside it, and the back office answers customers, writes to WhatsApp and Slack, opens tickets and follows what happens. It is part of the [repository of the SDK](https://github.com/ChessWizard/wizmoni-sdk/tree/main/examples/acme) and needs only Node.js 22.18 or newer.

1. In the folder of the SDK run `npm install` and `npm run acme`, then open `http://localhost:4330`. The shop works by itself, with a made-up bot inside it; `npm run acme -- tr` opens it in Turkish.
2. To put a real bot behind it, run this in the folder of a wizmoni whose database and API server are on your computer:

   ```bash
   npm run demo:acme -- ../wizmoni-sdk
   ```

   It opens the project **Acme** and the bot **Lumi** with its knowledge, its look and its web chat, makes two keys and writes them into the `.env` of the shop. Then start the shop again.

If you run wizmoni from its image, make a bot with a web chat and two keys yourself, and fill in `examples/acme/.env.example` as `.env`.

## Describing it to Claude

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-claude-en-dark.gif"><img alt="Claude draws a lamp as the logo, puts the button on the right side and then makes the window calmer" src="../assets/sdk-claude-en.gif"></picture>

**Describe what you want** on the overview is enough to begin: Claude opens the section and the part that fit, sets it up and chooses the technology you named. Inside a part, the tab **Claude** goes on from what is there:

- In **Chat on your site** it changes settings, colors and texts, puts the chat where you want it, and draws a logo or uses the picture you attach.
- In **A design of your own** it writes the design and its styles, which run beside it at once.
- In the parts for a server it writes a whole program with the calls of the SDK, and how to run it.

Add your brand guide, a picture of your site or its code, and Claude goes by them. What it changed is listed and can be undone, and it says when the open version has no setting for something. Your keys are never part of what it reads.

## Getting the code

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-code-en-dark.gif"><img alt="The code for HTML, Next.js, Angular, WordPress and React, then the files, the connection and the text for Claude Code" src="../assets/sdk-code-en.gif"></picture>

**Get the code** opens a window with everything your project needs:

| Tab | What is in it |
|---|---|
| **Steps** | What to do, in order, with the command for npm, pnpm, yarn or bun |
| **Files** | Every file, complete, to read, copy or download |
| **Connection** | What is there and what is missing: the API server, the bot, its web chat, the keys and your site. What you may change, you change here |
| **For Claude Code** | The whole task as text, for Claude Code or another coding agent in your project |

**Download everything (ZIP)** holds the files under the paths of your project, with the steps as a read-me.

| Where it goes | What there is code for |
|---|---|
| On a page or in an app | HTML, JavaScript, TypeScript, React, Next.js, Vue.js, Nuxt, Svelte, Angular, Astro, WordPress as a plugin, Google Tag Manager, and mobile apps through a web view |
| On a server | Node.js, cURL, Python, PHP, Go, C#, Java, Ruby |
| Saying who is signed in | Next.js, Nuxt, SvelteKit, Astro, Express, Hono, FastAPI, Laravel, Go, ASP.NET Core, Spring Boot, Ruby on Rails, WordPress |

- **Stay on** a version keeps your site there until you change the code. Without it, a script from the CDN is always the newest one.
- **Where the script comes from** matters for pages without a build: the CDN of npm, or a file on your own site.
- **Who is signed in, comes from** adds an address to your server that tells the chat who is writing.
- **A secret key** made here is shown once, in the file with the keys. It is never in the text for Claude Code or in a saved setup.

A design of your own can go anywhere in the first row except WordPress, Google Tag Manager and mobile apps.

## Saved setups

**Saved setups** keeps your work under a name for everybody who may open the SDK: the settings, the code, the bot, and what it was taken for. Setups never hold keys; one with a secret key in its code is refused.

## Versions

| Version | Where it comes from |
|---|---|
| **Published** | npm. Your browser reads the three files of a version from npm's CDN when you open it, about 530 kB, and keeps them in its cache |
| **Comes with wizmoni** | Every release of wizmoni carries one version, so all of this also works without the internet |

Nothing of this is stored on your server, however many versions there are.

- **Check** lets a version show that it does what it promises ([Checking a version](#checking-a-version)).
- **Compare two versions** lists what one adds, changes and takes away, as far as a site or a server notices, and marks what can break something.

Both results can be downloaded, for example for release notes.

### Checking a version

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-check-en-dark.gif"><img alt="A version is checked step by step: its parts are announced, a pointer opens and closes the chat, and the result says that every check passed" src="../assets/sdk-check-en.gif"></picture>

The version does everything it promises, one step after the other, on the page a visitor would see: every theme, layout and language, dragging, the logo, sending, streaming, files, a lost connection, the keyboard, contrast, and every call of the server. Each part begins by saying what it is about, a pointer shows what is pressed, and the list beside it fills with what has passed.

- **Slow**, **Normal** and **Fast** set the pace; at normal speed it takes about five minutes. **Pause** holds it wherever you want to look closer.
- **Show the result now** does the rest within seconds. The checks stay the same, only the watching is left out.
- At the end, **▶** beside a part shows that part once more.
- When a version stops answering in the middle, the result says how far it came, and **Check the rest** goes on from there.

## What you need for it

| To … | You need |
|---|---|
| Try everything and take the code | **SDK**, view |
| Save setups, use Claude | **SDK**, operate |
| Choose your own bots in the section **Bots** | **Bots**, view |
| Talk to the real bot and send real calls | **Real bot in the simulator** under SDK, and **Real test** under Bots |
| Turn on the web chat, or keep a look with the bot | **Channels** under Bots |
| Make keys and allow sites | **API keys** under Bots |

By default owners and admins have all of it. Developers operate the SDK and viewers look at it, both without your bots; editors and support do not see it. Every permission can be set on its own ([Single permissions](12-settings-security.md#single-permissions)).

## How it is protected

- A version runs in a closed frame. It cannot send requests, and it sees neither the console nor your sign-in; it only loads the pictures, fonts and styles you name. With a real bot, the console passes on the requests of this one chat to your API server and nothing else.
- Published files are checked against the checksum the CDN lists for them.
- Your browser asks `data.jsdelivr.com` and `cdn.jsdelivr.net` for versions, and `unpkg.com` when they do not answer, without cookies and only while you have the SDK open.

## When something does not work

| What you see | What to do |
|---|---|
| *The list of published versions could not be read* | Your browser does not reach `data.jsdelivr.com`; a firewall or an ad blocker may be in the way. The version that comes with wizmoni works without it |
| *Version … is newer than this wizmoni* | Update wizmoni |
| *The API is not running* | Start the API server ([Getting started](47-api-sdk.md#getting-started)) |
| A picture you uploaded does not show on your site | The page loads it from the address of the API server. If your site has a Content-Security-Policy, allow that address under `img-src`, and under `media-src` for a film |
| The button is not where you put it | Somebody dragged it in this browser, and their place counts more. **Back to its place** in the menu of the chat undoes it |
| *This bot answers only people who are signed in* | Choose **What if … → Sign the visitor in** first |
| The real bot does not answer in the chat | Your browser has to reach the API server. **Settings → API → Check the address** tells |

<!-- foot -->
← Previous: [Google Cloud, AWS and Azure](48-clouds.md) · [Documentation](README.md)
<!-- /foot -->
