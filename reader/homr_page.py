"""Runs homr on page images and also keeps what it normally throws away.

homr picks the likeliest symbol at every step. This records how likely each pick was and what came
second, plus where the staves are, without changing homr's own result.
"""
import contextlib, io, json, pathlib
import xml.etree.ElementTree as ET

import numpy as np
from homr import main as homr_main
from homr.music_xml_generator import XmlGeneratorArguments, last_time_signatures
from homr.transformer import decoder_inference


def top_two(logits, vocab):
    """[[name, probability], [name, probability]] of the two likeliest symbols."""
    z = logits.reshape(-1, logits.shape[-1])[-1].astype(np.float64)
    p = np.exp(z - z.max())
    p /= p.sum()
    return [[vocab.get(int(i), "?"), round(float(p[i]), 4)] for i in np.argsort(p)[::-1][:2]]


class Recorder:
    """Stands in for homr's connection to its model and notes each step's scores."""

    def __init__(self, binding): self.binding, self.steps = binding, []

    def __getattr__(self, name): return getattr(self.binding, name)

    def get_outputs(self):
        out = self.binding.get_outputs()
        self.steps.append([out[i].numpy()[:, -1:, :].copy() for i in range(3)])
        return out


def record_scores():
    plain = decoder_inference.ScoreDecoder.generate

    def generate(self, *args, **kwargs):
        real, self.io_binding = self.io_binding, Recorder(self.io_binding)
        try:
            symbols = plain(self, *args, **kwargs)
            steps = self.io_binding.steps
        finally: self.io_binding = real
        for symbol, (rhythm, pitch, lift) in zip(symbols, steps):
            symbol.scores = dict(rhythm=top_two(rhythm, self.inv_rhythm_vocab), pitch=top_two(pitch, self.inv_pitch_vocab),
                                 accidental=top_two(lift, self.inv_lift_vocab))
        return symbols

    decoder_inference.ScoreDecoder.generate = generate


record_scores()


CONFIG = homr_main.ProcessingConfig(
    enable_debug=False, enable_cache=False, write_staff_positions=False, read_staff_positions=False, selected_staff=-1,
    transformer_use_gpu=False, segnet_use_gpu=False, coreml_encoder=False, title_detection=False)


def download_models():
    """Fetch homr's models, about 170 MB, unless they are here already."""
    with contextlib.redirect_stderr(io.StringIO()): homr_main.download_weights(False, False, False)


def read_page(image, times):
    """Write <image name>.musicxml and .json beside the image. `times` are the meters in force after the page before.

    Returns (path of the MusicXML or None for a page without music, meters in force after this page)."""
    seen, plain, plain_notes = {}, homr_main.parse_staffs, homr_main.add_notes_to_staffs

    def parse_staffs(debug, staffs, image, **kwargs):
        result = plain(debug, staffs, image, **kwargs)
        back = kwargs["page_to_input_image"]
        seen["staves"] = [[[*back((p.x, p.y[i])), back((p.x, p.y[i + 4]))[1]] for p in s.grid[:: max(1, len(s.grid) // 12)]]
                          for m in staffs for s in m.staffs for i in range(0, len(s.grid[0].y), 5)]  # a braced pair is one staff of ten lines
        (ox, oy), (px, py) = back((0, 0)), back((1, 1))
        seen["heads"] = [[*back((x, y)), w * (px - ox), h * (py - oy)] for x, y, w, h in seen.get("heads", [])]
        seen["scores"] = {f"{round(s.image_coordinates[0])},{round(s.image_coordinates[1])}": s.scores
                          for staff in result for s in staff if s.image_coordinates is not None and hasattr(s, "scores")}
        return result

    def add_notes(staffs, heads, *args):
        seen["heads"] = [[*h.notehead.center, *h.notehead.size] for h in heads]
        return plain_notes(staffs, heads, *args)

    homr_main.parse_staffs, homr_main.add_notes_to_staffs = parse_staffs, add_notes
    try:
        with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
            path = pathlib.Path(homr_main.process_image(str(image), CONFIG, XmlGeneratorArguments(), times))
    except homr_main.NoStaffDetectedError: return None, times
    finally: homr_main.parse_staffs, homr_main.add_notes_to_staffs = plain, plain_notes
    path.with_suffix(".json").write_text(json.dumps(seen, default=float))
    return path, last_time_signatures(ET.parse(path).getroot())


if __name__ == "__main__": download_models()  # used when installing
