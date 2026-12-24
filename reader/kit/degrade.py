"""Makes a clean page look scanned or photocopied. Usage: python -m kit.degrade <in.png> <out.png> [seed]"""
import sys

import cv2
import numpy as np


def degrade(img, seed):
    """`img` is an 8-bit gray page. Returns a tilted, unevenly lit, speckled and blurred copy."""
    rng = np.random.default_rng(seed)
    h, w = img.shape
    if rng.random() < .5:  # ink spread or worn lines from repeated copying
        k = np.ones((2, 2), np.uint8)
        img = cv2.erode(img, k) if rng.random() < .6 else cv2.dilate(img, k)
    # a small tilt plus a slight keystone, as from a page not lying flat
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    a = np.deg2rad(rng.uniform(-1, 1))
    c = np.float32([w / 2, h / 2])
    rot = np.float32([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    dst = (src - c) @ rot.T + c + rng.uniform(-.004, .004, (4, 2)).astype(np.float32) * w
    img = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst.astype(np.float32)), (w, h), flags=cv2.INTER_AREA, borderValue=255)
    img = cv2.GaussianBlur(img, (0, 0), rng.uniform(.6, 1.6))
    paper = rng.uniform(205, 250)
    ink = rng.uniform(20, 80)
    shade = cv2.resize(rng.normal(0, 7, (5, 4)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    out = ink + (paper + shade - ink) * (img.astype(np.float32) / 255)
    out += cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), .8) * rng.uniform(4, 16)
    for _ in range(rng.integers(20, 200)):  # dust
        x, y = int(rng.integers(w)), int(rng.integers(h))
        cv2.circle(out, (x, y), int(rng.integers(1, 3)), float(rng.uniform(30, 140)), -1)
    out = np.clip(out, 0, 255).astype(np.uint8)
    if rng.random() < .4:  # a black and white scanner setting
        out = cv2.threshold(out, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
    return out


if __name__ == "__main__":
    cv2.imwrite(sys.argv[2], degrade(cv2.imread(sys.argv[1], 0), int((sys.argv + [0])[3])))
