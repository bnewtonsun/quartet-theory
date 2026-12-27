# Claude and your songs

Lets a person ask the Claude app on the same PC about the song that is open in Quartet Theory, have it corrected or rewritten, or work through a folder of sheet music: "swap the lead and the baritone in measure 12", "remove the key change", "make song files and learning tracks from everything in this folder". It uses the person's normal Claude plan and no key.

```
Claude app  --stdio-->  server.py  --HTTP-->  service.py (in app/serve.py)  <--asks for work--  the page, viewer/src/assistant.ts
```

- `server.py` is started by the Claude app. It speaks the Model Context Protocol, needs no libraries, and finds the running app by its address.
- `plugin.py` packs it into the plugin that the app offers under Connect Claude in its menu. A plugin can't count on Node or Python being on a PC, so this one names the Python that the app brings along, by its place. That is why every copy of the app makes its own. In the Store version, Windows gives that Python the lasting name `quartet-theory-claude.exe`.
- The installer asks a running `server.py` to end before it replaces that Python. Claude starts it again in the next session.
- `server.js` does the same as `server.py` for the extension, the older way, which `app/extension.ts` packs into `quartet-theory.mcpb`. It runs in the Node of the Claude app. It stays as long as [a plugin's local server isn't promised to work in ordinary chats](https://claude.com/docs/plugins/platform-support).
- `claude_app.py` asks Windows whether the Claude app is there.
- `service.py` passes requests to the page and answers back. It holds no music logic.
- The page checks and carries out every request, because it holds the song with its unsaved corrections.
- `files.py` lists folders, and reads and writes the music in them. It sees only sheet music and song files, never replaces a file that has changed, and never deletes one.
- `contract/assistant-tools.json` describes the tools. The plugin and the extension ask the running app for that list, so a new tool in the app does not need a new one of them.

The rules are in [contract/README.md](../contract/README.md) under "Assistant service".

## What to know

- One song is open at a time, so a folder is worked through one song after another. The app has to stay open.
- Claude compares the notes with pictures of the page. It can misjudge them, so every correction is listed under Check, and what the page doesn't settle stays marked as doubtful.
- A rewriting makes a new version beside the original. The app checks ranges, crossed parts and chords, but only singers can say whether it is good.
- Singing by request needs the plugin of Synthesizer V Studio 2. The steps by hand in the Sing tab stay as they are.
- Claude needs a computer: the plugin works in the Claude app for Windows, macOS or Linux, not on the web or a phone.

## Test

```sh
python -m pytest assistant                   # the service
cd app && npx vite build && node --test test/assistant.test.ts test/folder.test.ts   # the packed plugin and extension, the service and the page together
```

To try it in Claude Code: unzip the plugin into a folder and run `claude --plugin-dir <folder>`.
