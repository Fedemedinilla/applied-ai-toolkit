---
'@fedemedinilla/slop-lint': patch
---

Security fixes for texts, file names and pull requests written by someone else. The API, the options and the exit codes do not change.

- **Hostile texts that held the process for seconds no longer do.** Five rules (EST-03, EST-07, SIN-11, FMT-04 and FMT-01-LIST), Markdown mode, the overlap between findings and the SARIF columns took the square of a line or of the document. All of these now grow with the length. The sentence splitter does not yet: a long word followed by many short periods is still slow, so keep a limit on the length of the text you accept from other people.
- **The CLI's output is only text.** It writes control characters, bidirectional marks and the `[` of `##[` as `\u` escapes, whether they come from the text, a file name or the config. That holds for the text report, `--json`, `--sarif` and stderr. A file name that opens with `::` is printed with `./` in front. Before, a document could erase findings on a terminal or run a GitHub workflow command such as `::add-mask::` from a job log. JSON and SARIF hold the same values. The action also stops workflow commands while it runs.
- **More of a Markdown file is linted, so new findings may appear.** An unclosed `<!--` inside a paragraph, one whose `-->` is in another paragraph, `<!-->`, `<!--->` and a line of ```` ```inline code``` ```` no longer hide the rest of the file. GitHub shows that text. A link, an image and a curly or angle quotation now start at the last opening mark before the text, not at the first.
- **`**` in the globs of the config matches a line break in a file name**, so an override for `docs/**` covers every file in the folder.
- A text report of 130,000 findings no longer ends in a stack trace.

If you pass a shell glob to the CLI, start it with `./`: with `*.md`, a file named `--config=notes.md` is read as an option.
