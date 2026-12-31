import { open } from "node:fs/promises";

export type CaptionCue = { start: number; end: number; text: string };
type Packet = { pos: number; size: number; pts: number; duration?: number; cue?: number };

export function validateCaptionText(cues: readonly { narration: string }[]): void {
  if (!cues.length) throw new Error("The reviewed Story has no cues to caption.");
  for (const [index, cue] of cues.entries()) {
    const text = cue.narration;
    if (typeof text !== "string" || !text.trim()) throw new Error(`Cue ${index + 1}: caption text is blank. Add narration in the reviewed Story.`);
    const bytes = Buffer.from(text, "utf8");
    if (text.includes("\0") || bytes.toString("utf8") !== text) throw new Error(`Cue ${index + 1}: replace null or invalid characters in the narration.`);
    if (bytes.length > 65_520) throw new Error(`Cue ${index + 1}: caption text exceeds 65,520 UTF-8 bytes. Shorten the narration in the reviewed Story.`);
  }
}

export function captionTimings(cues: readonly { id: string; narration: string }[], marks: ReadonlyMap<string, number>, frame: number): CaptionCue[] {
  if (!cues.length || !Number.isSafeInteger(frame) || frame <= 30) throw new Error("The capture did not record caption timing.");
  let previous = 29;
  const starts = cues.map((cue, index) => {
    const start = marks.get(cue.id);
    if (start === undefined || !Number.isSafeInteger(start) || start <= previous || index === 0 && start !== 30 || start >= frame) {
      throw new Error(`Cue ${index + 1}: capture frame is missing or invalid. Start the first cue at frame 30 and keep cue starts increasing before frame ${frame}.`);
    }
    previous = start;
    return start;
  });
  return cues.map((cue, index) => ({ start: starts[index]!, end: starts[index + 1] ?? frame, text: cue.narration }));
}

function captionPlaceholder(length: number): string {
  if (length === 0) return "";
  return ("X".repeat(2047) + "\n").repeat(Math.floor((length - 1) / 2048)) + "X".repeat((length - 1) % 2048 + 1);
}

export function captionSrt(cues: readonly CaptionCue[]): string {
  const timestamp = (frame: number): string => {
    const ms = Math.round(frame * 1000 / 30);
    const hours = Math.floor(ms / 3_600_000), minutes = Math.floor(ms / 60_000) % 60;
    const seconds = Math.floor(ms / 1000) % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  };
  // FFmpeg interprets markup and inserts newlines in long lines. Reserve short lines, then fill the timed samples directly.
  return cues.map((cue, index) => `${index + 1}\n${timestamp(cue.start)} --> ${timestamp(cue.end)}\n${captionPlaceholder(Buffer.byteLength(cue.text))}\n\n`).join("");
}

function integer(value: unknown): number | undefined {
  if (typeof value === "string" && /^\d+$/u.test(value)) value = Number(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function captionPackets(output: string, cues: readonly CaptionCue[]): Packet[] {
  function invalid(): never { throw new Error("The encoded MP4 failed caption count, time base, frame timing, position or size verification."); }
  const probe = JSON.parse(output) as { streams?: { time_base?: string; codec_name?: string }[]; packets?: unknown[] };
  if (!Array.isArray(probe.streams) || probe.streams.length !== 1 || probe.streams[0]?.codec_name !== "mov_text" ||
    probe.streams[0].time_base !== "1/30" || !Array.isArray(probe.packets)) invalid();
  const packets: Packet[] = [];
  const empties = new Set<number>();
  let cueIndex = 0, lastEnd = 0;
  for (const raw of probe.packets) {
    if (!raw || typeof raw !== "object") invalid();
    const data = raw as { pos?: unknown; size?: unknown; pts?: unknown; duration?: unknown };
    const pos = integer(data.pos), size = integer(data.size), pts = integer(data.pts);
    const duration = data.duration === undefined || data.duration === "N/A" ? undefined : integer(data.duration);
    if (pos === undefined || pos < lastEnd || size === undefined || size < 2 || pts === undefined ||
      !Number.isSafeInteger(pos + size) || data.duration !== undefined && data.duration !== "N/A" && duration === undefined) invalid();
    lastEnd = pos + size;
    if (size === 2) {
      // Aside from the lead-in, FFmpeg can insert an empty clearing sample at a cue boundary.
      if (empties.has(pts)) invalid();
      if (pts === 0) {
        if (packets.length !== 0 || duration !== 30) invalid();
      } else if ((duration ?? 0) !== 0 || pts !== (cues[cueIndex]?.start ?? cues.at(-1)?.end)) invalid();
      empties.add(pts);
      packets.push({ pos, size, pts, ...(duration === undefined ? {} : { duration }) });
    } else {
      const cue = cues[cueIndex++];
      if (!cue || pts !== cue.start || duration !== cue.end - cue.start || size !== 2 + Buffer.byteLength(cue.text, "utf8")) invalid();
      packets.push({ pos, size, pts, duration, cue: cueIndex - 1 });
    }
  }
  if (!empties.has(0) || cueIndex !== cues.length) invalid();
  return packets;
}

export async function captionSamples(file: string, packets: readonly Packet[], cues: readonly CaptionCue[], patch: boolean, active: () => void): Promise<void> {
  const handle = await open(file, patch ? "r+" : "r");
  try {
    const length = (await handle.stat()).size;
    for (const packet of packets) {
      active();
      if (packet.pos + packet.size > length) throw new Error("The encoded MP4 caption packet is outside the file.");
      const bytes = Buffer.alloc(packet.size);
      const read = await handle.read(bytes, 0, bytes.length, packet.pos);
      if (read.bytesRead !== bytes.length || bytes.readUInt16BE(0) !== packet.size - 2) throw new Error("The encoded MP4 caption packet has an invalid text length.");
      if (packet.cue === undefined) continue;
      if (patch) {
        if (!bytes.subarray(2).equals(Buffer.from(captionPlaceholder(Buffer.byteLength(cues[packet.cue]!.text))))) throw new Error("The encoded MP4 caption placeholder does not match the reviewed text length.");
      } else if (!bytes.subarray(2).equals(Buffer.from(cues[packet.cue]!.text))) {
        throw new Error(`The encoded MP4 caption text does not match cue ${packet.cue + 1}.`);
      }
    }
    if (patch) {
      for (const packet of packets) {
        active();
        if (packet.cue === undefined) continue;
        const bytes = Buffer.from(cues[packet.cue]!.text, "utf8");
        const written = await handle.write(bytes, 0, bytes.length, packet.pos + 2);
        if (written.bytesWritten !== bytes.length) throw new Error("The encoded MP4 caption text could not be written.");
      }
    }
  } finally { await handle.close(); }
}
