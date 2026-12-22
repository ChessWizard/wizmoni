<!-- nav -->
[wizmoni](../../README.md) · [Documentation](README.md) · [Türkçe](../tr/40-semantic-search.md)
<!-- /nav -->

# Semantic search

Help centers and the external sources of bots are searched by meaning as well as by words. A question such as "I can't log in anymore" finds the page titled "Reset your password" even though they share no word, and a Turkish question can find an English page. Words still count: an error code, a product name or an exact phrase ranks the page that contains it first.

## How it works

Every page and every source document is cut into passages of about 1,400 characters along headings and paragraphs, with a little overlap so a sentence is never lost between two passages. Each passage is turned into an **embedding**: a list of a few hundred numbers that places the passage's meaning in space, so passages that mean similar things end up close together. A question is turned into an embedding the same way, and the closest passages are its semantic matches.

Each search runs two searches at once and merges them:

- **by words**: the passages that contain the question's words, whole words for short ones and word starts for longer ones;
- **by meaning**: the passages whose embeddings are closest to the question's.

The two lists are merged by rank (reciprocal rank fusion), so a passage found by both rises to the top. A semantic match must be close enough to count: weak matches are dropped instead of filling the list with unrelated pages.

Only passages that changed are embedded again. A help center is reindexed within five minutes after a page is published, changed or removed, and a source when it syncs.

## Choosing a provider

Under **Settings → Assistant → Semantic search** an owner or admin chooses where embeddings come from:

| Provider | Where it runs | Notes |
| --- | --- | --- |
| **Local** (default) | On the wizmoni server | `multilingual-e5-small`, about 135 MB, 100 languages. Nothing leaves the server. Download it once with **Download model**. |
| **Voyage AI** | Voyage's API | Needs a Voyage API key; passages and questions are sent to Voyage. |
| **OpenAI** | OpenAI's embeddings API | Needs an OpenAI API key; passages and questions are sent to OpenAI. |
| **Off** | — | Search by words only. |

Changing the provider or the model reindexes everything in the background; search keeps working by words until it is done. **Similarity test** shows how close two sentences are with the current model, and **Search test** runs a question against the indexed pages and shows which matched by words, by meaning or by both.

The local model is downloaded only when you press **Download model**, or at start when `WIZMONI_EMBED_AUTO_DOWNLOAD=true`. It is kept in `WIZMONI_MODELS_DIR` (by default the `models` folder under `WIZMONI_HOME`); `WIZMONI_EMBED_MODEL_URL` points the download at a mirror for servers without access to Hugging Face.

## Where vectors are kept

Embeddings are stored in PostgreSQL next to their passages. When the database has the `pgvector` extension, the closest passages are found inside PostgreSQL; the official image builds and installs it for its embedded PostgreSQL. Without it, wizmoni compares vectors itself, which is fine for thousands of passages; for hundreds of thousands, install `pgvector` on your PostgreSQL.

## What uses it

- the public search of every help center and its search page;
- bots that answer from a help center (`search_help`) and from external sources (`search_sources`);
- the assistant, through the help center tools.

<!-- foot -->
← Previous: [Help center](39-help-center.md) · [Documentation](README.md) · Next: [Environments and secrets](41-environments-secrets.md) →
<!-- /foot -->
