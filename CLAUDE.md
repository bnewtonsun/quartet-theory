# Working in this repository

- `reader/`, `checker/`, `analyzer/`, `viewer/` and `vocals/` never import from each other. They share only `contract/`. `app/` joins them and holds no music logic of its own.
- The reader reports doubtful notes and never fixes them by guessing at the harmony. The analyzer never changes a note.
- The checker is optional, so the app must work without it. It records edits in `corrections.json`, marked `"by": {"kind": "ai"}`, and never overrides a person.
- `vocals/` is optional and runs on the user's own PC. It keeps its settings apart from the score and never changes a note.
- `contract/README.md` holds the rules for corrections, saved projects and the reader service.
- A change to `contract/schemas/` needs a version change, an updated sample and a passing `python -m pytest contract`.
- Do not commit sheet music unless it is in the public domain or written for this project.
- A change that a person using the app would notice needs a plain sentence in `app/changes.json`, under the version without a date. See "Versions" in `README.md`.
- Something new in the app that others made, such as a font, a sound, a model or a word list, needs a line in `app/licenses/credits.txt`.
