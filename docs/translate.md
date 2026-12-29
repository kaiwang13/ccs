# Translate: write to the agent in Chinese, read it in Chinese

The translate add-on puts Chinese you write into an agent's input in English, and shows the agent's replies in Chinese. The
translating is done by a model you name, through its OpenAI-compatible API, and never by the agent: nothing of it reaches
the agent's context, its usage or its environment, the key included.

## Turning it on

In `~/.config/ccs/config.json`:

```json
{ "addons": { "translate": {
    "enabled": true,
    "provider": { "baseUrl": "https://api.example.com/v1", "model": "your-model", "apiKeyFile": "~/.config/ccs/translate.key" }
} } }
```

`baseUrl` is where the API is: a server with no path, such as `http://10.0.0.3:8000`, means its `/v1`. The key goes in that file on its own (`chmod 600` it: one others can read is refused), or in the variable `apiKeyEnv` names
(`CCS_TRANSLATE_API_KEY` if none is named). Only the file serves the agent's editor key, which runs with the agent's
environment.
A server that wants no key is sent none.

Also in the section, each optional:

| Key | Default | |
|---|---|---|
| `provider.timeoutMs` | 60000 | how long one translation may take |
| `provider.temperature` | 0.2 | null sends none |
| `provider.body` | `{}` | fields added to each request, for what one server alone takes |
| `provider.headers` | `{}` | headers added to each request, such as Azure's `api-key` |
| `provider.force` | false | true: the server, a vLLM, is told how the answer begins, for a model that would answer the text (below) |
| `proxy` | the environment's | a URL, or `none`; http(s) proxies only |
| `direct` | `{ "M-g": "draft", "M-e": "compose", "M-r": "read", "M-a": "whole" }` | keys that act at once: `M-g` is Alt+G |
| `buttons` | `["draft", "whole"]` | which of these have a button on the bar; `compose` (Pad) and `read` (Read) can too, and their keys work without one |
| `keys` | none | keys after the leader, as `{ "e": "compose" }` |
| `draftEditor` | true | false leaves Ctrl+G to the agent's own editor |
| `confirm` | true | false puts Ctrl+G's English in without asking |
| `glossary` | `{}` | `{ "分页": "pagination" }`: terms always translated so |

Any OpenAI-compatible chat completions API serves: OpenAI's, DeepSeek's, a vLLM, SGLang or Ollama server, and the like. A
model that reasons first, as DeepSeek-R1 and Qwen3 do, has its reasoning left out, whether the server sends it beside the
answer or in it as `<think>…</think>`, and so are the blank lines such a model begins with; one that takes no temperature
but its own is asked again without one. Reasoning makes a translation slower and no better, and a server may let you turn
it off: for Qwen3 on vLLM, `"body": { "chat_template_kwargs": { "enable_thinking": false } }`.

Most of what is translated is said to an agent: a request, a question, a word or two. A model may take it as said to it, and answer in
place of translating. ccs marks what is to be translated, shows the model examples of requests that are translated, and asks for the
translation between tags. A smaller model may still answer now and then, more so with its reasoning off; on a vLLM server
`"force": true` leaves it no other way to begin than with the translation. For Qwen4 there:

```json
"provider": { "baseUrl": "http://10.0.0.3:18201/v1", "model": "qwen4-35b-a3b", "apiKeyFile": "~/.config/ccs/translate.key",
  "force": true, "body": { "reasoning_effort": "none" } }
```

Alt+G, Alt+E, Alt+R and Alt+A are ccs's while you are attached: the agent never sees them, and the bar at the foot of the
terminal has a button for Alt+G and Alt+A, to click after Alt+M (`buttons` says which). On a Mac, Alt is Option: Option+G, Option+R and Option+A work as they are. The terminal sends them as
`©`, `®` and `å`, and ccs takes those as the keys, so while you are attached they are not typed into the agent. Option+E
begins an accent on a Mac's keyboard and sends nothing by itself: press Option+E and then Space. A terminal set to send
Option as Alt sends every one as it is (VS Code: `"terminal.integrated.macOptionIsMeta": true`; Terminal: Use Option as Meta
key; iTerm2: Left Option key Esc+). `addons.leader` is the key before a key in `keys`, `Ctrl+]` unless you name another; null
takes none. The leader twice sends one to the agent.

## Writing in Chinese

**In the agent's own input.** Type in Chinese as usual, then press the agent's key for an external editor: Ctrl+G in Claude
Code; Codex has the same command (`open_external_editor` in its keymap), which reads the same variables. The draft is shown with its English as it comes; Enter puts the English in its place, Tab asks again, Esc
keeps the Chinese. The English is then in the input, to read and change before you send it. **Alt+G** presses the agent's
key for you, for a terminal that keeps Ctrl+G for itself, as VS Code's does. A draft with no Chinese in it
opens in your own editor (`$VISUAL`, `$EDITOR`), as the key did before. ccs sets the agents' editor when a session starts, so
a session running already has this after `ccs restart NAME`.

**In the pad.** **Alt+E** opens a pad over the session. Write, Enter to see it in English, Enter again to put the
English in the agent's input, or Ctrl+S to send it at once. Ctrl+J starts a new line, and a paste keeps its lines. Esc goes
back to the session and keeps what you wrote for the next time you open the pad. The pad works with any agent.

## Reading in Chinese

**Alt+R** opens the reader on the agent's last reply, shown as Markdown as the session shows it: headings, emphasis,
code, lists, quotes and tables. It comes from the agent's transcript, as the agent wrote it, so nothing of the screen is
guessed at. You pick what to read in Chinese, and its translation, rendered as Markdown too, appears right under it:

- **Click** a paragraph, a list item, a table or a code block: its Chinese appears under it. Click the Chinese to put it away.
- **Drag** across part of a paragraph, even a few words: that part, grown to whole words, appears under its paragraph,
  after a line that quotes it.
- **By key**: `n` and `p` pick the next paragraph and the one before, `N` and `P` add one to the pick, Enter translates the
  pick (or puts its Chinese away), Esc puts the pick down.
- **Tab** shows the whole reply in Chinese, and back. **Alt+A**, from the session, opens the reader on the last reply with
  all of it in Chinese.

`[` and `]` go to the reply before and after, ↑ ↓ PgUp PgDn and the mouse wheel scroll, `y` copies the pick, or else what is
shown, to your clipboard (where your terminal lets a program set it), and `q`, or Esc with nothing picked, goes back. While
the reader is open it has the mouse; most terminals still select their own way with Shift held. Each piece is translated on
its own, and kept: what was read before is shown at once.

`ccs translate [--to en|zh] [TEXT…]` translates text, or what is piped in: into English if it has Chinese in it, otherwise
into Chinese.

## What it leaves out

Nothing is translated while you type, and nothing is written into the agent's screen: a translation is always something you
ask for, and the session's screen and your scrollback stay the agent's own. The reader has the agent's replies, not the rest
of the screen: a tool's output is not in it. The English the pad and Ctrl+G show is shown as it will go into the input, its
Markdown not rendered. The pad and the reader need ccs's nmux binary (`ccs doctor` says if a session would attach without
it).

## For programs

`ccs translate --batch` reads lines of `{"n": 1, "text": "…", "to": "zh"}` and answers each with `{"n": 1, "text": "…"}` or `{"n": 1, "error": "…"}`
as soon as it is done, four at a time. [`ccs phone`](phone.md) translates with it.
