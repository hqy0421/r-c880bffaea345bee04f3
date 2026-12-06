// Map a position inside one take's beat onto the same beat of another take.
// Each take may lay its beats out differently (a beat can be sung longer), so
// the shared point is the fraction of that beat, not an absolute second.

export function beatFraction(beat, seconds) {
  const span = beat.end - beat.start;
  if (!(span > 0)) return 0;
  return Math.max(0, Math.min(1, (seconds - beat.start) / span));
}

export function beatPosition(beat, fraction) {
  const portion = Math.max(0, Math.min(1, fraction));
  return beat.start + (beat.end - beat.start) * portion;
}

function beatLabel(beat) {
  return "第 " + beat.bar + "." + beat.number + " 拍";
}

export function planTakeSwitch({ sourceBeats, targetBeats, seconds, targetName = "目标录音", sourceName = "当前录音" }) {
  const source = sourceBeats.find(beat => beat.start <= seconds && seconds < beat.end) ?? null;
  if (!source) {
    return { move: false, reason: "播放位置不在任何一拍内，继续播放" + sourceName + "。" };
  }
  const target = targetBeats.find(beat => beat.index === source.index) ?? null;
  if (!target) {
    return { move: false, reason: targetName + "缺少" + beatLabel(source) + "，继续播放" + sourceName + "。" };
  }
  if (target.status === "missing") {
    return {
      move: false,
      reason: targetName + "缺少" + beatLabel(source) + "（应唱未唱），继续播放" + sourceName + "。",
    };
  }
  const fraction = beatFraction(source, seconds);
  return {
    move: true,
    beatIndex: source.index,
    fraction,
    seconds: beatPosition(target, fraction),
  };
}
