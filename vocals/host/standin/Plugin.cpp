// A stand-in for the Synthesizer V plugin: keeps a project as its state, sings it as plain tones,
// and only after work that needs the message loop, as the real one is reported to do.
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_plugin_client/juce_audio_plugin_client.h>
using namespace juce;
#if JUCE_LINUX
// Without this, a small complaint of the test's screen ends the program. Declared here because Xlib's names clash with JUCE's.
extern "C" int (*XSetErrorHandler(int (*)(void*, void*)))(void*, void*);
#endif
struct Tone { double from, to, hz, gain; int shape; };
struct Pretend : AudioProcessor, private Thread {
  CriticalSection lock; std::vector<Tone> tones; std::atomic<bool> ready{false}; String text; int layout = 0; int64 expected = -1, place = 0; Random dice; double noise = 0; int silent = 0, late = 0; std::atomic<int> drops{0}; int dropped = -1; double level = 1; std::atomic<bool> found{false};
  Pretend() : AudioProcessor(BusesProperties().withOutput("Out", AudioChannelSet::stereo(), true)), Thread("sing") {
   #if JUCE_LINUX
    XSetErrorHandler([](void*, void*) { return 0; });
   #endif
    // Like the real one: the breath in the voice is never the same twice. A note can also stay silent.
    noise = SystemStats::getEnvironmentVariable("PRETEND_NOISE", "0.5").getDoubleValue();
    silent = SystemStats::getEnvironmentVariable("PRETEND_SILENT", "0").getIntValue();
    late = SystemStats::getEnvironmentVariable("PRETEND_LATE", "40").getIntValue();  // milliseconds until it begins to sing
    drops = SystemStats::getEnvironmentVariable("PRETEND_DROP", "0").getIntValue();  // how many recordings miss a note, another one each time
    layout = SystemStats::getEnvironmentVariable("PRETEND_LAYOUT", "0").getIntValue();
    text = "{\"version\": 182, \"library\": [], \"tracks\": [], \"time\": {\"meter\": [], \"tempo\": [{\"position\": 0, \"bpm\": 120}]}}"; }
  ~Pretend() override { stopThread(5000); }
  void run() override {
    // Busy, because the app sees by the processor time when the plugin is done
    for (auto end = Time::getMillisecondCounterHiRes() + SystemStats::getEnvironmentVariable("PRETEND_WORK", "2000").getIntValue(); Time::getMillisecondCounterHiRes() < end;) if (threadShouldExit()) return;
    auto p = JSON::parse(text); std::vector<Tone> made;
    auto* tempo = p["time"]["tempo"].getArray();
    auto secs = [&](double b) { double s = 0; for (int i = 0; i < tempo->size(); ++i) { double a = (*tempo)[i]["position"], n = i + 1 < tempo->size() ? (double)(*tempo)[i+1]["position"] : 1e30;
        if (b > a) s += (jmin(b, n) - a) / 705600000.0 * 60.0 / (double)(*tempo)[i]["bpm"]; } return s; };
    if (auto* tracks = p["tracks"].getArray()) for (auto& t : *tracks) {
      if ((bool)t["mixer"]["mute"]) continue;
      auto sing = [&](const var& ref, const var& group) {
        auto name = ref["database"]["name"].toString();
        if (name.isEmpty()) name = t["mainRef"]["database"]["name"].toString();
        double off = ref["blickOffset"];
        if (auto* notes = group["notes"].getArray()) for (auto& n : *notes) {
          double a = (double)n["onset"] + off;
          made.push_back({secs(a), secs(a + (double)n["duration"]), 440 * std::pow(2.0, ((double)n["pitch"] + (double)n["detune"] / 100 - 69) / 12), 0.1, name.isEmpty() ? 0 : 7 + std::abs(name.hashCode()) % 5}); } };
      sing(t["mainRef"], t["mainGroup"]);
      if (auto* refs = t["groups"].getArray()) for (auto& r : *refs) if (auto* lib = p["library"].getArray())
        for (auto& g : *lib) if (g["uuid"] == r["groupID"]) sing(r, g);
    }
    for (int i = 0; i < jmin(silent, (int)made.size()); ++i) made[(size_t)i].gain = 0;
    { ScopedLock l(lock); tones = made; } MessageManager::callAsync([this] { ready = true; });
  }
  void processBlock(AudioBuffer<float>& b, MidiBuffer&) override {
    b.clear(); auto pos = getPlayHead() ? getPlayHead()->getPosition() : Optional<AudioPlayHead::PositionInfo>();
    if (!ready || !pos || !pos->getIsPlaying()) { expected = -1; return; }
    int64 now = pos->getTimeInSamples() ? *pos->getTimeInSamples() : 0;
    {  // Like the real one: the singing starts when a message has run, however far the host is by then, and stays that late
      if (now != expected) { ScopedLock l(lock); dropped = drops > 0 && now == 0 && !tones.empty() ? dice.nextInt((int)tones.size()) : -1; if (dropped >= 0) --drops; level = .5 + dice.nextDouble() / 2; found = false; place = now; Timer::callAfterDelay(late, [this] { found = true; }); }
      expected = now + b.getNumSamples(); if (!found) return;
      now = place; place += b.getNumSamples(); }
    double at = now / getSampleRate(); ScopedLock l(lock);
    for (auto& t : tones) if (&t != tones.data() + dropped) for (int i = 0; i < b.getNumSamples(); ++i) { double s = at + i / getSampleRate(); if (s < t.from || s >= t.to) continue;
        double v = 0, f = jmin(1.0, (s - t.from) * 50, (t.to - s) * 50); for (int k = 1; k <= 1 + 3 * t.shape; ++k) v += std::sin(MathConstants<double>::twoPi * t.hz * k * s) / k;
        v += noise * (dice.nextDouble() - .5);
        for (int c = 0; c < 2; ++c) b.addSample(c, i, float(v * f * t.gain * level)); }
  }
  void getStateInformation(MemoryBlock& m) override {
    MemoryOutputStream o(m, false);
    if (layout == 1) { o << "another form"; return; }
    auto* e = new DynamicObject(); e->setProperty("projectPath", ""); e->setProperty("projectContent", text); e->setProperty("araBridgeEnabled", true);
    o << JSON::toString(var(e), true); o.writeInt64(0); o << "JUCEPrivateData"; }
  void setStateInformation(const void* d, int size) override {
    auto s = JSON::parse(String::fromUTF8((const char*)d, size))["projectContent"].toString();
    if (!JSON::parse(s)["tracks"].isArray()) return;
    MessageManager::callAsync([this, s] { take(s); }); }
  void take(const String& s) {
    while (SystemStats::getEnvironmentVariable("PRETEND_HANG", "").isNotEmpty()) Thread::sleep(100);  // never answers again
    stopThread(5000); ready = false; text = s; startThread(); }
  const String getName() const override { return "Pretend Synthesizer V"; }
  void prepareToPlay(double, int) override {} void releaseResources() override {}
  double getTailLengthSeconds() const override { return 0; } bool acceptsMidi() const override { return true; } bool producesMidi() const override { return false; }
  AudioProcessorEditor* createEditor() override {
    return new GenericAudioProcessorEditor(*this); } bool hasEditor() const override { return true; }
  int getNumPrograms() override { return 1; } int getCurrentProgram() override { return 0; } void setCurrentProgram(int) override {} const String getProgramName(int) override { return {}; } void changeProgramName(int, const String&) override {}
};
AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new Pretend; }
