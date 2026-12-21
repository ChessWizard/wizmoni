<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/39-help-center.md)
<!-- /nav -->

# Help center

Each project can have **help centers**: public sites of their own with the product's guide, frequent questions, known problems with their solutions and error codes with what to do about each. A project can run several, each for one purpose, such as one for customers and one for the teams that use your API. Each is written and published from the panel like a small CMS, can be offered in several languages at once, can live at its own domains with its own address layout, Claude can set it up, write its pages and translate them, and the support bots answer customers from it. It is meant for everything support would otherwise answer by hand, not for internal documentation.

## Help centers of a project

Open **Help center** in a project's menu to see the project's help centers as cards: title, purpose, languages, how many pages are live, domains and whether it is public. **New help center** creates one, either **Start empty** (a title, an address and the default language are enough) or **Set up with Claude** ([Building it with Claude](#building-it-with-claude)). A card's menu opens the public site, moves the help center up or down, **Duplicates** it or deletes it. Duplicating copies the settings, glossary, sections, pages and translations under a new title and address; the copy starts closed, every page in it is a draft and it has no domains. A project can have up to 20 help centers. The order matters to support bots: the first help center is the one a bot reads first when two have a page at the same address.

Each help center opens with the tabs **Content**, **Languages**, **Domains & routing**, **Build with Claude** and **Settings**. The **Purpose** under **Settings** says whom the help center is for; it is shown on its card, Claude uses it when it writes, and support bots see it to pick the right help center for a question.

A help center starts closed; turn it on under **Settings** when the pages are ready. Until then the team can write, publish and preview pages, but visitors and support bots see nothing.

Writing pages, translating them and the glossary need the operate permission on the project; creating, duplicating, reordering and deleting help centers, their settings, domains and address layout need the configure permission.

## Sections and pages

Pages are grouped into **sections**, such as Getting started, Sending messages, Problems and Billing; each section has a title, a short description and an icon, and sections and pages can be moved up and down. A page may also stay outside sections. Every page has a type:

| Type | Use it for |
|---|---|
| Guide | How to do something, step by step |
| FAQ | Questions customers often ask, each with its answer |
| Troubleshooting | A symptom, then its causes and fixes in order of likelihood |
| Error codes | Error codes with their meaning, cause and what to do |

A page also has an address (the last part of its link), a one-line summary shown under the title and in search results, and tags: words people may search for, such as error codes. **Address on custom domains** optionally gives the page a different, deeper address such as `guides/install` ([Domains and routing](#domains-and-routing)).

**New page** can also have Claude write the first version: tick **Write the first version with Claude**, describe the page and, under **Also translate into**, pick languages it should be translated into right away. The page and its translations are saved as drafts.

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

Headings (`##`, `###`), lists, tables, code blocks with a copy button, quotes, images (`![text](https://…)`) and links work as in Markdown. `[text](page-address)` or `[text](page-address#heading)` links to another page of the help center; **Link to a page…** inserts one, and the preview marks a link to an address no page has. Links follow the help center's address layout, so they keep working on every domain and in every language. Error blocks get their own anchor, so a link can point at one code, and they also appear in the page's outline.

**Save draft** (or Cmd/Ctrl+S) keeps your changes without touching the live page. **Publish** makes the current version public; after that, the page shows **Unpublished changes** until you **Publish changes**, and **Unpublish** takes it off the site while keeping the draft. **Publish all** on the page list publishes every draft with content and every page with unpublished changes at once. Changing the address of a live page breaks links to the old address; add a redirect for it under **Domains & routing**.

## Languages

A help center can be offered in several languages at once. Under **Settings → Languages** pick a **Default language** and **Other languages**: Turkish, English, German, French, Spanish, Italian, Portuguese, Dutch, Russian and Arabic. Pages are written in the default language first, and the site opens in it. In the same panel you write, for each other language, the site's title and description, the labels of the header links and the text of the contact button; whatever you leave empty shows the default language's text. Section titles and descriptions are written per language too, under **In other languages** when you edit a section.

**Where each translation stands.** Every page has one of four states in each language:

| State | Meaning |
|---|---|
| Missing | No text in this language yet |
| Draft | Written but not published in this language |
| Published | Live in this language and made from the current default language text |
| Outdated | The default language page changed after this translation was written or last checked |

A translation becomes outdated as soon as the default language page's title, summary, tags or text changes, whether the translation is published or not; an outdated translation stays live until you replace it. **Mark up to date** clears the state when the change does not need a new translation, such as a typo fix. The site texts and section titles of each language are marked outdated the same way.

**Translating a page.** The language tabs at the top of the editor show each language's state. On a language's tab you write the page in that language; use **Copy the … text** to start from the default language's text, or **Translate with Claude** to have Claude translate it; **Show the … page beside it** puts the default language page next to the editor so you can compare them paragraph by paragraph. Both put the text in the editor; nothing changes until you save and publish. Section, type and address are set in the default language; under **Address in …** a language can have its own address for the page, such as `/de/erste-schritte`, and an empty field uses the page's own address. The title, summary, tags and text are separate per language. Each language is saved, published and unpublished on its own, and **Delete this translation** deletes only that language's text.

**The Languages tab** shows every page against every language as a table of states, with the site texts as the first row. Filter it by state (missing, outdated, draft) or by language, tick cells, rows or columns, and act on the selection: **Publish drafts** publishes the selected drafts, **Mark up to date** clears outdated states. Pressing a cell opens that language's editor.

**Translating at scale.** **Translate with Claude** on the Languages tab translates the whole help center, one section or the selected cells into the chosen languages: only missing translations, only outdated ones or both, and optionally the help center's title, description, link labels and section names too. Three translations run at the same time and the progress is shown per language; you can stop it, and finished translations stay. Translations are saved as drafts for review unless you choose **Publish translations right away**. Each translation is its own Claude run and is listed under **Analyses**.

**Glossary.** The glossary on the Languages tab keeps the wording the same across pages and languages. A **Term** in the default language gets its translation in each language and an optional **Note for Claude**; **Never translate** lists product names and other words that are written as they are in every language. Claude follows the glossary every time it translates, and whoever writes a translation by hand can check it there.

**What readers see.** The language switcher at the top of the site takes the reader to the same page's address in another language, and the site's buttons and labels follow. When a page is not published in that language yet, the site shows it in the default language with a short note saying it is not available in this language yet. Search in each language covers that language's pages and, for pages not translated yet, their default language text. Arabic pages are shown right to left. Search engines are told each language's address with `hreflang`.

**Addresses.** With the default address layout the default language has no prefix and other languages start with their code:

| | Default language | Another language (e.g. English) |
|---|---|---|
| Home | `/help/<address>` | `/help/<address>/en` |
| Page | `/help/<address>/<page>` | `/help/<address>/en/<page>` |
| Search | `/help/<address>/search` | `/help/<address>/en/search` |

An address opened with the default language's code (such as `/help/<address>/tr/<page>`) redirects permanently to the address without it; an address in a language that is not offered returns not found. The layout can be changed, and on a custom domain the same addresses work without `/help/<address>` (see [Domains and routing](#domains-and-routing)). This is why the search address and the language codes (`en`, `de`, `ar` and so on) cannot be page addresses.

**Changing the default language.** When you make one of the other languages the default and save, the pages' versions in that language become the default, the texts in the previous default language are kept as a translation and that language is added to the other languages, so nothing is lost. Pages without a version in the new language keep their current text until you translate them. Removing a language from the other languages hides it from the site and keeps its translations.

## The public site

The site has a home page built from blocks (by default a search box and the sections as cards, see [Design studio](#design-studio)), a page view with the section menu, the page's outline, previous and next pages and a contact box, and a search page. When pages sit under their section in the address, each section also has a page of its own listing its pages. Search covers titles, summaries, tags, error codes and the text of every published page, ignores case and Turkish letters (`iletim` finds `İLETİM`), and highlights the words it matched. The site follows the visitor's light or dark preference unless its design fixes one, and works on phones.

Under **Settings**:

- **Purpose** says whom the help center is for ([Help centers of a project](#help-centers-of-a-project)).
- **Languages** picks the default language and the other languages; the site's buttons and labels appear in each language. See [Languages](#languages).
- **Accent color** colors links, buttons and highlights until a design is saved in the **Design** tab; from then on the design's palette is used.
- **Header and contact** adds up to four links to the header, such as your product or your status page, and a contact button shown in the header and at the end of every page.
- **Ask search engines not to index the help center** is off by default, so people can find the published pages through search engines; turn it on to keep the help center out of search results. Search result pages are never indexed.

## Design studio

The **Design** tab (for people who configure the help center) decides how the public site looks, beyond its colors: the look of each part of the page, the blocks of the home page and their order. Nothing reaches the site until you press **Save**; until then the site keeps its saved design and a badge says there are unsaved changes. A help center that was never designed looks like the **Classic** theme with its accent color.

The studio has three columns (one under the other on narrow screens):

- **Themes, components and blocks** on the left. **Themes** are ready-made looks: Classic (the default), Minimal, Midnight, Friendly, Corporate and Documentation. Picking one replaces the colors, fonts and component looks; **Keep my home page blocks** keeps your blocks and their texts, otherwise the theme's own blocks come with it. Custom CSS is always kept. **Components** shows the choices for each part with a small drawing: header, hero, search box, sections, page lists, article page, callouts, buttons and footer. **Home page blocks** lists the home page from top to bottom: drag a block to move it, or focus its handle and use the arrow keys (the up and down buttons do the same), hide it with the eye, remove it with the bin, and add new ones with **Add block**: hero, search, sections, popular articles, recently updated, questions and answers, banner, text, links and contact. A home page holds up to 30 blocks.
- **Preview** in the middle shows the home page or an article with your draft, using the help center's real sections and pages, drafts included (a sample article when no page has text yet). Switch between light and dark, desktop, tablet and phone widths, and the languages of the help center. Links in the preview do nothing; click a block to edit it.
- **Inspector** on the right edits what is selected: the color mode (light, dark, or automatic with a switch for readers), the light and dark palettes color by color, fonts, text size, corners, spacing, shadows and article width; the options of a component, such as a sticky header, the number of section columns or the article's outline; or a block's title and text in each language of the help center, how many pages it shows, which section they come from, its color and its links. A block title left empty uses the built-in wording of each language. The code button opens **Custom CSS**, which applies only to this help site; `@import`, scripts and addresses other than `https` are removed when it is saved.

**Undo** and **Redo** (also Ctrl/⌘+Z and Shift+Ctrl/⌘+Z outside text fields) step through the changes made since the page was opened, **Discard** goes back to the saved design, and **Reset to default** removes the saved design so the site returns to the Classic theme.

**Design with Claude** takes a description, such as *calm and trustworthy for a bank, navy and gold, serif headings, a notice about the new mobile app at the top*, and proposes a complete design: palettes, fonts, component looks, blocks with texts in the help center's languages and, when needed, a little CSS. It can start from the current draft or from scratch. The proposal appears in the preview first; **Apply to draft** puts it into the draft, where it can be changed and must still be saved, and **Discard proposal** drops it. It uses the Claude settings of the help center ([Building it with Claude](#building-it-with-claude)) and each run appears among the project's analyses.

Saving, applying a theme, resetting and asking Claude are recorded in the audit log. Duplicating a help center copies its design.

## Domains and routing

Every help center answers at its console address, `/help/<address>`. On **Domains & routing** it can also get its own domains and its own address layout.

### Custom domain

A help center can be served at its own domains, such as `help.example.com`, exactly like a status page: point the domain's DNS at the server in front of wizmoni, serve it through the reverse proxy with a TLS certificate keeping the `Host` header, **Add domain** and press **Check**. Checking proves the domain reaches this wizmoni and marks it **Verified**. A help center can have up to 10 domains; the first one added is the **Primary**, and **Make primary** changes it. Links that wizmoni gives out, such as the site address in the console, the bots' links and the `canonical` and `hreflang` addresses for search engines, use the primary verified domain, and the console address until a domain is verified. While the help center is turned on, a domain answers as soon as it is added, so it can be checked.

On its own domain the help center answers at the root (`/`, `/<page>`, `/search`); other languages start with their code (`/en`, `/en/<page>`, `/en/search`), and nothing of the console is served. A domain can belong to only one status page, shared dashboard or help center, and never to the console's own address. See [Status page](33-status-page-oncall.md) for the DNS and reverse proxy steps.

### Address layout

**Languages in the address** chooses how languages appear:

| Choice | Example |
|---|---|
| Prefix other languages | `/install`, `/de/install` |
| Prefix every language | `/en/install`, `/de/install`; an address without a language redirects to the default language |
| One domain per language | `help.example.com/install`, `hilfe.example.com/install`; each domain gets a **Language of the domain** |

With one domain per language, a domain bound to a language serves that language without a prefix and links to another language go to that language's domain; a language without its own domain uses a prefix on the other domains.

**Pages in the address** chooses **Flat** (`/install`) or **Under their section** (`/getting-started/install`, with `/getting-started` listing the section's pages). A page's **Address on custom domains** overrides both and may have several parts, such as `guides/setup/install`; a language's own address overrides it for that language. **Search address** renames `/search`, for example to `/find`. **Base path** serves the help center under a folder of a shared domain, such as `/docs`.

The console address follows the same layout, without the base path and without per-language domains, and the tab shows example addresses on the primary domain. It warns about addresses that clash, such as two pages at the same address or a page at the search address.

**Redirects** send old addresses to new ones, for example after moving from another documentation site: **From** is a path after the base path, **To** is a path on the help center or a full `https://` address, and **Permanent** tells browsers and search engines the move is for good; otherwise the redirect is temporary. Redirects work on custom domains and on the console address.

## Building it with Claude

**Set up with Claude** (from **New help center**, or **Rework the setup** on the **Build with Claude** tab of an existing one) designs a whole help center from what you give it: describe what it should be and paste reference material such as existing documentation, support notes, frequent tickets or an error code table. Claude proposes the title, address, purpose, languages, address layout, domains if you named any, and sections and pages with a first draft of each, with their addresses. Everything in the proposal can still be edited, and unticked parts are left out. For a new help center the result is created closed with every page as a draft; for an existing one the settings are updated, new pages are added as drafts and no existing page is replaced. A domain that is already in use elsewhere is skipped and listed.

**Add pages** on the **Build with Claude** tab plans pages only: Claude proposes sections and pages with a first draft of each, in the default language; untick what you do not want and **Add** the rest as drafts. When the help center already has pages, Claude proposes only what is missing.

In the editor, **Write with Claude** writes the open page from your instructions (**Write the page**) or improves the current content (**Improve the page**); the result is shown next to the page and goes into the editor only when you choose **Use in the editor**, still as a draft. On a language's tab Claude writes in that language, and **Translate with Claude** translates the default language's page into it, following the glossary.

Claude receives only your request, the reference material you paste and the help center's own titles, purpose and glossary: no resources, metrics, logs or other project data. It is told to use only the facts it is given, to mark missing facts with a visible placeholder such as `[to fill: the daily sending limit]`, and to leave internal details out, so read every page before publishing it. The model and effort come from the **Help center writing** process in the Claude settings, and every run is listed under **Analyses**.

## Support bots

Give a bot the **Help center** information on its **Access** tab and it can search the published pages of every help center the project has turned on and read the ones it needs, then answer from them, follow their steps and advice, and give the page's address. When a project has several help centers the bot sees each one's purpose, every result names its help center, and it can open a page as `<help center>/<page>`. Customer bots can read it too, because it holds only what you chose to publish; every preset access level includes it. The bot reads pages in the asker's language: the version published in that language when there is one, otherwise the default language's page, and it answers as its own language setting says. The addresses it gives use the help center's primary verified domain and address layout. Drafts, unpublished changes and help centers that are turned off are never offered to a bot. See [Bots](38-bots.md#access-projects-and-what-the-bot-may-read).

<!-- foot -->
← Previous: [Bots](38-bots.md) · [Documentation](README.md) · Next: [Semantic search](40-semantic-search.md) →
<!-- /foot -->
