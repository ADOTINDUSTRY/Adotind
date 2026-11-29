"""Prepare a fractional ink mask for the precise lettering tracer."""
import argparse

import numpy as np
from PIL import Image


def clean_edges(gray, threshold, strength):
    """Average along locally consistent edges, keeping each pixel on its side."""
    if not strength:
        return gray
    h, w = gray.shape
    padded = np.pad(gray, 1, mode="edge")
    neighbors = [(0, 1), (1, 0), (1, 1), (1, -1)]
    weighted = np.zeros_like(gray)
    weights = np.zeros_like(gray)
    for dy, dx in neighbors:
        before = padded[1-dy:1-dy+h, 1-dx:1-dx+w]
        after = padded[1+dy:1+dy+h, 1+dx:1+dx+w]
        # Opposite samples that straddle an edge are poor smoothing candidates.
        spread = np.abs(before-after) + .5*(np.abs(before-gray)+np.abs(after-gray))
        weight = (1 + spread/20)**-3
        weighted += weight * (before+after) * .5
        weights += weight
    # Keep cleanup bounded at fine tips, small holes and isolated dots.
    shift = (weighted / weights - gray) * (.55 * strength)
    adjusted = gray + np.clip(shift, -20*strength, 20*strength)
    return np.where(gray<threshold, np.minimum(adjusted,threshold-.3), np.maximum(adjusted,threshold+.3))


def prepare_mask(source, size, threshold, cleanup, fractional):
    gray = np.asarray(source.convert("L"), dtype=np.float32)
    if cleanup:
        cleaned = np.empty_like(gray)
        for top in range(0, gray.shape[0], 256):
            bottom = min(top + 256, gray.shape[0])
            start = max(0, top - 1)
            patch = gray[start:bottom+1]
            cleaned[top:bottom] = clean_edges(patch, threshold, cleanup)[top-start:bottom-start]
        gray = cleaned
    estimated = Image.fromarray(gray)
    if estimated.size != size:
        mode = Image.Resampling.BICUBIC if size[0]>=estimated.width else Image.Resampling.LANCZOS
        estimated = estimated.resize(size, mode)
    delta = np.asarray(estimated) - threshold
    if fractional:
        # Retain the subpixel boundary for the fitter with clean solid interiors.
        tones = np.clip(127.5 + delta * 2.5, 0, 255)
    else:
        tones = np.where(delta<0, 0, 255)
    return Image.fromarray(np.rint(tones).astype(np.uint8))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source")
    parser.add_argument("output")
    parser.add_argument("width", type=int)
    parser.add_argument("height", type=int)
    parser.add_argument("threshold", type=float)
    parser.add_argument("cleanup", type=int, choices=range(101), metavar="0–100")
    parser.add_argument("fractional", type=int, choices=(0, 1))
    args = parser.parse_args()
    with Image.open(args.source) as source:
        mask = prepare_mask(source, (args.width,args.height), args.threshold,
                            args.cleanup/100, bool(args.fractional))
        mask.convert("RGB").save(args.output, compress_level=1)


if __name__ == "__main__":
    main()
