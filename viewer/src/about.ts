/** What the About page says about the developer, about AI, about using the app well, and about the work of others in it. Keep it true: see checker/, assistant/, reader/ and app/licenses/credits.txt. */
import type { Block } from "./prose.ts";

/** Where the makers of Synthesizer V sell it. */
export const SYNTHESIZER = "https://store.dreamtonics.com/product/synthesizer-v-studio-2-pro/";

export interface Part { title: string; body: Block[] }

export const ABOUT: Part[] = [
  { title: "Who makes it", body: [
    "I'm Ben Newton, an engineer who discovered music later in life and is making up for lost time. I'm in love with barbershop and the community of people who sing it, and I sing with a small chorus as a member of the Barbershop Harmony Society.",
    "My goal is to become the best singer and musician I can be. This app is my exploration of how technology and AI can help me get there, and I hope it helps you do the same.",
    "AI was used as part of the process of making Quartet Theory."] },
  { title: "Where AI is used, and where it runs", body: [
    "**On your PC.** Nothing is sent anywhere for these:",
    ["**Reading a page**: AI models recognize the notes and the words.",
      "**Singing** (optional): Synthesizer V makes the voices with its own AI.",
      "**Explain aloud**: plays recordings that were made with an AI voice and come with the app."],
    "**In a data center of Anthropic**, the company that makes Claude. Both are optional, and nothing is sent until you start them:",
    ["**Check with Claude**: compares the notes with pictures of your pages.",
      "**Connect Claude**: answers questions about your song and makes the changes you ask for."],
    "**Without AI**, on your PC: the chord names, numbers, explanations and loudness, the way to your first note, playing, mixing and following learning tracks, and the PDFs. They come from written rules. Learning tracks from your chorus's website come straight from there, when you ask for them. The pitch pipe is a recording of a real one."] },
  { title: "Please use it responsibly", body: [
    ["**Respect copyright.** Use music that you have a right to use, and get a paid copy for every singer. Ask the owner before you share or change an arrangement, or make or share recordings of it. Having an AI do it does not replace permission.",
      "**Leave the art to people.** Please don't use AI to make expressive art. Use it as a learning aid that helps you become a better artist: to understand why a chord rings, to learn your part, or to train your ear. Leave the arranging, the interpretation and the performing to people. If you want a new arrangement, work with an arranger.",
      "**Check what AI tells you.** It can be wrong and sound sure. Compare with the page, and trust your ears.",
      "**Be open about it.** If AI had a part in something you share, say so, and don't pass a synthetic voice off as a singer."]] },
];

/** Whose work the app is built on. The complete list with every license is in app/licenses/credits.txt and what the build adds to it. */
export const CREDITS: Part = { title: "Built on the work of others", body: [
  "This app would not exist without the people who made these and shared them:",
  ["**Reading music**: homr by Christian Liebhardt and contributors. RapidOCR, with the PP-OCR models by Baidu. ONNX Runtime by Microsoft, OpenCV, PDFium with pypdfium2, Pillow, NumPy, SciPy and Shapely. English words from SCOWL, collected by Kevin Atkinson.",
    "**Running on your PC**: Python, by the Python Software Foundation and its contributors. WebView2 by Microsoft.",
    "**Drawing music and pages**: Verovio, PDF.js by Mozilla, pdf-lib, jsPDF, svg2pdf.js and fflate. The font is made from Source Sans by Adobe, with the flat and sharp signs of Andika by SIL.",
    "**Singing**: the connection to Synthesizer V uses JUCE by Raw Material Software and the VST3 SDK by Steinberg. Pronunciations come from the CMU Pronouncing Dictionary by Carnegie Mellon University. FFmpeg makes the sound files.",
    "**Sounds**: the voices, piano and organ are from FluidR3 GM by Frank Wen, prepared by Benjamin Gleitzman. The speaking voice is Kokoro by hexgrad.",
    "**Music theory**: the rules for chords and balance follow published guides of the Barbershop Harmony Society and of barbershop arrangers and coaches.",
    "**Landmarks and tips in the Notes tab**: written in our own words after Liz Garnett (Helping You Harmonise), Jim Henry (“I Love to Ring 'Em”), Timothy Chenette (Foundations of Aural Skills), Carole Prietto (Arranging Barbershop Harmony) and the Barbershop Harmony Society's manual “Directing a Barbershop Chorus”, and after a study by Philip Fine, Anna Berry and Burton Rosner. They had no part in making this app.",
    "**The steps beside the song map**: written in our own words after “Directing a Barbershop Chorus” and the Contest and Judging Handbook of the Barbershop Harmony Society, “Song Maps” by Liz Garnett and the Judging Category Description Book of Sweet Adelines International. They had no part in making this app either.",
    "**The emotion wheel**: the idea comes from “The Feeling Wheel” by Gloria Willcox (1982). The words and the drawing are our own.",
    "**How dissonant a chord is**, on the song map: ratings by 30 listeners from “Vocal similarity predicts the relative attraction of musical chords” by Daniel Bowling, Dale Purves and Kamraan Gill (PNAS, 2018), as collected in inconData by Peter Harrison. They had no part in making this app either.",
    "**How much swing is right**, in the song details: “Jazz drummers' swing ratio in relation to tempo” by Anders Friberg and Andreas Sundström (1999). They had no part in making this app either."],
  "Synthesizer V Studio is a product of Dreamtonics, Claude is a product of Anthropic, and HarmonySite is a product of its own company. None of them comes with this app, and none of the companies is connected with it."] };
