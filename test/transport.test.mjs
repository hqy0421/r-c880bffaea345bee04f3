import assert from "node:assert/strict";
import { test } from "node:test";
import { Transport } from "../src/audio/transport.mjs";

function fakeAudio() {
  const sources = [];
  globalThis.AudioContext = class {
    currentTime = 0;
    resume() { return Promise.resolve(); }
    createBuffer() { return { copyToChannel() {} }; }
    createBufferSource() {
      const source = {
        buffer: null, ended: false,
        connect() {},
        disconnect() {},
        start(when, offset, duration) { Object.assign(source, { offset, duration, started: true }); },
        stop() { source.ended = true; source.onended?.(); },
      };
      sources.push(source);
      return source;
    }
  };
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = handle => clearTimeout(handle);
  return sources;
}

const signal = () => ({ pcm: new Float32Array(400), sampleRate: 100 });

test("rapid take switches leave only the last selected recording playing", async () => {
  const sources = fakeAudio();
  const transport = new Transport();
  const positions = [];
  const first = transport.play(signal(), 0, 2, time => positions.push(["first", time]));
  const second = transport.play(signal(), 0.6, 1.6, time => positions.push(["second", time]));
  await Promise.all([first, second]);
  assert.equal(sources.length, 1, "the superseded request never starts a source");
  assert.equal(sources[0].offset, 0.6);
  assert.equal(sources[0].duration, 1.0);
  assert.equal(sources[0].ended, false);
  transport.stop();
  transport.stop(); transport.stop();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sources[0].ended, true, "one stop silences the remaining source");
  transport.stop();
  assert.ok(!positions.some(([name]) => name === "first"), "superseded callbacks never report");
  transport.stop();
});

test("stopping before the context resumes prevents the pending source", async () => {
  const sources = fakeAudio();
  const transport = new Transport();
  let release;
  const context = globalThis.AudioContext;
  globalThis.AudioContext = class extends context {
    resume() { return new Promise(resolve => { release = resolve; }); }
  };
  const pending = transport.play(signal(), 1.2, 1.8, () => {});
  transport.stop();
  release();
  await pending;
  assert.equal(sources.length, 0);
});

test("switching mid-beat resumes playback at the sampled position", async () => {
  const sources = fakeAudio();
  const transport = new Transport();
  const seen = [];
  await transport.play(signal(), 0.6, 1.2, time => seen.push(time));
  const resumed = transport.play(signal(), 0.9, undefined, time => {});
  await resumed;
  assert.equal(sources[1].offset, 0.9);
  assert.equal(sources[1].duration, 400 / 100 - 0.9);
  transport.stop();
});

test("toggling first to second and back quickly leaves only the final take audible", async () => {
  const sources = fakeAudio();
  const transport = new Transport();
  const order = [];
  const calls = [];
  for (const [name, start] of [["first", 0.6], ["second", 0.62], ["first", 0.64], ["second", 0.66]]) {
    calls.push(transport.play(signal(), start, 1.8, time => {
      if (time !== null) order.push(name);
    }));
  }
  await Promise.all(calls);
  assert.equal(sources.length, 1, "three superseded requests never reach the audio context");
  assert.equal(sources[0].offset, 0.66);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(order.length > 0);
  assert.ok(order.every(name => name === "second"), "only the last selection reports a position");
  transport.stop();
});
