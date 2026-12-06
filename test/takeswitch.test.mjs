import assert from "node:assert/strict";
import { test } from "node:test";
import { makeScore, phrases } from "../src/score/phrases.mjs";
import { takeSignal } from "../src/signals/samples.mjs";
import { gradeTake } from "../src/analysis/pitch.mjs";
import { beatFraction, beatPosition, planTakeSwitch } from "../src/session/takeswitch.mjs";

const close = (actual, expected, within = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < within, actual + " outside " + expected + " ± " + within);
const makeBeat = (index, start, end, status = "voiced") => ({
  index, bar: Math.floor(index / 4) + 1, number: index % 4 + 1, start, end, status,
});

test("switching keeps the same fraction of the target beat", () => {
  const source = makeBeat(0, 0.6, 1.2);
  const target = makeBeat(0, 2.4, 3.6);
  const plan = planTakeSwitch({ sourceBeats: [source], targetBeats: [target], seconds: 0.75 });
  assert.equal(plan.move, true);
  close(plan.fraction, 0.25);
  close(plan.seconds, 2.7);
  close((plan.seconds - target.start) / (target.end - target.start), 0.25);
  const back = planTakeSwitch({ sourceBeats: [target], targetBeats: [source], seconds: 2.7 });
  close(back.seconds, 0.75);
});

test("a beat sung longer in the second take still resumes at the same relative point", () => {
  const source = makeBeat(1, 1.8, 2.4);
  const longer = makeBeat(1, 1.4, 2.8);
  const plan = planTakeSwitch({
    sourceBeats: [makeBeat(0, 0.6, 1.2), source],
    targetBeats: [makeBeat(0, 0.2, 0.8), longer],
    seconds: 2.1,
  });
  close(plan.seconds, 2.1);
  close(beatFraction(longer, 2.1), 0.5);
  close(beatPosition(longer, beatFraction(source, 2.1)), 2.1);
});

test("a take that omits the beat keeps the current sound and explains why", () => {
  const source = makeBeat(2, 1.8, 2.4);
  const omitted = makeBeat(2, 1.8, 2.4, "missing");
  const plan = planTakeSwitch({ sourceBeats: [source], targetBeats: [omitted], seconds: 2.0,
    targetName: "第一遍", sourceName: "第二遍" });
  assert.equal(plan.move, false);
  assert.equal(plan.seconds, undefined);
  assert.match(plan.reason, /^第一遍缺少第 1\.3 拍（应唱未唱），继续播放第二遍。$/u);
});

test("a target without the beat at all is reported instead of guessed", () => {
  const plan = planTakeSwitch({ sourceBeats: [makeBeat(3, 2.4, 3.0)], targetBeats: [],
    seconds: 2.6, targetName: "第二遍", sourceName: "第一遍" });
  assert.equal(plan.move, false);
  assert.match(plan.reason, /第二遍缺少第 1\.4 拍/u);
});

test("a rest beat still counts as a shared beat so the switch continues", () => {
  const source = makeBeat(3, 2.4, 3.0);
  const rest = makeBeat(3, 2.4, 3.0, "rest");
  const plan = planTakeSwitch({ sourceBeats: [source], targetBeats: [rest], seconds: 2.55 });
  assert.equal(plan.move, true);
  close(plan.fraction, 0.25);
  close(plan.seconds, 2.55);
});

test("clamping keeps fractions and positions at the beat edges", () => {
  const beat = makeBeat(0, 1, 2);
  assert.equal(beatFraction(beat, 0.5), 0);
  assert.equal(beatFraction(beat, 3), 1);
  assert.equal(beatPosition(beat, -1), 1);
  assert.equal(beatPosition(beat, 2), 2);
});

test("the tide's omitted third beat blocks an otherwise valid switch", () => {
  const tide = phrases.find(phrase => phrase.id === "low-tide");
  const [first, second] = tide.takes;
  const score = makeScore(tide, 438);
  const firstBeats = gradeTake(takeSignal(tide, first), score).beats;
  const secondBeats = gradeTake(takeSignal(tide, second), score).beats;
  const blocked = planTakeSwitch({ sourceBeats: secondBeats, targetBeats: firstBeats,
    seconds: secondBeats[2].start + 0.18, targetName: first.name, sourceName: second.name });
  assert.equal(blocked.move, false);
  assert.match(blocked.reason, /第一遍缺少第 1\.3 拍/u);
  const allowed = planTakeSwitch({ sourceBeats: secondBeats, targetBeats: firstBeats,
    seconds: secondBeats[1].start + 0.18, targetName: first.name, sourceName: second.name });
  assert.equal(allowed.move, true);
  assert.equal(allowed.beatIndex, 1);
  close(allowed.fraction, 0.18 / (secondBeats[1].end - secondBeats[1].start));
});
