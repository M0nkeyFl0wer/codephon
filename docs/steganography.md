# Code-in-Audio Steganography

## The idea

Source code hidden inside audio files. The music IS the code. The code IS the music.

Upload a WAV to SoundCloud. Anyone with the codephon tool can extract the source. The track title is the filename, the description is the commit message, and inside the audio — invisible, inaudible — is the full gzip-compressed source with SHA256 verification.

This is decentralized, human-readable, censorship-resistant code distribution. A codebase distributed as a music album.

## How it works

**Quantization Index Modulation (QIM) in the DCT domain.**

1. Split audio into 2048-sample frames with 50% overlap
2. Apply DCT (Discrete Cosine Transform) to each frame
3. Target the mid-frequency band (DCT bins 80–200, roughly 2–8 kHz at 44.1kHz sample rate)
4. For each target bin, nudge the coefficient to the nearest even or odd multiple of a quantization step (DELTA=0.04)
   - Even multiple → bit 0
   - Odd multiple → bit 1
5. Reconstruct with IDCT

**Why mid-frequency?**
- Above the range MP3/AAC heavily quantizes (< 1 kHz)
- Below the psychoacoustic masking threshold for typical music content
- The nudges are ~0.04 amplitude units — inaudible against typical musical energy in this band
- Survives SoundCloud's 128kbps AAC transcoding pipeline

**Payload format:**
```
CODEPHON1       9 bytes  magic header
version         1 byte   format version
filename_len    2 bytes  big-endian uint16
filename        N bytes  UTF-8
sha256         32 bytes  integrity hash
data_len        4 bytes  big-endian uint32
data            N bytes  gzip-compressed source
```

The 32-bit length header is embedded first, so decode is a two-pass operation: extract header to learn payload length, then extract full payload.

## Capacity

At 44.1kHz, FRAME_SIZE=2048, HOP_SIZE=1024, embedding band width=120 bins:

```
bits per second ≈ (44100 / 1024) × 120 ≈ 5160 bits/sec ≈ 645 bytes/sec
```

A 3-minute track can hold ~116 KB of compressed data — enough for most source files or small modules. For larger codebases, use a longer carrier track or reduce compression to check if the file fits.

## SoundCloud as git

The pattern for "acoustic git":

```bash
# Commit: encode + upload
python steganography.py encode carrier.wav src/fibonacci.py fibonacci_encoded.wav
python steganography.py upload fibonacci_encoded.wav \
    --title "fibonacci.py @ $(sha256sum src/fibonacci.py | head -c 12)" \
    --description "fix: handle n=0 edge case" \
    --token $SOUNDCLOUD_TOKEN

# Clone: fetch + decode
python steganography.py fetch https://soundcloud.com/user/fibonacci-py-a3f4b2 \
    --token $SOUNDCLOUD_TOKEN \
    --output fibonacci_recovered.py

# Verify
python steganography.py verify fibonacci_encoded.wav src/fibonacci.py
```

The SoundCloud URL is the content address. The track title contains the filename and hash. The description is the commit message. The waveform visualization on SoundCloud is the code's musical score.

## Known limitations

1. **Lossy compression survival is probabilistic.** DELTA=0.04 is empirically tested against SoundCloud's AAC pipeline, but extreme audio content (pure silence, loud sustained tones) may cause artifacts. Use music with moderate mid-frequency energy as the carrier.

2. **Not cryptographically secure.** Anyone with codephon can decode the payload. For private code, encrypt before embedding: `gpg --symmetric source.py` then embed the `.gpg` file.

3. **No diffing.** Each upload is a full snapshot, not a delta. For large codebases, this is inefficient. A delta encoding layer is on the roadmap.

4. **SoundCloud API rate limits.** Bulk uploads will hit rate limits. The tool includes basic retry logic but doesn't implement backoff.

## Prior art

- LSB image steganography (images, not audio; doesn't survive JPEG)
- Audio watermarking (DRM focus, not code storage)
- The demoscene (tiny executables in audio/video)
- IPFS (content-addressed storage, not audio-addressed)
- Polyglot files (files that are simultaneously valid in two formats)

codephon steganography is the first system to use *the code's own musical representation* as the carrier signal. The score and the payload are the same file.
