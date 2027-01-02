# Research by genre

slop-lint was built for cover letters. Its design for the next version adds three genres (`email`, `follow-up` and `whatsapp`), and a rule enters a genre only with a source. A fourth, `doc`, came after D19. This note gathers the evidence for each genre as of 15 November 2026: what is already sourced, what was checked for this note, and what still has no source and waits.

Each claim carries an evidence tag of the report, written as code so the linter does not read it as a placeholder. The tags are MEDIDO (measured, primary source), NORMA (normative reference or official documentation), REPORTADO (reported by a secondary source), CONSENSO (agreement across sources) and SÍNTESIS (our own synthesis). Where there is no source, the entry says so. The phrases quoted as examples are the patterns the rules look for, so they sit between `slop-lint-disable` and `slop-lint-enable` directives and the docs lint does not report them.

## Sources

- **The report.** The curated deep-research report behind the 52 rules (see [PROMPT.md](PROMPT.md)). It is not in this repository. Entries cite it by section and item.
- **WhatsApp Help Center**, "How to format your messages", https://faq.whatsapp.com/539178204879377, read on 15 November 2026 and again on 2 January 2027 `[NORMA]`.
- **Wikipedia**, "Wikipedia:Signs of AI writing", sections "Collaborative communication" and "Phrasal templates and placeholder text", https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing, read on 15 November 2026. The page publishes no method, so it counts as `[REPORTADO]`, as the report already treats it.
- **The pages listed under "Second pass", below**, opened on 15 November 2026 for MAIL-04, SEG-01, SEG-02, WA-02 and channel length. Their quotes came through a summarizing fetch tool, so each one has to be checked against the live page before a rule cites it in code.

## Signs of generated text by genre

### Email

<!-- slop-lint-disable -->
- **Opening formula.** Wikipedia quotes "I hope this message finds you well. I am writing to request..." as a phrasal template of generated messages `[REPORTADO]`. The report lists "I am writing to express" as English Tier 1 (section 12).
- **Closing formula.** The report lists "thank you for your time and consideration" as Tier 1 only when it is the sole closing line (section 12). Wikipedia quotes "Thank you for your understanding and assistance in this matter" as a template closing `[REPORTADO]`.
- **Chatbot leftovers.** Wikipedia lists "I hope this helps", "Of course!", "Certainly!", "Would you like..." and "let me know" as words to watch in text addressed to the user `[REPORTADO]`. In an email, "let me know" is ordinary, so it is not a candidate rule.
- **Placeholders.** Wikipedia quotes "Best regards, [Your Name]" and "[Your Email Address]" as unfilled placeholders `[REPORTADO]`. slop-lint's FMT-04 already catches bracketed placeholders.
- **Spanish.** The report names "Estimado/a" with a slash as a sign of generated Spanish (section 11, item 3), and "me encantaría tener la oportunidad de" as a calque of English (section 11, item 4).
<!-- slop-lint-enable -->

### Lists in a mail

<!-- slop-lint-disable -->
- **Australian Government Style Manual**, "Lists", https://www.stylemanual.gov.au/structuring-content/lists. The site does not load from the cloud, so the maintainer copied the page by hand on 9 December 2026; the page says it was last updated on 1 April 2025 `NORMA`. It sets no maximum number of items. "Make short lists" carries no figure. It gives two counts. "Don't use a list if you have only one item." "If you list more than 3 items in a sentence, consider breaking the sentence into a fragment list."
<!-- slop-lint-enable -->
- FMT-01-LIST lets a list of two or three items pass and reports one of a single item or of four or more (T-11, decided by the maintainer on 9 December 2026). The single item follows the manual `NORMA`. The four is our reading of the second count. Up to three items read as well in a sentence, and from four on a plain-text mail starts to read as a report `SÍNTESIS`.

### Email subject lines

<!-- slop-lint-disable -->
- The report gives the shape of a job email subject: role, name and one fact, with "Oportunidad emocionante" as the example of what not to write (section 11, item 8) `[SÍNTESIS]`. That supports MAIL-03 for a generic subject read from a `Subject:` or `Asunto:` line. In English the same phrase is "Exciting opportunity". Tracker, a recruiting software vendor, says the strongest messages name skills "rather than vague terms like “exciting opportunity”" `[REPORTADO]` (read on the live page on 4 December 2026).
<!-- slop-lint-enable -->

### Follow-up

<!-- slop-lint-disable -->
- **Copying the previous message.** The report sets a limit of 8 words copied in a row from the job posting (section 11, item 5, and ESP-03 in section 13.1). Applying the same limit to the previous message of a follow-up is our own extension `[SÍNTESIS]`.
- **Empty follow-up formulas** such as "just following up", "circling back", "bumping this", "solo quería hacer un seguimiento" or "perdón por molestar". Neither the report nor the Wikipedia page lists them. The second and fourth passes found sources for some of them and against one. SEG-01 reports the sourced ones.
- **A follow-up with no reference to the first message** (no date, subject or request). The second pass found sources that ask for context, the topic and the role, but none that asks for the date. SEG-02 reports one form of it, an earlier message mentioned and left unnamed (see the fourth pass).
<!-- slop-lint-enable -->

### WhatsApp

- **Official formatting.** The WhatsApp Help Center documents single asterisks for bold, underscores for italic, tildes for strikethrough and three backticks for monospace `[NORMA]`. It also documents a backtick on each side for inline code, a leading `*` or `-` for a bulleted list, `1.` for a numbered list and `>` for a quote, each followed by a space. It does not document double asterisks or `#` headings. So the marks of Markdown bold and headings are not WhatsApp formatting, and WA-01 reports them. A list with `-` or `1.` is valid WhatsApp formatting and must not be reported there.
- **Emoji as bullets.** The report lists emoji used as bullets as a format sign (section 4.4) `[REPORTADO]`. That supports WA-03.
- **Forced informality.** The report says that "che", an emoji or a joke added to sound human do not make a text human (section 11, item 6) `[SÍNTESIS]`. It is not a rule: the rewriter compares the rewritten text with the user's original.
- **Email formulas in a chat** (a formal salutation, a formal closing, a signature of several lines). The second pass found only indirect support, and the fourth found sources on both sides. WA-02 stays out.
- **Written rioplatense register.** The report finds voseo the normal form of address in Argentina, recognized by the Academia Argentina de Letras `[NORMA/REPORTADO]`. Usted stays the formal form, and tuteo is out of place in a rioplatense text (section 7.3). That supports REG-01 with `variety`.

### Internal documents

Added on 9 December 2026, after design decision D19 (4 December 2026) let a fifth profile, `doc`, in. No outside source was opened for it. Its evidence is our own runs, so every entry is `SÍNTESIS` or `MEDIDO`.

- **Evidence tags.** D19 ran slop-lint on a design document of the maintainer, in Spanish. FMT-04 read its evidence tags, such as `[SIN VERIFICAR]`, as unfilled placeholders, and so disqualified the whole document `MEDIDO`. The tags are the report's own convention for saying how a claim is known. `doc` leaves them alone and keeps every other placeholder.
- **"Clave" as a noun.** The same run reported "clave" in its technical sense, a key in a file or an API key `MEDIDO`. LEX-02 lists the adjective. `doc` skips the noun after a determiner `SÍNTESIS`.
- **Colons and straight quotes.** FMT-05 and ORT-02 fired on the same document, and they are typography rules of a letter `SÍNTESIS`. Over the 73 files of `npm run lint:docs` on 9 December 2026, FMT-05 made 69 of the 96 findings of the cover-letter profile `MEDIDO`.
- **Process narration.** A report says how it reached a result, so EST-09, written for a letter, is off `SÍNTESIS`.
- **What waits.** No source gives a Tier 2 budget or a length for a document, so `doc` keeps the cover-letter sizes.
<!-- slop-lint-disable -->
- **Generated openers.** A rule for openers such as "This document provides a comprehensive overview" has no source yet.
<!-- slop-lint-enable -->

### Cover letter

No change. The 52 rules stay as they are, and the cover letter stays the default genre.

## Channel limits

- **Email.** No hard limit was sourced. For a follow-up, Grammarly recommends a body under 150 words and UGA a few sentences (see the second pass); both are advice, not measurements. Length thresholds start at the cover-letter values and are measured on the labelled set, as the design asks.
- **WhatsApp.** Meta documents a technical cap of 4,096 characters for the body of a text message on the WhatsApp Business Platform (see the second pass). It is an API limit, not a style guideline, and no guideline for messages to people was opened.
- **LinkedIn connection note.** The report gives 200 characters on a free account (section 11, item 8). LinkedIn is outside the genres for now.

## Candidate rules and their status

<!-- slop-lint-disable -->
| Id | Genre | What it reports | Evidence | Status |
|---|---|---|---|---|
| MAIL-01 | email, follow-up | "Thank you for your time and consideration" as the only closing line | report, section 12 | implemented in 0.2.0 |
| MAIL-02 | email, follow-up | "Estimado/a" with a slash | report, section 11, item 3 | implemented in 0.2.0 |
| MAIL-03 | email, follow-up | a generic subject on a `Subject:` or `Asunto:` line | report, section 11, item 8, which names one generic subject and no list; Tracker `[REPORTADO]` for the English "exciting opportunity" | implemented in 0.2.0, for that subject only; the English form added on 4 December 2026 |
| MAIL-04 | email, follow-up, whatsapp | the opener "I hope this email/message finds you well" (also "Hope this finds you well", "I trust this email finds you well") and its Spanish calques ("Espero que este mensaje te encuentre bien", "Espero que te encuentres / se encuentre bien"), and the closers "please do not hesitate to contact", "at your earliest convenience", "I look forward to hearing from you" or "to your reply", "quedo atenta a tu(s) comentarios", "quedo a la espera de su respuesta", "quedo a disposición", "agradezco de antemano" | Opener: Wikipedia `[REPORTADO]`, checked on the live page on 17 November 2026; Grammarly and Emphasis `[CONSENSO]`, not rechecked. Closers and the Spanish calque: no published source; the live rewriter eval of 17 November 2026 `[SÍNTESIS]` | implemented in 0.2.0, at level 2 and severity low; "I wanted to reach out" stays out |
| SEG-01 | follow-up | "just following up", "just checking in", "I just wanted to follow up", "just bumping this", "I wanted to bump this", "solo quería saber si viste mi correo", "te escribo para dar seguimiento", "hago seguimiento de mi propuesta", "retomo mi mensaje anterior", "perdón por molestar" | Grammarly, LanguageTool, Reply.io and Proton `[REPORTADO]`, read on the live pages; "solo quería hacer un seguimiento" is a variant of our own `[SÍNTESIS]`. Against: Grammarly accepts "circle back" | implemented on 2 January 2027, at level 2 and severity low; "circling back" stays out |
| SEG-02 | follow-up | an earlier message mentioned ("my previous email") and left there, with no topic in the clause | Grammarly and Proton `[REPORTADO]`, read on the live pages, for context; none for a date | implemented on 2 January 2027, at level 2 and severity low; a follow-up that never mentions the earlier message is not reported |
| SEG-03 | follow-up | more than 8 words in a row copied from the previous message | report, section 11, item 5 `[SÍNTESIS]` | implemented in 0.2.0, with the `previous` option |
| WA-01 | whatsapp | `**` and `#` | WhatsApp Help Center `[NORMA]`, read on the live page | implemented on 2 January 2027, at level 1 |
| WA-02 | whatsapp | email formulas in a chat | for: a guide to business SMS and a blog on excess formality `[REPORTADO]`, neither about these formulas in WhatsApp; against: WhatsApp templates that use them | out: no source (see the fourth pass) |
| WA-03 | whatsapp | emoji used as a bullet | report, section 4.4 `[REPORTADO]` | implemented in 0.2.0 |
| MAIL-05 | email, follow-up, whatsapp | "take … to the next level", an inflated "digital presence", "exciting (new) opportunity", and the same phrases in Spanish | HubSpot, Fortune, Wikipedia and Tracker `[REPORTADO]` for English; none for Spanish, which is the English translated `[SÍNTESIS]` (see the third pass) | implemented on 4 December 2026, at level 2 and severity low |
<!-- slop-lint-enable -->

A rule marked "waits" enters in its own pull request once a source is found. A rule with a `[REPORTADO]` source enters at low severity with that tag, as the design does for the "this matters" extension of LEX-04.

## Second pass, 15 November 2026

Each entry gives the page, a quote under 30 words, and the tag. Only pages that were opened are listed; what search snippets showed without the page opening is under "Still without a source". The quotes came through a summarizing fetch tool and have to be checked against the live page before any rule cites them in code.

### MAIL-04, the stock opener

<!-- slop-lint-disable -->
- Wikipedia, "Wikipedia:Signs of AI writing", https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing `[REPORTADO]`. It lists the opener as a real example of LLM text: "I hope this message finds you well. I am writing to request an edit for the Wikipedia entry". On 17 November 2026 the page's wikitext (`action=raw`) was read without the summarizing tool: the quote is there word for word, as the first example under "Phrasal templates and placeholder text" (a February 2024 edit request at Talk:Spaghetti), not under "Communication intended for the user" as the first pass said.
- The same page, under "Comment-specific indicators", says of talk-page comments: "Many LLM-generated comments tend to sound like they're coming from a clerk or customer service representative" `[REPORTADO]`. It makes the point about wiki comments, not about email, so it is context for MAIL-04 and no evidence for it.
- Grammarly, https://www.grammarly.com/blog/writing-tips/i-hope-this-email-finds-you-well/ `[CONSENSO]`: "the opener has become a recognizable email cliché".
- Emphasis, a UK business writing firm, https://www.emphasis.co.uk/blog/has-i-hope-youre-well-had-its-day/ `[CONSENSO]`: "those five words have become the default opener for almost every email". It adds that the phrase can read as insincere.
- Alore, a sales email blog, https://www.alore.io/blog/what-can-i-say-instead-of-im-reaching-out `[CONSENSO]`. It covers "I'm reaching out" and its softened forms and says: "In cold email the softening can read as hesitation, so state the reason directly." Two reads of the page named different headings for that sentence, so this note names none.
- Purdue OWL, https://owl.purdue.edu/owl/general_writing/academic_writing/email_etiquette.html `[NORMA]`. An email opens with a greeting and closes with a sign-off and a name, but "it is probably acceptable to leave greetings out of your follow-up emails". So the formula belongs to a first email, not to every message.
<!-- slop-lint-enable -->

### Spanish email norms

- Castellano Actual (Universidad de Piura), https://www.udep.edu.pe/castellanoactual/?p=3144 `[NORMA]`: "después del saludo inicial se deben colocar dos puntos y empezar a escribir en el renglón siguiente con mayúscula inicial." A comma there is the English convention.
- Castellano Actual, https://www.udep.edu.pe/castellanoactual/saludos-en-cartas-y-correos-electronicos/ `[NORMA]`. In emails and messages that go on in the same line, "se acepta el uso de punto o de otro signo que corresponda si se continúa en la misma línea".
- These two pages stand in for the RAE and Fundéu pages, which could not be opened (see below).

### SEG-01, empty follow-up formulas

<!-- slop-lint-disable -->
- Grammarly, https://www.grammarly.com/blog/emailing/follow-up-email `[REPORTADO]`, advises against opening with "Just following up", because such lines "don't add new information or give the reader a reason to continue". The same article uses "circle back" as an acceptable opener, so it does not support flagging "circling back".
- LanguageTool, a writing software vendor, https://languagetool.org/insights/post/word-choice-i-just-wanted-to-follow-up/ `[REPORTADO]`, on "I just wanted to follow up": "The major issue with this phrase is that it doesn't explicitly state what you're asking for or seeking."
- Proton, a vendor blog, https://proton.me/es-419/business/blog/follow-up-email `[REPORTADO]`, gives "Perdón por molestar, solo quería consultar…" as an example of an over-apologetic follow-up to avoid.
<!-- slop-lint-enable -->

### SEG-02, a reference to the earlier message

- Grammarly, https://www.grammarly.com/blog/emailing/follow-up-email `[REPORTADO]` says the first line should "quickly remind the recipient what you're referring to and why you're reaching out".
- Proton, https://proton.me/es-419/business/blog/follow-up-email `[REPORTADO]`, on reminders: "Responda en un hilo existente o dé algo de contexto en una o dos frases".
- University of Denver career center, https://career.du.edu/blog/2020/06/29/how-to-write-a-follow-up-e-mail-after-youve-submitted-an-application/ `[CONSENSO]`. The subject of a follow-up on an application should "include the name of the position you're applying for and your name".
- University of Georgia career center, https://career.uga.edu/news/5_essential_e_mail_templates_for_your_job_search `[CONSENSO]`: "Use a straightforward subject line that names the position title." Its follow-up template refers to the specific application.

### WA-02, email formulas in a chat

- Leadsales, a WhatsApp sales tool blog, https://leadsales.io/blog/errores-al-escribir-por-whatsapp-a-clientes/ `[REPORTADO]`, lists an overly formal tone as a mistake with clients: "Lo que necesitas es un tono cercano y natural que invite a la conversación." It says nothing about signatures, so the support is indirect.

### Length of a follow-up and of a WhatsApp message

- Grammarly, https://www.grammarly.com/blog/emailing/follow-up-email `[REPORTADO]`: "keeping the body under 150 words (3–5 sentences)". It also gives 50 to 125 words as a usual range. It is a recommendation, not a measurement.
- University of Georgia career center, https://career.uga.edu/news/5_essential_e_mail_templates_for_your_job_search `[CONSENSO]`: "Keep the email concise, only a few sentences."
- Meta, WhatsApp Business Platform documentation, https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages/ `[NORMA]`: "Maximum 4096 characters." It is the API's cap on a text message body, not a style guideline.

### Still without a source

As of 15 November 2026. The fourth pass, below, found a source for "bumping this" and for the Spanish formulas.

<!-- slop-lint-disable -->
- **MAIL-04 in Spanish, and its closers.** No page opened treats "Espero que este mensaje lo encuentre bien" as a sign of generated text or as a cliché, and none was opened for the closers. MAIL-04 reports them on the strength of the live rewriter eval of 17 November 2026 ([147 fictional cases](../../prose-rewriter/README.md#on-147-cases-d3)), where the register-fit judge named them as the line that decided a failure and no rule had reported them; that is our own measurement with a model as the judge, so they stay at severity low.
- **WA-02.** Nothing solid on "Estimado", "Saludos cordiales" or a signature of several lines being out of place in WhatsApp. Search results showed WhatsApp Business templates that do use "Estimado [nombre]", so the rule would be a low signal, not an error.
- **SEG-01, "bumping this".** No page opened names the phrase.
- **SEG-01, "circling back".** The only page opened (Grammarly) uses it as acceptable. A Vault page did not load its body and The Muse returned 403, so nothing supports flagging it.
- **SEG-01, "solo quería hacer un seguimiento".** The exact phrase is in no page opened. Reply.io criticizes "solo quería saber si…", but only a search snippet showed it.
- **SEG-02, the date of the earlier message.** No page opened asks for it. The sources ask for context, the topic and the role.
- **Fundéu.** fundeu.es refused the search and fetch tools (400, "not accessible to our user agent"). Nothing from Fundéu was checked.
- **RAE.** The pages for "dos puntos", "coma" and "usos de los dos puntos" returned 403. The colon-not-comma rule and the "anglicismo ortográfico" wording showed only in search snippets; the Castellano Actual pages above are the substitute that was opened.
- **Style guides.** The Microsoft and Google style guides were not searched for email openings, and no Fundéu, RAE, Microsoft or Google page on follow-up formulas was found.
- **Surveys with figures.** No outreach survey with reply rates by phrase or by length was opened, so there is no number.
- **WhatsApp length for people.** Only the API cap above. The 360dialog figure of under 1,600 characters showed only in a search snippet.
- **Wikipedia for follow-ups.** On 16 November 2026 the whole of "Signs of AI writing" (250,972 characters) was read through the summarizing fetch tool in three parts, from offsets 0, 100,000 and 200,000; the quotes above come from the second part. No part has follow-up phrases, so the page is no source for SEG-01 or SEG-02. The tool said it shortened the first part, so a phrase in that part could have been missed.
<!-- slop-lint-enable -->

## Third pass, 4 December 2026

The toolkit plan of 4 December 2026 listed four phrases slop-lint did not report: "llevar tu negocio al siguiente nivel", "potenciar tu presencia digital", "exciting new opportunities" and "I hope you're doing well". Each page below was read on the live page, with curl and without a summarizing tool, and each quote is copied from it.

<!-- slop-lint-disable -->
### MAIL-05, marketing stock phrases

- HubSpot, "65 Examples of Corporate Business Babble — and What to Say Instead", https://blog.hubspot.com/marketing/business-babble-translated, published 21 May 2025 `[REPORTADO]`. Under the heading "Take It to the Next Level": "A generic phrase is used when we aren't sure what the "next level" actually is."
- Fortune, "10 Business Cliches You Should Eliminate From Your Vocabulary", https://fortune.com/2016/08/27/business-cliches-worst/, 27 August 2016 `[REPORTADO]`. GetVoIP "used Google's Ngram Viewer tool to make a list of the most annoying clichés and how much their use has increased", and the list opens with "Take to the next level", at 3,714%. Fortune reports the figure; the Ngram query itself was not rerun. The same list holds "Hit the ground running", which LEX-03 already reports.
- Wikipedia, "Wikipedia:Signs of AI writing", section "Undue emphasis on online presence", read with `action=raw` `[REPORTADO]`. Words to watch: "maintains an active / a strong digital presence", "social media presence". The page says: "This wording is particularly idiosyncratic to AI text and relatively uncommon on Wikipedia before ~2024." It describes encyclopedia articles about people and organizations, not mail.
- Tracker, "Email Subject Line Tips to Boost Recruiting Outreach", https://www.tracker-rms.com/blog/email-subject-line/, published 22 September 2025 `[REPORTADO]`: "The strongest cold recruiting messages reference actual skills or experiences rather than vague terms like "exciting opportunity."" It also supports the English form of MAIL-03.
- Workable, "Recruiting email mistakes to avoid when sourcing candidates", https://resources.workable.com/stories-and-insights/recruiting-email-mistakes `[REPORTADO]`: "It’s also best to avoid over-used subject lines, like ‘Interesting opportunity’". No rule reports "Interesting opportunity": no source treats it as a sign of a generated mail.
- TechRepublic, "The 50 most overused business cliches", returned 403 and was not read.
- **Spanish.** No page opened, and no search result, treats "llevar al siguiente nivel", "potenciar la presencia digital" or "oportunidades emocionantes" as a cliché or as a calque. A search found the first one used as advice in marketing blogs and podcasts. The Spanish list of The Hartford ("60 palabras de moda para pequeñas empresas") holds none of them. On 4 December 2026 the maintainer decided that the Spanish phrases enter as the English ones translated, tagged `[SÍNTESIS]`, as MAIL-04 did with its Spanish calque.
- **What the rule leaves out.** "Digital presence" alone can be a fact ("your digital presence today is one Instagram account"), so it counts only after a verb that inflates it or with "strong" or "active". "Al otro nivel" is also a floor of a building, and so is a level that "of" or "de" names ("el siguiente nivel del depósito", "the next level of support"); the cost is a miss on "the next level of success". The Wikipedia essay "Marketing buzzspeak" says such wording "has been around for centuries before the invention of large language models", which is one more reason for severity low.
### "I hope you're doing well", left out

- Grammarly, "“I Hope This Email Finds You Well” Meaning and Alternatives", https://www.grammarly.com/blog/writing-tips/i-hope-this-email-finds-you-well/ `[REPORTADO]`: "Alternatives include “I hope you’re doing well,” “I hope you’re having a good week,”" and "“I hope you’re doing well” is a slightly more casual version of “I hope this email finds you well.”" So the page that calls the opener a cliché offers this greeting as the fix.
- Emphasis, "Has ‘I hope you’re well’ had its day?", https://www.emphasis.co.uk/blog/has-i-hope-youre-well-had-its-day/, by Rob Ashton `[REPORTADO]`: "Personally, I'm on the fence about 'I hope you're well'. Yes, it's a cliché. Yet it's also a ritual – like asking 'How are you?'"
- Neither page treats the greeting as a sign of generated text, and MAIL-04 already left it out as an ordinary greeting. It stays out. `test/stock-formulas.test.ts` checks that no rule reports it, in any genre.

<!-- slop-lint-enable -->

## Fourth pass, 2 January 2027

SEG-01, SEG-02, WA-01 and WA-02 again, for the toolkit plan. Each page under a rule that entered was read on the live page, without a summarizing tool, and each quote is copied from it.

<!-- slop-lint-disable -->
### WA-01, Markdown in WhatsApp

- WhatsApp Help Center, "How to format your messages", https://faq.whatsapp.com/539178204879377 `[NORMA]`, in English and in Spanish: "To bold your message, place an asterisk on both sides of the text", "To add a bulleted list to your message, place an asterisk or hyphen and a space before each word or sentence". Its sections are italic, bold, strikethrough, monospace, bulleted list, numbered list, quote and inline code. None is a heading, and none uses two asterisks.
- The page does not say what happens to a mark it leaves out. That the reader sees the extra asterisks or the hash is our reading of it `[SÍNTESIS]`; it was not tried on a phone.

### SEG-01, empty follow-up openers

- Grammarly, "How to Write a Follow-Up Email", https://www.grammarly.com/blog/emailing/follow-up-email/, updated 7 May 2026 `[REPORTADO]`: "Avoid phrases like “Just following up,” which don’t add new information or give the reader a reason to continue." On "bumping": "overly casual language like “Hey, just bumping this!” can feel unprofessional in some contexts." It offers "I wanted to circle back on the timeline we discussed" as a replacement, so "circling back" stays out.
- Grammarly, "Just Checking In", https://www.grammarly.com/blog/business-writing/just-checking-in/ `[REPORTADO]`: the phrase "doesn’t provide context for the email". The page also says "it may be fine to send" one.
- LanguageTool, https://languagetool.org/insights/post/word-choice-i-just-wanted-to-follow-up/, modified 12 March 2026 `[REPORTADO]`, on "I just wanted to follow up (or its variations like I’m just following up)": "it doesn’t explicitly state what you’re asking for or seeking."
- Reply.io, "Correo de seguimiento", https://reply.io/es/blog/correo-de-seguimiento/, modified 7 October 2026 `[REPORTADO]`. A table of empty formulas ("Fórmula vacía") holds «Solo quería saber si viste mi correo», «Te escribo para dar seguimiento», «Retomo mi mensaje anterior», «¿Alguna novedad?» and «Hago seguimiento de mi propuesta». Of the first it says: "no es la cortesía: es que no dice nada. La frase existe para justificar el envío, no para dar un motivo a quien lee." The rule leaves «¿Alguna novedad?» out, since it is also a plain question.
- Proton, https://proton.me/es-419/business/blog/follow-up-email, published 15 October 2026 `[REPORTADO]`. It asks how to follow up "sin disculparse demasiado («Perdón por molestar, solo quería consultar…»)".
- All four are vendors of writing, mail or sales tools, none gives a figure, and none is about generated text.

### SEG-02, an earlier message left unnamed

- Grammarly, the same page `[REPORTADO]`: "The opening line should quickly remind the recipient what you’re referring to and why you’re reaching out."
- Proton, the same page, on reminders `[REPORTADO]`: "Responda en un hilo existente o dé algo de contexto en una o dos frases".
- Neither gives a test for "context". The rule reports the case a pattern can tell: the sentence follows up on "my previous email" and ends there.

### WA-02, email formulas in a chat, left out

- Textmagic, "The ultimate guide to business texting etiquette", https://www.textmagic.com/blog/ultimate-guide-to-business-texting-etiquette/, modified 21 December 2026, read on the live page: "You also don’t need email-style greetings and sign-offs like “Dear” or “Best regards.” They use up characters for no reason." It is about SMS, where a second part costs money. WhatsApp allows 4,096 characters in a message, so the reason does not carry over.
- Four searches, two in English and two in Spanish, looked for a page on "Dear", "Best regards", "Estimado", "Saludos cordiales" or a signature in WhatsApp. They showed templates for WhatsApp that use "Dear [Name]" and a sign-off (dunefox.io) and "Estimado/a" with "Saludos cordiales" (wando.online), and a guide against "Dear Sir/Madam", for the sake of the first name. Only the search results were read, not those pages. No page from Fundéu or the RAE came up.
- So the one page that names the formulas is about another channel, and the WhatsApp pages disagree. The rule stays out.
<!-- slop-lint-enable -->

## What this note did not cover

- Email norms from a style manual. The second pass opened Purdue OWL and two Castellano Actual pages, but no RAE, Fundéu, Microsoft or Google page.
- Outreach and follow-up surveys. None with figures was opened. When one is used, it is tagged as marketing, as the report does with recruiter surveys.
- How often each sign appears in human email or chat. That is what the labelled set of the design measures, before any genre profile leaves `experimental`.
