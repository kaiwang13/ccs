# ccs on a phone

On a phone, in Termius, ccs shows its phone view: your sessions as a messenger shows them, a conversation laid out for a narrow screen,
answers and messages by touch, and the files a session works on, in English or in Chinese. `ccs`, `ccs a NAME` and `ccs new` open it by
themselves there, and nothing changes at a desk. With `ccs` as the host's startup command in Termius a connection begins there.

ccs knows a phone by its terminal's name and its size: Termius draws with libghostty, and a phone is narrow, or low when it is held
sideways. A terminal that is wide, or names its program as VS Code and Cursor do, is not even asked. `ccs phone` opens the view in any
terminal; `ccs a NAME --shrink` attaches the real one on a phone too; `CCS_PHONE=no` or `yes` in the environment decides for all.

It is made for a phone with its keyboard up, which Termius raises at every tap: some 59 columns by 30 rows. With the keyboard down it
is the same page with more to read. Pinching makes Termius's text larger, and the pages follow.

It is not a terminal of the session's. It reads the conversation from the agent's transcript and asks the session for the rest, so
a session keeps the size your desk gave it, and several phones and desks can be on one. Only **Real terminal** makes the session as
narrow as the phone, until you leave it with Ctrl+Z.

## Your sessions

Those that need you come first, with what they ask, then those at work, then the rest by when something was last said; the ones
that have ended are folded at the end. **Need you**, **Working** and **New** at the top show only those. Each has the last thing said
in it, and a dot when that is news to you.

- A tap opens a session.
- A yes or no is answered right there when all of what it is about fits on its card.
- What a single tap sends, here or in a conversation, waits for three seconds, with **Undo**.
- Typing, or the magnifier, looks for a name, and then for what was said in any conversation. **+** begins a session.

## A conversation

The bar has the way back, a dot for what the session does (it beats while it works, and is a bell when it waits for you), its name, its two
pages, **中** and the menu. With
larger letters their words become signs, and none of them goes; how long it has worked is in the menu.

What you wrote is in a bubble at the right, the agent's answers go across the width, and what it did in between is one line, such
as `13 steps · 3 files changed`, which a tap opens. One with something new opens where that begins, under a line that says so. While you
read further up the box gives way to one line, which says how much is new and leads back down.

- **The session's name** leads to the sessions you were in last, at a desk or here. A tap goes on in that one, and what you had
  written in this one is kept.
- The button in the box sends, and does nothing else. You can write to the agent while it works. What is seldom wanted is in the menu: stopping
  its work, commands, short replies and the mode; `/` has the commands at once, and `^C` stops it.
- A tap on a message has its buttons under it: **Copy**, and Chinese or the original; for an answer **Quote** as well, and **Code** when
  there is some.
- A file that an answer names has a line with **Preview**.
- What you send is there at once, and says so until the agent has read it. What you have written and not sent is kept, and when the
  connection is lost the next one goes on in the same session, with it.
- Text left unsent in the agent's own box, at your desk say, would go with what is sent from here. ccs says so first: a second tap
  sends both, and a button's command is not sent at all.
- **Commands** in the menu, or a `/`, has what is asked of the agent often; typing finds one by its name, and any other is sent as it is typed.
- What the agent asks comes up from the foot, with what it is about and a button for each answer, in all of its words. Before it answers,
  ccs looks whether that question is still there. Codex's answers have no keys: ccs moves its choice to yours with the arrows, sees that
  it got there, and only then confirms. A question that takes several answers or a typed one is answered on the agent's own screen.
- A command that asks something, as Codex's `/new` and `/fork` ask where to go on, has its question here too, and **Go back** leaves it. After
  `/new` or `/clear`, here or at a desk, the page is as empty as the agent's screen, and the new conversation begins with the next message.
- To show the agent a picture, tap the paperclip above Termius's keyboard, or share the picture to Termius: Termius puts it in `/tmp` on the
  machine and its path in the box. Write what it is about after it, and send.
- What Claude suggests to say next is in the empty box, in grey: **Use** puts it there, to be sent or changed first. When the agent suggests nothing
  and its answer ends in a question a yes answers, that is a yes.
- What is in the box is what goes out, as it is.
- When another session needs you, a line at the top takes you there.

A button that has come or moved under your finger by itself is not pressed for a moment.

**Its own screen** is the agent's, folded to the phone's width, for its menus. Everything typed goes to it, with the keys Termius has. The conversation
is back by itself once the menu of a command is done, the command you sent asks something a tap can answer, or another conversation begins there; what a command only prints stays to be read, and
**‹** goes back at any time.

## Files

**Files** has those that are open, those the agent changed with its own tools, those it read or named, and the project's folders; typing
finds any file of the project by its name. An open file follows the file on the disk:

- Markdown is laid out, with its **Contents**
- code has its colours and the numbers of its lines
- a file the agent changed opens on what it changed, the last change first
- **⋮** copies the file or its path, and **Ask** begins a message about it.

Reading on hides the buttons, and going back a little has them again. Only text is shown, the first megabyte of it: a picture or a
program says that it has no preview.

## In Chinese

With the [translate](translate.md) add-on on, the phone view is in Chinese from the start: every answer as it comes, and a file when it is
opened. **中** at the top of a conversation has all of it as it was written, and Chinese again, and is remembered; **中文** or **Original**
does that for one answer, or one file. At a desk nothing is translated unless you ask. Of a file that is all of Markdown and plain text, and
the comments of code; code itself, commands and paths stay as they are, and so does what is in Chinese already. It is done in parts, those
you look at, and each is kept, so that it is there at once the next time.

A double tap puts what you wrote in Chinese in English, there in the box, for you to see and send; another has it as it was. What you do not
translate goes out in Chinese. With nothing of that in the box a double tap is for the conversation, or the file that is open: all of it as it
was written, and Chinese again, as **中** does.

Your own messages are in Chinese as well: those you had put in English in your own words, and any other translated. A tap on one has the
original.

What is translated goes to the server your configuration names, and nothing else does. When that server does not answer, the answer stays
as it was written, with the reason under it, and **中文** asks again.

## Gestures and keys

A swipe only scrolls, a tap does what is written where you tap, and what does something to the agent asks first.

| | |
|---|---|
| Swipe | scroll |
| Tap a message | copy it, see the original, or quote an answer |
| Double tap | translate what you wrote, or else the conversation or the file |
| Tap **Use** | put the grey suggestion in the box |
| `esc` | back |
| `/` | commands |
| `^C`, twice | stop what the agent does |
| `^Z` | leave ccs from wherever you are: your sessions go on, and what is written is kept; on the agent's own screen, back from there |

Termius sends Tab for a double tap, does not say that it was one, and has no setting for it. So on a phone Tab is a double tap and nothing
else: it never puts anything in the box. On the agent's own screen and in the real terminal it is the agent's, as every key is.
`shift tab`, twice, changes the agent's mode, as the menu does. Sideways swipes, long presses and pinching are Termius's own.
In a terminal that sends no taps the arrows and Tab go from one thing to the next, and Enter does it.

## How it looks

It takes the background of your terminal, dark or light. Termius shows whether a session waits for you or works beside the
connection's name. Icons need a font that has them: Ghostty, WezTerm, kitty and Termius bring them, and others get plain signs.

In `~/.config/ccs/config.json`:

```json
{ "addons": { "phone": {
    "replies": ["Continue", "Run the tests", "Commit it"],
    "chinese": true,
    "icons": true
} } }
```

| Key | Default | |
|---|---|---|
| `enabled` | true | false turns the phone view off |
| `auto` | true | false: ccs on a phone is as it is at a desk, and only `ccs phone` opens the view |
| `replies` | as above | the short replies among a conversation's commands |
| `buttons` | false | true: commands, the mode and the replies have a row of buttons above the box |
| `chinese` | true | whether answers and files are read in Chinese until **中** is tapped; it needs the translate add-on |
| `icons` | by terminal | whether your font has a Nerd Font's icons |
