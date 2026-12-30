// One phrase is four bars of 4/4. It can be rendered independently, even
// when a listener joins halfway through a track.
export const RATE = 24000;
const BEAT = (RATE * 60) / 96;
export const PHRASE = (BEAT * 16) / RATE;
export const TRACK = 12 * PHRASE;

const scales = [
  [0, 2, 3, 5, 7, 9, 10],
  [0, 2, 4, 5, 7, 9, 11],
  [0, 2, 3, 5, 7, 8, 10],
];
const progressions = [
  [0, 3, 5, 4],
  [0, 5, 3, 1],
  [3, 2, 5, 0],
  [0, 2, 1, 4],
];
const titles = [
  'Baltic',
  'Velvet',
  'Distant',
  'Amber',
  'Lunar',
  'Paper',
  'Silver',
  'Quiet',
];
const places = [
  'Relay',
  'Harbour',
  'Skyline',
  'Orbit',
  'Signal',
  'Arcade',
  'Transit',
  'Tide',
];

function random(seed: number) {
  let state = seed | 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function program(seconds: number) {
  const track = Math.floor(seconds / TRACK);
  const position = seconds - track * TRACK;
  const choose = random(Math.imul(track, 2654435761));
  return {
    track,
    position,
    phrase: Math.floor(seconds / PHRASE),
    title:
      titles[Math.floor(choose() * titles.length)] +
      ' ' +
      places[Math.floor(choose() * places.length)],
  };
}

export function synthesize(phrase: number): Float32Array {
  const track = Math.floor((phrase * PHRASE) / TRACK);
  const part = phrase % (TRACK / PHRASE);
  const pick = random(Math.imul(track, 2654435761));
  const root = 45 + Math.floor(pick() * 10);
  const scale = scales[Math.floor(pick() * scales.length)];
  const chords = progressions[Math.floor(pick() * progressions.length)];
  const motif = Array.from({ length: 8 }, () => Math.floor(pick() * 5));
  const rng = random(phrase ^ 0x16352ac1);
  const out = new Float32Array(PHRASE * RATE);
  const angle = (2 * Math.PI) / RATE;
  const pitch = (degree: number) =>
    440 *
    2 ** ((root + scale[degree % 7] + 12 * Math.floor(degree / 7) - 69) / 12);
  const tone = (
    start: number,
    beats: number,
    hz: number,
    level: number,
    pad = false,
  ) => {
    const length = Math.min(Math.floor(beats * BEAT), out.length - start);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const phase = i * angle * hz;
      const env = pad
        ? Math.sin(Math.PI * t)
        : Math.min(1, i / 140) * (1 - t) ** 3;
      const sound = pad
        ? (Math.sin(phase) + Math.sin(phase * 1.004)) * 0.5
        : Math.sin(phase) +
          0.23 * Math.sin(2 * phase + 0.6 * Math.sin(phase) * env);
      out[start + i] += sound * env * level;
    }
  };
  for (let bar = 0; bar < 4; bar++) {
    const offset = bar * 4 * BEAT;
    const chord = chords[(bar + (part === 6 ? 2 : 0)) % 4];
    for (const degree of [0, 2, 4, 6])
      tone(offset, 4, pitch(chord + degree), 0.065, true);
    tone(offset, 3, pitch(chord) / 2, 0.22);
    tone(offset + BEAT * 2.5, 1.5, pitch(chord + 4) / 2, 0.15);
    for (let step = 0; step < 8; step++) {
      const start = offset + (step * BEAT) / 2 + (step % 2) * 480;
      const degree = chord + 7 + motif[(step + (bar % 2) * 3) % 8];
      if ((step % 3 === 0 || (part % 3 === 2 && rng() > 0.55)) && part !== 6) {
        tone(start, 1.6, pitch(degree), 0.115);
        tone(start + BEAT * 0.75, 1.3, pitch(degree), 0.034);
      }
      if (part === 0 || part === 6 || part === 11) continue;
      const kick = step === 0 || step === 4 || (step === 7 && bar % 2 === 1);
      const snare = step === 2 || step === 6;
      for (let i = 0; i < Math.min(BEAT / 2, out.length - start); i++) {
        const t = i / RATE;
        if (kick)
          out[start + i] +=
            0.31 *
            Math.sin(2 * Math.PI * (49 * t + 1.6 * (1 - Math.exp(-65 * t)))) *
            Math.exp(-18 * t);
        const noise = rng() * 2 - 1;
        out[start + i] +=
          noise *
          (snare
            ? 0.095 * Math.exp(-32 * t)
            : (step % 2 ? 0.043 : 0.015) * Math.exp(-100 * t));
      }
    }
  }
  for (let i = 0; i < out.length; i++) {
    const fade = Math.min(1, i / 120, (out.length - 1 - i) / 240);
    out[i] = Math.tanh(out[i] * 1.3) * fade;
  }
  return out;
}
