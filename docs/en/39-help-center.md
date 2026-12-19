<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/39-help-center.md)
<!-- /nav -->

# Help center

Each project can have a **help center**: a public site of its own with the product's guide, frequent questions, known problems with their solutions and error codes with what to do about each. It is written and published from the panel like a small CMS, can be offered in several languages at once, can live at its own domain, Claude can plan and write its pages, and the support bots answer customers from it. It is meant for everything support would otherwise answer by hand, not for internal or developer documentation.

## Creating the help center

Open **Help center** in a project's menu and choose **Create help center**: a title, an address and the default language are enough. Add other languages later under **Settings → Languages** ([Languages](#languages)). The help center starts closed; turn it on under **Settings** when the pages are ready. Until then the team can write, publish and preview pages, but visitors and support bots see nothing.

Writing pages needs the operate permission on the project; the settings, the domain and deleting the help center need the configure permission.

## Sections and pages

Pages are grouped into **sections**, such as Getting started, Sending messages, Problems and Billing; each section has a title, a short description and an icon, and sections and pages can be moved up and down. A page may also stay outside sections. Every page has a type:

| Type | Use it for |
|---|---|
| Guide | How to do something, step by step |
| FAQ | Questions customers often ask, each with its answer |
| Troubleshooting | A symptom, then its causes and fixes in order of likelihood |
| Error codes | Error codes with their meaning, cause and what to do |

A page also has an address (the last part of its link), a one-line summary shown under the title and in search results, and tags: words people may search for, such as error codes.

## Writing a page

The editor shows the page source next to a live preview; **Write** and **Preview** show one side only. Pages are Markdown with a few components, which the **Insert a component** bar adds for you:

| Component | Written as |
|---|---|
| Callouts | `:::note`, `:::tip`, `:::info`, `:::warning` or `:::danger`, an optional title on the same line, closed by `:::` |
| Steps | `:::steps`, then each step as a `### Step title` line followed by its text, closed by `:::` |
| Question | `:::faq The question?`, the answer, then `:::`; shown folded |
| Tabs | `:::tabs`, then `@tab Name` lines each followed by its content, closed by `:::` |
| Cards | `:::cards`, then lines `- [Title](page-address) — one line about it`, closed by `:::` |
| Error code | `:::error CODE Short meaning`, then the meaning, causes and what to do, closed by `:::` |

Headings (`##`, `###`), lists, tables, code blocks with a copy button, quotes, images (`![text](https://…)`) and links work as in Markdown. `[text](page-address)` or `[text](page-address#heading)` links to another page of the help center; **Link to a page…** inserts one, and the preview marks a link to an address no page has. Error blocks get their own anchor, so a link can point at one code, and they also appear in the page's outline.

**Save draft** (or Cmd/Ctrl+S) keeps your changes without touching the live page. **Publish** makes the current version public; after that, the page shows **Unpublished changes** until you **Publish changes**, and **Unpublish** takes it off the site while keeping the draft. **Publish all** on the page list publishes every draft with content and every page with unpublished changes at once. Changing the address of a live page breaks links to the old address.

## Languages

A help center can be offered in several languages at once. Under **Settings → Languages** pick a **Default language** and **Other languages**: Turkish, English, German, French, Spanish, Italian, Portuguese, Dutch, Russian and Arabic. Pages are written in the default language first, and the site opens in it. In the same panel you write, for each other language, the site's title and description, the labels of the header links and the text of the contact button; whatever you leave empty shows the default language's text. Section titles and descriptions are written per language too, under **In other languages** when you edit a section.

**Translating a page.** The language tabs at the top of the editor show where each language stands: **Live**, **Unpublished changes**, **Draft** or **Not translated**. On a language's tab you write the page in that language; use **Copy the … text** to start from the default language's text, or **Translate with Claude** to have Claude translate it. Both put the text in the editor; nothing changes until you save and publish. The address, section and type are the same in every language and are changed in the default language; the title, summary, tags and text are separate per language. Each language is saved, published and unpublished on its own, and **Delete this translation** deletes only that language's text. In the page list, the language marks next to each page show which languages are live, changed, drafts or missing; pressing one opens that language's editor. **Publish all** publishes translations too.

**What readers see.** The language switcher at the top of the site takes the reader to the same page's address in another language, and the site's buttons and labels follow. When a page is not published in that language yet, the site shows it in the default language with a short note saying it is not available in this language yet. Search in each language covers that language's pages and, for pages not translated yet, their default language text. Arabic pages are shown right to left. Search engines are told each language's address with `hreflang`.

**Addresses.** The default language has no prefix; other languages start with their code:

| | Default language | Another language (e.g. English) |
|---|---|---|
| Home | `/help/<address>` | `/help/<address>/en` |
| Page | `/help/<address>/<page>` | `/help/<address>/en/<page>` |
| Search | `/help/<address>/search` | `/help/<address>/en/search` |

An address opened with the default language's code (such as `/help/<address>/tr/<page>`) redirects permanently to the address without it; an address in a language that is not offered returns not found. On a custom domain the same addresses work without `/help/<address>` (see [Custom domain](#custom-domain)). This is why `search` and the language codes (`en`, `de`, `ar` and so on) cannot be page addresses.

**Changing the default language.** When you make one of the other languages the default and save, the pages' versions in that language become the default, the texts in the previous default language are kept as a translation and that language is added to the other languages, so nothing is lost. Pages without a version in the new language keep their current text until you translate them. Removing a language from the other languages hides it from the site and keeps its translations.

## The public site

The site has a home page with a search box and the sections as cards, a page view with the section menu, the page's outline, previous and next pages and a contact box, and a search page. Search covers titles, summaries, tags, error codes and the text of every published page, ignores case and Turkish letters (`iletim` finds `İLETİM`), and highlights the words it matched. The site follows the visitor's light or dark preference and works on phones.

Under **Settings**:

- **Languages** picks the default language and the other languages; the site's buttons and labels appear in each language. See [Languages](#languages).
- **Accent color** colors links, buttons and highlights.
- **Header and contact** adds up to four links to the header, such as your product or your status page, and a contact button shown in the header and at the end of every page.
- **Ask search engines not to index the help center** is off by default, so people can find the published pages through search engines; turn it on to keep the help center out of search results. Search result pages are never indexed.

### Custom domain

A help center can be served at its own domain, such as `help.example.com`, exactly like a status page: point the domain's DNS at the server in front of wizmoni, serve it through the reverse proxy with a TLS certificate keeping the `Host` header, enter it under **Custom domain**, save and press **Check**. On its own domain the help center answers at the root (`/`, `/<page>`, `/search`); other languages start with their code (`/en`, `/en/<page>`, `/en/search`), and nothing of the console is served. A domain can belong to only one status page, shared dashboard or help center, and never to the console's own address. See [Status page](33-status-page-oncall.md) for the DNS and reverse proxy steps.

## Building it with Claude

**Build with Claude** plans the help center from what you give it: describe what it should cover, and paste reference material such as existing documentation, support notes, frequent tickets or an error code table. Claude proposes sections and pages with a first draft of each, in the default language; untick what you do not want and **Add** the rest as drafts. When the help center already has pages, Claude proposes only what is missing and never replaces a page.

In the editor, **Write with Claude** writes the open page from your instructions (**Write the page**) or improves the current content (**Improve the page**); the result is shown next to the page and goes into the editor only when you choose **Use in the editor**, still as a draft. On a language's tab Claude writes in that language, and **Translate with Claude** translates the default language's page into it.

Claude receives only your request, the reference material you paste and the help center's own titles: no resources, metrics, logs or other project data. It is told to use only the facts it is given, to mark missing facts with a visible placeholder such as `[to fill: the daily sending limit]`, and to leave internal details out, so read every page before publishing it. The model and effort come from the **Help center writing** process in the Claude settings, and every run is listed under **Analyses**.

## Support bots

Give a bot the **Help center** information on its **Access** tab and it can search the published pages and read the ones it needs, then answer from them, follow their steps and advice, and give the page's address. Customer bots can read it too, because it holds only what you chose to publish; every preset access level includes it. The bot reads pages in the asker's language: the version published in that language when there is one, otherwise the default language's page, and it answers as its own language setting says. Drafts, unpublished changes and a help center that is turned off are never offered to a bot. See [Bots](38-bots.md#access-projects-and-what-the-bot-may-read).

<!-- foot -->
← Previous: [Bots](38-bots.md) · [Documentation](README.md)
<!-- /foot -->
