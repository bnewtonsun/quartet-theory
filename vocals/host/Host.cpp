// A small audio host for one VST3 instrument, called from Python (host.py) through plain C functions.
// The plugin does its work in messages between two blocks of sound. So everything happens on the thread that calls,
// and after every block the messages run while the song's clock stands still. A host that renders without this pause
// gets the singing late, and by another amount each time.
#include <juce_audio_processors/juce_audio_processors.h>
#include <cmath>
using namespace juce;
#if JUCE_WINDOWS
 #define PUBLIC extern "C" __declspec(dllexport)
#else
 #define PUBLIC extern "C" __attribute__((visibility("default")))
#endif

namespace {
struct Clock : AudioPlayHead {
  std::vector<double> at, bpm;  // tempo marks in quarter notes
  double rate = 44100; int64 sample = 0; bool playing = false;
  double quarters(double seconds, double& now) const {
    for (size_t i = 0;; ++i) {
      now = bpm[i];
      double span = i + 1 < at.size() ? (at[i + 1] - at[i]) * 60 / bpm[i] : 1e30;
      if (seconds < span) return at[i] + seconds * bpm[i] / 60;
      seconds -= span;
    }
  }
  Optional<PositionInfo> getPosition() const override {
    PositionInfo p; double now = 120, q = quarters((double) sample / rate, now);
    p.setTimeInSamples(sample); p.setTimeInSeconds((double) sample / rate); p.setPpqPosition(q); p.setBpm(now);
    p.setTimeSignature(TimeSignature{4, 4}); p.setPpqPositionOfLastBarStart(std::floor(q / 4) * 4); p.setBarCount((int64) (q / 4));
    p.setIsPlaying(playing); p.setIsRecording(false); p.setIsLooping(false);
    return p;
  }
};
struct Host {
  ScopedJuceInitialiser_GUI gui; Clock clock; std::unique_ptr<AudioPluginInstance> plugin; int block = 512; MemoryBlock state;
};
void run(int milliseconds) { MessageManager::getInstance()->runDispatchLoopUntil(milliseconds); }
void tell(char* to, int size, const String& what) { what.copyToUTF8(to, (size_t) size); }
}

PUBLIC Host* host_open(const char* file, double rate, int block, char* problem, int size) {
  try {
    auto h = std::make_unique<Host>();
    h->clock.at = {0}; h->clock.bpm = {120}; h->clock.rate = rate; h->block = block;
    VST3PluginFormat format; OwnedArray<PluginDescription> found; String why;
    format.findAllTypesForFile(found, String::fromUTF8(file));
    if (found.isEmpty()) { tell(problem, size, "there is no instrument in this plugin file"); return nullptr; }
    h->plugin = format.createInstanceFromDescription(*found[0], rate, block, why);
    if (!h->plugin) { tell(problem, size, why); return nullptr; }
    h->plugin->setPlayHead(&h->clock); h->plugin->setNonRealtime(true);
    h->plugin->setRateAndBufferSizeDetails(rate, block); h->plugin->prepareToPlay(rate, block);
    return h.release();
  } catch (const std::exception& e) { tell(problem, size, e.what()); return nullptr; }
}
PUBLIC void host_close(Host* h) { if (h->plugin) h->plugin->releaseResources(); delete h; }
PUBLIC void host_run(int milliseconds) { run(milliseconds); }
PUBLIC int host_channels(Host* h) { return h->plugin->getTotalNumOutputChannels(); }
// The state stays valid until the next call.
PUBLIC int host_save(Host* h, const void** data) {
  h->state.reset(); h->plugin->getStateInformation(h->state); *data = h->state.getData(); return (int) h->state.getSize();
}
PUBLIC void host_load(Host* h, const void* data, int size) { h->plugin->setStateInformation(data, size); }
// Some plugins only take a state over once their window was made. It is never shown.
PUBLIC int host_make_window(Host* h) {
  auto* editor = h->plugin->createEditorIfNeeded(); if (!editor) return 0;
  { struct Hidden : DocumentWindow { Hidden(Component* c) : DocumentWindow("Synthesizer V", Colours::black, 0) { setUsingNativeTitleBar(true); setContentOwned(c, true); } void closeButtonPressed() override {} } window(editor); run(50); }
  return 1;
}
// Sings `frames` samples from the start of the song into `sound`, one channel after the other. Gives back how many it wrote.
PUBLIC int64_t host_sing(Host* h, const double* at, const double* bpm, int marks, int64_t frames, float* sound, int channels, int (*going)(int64_t)) {
  h->clock.at.assign(at, at + marks); h->clock.bpm.assign(bpm, bpm + marks);
  const int all = jmax(h->plugin->getTotalNumOutputChannels(), h->plugin->getTotalNumInputChannels());
  AudioBuffer<float> buffer(all, h->block); MidiBuffer midi;
  h->clock.playing = false; h->clock.sample = 0; h->plugin->reset();
  auto step = [&](int n) { buffer.setSize(all, n, false, false, true); buffer.clear(); midi.clear(); h->plugin->processBlock(buffer, midi); run(1); };
  for (int i = 0; i < 20; ++i) step(h->block);  // stopped, so that the plugin goes back to the start
  h->clock.playing = true;
  int64_t done = 0;
  while (done < frames) {
    // Singing that starts when the first message runs is late by the first block, so that one is very short.
    const int n = (int) jmin((int64_t) (done ? h->block : 32), frames - done);
    h->clock.sample = done; step(n);
    for (int c = 0; c < jmin(channels, all); ++c) FloatVectorOperations::copy(sound + c * frames + done, buffer.getReadPointer(c), n);
    done += n;
    if (going && going(done)) break;
  }
  h->clock.playing = false; step(h->block);
  return done;
}
