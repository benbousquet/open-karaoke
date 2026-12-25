"""Splitting a mix into a vocal track and a backing track with Demucs."""

from __future__ import annotations

import gc
from pathlib import Path
from types import SimpleNamespace
from typing import Callable

SAMPLE_RATE = 44100


class _ChunkReporter:
    """Stands in for tqdm inside demucs so we hear about each finished chunk."""

    callback: Callable[[float], None] | None = None

    def __init__(self, iterable, **_kwargs):
        self._items = list(iterable)

    def __iter__(self):
        total = max(len(self._items), 1)
        for index, item in enumerate(self._items):
            yield item
            if _ChunkReporter.callback:
                _ChunkReporter.callback((index + 1) / total)


def separate(
    mix_wav: Path,
    vocals_wav: Path,
    backing_wav: Path,
    on_progress: Callable[[float], None],
) -> None:
    """Write `vocals_wav` and `backing_wav` from a 44.1 kHz stereo `mix_wav`."""
    import soundfile as sf
    import torch
    import demucs.apply
    from demucs.pretrained import get_model

    audio, rate = sf.read(str(mix_wav), dtype="float32", always_2d=True)
    if rate != SAMPLE_RATE:
        raise RuntimeError(f"Expected {SAMPLE_RATE} Hz audio, got {rate}")
    if audio.shape[1] == 1:
        audio = audio.repeat(2, axis=1)
    wav = torch.from_numpy(audio.T.copy())  # (channels, samples)

    model = get_model("htdemucs")
    model.eval()

    # Demucs was trained on normalised audio; undo the scaling afterwards.
    reference = wav.mean(0)
    mean, std = reference.mean(), reference.std().clamp(min=1e-8)
    normalised = (wav - mean) / std

    # Swap the progress bar demucs uses, for demucs only. `demucs.apply.tqdm`
    # is the shared tqdm module, so we replace demucs's reference to it rather
    # than editing the module (which would break tqdm for every other library).
    _ChunkReporter.callback = on_progress
    demucs.apply.tqdm = SimpleNamespace(tqdm=_ChunkReporter)  # type: ignore[assignment]

    def run(device: str):
        with torch.no_grad():
            return demucs.apply.apply_model(
                model, normalised[None], device=device, split=True, overlap=0.25, progress=True
            )[0]

    # The fastest thing this machine has: Apple's GPU, an NVIDIA one, or the processor.
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    try:
        sources = run(device)
    except Exception:
        if device == "cpu":
            raise
        on_progress(0.0)
        sources = run("cpu")  # The GPU path failed; slower but dependable.

    sources = sources.cpu() * std + mean
    vocal_index = model.sources.index("vocals")
    vocals = sources[vocal_index]
    backing = sources.sum(0) - vocals

    sf.write(str(vocals_wav), vocals.T.numpy(), SAMPLE_RATE, subtype="PCM_16")
    sf.write(str(backing_wav), backing.T.numpy(), SAMPLE_RATE, subtype="PCM_16")

    del model, sources, vocals, backing, wav, normalised
    gc.collect()
    if device == "mps":
        torch.mps.empty_cache()
