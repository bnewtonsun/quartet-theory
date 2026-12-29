// The one function that the app needs from the Rubber Band Library: a voice that takes another time and keeps its pitch.
#include "single/RubberBandSingle.cpp"
#include <emscripten/emscripten.h>

extern "C" {

/** Notes `from` in the recording come to `to` in the result, both counted in samples. Returns how many samples were written. */
EMSCRIPTEN_KEEPALIVE int slow(const float *in, int length, int rate, double ratio, const unsigned *from, const unsigned *to, int marks, float *out, int room) {
  using namespace RubberBand;
  RubberBandStretcher stretcher(rate, 1, RubberBandStretcher::OptionProcessOffline | RubberBandStretcher::OptionEngineFiner, ratio);
  stretcher.setDebugLevel(-1);
  stretcher.setExpectedInputDuration(length);
  std::map<size_t, size_t> places;
  for (int i = 0; i < marks; i++) places[from[i]] = to[i];
  stretcher.setKeyFrameMap(places);
  stretcher.study(&in, length, true);
  const int block = 1024;
  int done = 0;
  for (int at = 0; at < length; at += block) {
    const float *next = in + at;
    stretcher.process(&next, std::min(block, length - at), at + block >= length);
    int ready;
    while ((ready = stretcher.available()) > 0 && done < room) {
      float *place = out + done;
      done += stretcher.retrieve(&place, std::min(ready, room - done));
    }
  }
  return done;
}

}
