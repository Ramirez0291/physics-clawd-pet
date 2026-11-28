"""Analyze the Fiesta soundtrack and mix its procedural Foley cues."""

import argparse
from array import array
import json
import math
import os
import random
import struct
import subprocess
import wave


SAMPLE_RATE = 44100
BPM = 120.0
BEAT_OFFSET = 2.05
BEAT_PERIOD = 60.0 / BPM
KICK_PAUSE = (40.70, 42.05)
BGM_DIP = (40.68, 41.95)


def run_ffmpeg(*args, **kwargs):
    executable = os.environ.get("FFMPEG") or "ffmpeg"
    return subprocess.run(
        [executable, "-nostdin", "-hide_banner", "-loglevel", "error", *args],
        check=True,
        **kwargs,
    )


def lowpass_amount(hz):
    return -math.expm1(-math.tau * hz / SAMPLE_RATE)


def frame_levels(samples, fps, frame_count):
    """Measure each hop with filter state carried across frame boundaries."""
    bass_amount = lowpass_amount(160)
    high_amount = lowpass_amount(2400)
    bass_pole = bass = bass_residual_pole = 0.0
    mid_pole = mid = high_pole = 0.0
    levels = [[], [], [], []]
    start = 0
    for frame in range(frame_count):
        end = round((frame + 1) * SAMPLE_RATE / fps)
        rms_power = bass_power = mid_power = high_power = 0.0
        for index in range(start, end):
            sample = samples[index] / 32768.0 if index < len(samples) else 0.0
            bass_pole += (sample - bass_pole) * bass_amount
            bass += (bass_pole - bass) * bass_amount
            above_bass = sample - bass_pole
            bass_residual_pole += (above_bass - bass_residual_pole) * bass_amount
            above_bass -= bass_residual_pole
            mid_pole += (above_bass - mid_pole) * high_amount
            mid += (mid_pole - mid) * high_amount
            above_mid = above_bass - mid_pole
            high_pole += (above_mid - high_pole) * high_amount
            high = above_mid - high_pole
            rms_power += sample * sample
            bass_power += bass * bass
            mid_power += mid * mid
            high_power += high * high
        hop = max(1, end - start)
        for level, power in zip(levels, (rms_power, bass_power, mid_power, high_power)):
            level.append(math.sqrt(power / hop))
        start = end
    return levels


def normalize(levels):
    # Ignore very quiet hops when finding the 95th percentile of active energy.
    active = sorted(level for level in levels if level > 0.001)
    reference = active[int(0.95 * (len(active) - 1))] if active else 0.001
    return [min(1.0, level / reference) for level in levels]


def analyze(args):
    decoded = run_ffmpeg(
        "-i", args.bgm, "-map", "0:a:0", "-t", f"{args.duration:.9f}",
        "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le",
        "-f", "s16le", "pipe:1", stdout=subprocess.PIPE,
    ).stdout
    samples = array("h", decoded)
    if struct.pack("=H", 1) != b"\x01\x00":
        samples.byteswap()

    frame_count = int(round(args.duration * args.fps))
    levels = frame_levels(samples, args.fps, frame_count)
    rms, bass, mid, high = (normalize(level) for level in levels)

    bass_baseline = 0.0
    baseline_amount = -math.expm1(-1.0 / (0.045 * args.fps))
    flux = []
    for level in levels[1]:
        change = level - bass_baseline
        flux.append(max(0.0, change))
        bass_baseline += change * baseline_amount

    kick, beat_phase = [], []
    for frame, onset in enumerate(normalize(flux)):
        time = frame / args.fps
        phase = pulse = 0.0
        if time >= BEAT_OFFSET:
            beats = (time - BEAT_OFFSET) / BEAT_PERIOD
            # Keep exact beat frames at zero despite floating-point roundoff.
            phase = round(beats, 12) % 1.0
            pulse = math.exp(-phase * BEAT_PERIOD / 0.035)
        strength = min(1.0, 0.65 * onset + 0.75 * pulse)
        if KICK_PAUSE[0] <= time < KICK_PAUSE[1]:
            strength = 0.0
        kick.append(strength)
        beat_phase.append(phase)

    result = {
        "fps": args.fps, "duration": args.duration, "bpm": BPM,
        "beatOffset": BEAT_OFFSET,
    }
    for name, values in zip(
        ("rms", "bass", "mid", "high", "kick", "beatPhase"),
        (rms, bass, mid, high, kick, beat_phase),
    ):
        result[name] = [round(value, 4) for value in values]
    with open(args.out, "w", encoding="utf-8") as output:
        json.dump(result, output, separators=(",", ":"))
        output.write("\n")


def envelope(index, count, rise, decay):
    if index < rise:
        return index / rise
    return ((count - 1 - index) / (count - 1 - rise)) ** decay


class Foley:
    """Place swept oscillators and filtered noise in the shared stereo mix."""

    def __init__(self, left, right, start, volume, pan, rng):
        self.left = left
        self.right = right
        self.start = start
        self.volume = volume
        self.pan = pan
        self.rng = rng

    def layer(self, seconds, gain, delay, attack, side):
        start = self.start + round(delay * SAMPLE_RATE)
        count = round(seconds * SAMPLE_RATE)
        rise = min(count - 2, max(1, round(attack * SAMPLE_RATE)))
        pan = self.pan + side * (1.0 - abs(self.pan))
        pan_angle = math.pi / 4.0
        gain *= self.volume
        left_gain = gain * math.sin((1.0 - pan) * pan_angle)
        right_gain = gain * math.sin((1.0 + pan) * pan_angle)
        return start, count, rise, left_gain, right_gain

    def tone(self, seconds, hz, end_hz, gain, *, delay=0.0, attack=0.003,
             decay=2.0, fm=0.0, ratio=2.0, side=0.0):
        start, count, rise, left_gain, right_gain = self.layer(
            seconds, gain, delay, attack, side,
        )
        first = max(0, -start)
        stop = min(count, len(self.left) - start)
        if first >= stop:
            return
        step = math.tau * hz / SAMPLE_RATE
        glide = (end_hz / hz) ** (1.0 / count)
        phase = first * step
        if first and glide != 1.0:
            phase = step * (glide ** first - 1.0) / (glide - 1.0)
        step *= glide ** first
        for index in range(first, stop):
            sample = math.sin(phase + fm * math.sin(phase * ratio))
            sample *= envelope(index, count, rise, decay)
            self.left[start + index] += sample * left_gain
            self.right[start + index] += sample * right_gain
            phase += step
            step *= glide

    def noise(self, seconds, low_hz, high_hz, gain, *, delay=0.0, attack=0.003,
              decay=2.0, sweep=1.0, side=0.0):
        start, count, rise, left_gain, right_gain = self.layer(
            seconds, gain, delay, attack, side,
        )
        first = max(0, -start)
        stop = min(count, len(self.left) - start)
        if first >= stop:
            return
        low_amount = lowpass_amount(low_hz)
        high_amount = lowpass_amount(high_hz)
        low_step = (lowpass_amount(low_hz * sweep) - low_amount) / count
        high_step = (lowpass_amount(high_hz * sweep) - high_amount) / count
        low_amount += low_step * first
        high_amount += high_step * first
        low = band = 0.0
        for index in range(first, stop):
            white = self.rng.random() * 2.0 - 1.0
            low += (white - low) * low_amount
            band += (white - low - band) * high_amount
            sample = band * envelope(index, count, rise, decay)
            self.left[start + index] += sample * left_gain
            self.right[start + index] += sample * right_gain
            low_amount += low_step
            high_amount += high_step


def crt_on(sfx):
    sfx.noise(0.22, 1100, 6800, 0.5, attack=0.006, sweep=0.4)
    sfx.tone(0.33, 70, 126, 0.42, attack=0.035, fm=0.55)
    sfx.tone(0.17, 3600, 2500, 0.16, delay=0.018, decay=3.1, side=0.3)


def whoosh(sfx):
    sfx.noise(0.42, 120, 1200, 1.1, attack=0.23, sweep=3.2, side=-0.45)
    sfx.noise(0.21, 530, 4800, 0.85, delay=0.17, attack=0.075, sweep=0.55, side=0.5)


def whip(sfx):
    sfx.noise(0.14, 260, 1900, 0.85, attack=0.09, sweep=2.7, side=-0.45)
    sfx.noise(0.075, 1700, 11500, 1.25, delay=0.095, attack=0.0006, decay=4.5, side=0.45)
    sfx.tone(0.07, 820, 280, 0.43, delay=0.095, fm=2.0)


def glass_shatter(sfx):
    sfx.noise(0.15, 1400, 12400, 1.25, attack=0.001, decay=3.8)
    for shard in range(12):
        hz = sfx.rng.uniform(1250, 4200)
        sfx.tone(
            sfx.rng.uniform(0.07, 0.20), hz, hz * 0.97, sfx.rng.uniform(0.08, 0.18),
            delay=shard * 0.024, attack=0.001, fm=0.85, ratio=1.414,
            side=sfx.rng.uniform(-0.85, 0.85),
        )


def portal(sfx):
    sfx.tone(0.73, 96, 390, 0.58, attack=0.22, decay=1.4, fm=3.4, ratio=1.51)
    sfx.tone(0.62, 288, 603, 0.31, attack=0.24, fm=1.6, ratio=1.997, side=-0.55)
    sfx.tone(0.57, 520, 157, 0.27, delay=0.19, attack=0.16, fm=2.0, side=0.55)
    sfx.noise(0.54, 180, 2300, 0.63, attack=0.28, sweep=2.3)


def boing(sfx):
    sfx.tone(0.14, 140, 385, 0.70, attack=0.004, decay=0.9, fm=0.8)
    sfx.tone(0.24, 380, 147, 0.61, delay=0.072, attack=0.025, fm=1.55, ratio=1.51)
    sfx.tone(0.17, 260, 178, 0.29, delay=0.21, attack=0.010, fm=0.65, side=0.25)


def pop(sfx):
    sfx.tone(0.075, 480, 109, 0.89, attack=0.0017, decay=3.1, fm=0.9)
    sfx.noise(0.043, 720, 4400, 0.52, attack=0.001, decay=3.5)


def tug_stretch(sfx):
    sfx.tone(0.41, 115, 510, 0.6, attack=0.14, decay=0.95, fm=1.55, ratio=1.024)
    sfx.noise(0.37, 290, 2100, 0.57, attack=0.22, sweep=2.2)
    sfx.tone(0.09, 540, 205, 0.43, delay=0.30, attack=0.006, fm=1.45)


def cork_pop(sfx):
    sfx.tone(0.11, 1030, 260, 0.8, attack=0.0008, decay=4.3, fm=1.2)
    sfx.noise(0.12, 780, 7500, 0.78, delay=0.012, attack=0.005, decay=2.5, sweep=0.4)
    sfx.tone(0.095, 390, 1020, 0.25, delay=0.035, attack=0.008, side=0.25)


def splat(sfx):
    sfx.noise(0.24, 150, 3200, 1.30, attack=0.008, decay=2.1, sweep=0.35)
    sfx.tone(0.19, 220, 47, 0.62, attack=0.008, fm=1.8)
    sfx.tone(0.09, 400, 165, 0.29, delay=0.049, fm=1.25, side=-0.55)
    sfx.tone(0.08, 310, 102, 0.24, delay=0.099, fm=1.4, side=0.6)


def hero_slam(sfx):
    sfx.tone(0.36, 102, 39, 1.20, attack=0.003, decay=2.1)
    sfx.tone(0.19, 240, 80, 0.62, attack=0.002, fm=1.3)
    sfx.noise(0.15, 85, 5500, 1.48, attack=0.001, decay=3.2, sweep=0.37)
    sfx.noise(0.29, 170, 2300, 0.46, delay=0.055, sweep=0.35, side=-0.58)
    sfx.noise(0.24, 230, 3100, 0.42, delay=0.082, sweep=0.38, side=0.59)


def brake_screech(sfx):
    sfx.tone(0.45, 2340, 710, 0.42, attack=0.047, decay=1.45, fm=1.8, ratio=1.023)
    sfx.tone(0.39, 2910, 895, 0.28, attack=0.060, fm=1.1, ratio=1.047, side=-0.55)
    sfx.noise(0.55, 670, 5400, 0.96, attack=0.052, decay=1.4, sweep=0.34, side=0.5)


def shield_clang(sfx):
    sfx.noise(0.061, 480, 7300, 0.95, attack=0.001, decay=3.7)
    sfx.tone(0.45, 510, 500, 0.53, fm=1.6, ratio=1.403)
    sfx.tone(0.37, 1185, 1178, 0.32, fm=1.1, ratio=1.71, side=-0.4)
    sfx.tone(0.28, 1883, 1868, 0.25, fm=1.33, ratio=1.62, side=0.4)


def laser_charge(sfx):
    sfx.tone(0.63, 145, 1320, 0.65, attack=0.49, decay=1.15, fm=2.1, ratio=1.502)
    sfx.tone(0.58, 270, 2180, 0.34, attack=0.48, fm=1.5, ratio=1.015, side=0.55)
    sfx.noise(0.52, 270, 2900, 0.40, delay=0.07, attack=0.40, sweep=2.4, side=-0.55)


def laser_fire(sfx):
    sfx.tone(0.20, 2240, 114, 0.86, attack=0.001, decay=1.9, fm=2.6, ratio=1.41)
    sfx.tone(0.18, 132, 49, 0.64, attack=0.003, decay=2.3)
    sfx.noise(0.096, 580, 9200, 0.95, attack=0.001, sweep=0.20, side=-0.3)
    sfx.tone(0.15, 1380, 165, 0.25, delay=0.04, fm=1.7, side=0.55)


def impact_frame(sfx):
    sfx.tone(0.115, 126, 49, 1.05, attack=0.001, decay=3.4, fm=0.8)
    sfx.tone(0.053, 770, 235, 0.53, attack=0.001, decay=3.1, fm=1.6)
    sfx.noise(0.072, 390, 11000, 1.3, attack=0.0007, decay=4.3)


def slash_card(sfx):
    sfx.noise(0.145, 450, 3900, 0.9, attack=0.055, sweep=2.0, side=-0.5)
    sfx.noise(0.13, 1600, 8700, 0.84, delay=0.049, attack=0.004, sweep=0.52, side=0.6)
    sfx.tone(0.12, 1610, 980, 0.25, delay=0.052, fm=0.52, ratio=1.42, side=0.3)


def type_click(sfx):
    sfx.noise(0.033, 550, 6900, 1.15, attack=0.0006, decay=3.6)
    sfx.tone(0.034, 430, 185, 0.53, attack=0.001, decay=3.2, fm=0.58)
    sfx.noise(0.026, 850, 4300, 0.57, delay=0.031, attack=0.001, decay=3.4, side=0.22)


def approve_ding(sfx):
    for index, hz in enumerate((659.25, 880.00, 1046.50)):
        sfx.tone(0.27, hz, hz, 0.49, delay=index * 0.053, fm=0.7, ratio=2.01,
                 side=(index - 1) * 0.32)
    sfx.tone(0.29, 1318.51, 1318.51, 0.16, delay=0.11, fm=0.3)


def deny_buzz(sfx):
    for delay, hz in ((0.0, 185), (0.13, 148)):
        sfx.tone(0.16, hz, hz * 0.91, 0.60, delay=delay, attack=0.007,
                 decay=0.85, fm=2.7, ratio=1.0)
        sfx.tone(0.13, hz * 1.37, hz * 1.28, 0.22, delay=delay, fm=1.45, ratio=1.0)


def zap(sfx):
    sfx.tone(0.103, 2660, 250, 0.73, attack=0.001, decay=2.4, fm=4.2, ratio=1.32)
    sfx.noise(0.057, 1150, 9700, 0.9, attack=0.001, sweep=0.6, side=-0.3)
    sfx.tone(0.079, 1890, 730, 0.32, delay=0.044, fm=3.0, ratio=1.083, side=0.45)


def sweep(sfx):
    sfx.noise(0.47, 540, 6700, 0.86, attack=0.10, decay=1.3, sweep=0.26, side=0.55)
    sfx.tone(0.45, 950, 185, 0.55, attack=0.07, decay=1.45, fm=1.25, side=-0.4)
    sfx.tone(0.24, 395, 108, 0.28, delay=0.19, attack=0.042, side=0.5)


def coin_clink(sfx):
    sfx.tone(0.22, 1318.51, 1307, 0.57, attack=0.001, fm=0.95, ratio=2.43)
    sfx.tone(0.18, 2367, 2340, 0.28, attack=0.001, fm=0.55, ratio=1.71, side=0.34)
    sfx.noise(0.026, 2900, 11000, 0.67, attack=0.0007, decay=3.0)


def coin_jackpot(sfx):
    notes = (659.25, 830.61, 987.77, 1318.51, 1661.22, 1975.53)
    for index, hz in enumerate(notes):
        side = -0.48 if index % 2 == 0 else 0.48
        sfx.tone(0.25, hz, hz, 0.43, delay=index * 0.056, fm=1.0, ratio=2.42, side=side)
    for hz, side in ((1046.50, -0.55), (1318.51, 0.0), (1567.98, 0.55)):
        sfx.tone(0.45, hz, hz, 0.27, delay=0.36, fm=0.48, side=side)


def record_scratch(sfx):
    scratches = ((0.0, 580, 260, -0.35), (0.105, 380, 760, 0.35), (0.205, 560, 52, 0.0))
    for delay, hz, end_hz, side in scratches:
        sfx.tone(0.16, hz, end_hz, 0.74, delay=delay, attack=0.014,
                 decay=1.1, fm=3.6, ratio=1.0, side=side)
        sfx.noise(0.16, 310, 4700, 0.91, delay=delay, attack=0.013,
                  sweep=0.55, side=side)


def cricket_moth(sfx):
    for cluster in (0.0, 0.235, 0.47):
        for chirp in range(3):
            sfx.tone(0.064, 2820, 3240, 0.34, delay=cluster + chirp * 0.053,
                     attack=0.012, decay=2.9, fm=0.6, ratio=1.09, side=-0.42)
    for wingbeat in range(8):
        sfx.noise(0.038, 230, 2650, 0.40, delay=0.09 + wingbeat * 0.033,
                  attack=0.013, sweep=0.7, side=0.55)


def confetti_pop(sfx):
    sfx.tone(0.11, 380, 85, 0.92, attack=0.001, decay=3.4, fm=1.25)
    sfx.noise(0.14, 320, 8700, 1.2, attack=0.001, decay=2.8)
    for fleck in range(15):
        sfx.noise(
            0.035, 1200, sfx.rng.uniform(4200, 9800), 0.35,
            delay=0.04 + fleck * 0.016, attack=0.001, decay=3.5,
            side=sfx.rng.uniform(-0.9, 0.9),
        )


def heart_chime(sfx):
    sfx.tone(0.11, 112, 55, 0.54, attack=0.009, decay=2.5)
    sfx.tone(0.10, 130, 62, 0.44, delay=0.092, attack=0.009, decay=2.3)
    for hz, side in ((523.25, -0.55), (659.25, -0.2), (783.99, 0.25), (987.77, 0.55)):
        sfx.tone(0.55, hz, hz, 0.23, delay=0.10, attack=0.052,
                 decay=1.55, fm=0.37, ratio=2.003, side=side)


def skin_tick(sfx):
    sfx.tone(0.056, 1430, 1130, 0.49, attack=0.001, decay=3.8, fm=0.48, ratio=1.59)
    sfx.tone(0.084, 1980, 1890, 0.28, delay=0.022, attack=0.002, fm=0.31, side=0.3)
    sfx.noise(0.033, 2600, 7900, 0.36, attack=0.001, decay=3.1)


def gravity_shift(sfx):
    sfx.tone(0.62, 330, 44, 0.84, attack=0.16, decay=1.25, fm=1.4, ratio=1.02)
    sfx.tone(0.58, 165, 37, 0.53, attack=0.20, fm=1.06, ratio=1.48)
    sfx.noise(0.54, 170, 4200, 0.83, attack=0.23, sweep=0.16, side=-0.45)
    sfx.tone(0.23, 640, 1140, 0.24, delay=0.19, attack=0.088, side=0.55)


def finale_boom(sfx):
    sfx.tone(0.90, 87, 35, 1.22, attack=0.004, decay=1.7)
    sfx.tone(0.31, 207, 58, 0.72, attack=0.002, decay=2.75, fm=1.8)
    sfx.noise(0.67, 75, 5400, 1.52, attack=0.002, decay=2.7, sweep=0.18)
    for hz, side in ((261.63, -0.55), (392.00, 0.45), (523.25, 0.15), (659.25, -0.28)):
        sfx.tone(0.85, hz, hz, 0.26, delay=0.072, attack=0.065, decay=1.4,
                 fm=0.74, ratio=2.005, side=side)


EFFECTS = {
    effect.__name__: effect
    for effect in (
        crt_on, whoosh, whip, glass_shatter, portal, boing, pop, tug_stretch,
        cork_pop, splat, hero_slam, brake_screech, shield_clang, laser_charge,
        laser_fire, impact_frame, slash_card, type_click, approve_ding, deny_buzz,
        zap, sweep, coin_clink, coin_jackpot, record_scratch, cricket_moth,
        confetti_pop, heart_chime, skin_tick, gravity_shift, finale_boom,
    )
}


def cue_number(cue, field, default=None):
    value = cue.get(field, default)
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"{field} must be a finite number")
    return value


def read_cues(path):
    with open(path, encoding="utf-8-sig") as source:
        cues = json.load(source)
    if not isinstance(cues, list):
        raise ValueError("cues must be a JSON array")
    parsed = []
    for index, cue in enumerate(cues):
        try:
            if not isinstance(cue, dict):
                raise ValueError("cue must be an object")
            kind = cue.get("kind")
            if not isinstance(kind, str) or kind not in EFFECTS:
                raise ValueError(f"unknown cue kind {kind!r}")
            time = cue_number(cue, "t")
            volume = cue_number(cue, "vol", 1.0)
            pan = cue_number(cue, "pan", 0.0)
            if not -1.0 <= pan <= 1.0:
                raise ValueError("pan must be between -1 and 1")
        except (ValueError, OverflowError) as error:
            raise ValueError(f"cue {index + 1}: {error}") from error
        parsed.append((EFFECTS[kind], time, volume, pan))
    return parsed


def write_sfx(output, cues, sample_count):
    left = array("d", [0.0]) * sample_count
    right = array("d", [0.0]) * sample_count
    rng = random.Random(120)
    for effect, time, volume, pan in cues:
        if volume and time < sample_count / SAMPLE_RATE:
            sfx = Foley(left, right, round(time * SAMPLE_RATE), volume, pan, rng)
            effect(sfx)

    little_endian = struct.pack("=H", 1) == b"\x01\x00"
    pcm_scale = 0.97 * 32767
    with wave.open(output, "wb") as wav:
        wav.setparams((2, 2, SAMPLE_RATE, sample_count, "NONE", "not compressed"))
        for start in range(0, sample_count, 8192):
            end = min(start + 8192, sample_count)
            pcm = array("h")
            for left_sample, right_sample in zip(left[start:end], right[start:end]):
                pcm.append(round(pcm_scale * math.tanh(1.15 * left_sample)))
                pcm.append(round(pcm_scale * math.tanh(1.15 * right_sample)))
            if not little_endian:
                pcm.byteswap()
            wav.writeframesraw(pcm.tobytes())


def mix(args):
    cues = read_cues(args.cues)
    sample_count = int(args.duration * SAMPLE_RATE)
    if sample_count < 1:
        raise ValueError("duration must span at least one audio sample")

    # Ten-millisecond BGM frames put both ducking boundaries on frame starts.
    dip_start, dip_end = BGM_DIP
    filters = (
        "[0:a:0]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,"
        f"asetpts=PTS-STARTPTS,apad=whole_len={sample_count},"
        f"atrim=end_sample={sample_count},asetnsamples=n=441:p=0,"
        f"volume='if(gte(t,{dip_start})*lt(t,{dip_end}),0.25,0.95)':eval=frame[bgm];"
        "[1:a:0]volume=0.62[sfx];"
        "[bgm][sfx]amix=inputs=2:duration=first:normalize=0,"
        f"alimiter=limit=0.95:level=0:latency=1,atrim=end_sample={sample_count}[master]"
    )
    directory = os.path.dirname(os.path.abspath(args.out))
    sfx_path = os.path.join(directory, f".fiesta-sfx-{os.urandom(8).hex()}.wav")
    temp = open(sfx_path, "xb")
    try:
        with temp:
            write_sfx(temp, cues, sample_count)
        run_ffmpeg(
            "-y", "-i", args.bgm, "-i", sfx_path, "-filter_complex", filters,
            "-map", "[master]", "-ar", str(SAMPLE_RATE), "-ac", "2",
            "-c:a", "pcm_s16le", "-f", "wav", args.out,
        )
    finally:
        os.remove(sfx_path)


def positive_duration(text):
    duration = float(text)
    if not math.isfinite(duration) or duration <= 0.0:
        raise argparse.ArgumentTypeError("duration must be finite and positive")
    return duration


def positive_fps(text):
    fps = int(text)
    if fps <= 0:
        raise argparse.ArgumentTypeError("fps must be positive")
    return fps


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    analysis = commands.add_parser("analyze", help="Extract frame-aligned soundtrack features.")
    mixing = commands.add_parser("mix", help="Render Foley and mix a stereo WAV master.")
    for command, handler in ((analysis, analyze), (mixing, mix)):
        command.add_argument("--bgm", required=True)
        command.add_argument("--out", required=True)
        command.add_argument("--duration", type=positive_duration, default=66.0)
        command.set_defaults(handler=handler)
    analysis.add_argument("--fps", type=positive_fps, default=60)
    mixing.add_argument("--cues", required=True)
    args = parser.parse_args()
    try:
        args.handler(args)
    except subprocess.CalledProcessError as error:
        parser.exit(1, f"ffmpeg exited with status {error.returncode}\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
