# Vocal track maker

Turns a saved project into four sung parts in Synthesizer V, and the four parts into 17 learning tracks. It is optional and runs on your own PC, because it needs your own copy of Synthesizer V Studio 2 Pro (2.1.1 or later). It never changes a note.

## In the app

The app looks for Synthesizer V Studio 2 Pro, version 2.1.1 or newer (`find_studio.py`), and shows these steps only when it is there. Settings says what was found, and can hide them. Open a song and choose the Sing tab. The app then

- puts the script into the scripts folder of Synthesizer V, and keeps it up to date,
- writes each song you send to where the script looks for it,
- watches `Barbershop/Exports` in your user folder, checks the four recordings against the song, mixes them and adds them to the open song,
- makes the 17 learning tracks when you ask for them, from the singing in the open song. They go into a folder for each song in `Barbershop/Learning tracks`, or in another folder that you choose under Settings.

There are two ways to get the song into Synthesizer V. Once the app knows your voices, it writes the whole project itself (`write_project.py`) and opens it, so you only export. It learns the voices in two ways. The list that Synthesizer V writes at each start begins with the voices of your account (`own_voices` explains how that is told). This was seen with version 2.3.1 on one computer, and a list that looks different is left alone. The app also reads projects: those that Synthesizer V lists as recently opened and its safety copies (`remembered_projects`), and those you save or add. It counts the installed voices (`installed_voices`) and says when that number does not fit the names. It keeps a project that you changed by hand before it writes a new one.

The other way is the script: you run it from the Scripts menu, choose the voices and export. A project saved once as `Barbershop/Starter.svp` keeps the voices: each new song opens a copy of it from `Barbershop/Songs`. When it is not found or switched off, no step for Synthesizer V is shown, and nothing is written.

A third way needs no program window at all. The app uses it when it finds the plugin, unless the person chooses the program under Settings to change the tracks by hand: the app gives the project to the Synthesizer V plugin (`sing_with_plugin.py`) and takes its sound as the exports. Each part gets a plugin in a process of its own, and as many run side by side as the memory and the processor allow. The plugin first works out the whole song while it stands still, which shows in its processor time, and then the song is played and recorded once. The plugin begins to sing some blocks after the start and stays that late to the end, by a different amount every time, so the delay is measured by the pitches of the notes and taken out. Recordings are never compared, since the plugin sings differently every time; only for a missing note, the stretch around it is played again. A process has low priority and is ended when it gives no news for two minutes, when the person stops it, or with the app. It uses only the project that the plugin itself saves as plain text. `host/` holds the small library that loads the plugin. The Windows workflow builds it; `host/check.py` makes sure that the copy here belongs to the source.

`service.py` does this behind `app/serve.py`. The requests are in `contract/README.md` under "Vocals service".

## By hand

```sh
pip install -r requirements.txt
python build_song.py song.barbershop       # writes Barbershop/song.json in your user folder
```

1. Copy `synthv/barbershop-sing.lua` into the scripts folder of Synthesizer V and choose Rescan.
2. Run "Barbershop - sing the song" from the Scripts menu. Choose a voice for each new track.
3. Export one mono WAV file for each track.
4. `learning_tracks.py` mixes the 17 MP3 files. `--artist` and `--collection` fill in the tags, such as the album "Bari Solo - My Chorus".
5. To hear the voices in the app, add them to the project: `python add_tracks.py song.barbershop FOLDER`, with the folder that holds the four exports. Open the new file it writes. It refuses recordings that don't keep to the song's tempo and notes all the way through, or that have no singer.

Scripts can't choose a voice, save the project or export, so those steps are done by hand in both cases.

| File | Does |
| --- | --- |
| `build_song.py` | Song order, tempo, words, tuning and timing. Writes the song file and checks it against `contract/` |
| `pronounce.py` | Cuts English words into the sounds of each syllable, from the CMU Pronouncing Dictionary and the rules of a sung accent |
| `singing.json` | Words corrected by ear, as a Synthesizer V dictionary. The rules come from them |
| `carols.json` | Latin words of carols and hymns as churches sing them, and a few names, in the same format |
| `synthv/barbershop-sing.lua` | Fills the tracks from the song file. Keeps your voices, and asks before it replaces notes that you changed |
| `synthv/fake_host.lua` | A stand-in for Synthesizer V, for the tests |
| `write_project.py` | Writes the same singing as the script into a finished project, with the voices and the export settings. Change both together: a test compares them |
| `sing_with_plugin.py`, `plugin_host.py`, `plugin_state.py` | Let the Synthesizer V plugin sing a project without its window |
| `host/` | The library that loads the plugin, and `standin/`, a stand-in for the plugin for the tests |
| `learning_tracks.py` | The 17 mixes |
| `follow.py` | Finds the notes of a song in a learning track, so that the app can light the music while it plays |
| `library.py` | Finds the learning tracks of a song, also those that others made, in the folders you choose |
| `harmonysite.py`, `keeper.py` | Get tracks from a chorus's website that is made with HarmonySite, and keep the login locked by the system |
| `downloads.py` | Notices sound files that come into the Downloads folder, when asked to |
| `add_tracks.py` | Puts the exported voices into a project, for the app to play |
| `service.py` | The hand-off for the app: installs the script, sends songs, and watches for the exports |
| `pretend_studio.py` | Runs the script in the stand-in, or takes the project that the app wrote, and exports buzzing voices, for tests of the whole path |
| `align.py` | Finds where the song begins in a recording, and checks that it lines up to the end |

## What it decides

- **Pitch:** each note is in just tuning, with no vibrato: roots stay on the piano's pitch, the others make pure intervals with them, and the melody only lowers a major third. The key note moves by at most 14 cents (`HOME` in `build_song.py`) and a repeated pitch by at most 20 (`AGAIN`). A held note moves to its new tuning when the chord changes. No line is drawn, except on a printed slide: a still line sounds robotic. The voice moves by itself, and just tuning is set on the note itself. The pitch deviation lane moves a held note, and adds a flutter that differs for each singer (`FLUTTER`): 2 to 16 movements a second of 3 to 6 cents, too fast to hear as a change of pitch, and about as much as a good barbershop singer moves. It is the same for a voice that sings two parts. Chords the analyzer is less than 50% sure of are not tuned. With `NATURAL = true` each voice keeps its own movements instead, and the script moves the middle of each note onto the chord. That needs the voices first: in a new project, run it, choose the voices, and run it again.
- **Tone:** a little breath, more for lead and bass, and slightly less tension (`TONE`). Bright tones bring out the buzz that synthesized voices make in chords.
- **Random numbers:** Synthesizer V sings every note with the same ones unless told otherwise, and then all voices move alike. In the project that the app writes, every note gets its own, as AI Retakes would do. The script can't set them.
- **Expression** is Rigid on every note. **Vocal modes** are in `MODES` in `write_project.py`, only for the voices that were tried by ear and the part they sang. They are at a quarter of the full strength, because more of them buzzes in chords.
- **Vowels** start on the beat. Consonants before a vowel take 0.04 to 0.12 seconds each, and those after it end just as the next word begins. p, t, k, b, d and g get 0.04, because the voice is silent while they are held. p, t and k before a vowel get 0.07 for their puff of air. All six open after a quarter of that time (`BURST`), so the silence before them is short.
- **Slides:** with natural movement, where a voice takes more than 0.06 seconds to reach a note, or leaves it early, a short pitch line holds it. The rest of the note stays natural.
- **Printed marks** for the order, the tempo and the loudness are followed as `contract/README.md` says. A staccato note stops early, for all singers who end a syllable there. A printed slide takes the last 0.45 seconds of the note, or half of a short one.
- **Diphthongs** are written as two vowels, and the second starts 0.15 seconds before the end of the vowel. The "ee" in words like "shine" gets only 0.05 seconds.
- **m, n, ng and l** are held for 0.35 seconds at the end of a long phrase, and 0.6 seconds at the end of the song.
- **Singers with the same syllable at the same time** get the same times. In short notes everything but the vowel shrinks. The consonants before a vowel take their time from the note before, up to half of it, and never less than 0.6 of their full length unless that note is too short even for that.
- **"The"** is "thee" before a vowel sound, such as "the air" or "the hour", and "thuh" elsewhere.
- **Words** that are printed for one singer are sung by all who start a note with it. That also goes for a singer who has some words of their own in the measure, unless a slur is over the note or the words of the two differ nearby. When the others sing different words at the same time, a singer without words takes those that fall on their own notes, so a bass that moves with the baritone sings the baritone's words. `_` in place of a word means: go on with the syllable before, and take nobody's word. The second time through a repeat has the words of the second verse, and a refrain that is printed once has the same words every time.

Any of this can be changed for a word, a note or a singer in `vocals/settings.json`, as `contract/README.md` explains. The numbers are at the top of `build_song.py`.

## The 17 mixes

Each voice is compressed and made equally loud first. Nothing else is done to its sound. A phase shift of the overtones was tried and taken out: it spreads every hard consonant over 12 to 18 milliseconds, differently for each part, which slow playback makes audible. The numbers are at the top of `learning_tracks.py`.

| Track | Mix |
| --- | --- |
| Full-Mix | Lead in the center, bass left, bari 30% left, tenor right, each as loud as the balance of the chords makes that singer on average |
| Bari-Solo | The part alone, in the center |
| No-Bari | The full mix without the part |
| Bari-Predominant | The part in the center, the others 5 dB lower than in the full mix. The lead takes the place the part left |
| Bari-Left | The part on the left, the others on the right |

The last four are made for every part.

A song without a balance, or one sung before the song file had a `level` for each singer, gets fixed levels: lead 0 dB, bass -2, bari -3 and tenor -4. In 48 scores that we read, the balance gave nearly the same by itself (medians 0, -0.6, -3.7 and -5), so using both would count it twice.

## What it can't do yet

- Grace notes are not sung, and are reported. A loudness mark in the middle of a held note counts from the next note.
- A jump whose goal is not on the page is reported. Put the order in the settings.
- The slides have only been tried with a stand-in for Synthesizer V.
- Changes made by hand in Synthesizer V are noticed, and not yet read back into the settings.
- Your own corrections go in `Barbershop/dictionary.json` in your user folder, in the format of a Synthesizer V dictionary. English only. A word that no dictionary has is worked out from its printed pieces (`work_out` in `pronounce.py`): two known words, one letter too many or too few where the word is cut, or pieces that sound as they mostly do in other words. The app says which words it sang as they are spelled. Only the rest, mostly misread words, is left to the synthesizer.

`python -m pytest` runs the tests. They use made-up tones and a stand-in for Synthesizer V.
