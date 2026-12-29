"""Runs homr on page images and also keeps what it normally throws away.

homr picks the likeliest symbol at every step. This records how likely each pick was and what came
second, plus where the staves are, without changing homr's own result.
"""
import copy, json, os, pathlib, threading
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import onnxruntime
from homr import simple_logging

simple_logging.eprint = lambda *args, **kwargs: None  # homr says much. Before the other imports, which each take their own copy.

from homr import main as homr_main, staff_dewarping, staff_parsing, staff_parsing_tromr
from homr.music_xml_generator import XmlGeneratorArguments, last_time_signatures
from homr.segmentation import inference_segnet
from homr.transformer import decoder_inference, encoder_inference, staff2score
from homr.transformer.configs import Config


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


# The rest up to CONFIG only saves time. homr gives the same result without it.

WORKERS = max(2, min(4, os.cpu_count() or 4))  # with 4 the reader needs about 2.2 GB, and 0.3 GB more for each one more
pool = ThreadPoolExecutor(WORKERS)


class OneThreadEach:
    """Stands in for onnxruntime in homr. Its models gain little from several threads each, so we give each one thread and run several at once."""

    def __getattr__(self, name): return getattr(onnxruntime, name)

    def InferenceSession(self, path, **kwargs):
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 1
        options.enable_cpu_mem_arena = False  # it would keep 0.9 GB more, and saves no time
        return onnxruntime.InferenceSession(path, options, **kwargs)


def run_segnet(self, batch):
    """The pieces of a page, several at once."""
    return np.concatenate(list(pool.map(lambda piece: self.model.run(["output"], {"input": piece[None].astype(np.float32)})[0], batch)))


class StaffReader:
    """Stands in for homr's Staff2Score, which can only read one staff at a time. All threads share the two models."""

    def __init__(self):
        config = Config()
        config.use_gpu_inference, config.use_coreml_encoder = CONFIG.transformer_use_gpu, CONFIG.coreml_encoder
        self.first, self.own = staff2score.Staff2Score(config), threading.local()

    def predict(self, image):
        if not hasattr(self.own, "reader"):
            own = self.own.reader = copy.copy(self.first)
            own.encoder, own.decoder = copy.copy(own.encoder), copy.copy(own.decoder)
            own.encoder.io_binding, own.decoder.io_binding = own.encoder.encoder.io_binding(), own.decoder.net.io_binding()
        return self.own.reader.predict(image)


loading = threading.Lock()


def load_models():
    """Once, although two readings begin together."""
    with loading:
        if inference_segnet._segnet_inference: return
        staff_parsing_tromr.inference = StaffReader()
        inference_segnet._segnet_inference = inference_segnet.Segnet(False)


here = threading.local()  # what this thread's page has given so far. Two readings can go on at once.
plain_staffs, plain_staff, plain_notes = staff_parsing.parse_staffs, staff_parsing.parse_staff_image, homr_main.add_notes_to_staffs


def parse_staffs(*args, **kwargs):
    """homr reads one staff after the other. Let it go through them once to learn which there are, read those together, then hand it the results."""
    asked = []
    here.read = lambda *staff: asked.append(staff) or []
    plain_staffs(*args, **kwargs)
    results = iter(list(pool.map(lambda staff: plain_staff(*staff), asked)))
    here.read = lambda *staff: next(results)
    return plain_staffs(*args, **kwargs)


def find_simplex(self, points):
    """The first triangle that holds each point. homr tries one triangle after the other, which took a quarter of the reading time."""
    points = np.atleast_2d(points)
    if self.simplices is None or not len(self.simplices): return np.full(len(points), -1, dtype=np.int32)
    if not hasattr(self, "edges"):
        (x0, y0), (x1, y1), (x2, y2) = (self.points[self.simplices[:, k]].T for k in range(3))
        denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        flat = np.abs(denom) < 1e-10
        self.edges = x2, y2, y1 - y2, x2 - x1, y2 - y0, x0 - x2, np.where(flat, np.float32(1), denom), ~flat
    x2, y2, ay, ax, by, bx, denom, solid = self.edges
    result = []
    for x, y in points:
        dx, dy = x - x2, y - y2
        a, b = (ay * dx + ax * dy) / denom, (by * dx + bx * dy) / denom
        inside = (a >= -1e-10) & (b >= -1e-10) & (1 - a - b >= -1e-10) & solid
        first = inside.argmax()
        result.append(first if inside[first] else -1)
    return np.array(result, dtype=np.int32)


for module in (inference_segnet, encoder_inference, decoder_inference): module.ort = OneThreadEach()
inference_segnet.Segnet.run = run_segnet
staff_dewarping.DelaunayTriangulation.find_simplex = find_simplex
staff_parsing.parse_staff_image = lambda *staff: here.read(*staff)
homr_main.Debug.write_teaser = lambda *args: None  # a picture that nobody looks at


CONFIG = homr_main.ProcessingConfig(
    enable_debug=False, enable_cache=False, write_staff_positions=False, read_staff_positions=False, selected_staff=-1,
    transformer_use_gpu=False, segnet_use_gpu=False, coreml_encoder=False, title_detection=False)


def download_models():
    """Fetch homr's models, about 170 MB, unless they are here already."""
    homr_main.download_weights(False, False, False)


def parse_and_keep(debug, staffs, image, **kwargs):
    result, seen = parse_staffs(debug, staffs, image, **kwargs), here.seen
    back = kwargs["page_to_input_image"]
    seen["staves"] = [[[*back((p.x, p.y[i])), back((p.x, p.y[i + 4]))[1]] for p in s.grid[:: max(1, len(s.grid) // 12)]]
                      for m in staffs for s in m.staffs for i in range(0, len(s.grid[0].y), 5)]  # a braced pair is one staff of ten lines
    (ox, oy), (px, py) = back((0, 0)), back((1, 1))
    seen["heads"] = [[*back((x, y)), w * (px - ox), h * (py - oy)] for x, y, w, h in seen.get("heads", [])]
    seen["scores"] = {f"{round(s.image_coordinates[0])},{round(s.image_coordinates[1])}": s.scores
                      for staff in result for s in staff if s.image_coordinates is not None and hasattr(s, "scores")}
    return result


def add_notes(staffs, heads, *args):
    here.seen["heads"] = [[*h.notehead.center, *h.notehead.size] for h in heads]
    return plain_notes(staffs, heads, *args)


homr_main.parse_staffs, homr_main.add_notes_to_staffs = parse_and_keep, add_notes


def read_page(image, times):
    """Write <image name>.musicxml and .json beside the image. `times` are the meters in force after the page before.

    Returns (path of the MusicXML or None for a page without music, meters in force after this page).
    Several threads can each read a page."""
    load_models()
    here.seen = {}
    try: path = pathlib.Path(homr_main.process_image(str(image), CONFIG, XmlGeneratorArguments(), times))
    except homr_main.NoStaffDetectedError: return None, times
    path.with_suffix(".json").write_text(json.dumps(here.seen, default=float))
    return path, last_time_signatures(ET.parse(path).getroot())


if __name__ == "__main__": download_models()  # used when installing
