/** Irodori hears the last minute at most; longer recordings are cut there. */
export const MAX_RECORDING_SECONDS = 60;

/** 16-bit mono WAVE of `samples` (-1..1) at `sampleRate`. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      data.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  data.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  ascii(36, "data");
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    data.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  });
  return new Blob([data.buffer], { type: "audio/wav" });
}

/** Every channel averaged into one, cut at `MAX_RECORDING_SECONDS`. */
export function monoOf(
  channels: readonly Float32Array[],
  sampleRate: number,
): Float32Array {
  const length = Math.min(
    channels[0]?.length ?? 0,
    Math.round(MAX_RECORDING_SECONDS * sampleRate),
  );
  const mono = new Float32Array(length);
  for (const channel of channels)
    for (let i = 0; i < length; i++) mono[i] += channel[i] / channels.length;
  return mono;
}

/**
 * Any recording the browser can play (a recorder's WebM or MP4, an MP3, a WAVE)
 * as 16-bit mono WAVE, which is all the server takes.
 */
export async function toWav(file: Blob): Promise<Blob> {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
      audio.getChannelData(i),
    );
    return encodeWav(monoOf(channels, audio.sampleRate), audio.sampleRate);
  } finally {
    void context.close();
  }
}
