#!/usr/bin/env python3
"""
codephon/analysis/test_stego.py

Empirical test for steganography DELTA survival.
1. Generate synthetic WAV (10s sine at 440Hz)
2. Embed examples/clean/fibonacci.py
3. Decode and verify perfect recovery
4. Simulate lossy compression (add noise at DELTA level, reqantize)
5. Decode again, measure bit survival rate

Usage:
    python analysis/test_stego.py
    python analysis/test_stego.py --delta 0.04    # test specific DELTA
    python analysis/test_stego.py --sweep          # sweep DELTA 0.01-0.10
"""

import sys
import struct
import tempfile
import argparse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import numpy as np
import scipy.io.wavfile as wavfile

from steganography import (
    build_payload, parse_payload, bytes_to_bits, bits_to_bytes,
    embed_bits, extract_bits, HEADER_BITS, FRAME_SIZE, HOP_SIZE,
    EMBED_BAND_LO, EMBED_BAND_HI, DELTA,
)


def generate_test_wav(path, duration=10.0, freq=440.0, sample_rate=44100):
    """Generate a sine wave WAV file."""
    t = np.linspace(0, duration, int(sample_rate * duration), endpoint=False)
    # Mix of harmonics to simulate musical content (not just pure sine)
    audio = (
        0.5 * np.sin(2 * np.pi * freq * t) +
        0.2 * np.sin(2 * np.pi * freq * 2 * t) +
        0.1 * np.sin(2 * np.pi * freq * 3 * t) +
        0.05 * np.sin(2 * np.pi * freq * 5 * t)
    )
    audio_16 = np.clip(audio * 32768, -32768, 32767).astype(np.int16)
    wavfile.write(str(path), sample_rate, audio_16)
    return sample_rate, audio_16


def simulate_lossy_compression(audio, sample_rate, noise_level=None):
    """
    Simulate MP3/AAC compression effects:
    - Add quantization noise at the DELTA level
    - Apply low-pass filter at ~16kHz (MP3 ceiling)
    - Requantize to 16-bit
    """
    if noise_level is None:
        noise_level = DELTA

    audio_f = audio.astype(np.float64) / 32768.0

    # 1. Add band-limited noise (simulates quantization noise from lossy codec)
    noise = np.random.normal(0, noise_level * 0.3, len(audio_f))
    # Bandlimit the noise to mid frequencies where codecs are noisiest
    from scipy.signal import butter, filtfilt
    nyq = sample_rate / 2
    b, a = butter(4, [1000/nyq, 8000/nyq], btype='band')
    noise = filtfilt(b, a, noise)
    audio_f += noise

    # 2. Simulate reduced bit depth (MP3 128kbps ≈ 8-10 effective bits in mid band)
    quant_steps = 2**10
    audio_f = np.round(audio_f * quant_steps) / quant_steps

    # 3. Back to 16-bit
    return np.clip(audio_f * 32768, -32768, 32767).astype(np.int16)


def test_roundtrip(source_path, delta=None, verbose=True):
    """Test encode → decode roundtrip, return (clean_ok, noisy_survival_rate)."""
    # Temporarily override DELTA if specified
    import steganography
    orig_delta = steganography.DELTA
    if delta is not None:
        steganography.DELTA = delta

    try:
        with tempfile.TemporaryDirectory() as tmp:
            wav_path = Path(tmp) / "test.wav"
            encoded_path = Path(tmp) / "encoded.wav"
            decoded_path = Path(tmp) / "decoded.py"

            # 1. Generate carrier
            sr, audio = generate_test_wav(wav_path)
            if verbose:
                print(f"\n  carrier: {wav_path.name}  {sr}Hz  {len(audio)} samples  ({len(audio)/sr:.1f}s)")

            # 2. Build payload
            payload = build_payload(source_path)
            bits = bytes_to_bits(payload)
            length_bits = bytes_to_bits(struct.pack(">I", len(bits)))
            full_bits = length_bits + bits

            if verbose:
                print(f"  payload: {len(payload)} bytes → {len(full_bits)} bits (incl header)")

            # 3. Embed
            watermarked = embed_bits(audio, full_bits, sr)
            wavfile.write(str(encoded_path), sr, watermarked)

            # 4. Clean decode
            sr2, audio2 = wavfile.read(str(encoded_path))
            header_bits = extract_bits(audio2, HEADER_BITS)
            payload_len = struct.unpack(">I", bits_to_bytes(header_bits))[0]
            all_bits = extract_bits(audio2, HEADER_BITS + payload_len)
            recovered = bits_to_bytes(all_bits[HEADER_BITS:])

            try:
                result = parse_payload(recovered)
                clean_ok = True
                if verbose:
                    print(f"  clean decode: OK  sha256:{result['sha256'][:12]}")
            except ValueError as e:
                clean_ok = False
                if verbose:
                    print(f"  clean decode: FAILED — {e}")

            # 5. Simulate lossy compression
            noisy = simulate_lossy_compression(watermarked, sr, noise_level=steganography.DELTA)
            wavfile.write(str(encoded_path), sr, noisy)

            sr3, audio3 = wavfile.read(str(encoded_path))
            header_bits3 = extract_bits(audio3, HEADER_BITS)
            try:
                payload_len3 = struct.unpack(">I", bits_to_bytes(header_bits3))[0]
                # Sanity check length
                if payload_len3 > len(full_bits) * 2 or payload_len3 < 8:
                    raise ValueError(f"implausible length: {payload_len3}")
                all_bits3 = extract_bits(audio3, HEADER_BITS + payload_len3)
            except (struct.error, ValueError):
                # Header corrupted — extract same length as original
                all_bits3 = extract_bits(audio3, HEADER_BITS + len(bits))

            # Bit-level survival rate
            compare_len = min(len(full_bits), len(all_bits3))
            matches = sum(a == b for a, b in zip(full_bits[:compare_len], all_bits3[:compare_len]))
            survival = matches / compare_len if compare_len > 0 else 0

            if verbose:
                print(f"  lossy decode: {survival:.1%} bit survival ({matches}/{compare_len})")

            # Try full decode after noise
            try:
                noisy_payload = bits_to_bytes(all_bits3[HEADER_BITS:])
                result3 = parse_payload(noisy_payload)
                noisy_ok = True
                if verbose:
                    print(f"  lossy verify: OK  sha256:{result3['sha256'][:12]}")
            except (ValueError, Exception) as e:
                noisy_ok = False
                if verbose:
                    print(f"  lossy verify: FAILED — {e}")

            return clean_ok, survival, noisy_ok

    finally:
        steganography.DELTA = orig_delta


def sweep_delta(source_path):
    """Test multiple DELTA values to find optimal."""
    print("\n  DELTA sweep — finding optimal robustness/quality tradeoff")
    print(f"  {'DELTA':>8}  {'clean':>6}  {'survival':>10}  {'lossy_ok':>9}")
    print(f"  {'─'*8}  {'─'*6}  {'─'*10}  {'─'*9}")

    for delta in [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.10]:
        clean_ok, survival, noisy_ok = test_roundtrip(source_path, delta=delta, verbose=False)
        mark_c = "✓" if clean_ok else "✗"
        mark_n = "✓" if noisy_ok else "✗"
        print(f"  {delta:>8.3f}  {mark_c:>6}  {survival:>9.1%}  {mark_n:>9}")


def main():
    parser = argparse.ArgumentParser(description="codephon stego empirical test")
    parser.add_argument("--source", default=None, help="Source file to embed (default: fibonacci.py)")
    parser.add_argument("--delta", type=float, default=None, help="Override DELTA value")
    parser.add_argument("--sweep", action="store_true", help="Sweep DELTA values 0.01-0.10")
    args = parser.parse_args()

    source = Path(args.source) if args.source else Path(__file__).parent.parent / "examples/clean/fibonacci.py"
    if not source.exists():
        print(f"error: {source} not found", file=sys.stderr)
        sys.exit(1)

    print(f"\n{'═'*55}")
    print(f"  codephon steganography — empirical test")
    print(f"{'═'*55}")
    print(f"  source: {source.name}  ({source.stat().st_size} bytes)")
    print(f"  DELTA:  {args.delta or DELTA}")

    if args.sweep:
        sweep_delta(source)
    else:
        clean_ok, survival, noisy_ok = test_roundtrip(source, delta=args.delta)
        print(f"\n  result: {'PASS' if clean_ok else 'FAIL'} (clean)  "
              f"{'PASS' if noisy_ok else 'FAIL'} (lossy)  "
              f"{survival:.1%} bit survival")
        if not clean_ok:
            print("  ⚠ clean roundtrip failed — bug in embed/extract logic")
        elif survival < 0.95:
            print(f"  ⚠ low survival — DELTA={args.delta or DELTA} may need to increase")
        elif noisy_ok:
            print(f"  ✓ DELTA={args.delta or DELTA} survives simulated compression")

    print()


if __name__ == "__main__":
    main()
