import { readFile } from "node:fs/promises";
import { describe, it, expect, vi } from "vitest";
import { inspectM4aAlac } from "./probe-m4a";
import { inspectWaveAdpcm } from "./probe-riff";

const plugin = async (name: string) => new File([await readFile(`../../viewer/plugins/ffmpeg-audio/examples/${name}`)], name);
const tool = async (name: string) => new File([await readFile(`../../tools/ffmpeg-playback-build/examples/${name}`)], name);
const signal = () => new AbortController().signal;

describe("M4A ALAC inspection", () => {
  it("reads a stereo ALAC track with bounded slices", async () => {
    const file = await plugin("tone-alac.m4a"); const whole = vi.spyOn(file, "arrayBuffer");
    expect(await inspectM4aAlac({ file, signal: signal() })).toEqual({ codec: "alac", channels: 2, sampleRate: 48000, duration: 2 });
    expect(whole).not.toHaveBeenCalled();
  });
  it.each(["unsupported-aac.m4a", "m4a-video-disguised.m4a"])("rejects %s", async name => {
    expect(await inspectM4aAlac({ file: await plugin(name), signal: signal() })).toBeNull();
  });
  it("aborts before reading", async () => { await expect(inspectM4aAlac({ file: await plugin("tone-alac.m4a"), signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" }); });
});

describe("WAVE ADPCM inspection", () => {
  it.each([["tone-ima-adpcm.wav", "adpcm_ima_wav"], ["tone-ms-adpcm.wav", "adpcm_ms"]] as const)("reads %s", async (name, codec) => {
    const file = await plugin(name); const whole = vi.spyOn(file, "arrayBuffer");
    expect(await inspectWaveAdpcm({ file, signal: signal() })).toMatchObject({ codec, channels: 2, sampleRate: 48000 });
    expect(whole).not.toHaveBeenCalled();
  });
  it.each(["aiff-s16.aiff", "asf-wma2.wma", "unsupported-aac.m4a"])("rejects non-ADPCM %s", async name => {
    expect(await inspectWaveAdpcm({ file: await tool(name).catch(() => plugin(name)), signal: signal() })).toBeNull();
  });
  it("aborts before reading", async () => { await expect(inspectWaveAdpcm({ file: await plugin("tone-ima-adpcm.wav"), signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" }); });
});
