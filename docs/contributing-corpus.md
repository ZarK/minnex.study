# Contributing Public-Domain Works to Minnex Study

Minnex Study is built for ordinary readers exploring authentic historical texts alongside dynamic maps, timelines, and lineages. Because Study downloads, indexes, and pairs every official work with structured people-and-places data across countries, **every work in the official catalog must have clean, verifiable rights**.

This guide explains our licensing standard in plain English, how to avoid the most common copyright traps, where to find verified public-domain texts by language, and how to suggest or package a work.

---

## The 30-Second Licensing Decision Tree

Ask these four questions about the exact edition you want to add:

1. **Did the original author die at least 71 years ago?**
   - Example: in **2026**, the author must have died in **1955 or earlier** (or be an ancient/medieval anonymous creator, or have explicitly released the work under **CC0**, **CC BY**, or **CC BY-SA**).
   - **No** -> Not eligible for the official catalog. You can still read it privately on your own device using [local book import](creating-packs-and-worlds.md#1-private-local-books).
2. **Is this a translation or modern critical edition?**
   - **No** (original-language historical text with no modern editorial apparatus) -> Continue to step 3.
   - **Yes** -> Did the **translator and/or critical editor** *also* die at least 71 years ago (or explicitly release the translation under **CC0**, **CC BY**, or **CC BY-SA**)?
     - **No** -> Not eligible for the official catalog (see [The Translation & Critical-Edition Trap](#the-translation-and-critical-edition-trap)).
3. **Does the digitized source or transcription have an open license with NO `NC` and NO `ND` restrictions?**
   - Allowed: **Public Domain**, **CC0 1.0**, **CC BY 3.0 / 4.0**, **CC BY-SA 3.0 / 4.0**.
   - Not allowed: **CC BY-NC**, **CC BY-NC-SA**, **CC BY-ND**, **CC BY-NC-ND**, "free for non-commercial use only", or "all rights reserved".
4. **Can you link directly to an HTTPS rights or colophon page proving steps 1–3?**
   - **Yes** -> Ready to submit via the **Suggest a public-domain work** issue form!

---

## Norway/EU Life+70 vs. US Pre-1931 Public Domain

Many online libraries operate under **United States** copyright law, where works first published before 1931 (advancing by one year every January 1) are in the US public domain regardless of when the author died.

Minnex Study follows **Norway and European Union copyright law (Life+70)**:

- Copyright lasts for the creator's entire life **plus 70 full calendar years after the year of death**.
- A creator's works enter the public domain on **January 1 of `deathYear + 71`**.
- Formula: **`deathYear <= currentYear - 71`**
  - In **2026**: `2026 - 71 = 1955` -> creators who died in **1955 or earlier** are in the public domain; someone who died in **1956** enters on January 1, **2027**.
  - In **2027**: `2027 - 71 = 1956`.

### Why Project Gutenberg is not automatically eligible

A novel published in 1924 by an author who died in 1970 is public domain in the United States (and hosted on Project Gutenberg), **but it remains under copyright in Norway and the EU until 2041**. Always verify the death year of both the author and any translator before suggesting a Project Gutenberg edition.

---

## The Translation and Critical-Edition Trap

This is the single most common reason a well-intentioned suggestion cannot enter the official catalog:

> **An ancient author does not make a modern translation public domain.**

Every translation, modern scholarly critical edition, introduction, and set of explanatory footnotes creates a **separate copyright** belonging to the translator or editor under the same Life+70 rule.

| Work | Original Author | Translation / Edition | Official Catalog Status |
| --- | --- | --- | --- |
| *The Odyssey* | Homer (c. 8th c. BCE) | Samuel Butler (died **1902**) | **Eligible**: both author and translator pass Life+70 |
| *The Odyssey* | Homer (c. 8th c. BCE) | Robert Fagles (died **2008**) | **Not eligible**: translator copyright runs until **2079** |
| *An Egyptian Princess* | Georg Ebers (died **1898**) | Eleanor Grove (died **1905**) | **Eligible**: both author and translator pass Life+70 |
| *Heimskringla* | Snorri Sturluson (died **1241**) | Gustav Storm (died **1903**) | **Eligible**: classic Norwegian translation passes Life+70 |
| *Heimskringla* | Snorri Sturluson (died **1241**) | Modern 1990s translator (living) | **Not eligible**: translation is still in copyright |

**Tip:** When suggesting a translated classic, look for classic 19th- or early 20th-century translations whose translator died at least 71 years ago, or modern translations explicitly released under CC0, CC BY, or CC BY-SA.

---

## Why Non-Commercial (NC) and No-Derivatives (ND) Sources Are Excluded

Official Minnex Study corpus packs must allow:

- **Indexing and structuring** (chapter parsing, search indexing, and zero-excerpt entity linking), which can be considered derivative processing under strict `ND` clauses.
- **Unrestricted redistribution** across personal, educational, institutional, and commercial environments without legal ambiguity, which `NC` clauses prohibit.

If a publisher holds copyright or wants to restrict commercial reuse, they do **not** need to give up their rights; they can self-host their own `minnex.catalog/1` publisher feed with explicit reader license acceptance (see [Creating Packs](creating-packs-and-worlds.md#2-third-party-publisher-feeds)).

---

## Approved Public-Domain Repositories by Language

### Norwegian & Nordic Languages

| Repository | Languages | Typical Rights | What to Double-Check |
| --- | --- | --- | --- |
| **[Bokselskap.no](https://www.bokselskap.no/)** | Norwegian (Bokmål, Nynorsk, Riksmål, Dano-Norwegian) | Public domain & open scholarly literary texts | Verify the edition's colophon has no NC/ND clause and check any editor notes. |
| **[Heimskringla.no](https://heimskringla.no/)** | Old Norse, Norwegian, Danish, Swedish, Icelandic | Nordic sagas & chronicles | **Check the translator!** Classic 19th-century editions are PD; modern volunteer translations need an explicit CC0 / CC BY / CC BY-SA license. |
| **[Project Runeberg](https://runeberg.org/)** | Norwegian, Swedish, Danish, Finnish, Icelandic | Nordic Life+70 Public Domain | Confirm all credited contributors (author, translator, illustrators) pass Life+70. |
| **[Nasjonalbiblioteket (NB.no)](https://www.nb.no/)** | Norwegian, Sámi, Nordic & historical imprints | Public Domain (*Fri bruk*) | Confirm the NB.no record explicitly states *Fri bruk* / Public Domain and check translator/illustrator dates. |

### English, Classical & Worldwide Languages

| Repository | Languages | Typical Rights | What to Double-Check |
| --- | --- | --- | --- |
| **[Standard Ebooks](https://standardebooks.org/)** | English | **CC0 1.0** transcription/formatting | Verify Norway/EU Life+70 for original author and translator (Standard Ebooks targets US PD). |
| **[Project Gutenberg](https://www.gutenberg.org/)** | Multilingual (strong EN, FR, DE, ES, IT, FI, ZH) | US Public Domain | Verify Norway/EU Life+70 for both author and translator; avoid post-1955 deaths. |
| **[Perseus Digital Library](https://www.perseus.tufts.edu/)** | Ancient Greek, Latin, Arabic, Old Norse, English | **CC BY-SA 4.0** (canonical TEI XML) | Verify the translator's death year for English translations (Greek/Latin originals are ancient). |
| **[Wikisource](https://wikisource.org/)** | 70+ languages (`no.wikisource.org`, `en.wikisource.org`, etc.) | **CC BY-SA 4.0** / Public Domain | Prefer proofread editions (`Page:` / Index-backed); verify author and translator death years. |
| **[eBible.org](https://ebible.org/)** | 1,000+ languages (scripture translations) | Varies per translation | Only Public Domain, CC0, CC BY, or CC BY-SA translations qualify; reject `CC BY-NC` and `CC BY-ND`. |

---

## How to Suggest a Work

1. Open a new issue using the **Suggest a public-domain work** template (`.github/ISSUE_TEMPLATE/suggest-corpus.yml`).
2. Fill in all four licensing sections honestly, including a direct HTTPS link to the rights page or colophon.
3. Our automated intake check runs immediately when you open or edit the issue:
   - Checks whether the work or URL is already in Minnex Study (`status:duplicate`).
   - Evaluates Norway/EU Life+70 math for **both** the original author and any translator/critical editor.
   - Rejects `NC` / `ND` licenses and verifies your HTTPS proof link and repository host.
   - Applies `license:auto-ok` + `status:ready-for-processing` when all four checks pass, or `license:needs-review` with specific hints when a maintainer should look closer.

You can also run the exact same check locally before opening an issue:

```bash
node scripts/catalog/intake-check.mjs --issue-body-file my-suggestion.md
```

---

## Contributor Packaging Workflow (`minnex-study pack`)

Want to go further and prepare a complete, validated corpus pack or test a book in Minnex Study before proposing it?

1. **Create a pack folder** with a self-describing `corpus.json` (`minnex.study-corpus/1`), your clean chaptered text or source files, and an optional zero-excerpt `names.json` (`minnex.work-names/4`).
2. **Keep zero prose excerpts in names packs:** `minnex.work-names/4` stores only entity names, unit addresses, canonical identities (`wikidata:Q...`, `work:...`), coordinates, and typed person-place relations (using numeric 0-based sentence indices, never copied sentences or quotes).
3. **Validate locally with `minnex-study pack`:**
   - Package and validate your corpus manifest, asset hashes, cross-OS file paths, and names pack locally with `minnex-study pack`, or run the deterministic validator oracle directly:

```bash
node -e '
import { readFileSync } from "node:fs"
import { validateStudyArtifact } from "./server/contracts/validate-study-artifact.mjs"

const data = JSON.parse(readFileSync("./corpus.json", "utf8"))
console.log(JSON.stringify(validateStudyArtifact({ data, trustTier: "official" }), null, 2))
'
```

4. **Test in Reading and Atlas:** Import your local pack into Minnex Study (Library -> **Add local book or pack**) to inspect chapters, search results, and linked places before submitting or publishing.

For full manifest schemas, private personal books, and third-party publisher feeds, continue to [Creating Packs](creating-packs-and-worlds.md).
