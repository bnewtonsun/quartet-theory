# Claude and your songs

Lets a person ask the Claude app on the same PC about the song that is open in Quartet Theory, have it corrected or rewritten, or work through a folder of sheet music: "swap the lead and the baritone in measure 12", "remove the key change", "make song files and learning tracks from everything in this folder". It uses the person's normal Claude plan and no key.

```
Claude app  --stdio-->  server.js  --HTTP-->  service.py (in app/serve.py)  <--asks for work--  the page, viewer/src/assistant.ts
```

- `server.js` runs in the Claude app. It speaks the Model Context Protocol, needs no libraries, and finds the running app by its address. `app/extension.ts` packs it into `quartet-theory.mcpb`, which the app offers under Connect Claude in its menu.
- `claude_app.py` asks Windows whether the Claude app is there, and opens the extension in it when the person presses "Add to Claude". The Claude app asks before it installs anything. The steps by hand stay, because its install window has failed for some people ([mcpb issue 281](https://github.com/modelcontextprotocol/mcpb/issues/281)).
- `service.py` passes requests to the page and answers back. It holds no music logic.
- The page checks and carries out every request, because it holds the song with its unsaved corrections.
- `files.py` lists folders, and reads and writes the music in them. It sees only sheet music and song files, never replaces a file that has changed, and never deletes one.
- `contract/assistant-tools.json` describes the tools. The extension asks the running app for that list, so a new tool in the app does not need a new extension.

The rules are in [contract/README.md](../contract/README.md) under "Assistant service".

## What to know

- One song is open at a time, so a folder is worked through one song after another. The app has to stay open.
- Claude compares the notes with pictures of the page. It can misjudge them, so every correction is listed under Check, and what the page doesn't settle stays marked as doubtful.
- A rewriting makes a new version beside the original. The app checks ranges, crossed parts and chords, but only singers can say whether it is good.
- Singing by request needs the plugin of Synthesizer V Studio 2. The steps by hand in the Sing tab stay as they are.
- Claude needs a computer: the extension works in the Claude app for Windows, macOS or Linux, not on the web or a phone.

## Test

```sh
python -m pytest assistant                   # the service
cd app && npx vite build && node --test test/assistant.test.ts test/folder.test.ts   # the packed extension, the service and the page together
```

To try it in Claude Code: unzip `app/dist/quartet-theory.mcpb` and run `claude mcp add quartet-theory -- node <folder>/server/index.js`.
