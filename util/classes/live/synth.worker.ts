import { synthesize } from './music.ts';

self.onmessage = ({ data: phrase }: MessageEvent<number>) => {
  const pcm = synthesize(phrase);
  self.postMessage({ phrase, pcm }, { transfer: [pcm.buffer] });
};
