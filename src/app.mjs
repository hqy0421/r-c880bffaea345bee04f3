import { beatAt, makeScore, phrases } from "./score/phrases.mjs";
import { backgrounds, backgroundSignal, scoreSignal, takeSignal } from "./signals/samples.mjs";
import { calibrate, gradeTake } from "./analysis/pitch.mjs";
import { Transport } from "./audio/transport.mjs";
import { compareBeats, reviewCsv, summarize } from "./review/results.mjs";
import { drawTrace } from "./review/plot.mjs";
import { captureReview, catalogSelection, initialReference, readJournal, saveReview } from "./session/practice.mjs";
import { planTakeSwitch } from "./session/takeswitch.mjs";
import { openStudio } from "./workspace/studio.mjs";

const $ = id => document.getElementById(id);
const player = new Transport();
const state = {
  phrase: phrases[0],
  take: phrases[0].takes[0],
  reference: initialReference,
  focusBeat: 0,
  comparison: "",
  saved: null,
  journal: [],
  playTime: null,
  playback: null
};

let view;
const takeCache = new Map();
const gradeCache = new Map();
const formatCents = value => value === null ? "—" : (value > 0 ? "+" : "") + value.toFixed(1) + " ¢";
const formatHz = value => value.toFixed(2) + " Hz";
const announce = message => { $("notice").textContent = message; };

function fillSelect(select, entries, selected) {
  select.replaceChildren(...entries.map(({ id, name }) => new Option(name, id)));
  select.value = selected;
}

function signalFor(phrase, take) {
  if (!takeCache.has(take.id)) takeCache.set(take.id, takeSignal(phrase, take));
  return takeCache.get(take.id);
}

function gradedFor(phrase, take, referenceHz) {
  const key = take.id + "@" + referenceHz;
  if (!gradeCache.has(key)) {
    gradeCache.set(key, gradeTake(signalFor(phrase, take), makeScore(phrase, referenceHz)));
  }
  return gradeCache.get(key);
}

function activeSelection() {
  return state.saved
    ? catalogSelection(state.saved.phraseId, state.saved.takeId)
    : { phrase: state.phrase, take: state.take };
}

function renderPlot() {
  drawTrace($("trace"), view.beats, view.track, view.focusBeat, state.playTime);
}

function markPosition(time, isReference) {
  state.playTime = isReference ? null : time;
  const beat = time === null || isReference ? null : beatAt(view.beats, time);
  for (const button of $("beat-cards").children) {
    button.dataset.playing = String(Number(button.dataset.beat) === beat?.index);
  }
  $("play-position").textContent = time === null
    ? ""
    : isReference
      ? "正在播放背景样本"
      : time.toFixed(2) + " s" + (beat ? " · " + beat.bar + "." + beat.number + " 拍" : "");
  renderPlot();
}

function renderBeatCards() {
  const focusWasInside = $("beat-cards").contains(document.activeElement);
  const { beats, focusBeat, comparison } = view;
  $("beat-cards").replaceChildren(...beats.map(beat => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "beat";
    button.dataset.beat = beat.index;
    button.dataset.far = String(Math.abs(beat.cents ?? 0) > 15);
    button.setAttribute("aria-pressed", String(beat.index === focusBeat));
    const title = document.createElement("small");
    title.textContent = beat.bar + "." + beat.number + " 拍 · " + beat.label;
    const value = document.createElement("strong");
    value.textContent = beat.status === "rest" ? "休止" : beat.cents === null ? "未测得" : formatCents(beat.cents);
    button.append(title, value);
    if (comparison) {
      const delta = document.createElement("small");
      delta.textContent = "两遍差值 " + formatCents(comparison[beat.index].difference);
      button.append(delta);
    }
    return button;
  }));
  const beat = beats[focusBeat];
  if (focusWasInside) $("beat-cards").children[focusBeat]?.focus();
  $("selected-beat").textContent = "已选 " + beat.bar + "." + beat.number + " 拍 · " +
    beat.start.toFixed(2) + "–" + beat.end.toFixed(2) + " s · " +
    (beat.targetHz === null ? "休止拍" : "目标 " + formatHz(beat.targetHz)) +
    " · 发声覆盖 " + Math.round(beat.coverage * 100) + "%";
}

function renderReview() {
  const { phrase, take } = activeSelection();
  const reference = state.saved?.reference ?? state.reference;
  const focusBeat = state.focusBeat;
  const signal = signalFor(phrase, take);
  const { track, beats: computed } = gradedFor(phrase, take, reference.hz);
  const beats = state.saved?.beats ?? computed;
  const comparisonTake = phrase.takes.find(item => item.id === state.comparison);
  const comparison = !state.saved && comparisonTake
    ? compareBeats(beats, gradedFor(phrase, comparisonTake, reference.hz).beats)
    : null;
  view = { phrase, take, signal, beats, track, focusBeat, reference, comparison };
  const summary = summarize(beats);
  $("working-mode").textContent = state.saved ? "已保存的评分 · A4 " + formatHz(reference.hz) : "当前练习";
  $("review-title").textContent = phrase.name + " · " + take.name;
  $("summary").textContent = summary.within + "/" + summary.expected +
    " 个目标拍在 ±15 音分内 · " + summary.measured + " 拍测得 · " + phrase.bpm + " BPM";
  $("reference-value").textContent = "当前 A4 " + formatHz(state.reference.hz) +
    (state.reference.backgroundId ? " · " + state.reference.frames + " 个有效测量窗口" : " · 标准参考");
  $("compare").disabled = Boolean(state.saved);
  $("save").disabled = Boolean(state.saved);
  $("back-to-work").hidden = !state.saved;
  fillSelect($("compare"), [{ id: "", name: "关闭对照" }, ...phrase.takes.filter(item => item.id !== take.id)], state.comparison);
  renderBeatCards();
  renderPlot();
}

function renderJournal() {
  const list = $("journal");
  if (!state.journal.length) {
    const empty = document.createElement("li");
    empty.textContent = "还没有保存的复听点。";
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...state.journal.map(record => {
    const item = document.createElement("li");
    const selection = catalogSelection(record.phraseId, record.takeId);
    const text = document.createElement("span");
    text.textContent = (selection ? selection.phrase.name + " · " + selection.take.name : "录音已不可用") +
      " · A4 " + formatHz(record.reference.hz) + " · " + new Date(record.savedAt).toLocaleString("zh-CN");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "打开复听";
    button.disabled = !selection || !record.beats[record.focusBeat];
    button.addEventListener("click", () => {
      player.stop();
      state.playback = null;
      state.saved = record;
      state.focusBeat = record.focusBeat;
      state.comparison = "";
      renderReview();
      $("play-beat").focus();
    });
    item.append(text, button);
    return item;
  }));
}

function startWorking() {
  player.stop();
  state.playback = null;
  switchNotice("");
  state.saved = null;
  state.focusBeat = 0;
  state.comparison = "";
  renderReview();
}

function play(signal, start, end, isReference = false) {
  return player.play(signal, start, end, time => markPosition(time, isReference))
    .catch(() => announce("音频输出不可用，可以重试或查看逐拍数值。"));
}

function switchNotice(message) {
  $("switch-notice").textContent = message;
}

function beginTakePlayback(take, mode, start, end) {
  switchNotice("");
  state.playback = { kind: "take", takeId: take.id, mode };
  play(signalFor(view.phrase, take), start, end);
  // The transport reports from its own clock; show the resumed point right away
  // because a rapid switch can replace the source before the next animation frame.
  markPosition(start, false);
}

function switchTake(next) {
  const source = view.take;
  const { beats } = gradedFor(view.phrase, next, view.reference.hz);
  const plan = planTakeSwitch({
    sourceBeats: view.beats,
    targetBeats: beats,
    seconds: state.playTime,
    targetName: next.name,
    sourceName: source.name,
  });
  if (!plan.move) {
    switchNotice(plan.reason);
    return false;
  }
  const target = beats.find(beat => beat.index === plan.beatIndex);
  const resumed = "已切换到" + next.name + "，从第 " + target.bar + "." + target.number + " 拍的 " +
    Math.round(plan.fraction * 100) + "% 处继续。";
  state.take = next;
  $("take").value = next.id;
  if (state.comparison === next.id) state.comparison = "";
  renderReview();
  const end = state.playback.mode === "beat" ? target.end : undefined;
  beginTakePlayback(next, state.playback.mode, plan.seconds, end);
  switchNotice(resumed);
  return true;
}

function getBackground() {
  return backgrounds.find(item => item.id === $("background").value);
}

fillSelect($("phrase"), phrases, state.phrase.id);
fillSelect($("take"), state.phrase.takes, state.take.id);
fillSelect($("background"), backgrounds.map(item => ({ ...item, name: item.label })), backgrounds[0].id);

$("phrase").addEventListener("change", event => {
  state.phrase = phrases.find(phrase => phrase.id === event.target.value);
  state.take = state.phrase.takes[0];
  fillSelect($("take"), state.phrase.takes, state.take.id);
  startWorking();
});
$("take").addEventListener("change", event => {
  const next = state.phrase.takes.find(take => take.id === event.target.value);
  const live = state.playback?.kind === "take" && !state.saved &&
    state.playTime !== null && state.playback.takeId === view.take.id;
  if (live && switchTake(next)) return;
  if (live) {
    event.target.value = view.take.id;
    return;
  }
  state.take = next;
  startWorking();
});
$("compare").addEventListener("change", event => {
  state.comparison = event.target.value;
  renderReview();
  if (state.playTime !== null) markPosition(state.playTime, false);
});
$("measure").addEventListener("click", () => {
  player.stop();
  const background = getBackground();
  const result = calibrate(backgroundSignal(background));
  if (!result) {
    announce("没有测到稳定的 A4。当前基准保持为 " + formatHz(state.reference.hz) + "。");
    return;
  }
  state.reference = { ...result, backgroundId: background.id };
  announce("校准已应用到当前练习。");
  renderReview();
});
$("reset").addEventListener("click", () => {
  player.stop();
  state.reference = initialReference;
  announce("已恢复标准参考。");
  renderReview();
});
$("hear-reference").addEventListener("click", () => {
  switchNotice("");
  state.playback = { kind: "reference" };
  play(backgroundSignal(getBackground()), 0, undefined, true);
});
$("play-all").addEventListener("click", () => beginTakePlayback(view.take, "all", 0));
$("play-beat").addEventListener("click", () => {
  const beat = view.beats[view.focusBeat];
  beginTakePlayback(view.take, "beat", beat.start, beat.end);
});
$("play-guide").addEventListener("click", () => {
  switchNotice("");
  state.playback = { kind: "guide" };
  play(scoreSignal(view.beats, true), 0);
});
$("stop").addEventListener("click", () => {
  player.stop();
  state.playback = null;
  switchNotice("");
});
$("beat-cards").addEventListener("click", event => {
  const button = event.target.closest("[data-beat]");
  if (!button) return;
  state.focusBeat = Number(button.dataset.beat);
  view.focusBeat = state.focusBeat;
  renderBeatCards();
  markPosition(state.playTime, false);
});
$("back-to-work").addEventListener("click", startWorking);
$("save").addEventListener("click", () => {
  const record = captureReview(view, crypto.randomUUID(), Date.now());
  try {
    state.journal = saveReview(localStorage, record);
    renderJournal();
    announce("已保存当前拍和评分。");
  } catch {
    announce("无法写入本机记录，可以下载逐拍 CSV。");
  }
});
$("download").addEventListener("click", () => {
  const record = captureReview(view, "", 0);
  const url = URL.createObjectURL(new Blob([reviewCsv(record)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "pitchloom-" + record.takeId + ".csv";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener("resize", renderPlot);

try {
  state.journal = readJournal(localStorage);
} catch {
  announce("本机记录暂时无法读取。");
}
renderReview();
renderJournal();
openStudio(() => ({
  title: view.phrase.name + " " + view.take.name,
  reference: view.reference,
  play: (...args) => player.play(...args),
  stop: () => player.stop(),
  sources: [
    { id: "take", title: view.phrase.name + " · " + view.take.name, signal: view.signal },
    { id: "background", title: "背景 " + getBackground().label, signal: backgroundSignal(getBackground()) },
    { id: "target", title: "原练习目标音", signal: scoreSignal(view.beats, false) },
  ],
}));
