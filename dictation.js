// Word alignment keeps a missed word from shifting the rest of the comparison.
function compareDictation(expected, written) {
  const tokens = s => s.normalize("NFKC").match(/[\p{L}\p{N}]+(?:['‘’][\p{L}\p{N}]+)*/gu) || [];
  const key = w => w.toLowerCase().replace(/[‘’]/g, "'");
  const ref = tokens(expected), draft = tokens(written);
  const a = ref.map(key), b = draft.map(key);
  const cost = Array.from({length: a.length + 1}, () => new Uint16Array(b.length + 1));
  for (let i = 0; i <= a.length; i++) cost[i][0] = i;
  for (let j = 0; j <= b.length; j++) cost[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cost[i][j] = Math.min(cost[i - 1][j] + 1, cost[i][j - 1] + 1,
        cost[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  const differences = [];
  let i = a.length, j = b.length, matches = 0;
  while (i || j) {
    if (i && j && a[i - 1] === b[j - 1]) {
      matches++; i--; j--;
    } else if (i && j && cost[i][j] === cost[i - 1][j - 1] + 1) {
      differences.push({kind: "replace", position: i, expected: ref[i - 1], actual: draft[j - 1]});
      i--; j--;
    } else if (i && cost[i][j] === cost[i - 1][j] + 1) {
      differences.push({kind: "missing", position: i, expected: ref[i - 1]});
      i--;
    } else {
      differences.push({kind: "extra", position: i, actual: draft[j - 1]});
      j--;
    }
  }
  return {matches, total: ref.length, differences: differences.reverse()};
}

function createPracticeEditor(prefix, panelId, inputId, savedId, onChange) {
  const panel = document.getElementById(panelId);
  const input = document.getElementById(inputId);
  const saved = document.getElementById(savedId);
  const fallback = new Map();
  let lesson = null;

  function read(id) {
    if (fallback.has(id)) return fallback.get(id);
    try { return localStorage.getItem(prefix + id) || ""; } catch { return ""; }
  }
  function write(id, value) {
    try {
      if (value) localStorage.setItem(prefix + id, value);
      else localStorage.removeItem(prefix + id);
      fallback.delete(id);
      return true;
    } catch {
      fallback.set(id, value);
      return false;
    }
  }

  function show(day) {
    panel.classList.toggle("hidden", !day);
    if (lesson === day) return;
    lesson = day;
    input.value = day ? read(day.audio_id) : "";
    saved.textContent = input.value ? (fallback.has(day.audio_id) ? "草稿仅保留在此窗口" : "已恢复本机草稿") : "";
    onChange?.();
  }

  input.addEventListener("input", () => {
    if (!lesson) return;
    const stored = write(lesson.audio_id, input.value);
    saved.textContent = stored ? (input.value ? "草稿已存本机" : "") : "草稿仅保留在此窗口";
    onChange?.();
  });

  function exportDrafts(days) {
    const result = {};
    for (const day of days) {
      if (day.type !== "learn") continue;
      const value = read(day.audio_id);
      if (value) result[day.audio_id] = value;
    }
    return result;
  }

  function restore(drafts, ids) {
    if (drafts === undefined) return;
    for (const id of ids) {
      const next = drafts[id] || "";
      if (read(id) !== next) write(id, next);
    }
    if (lesson) {
      const active = lesson;
      lesson = null;
      show(active);
    }
  }
  return {show, exportDrafts, restore, get day() { return lesson; }};
}

const writingPractice = (() => {
  const input = document.getElementById("writingInput");
  const check = document.getElementById("writingCheck");
  const feedback = document.getElementById("writingFeedback");
  const recall = createPracticeEditor("eota_dictation_daily_v1.", "writingPanel", "writingInput", "writingSave", () => {
    check.disabled = !input.value.trim();
    feedback.replaceChildren();
  });
  const copy = createPracticeEditor("eota_copy_daily_v1.", "copyPanel", "copyInput", "copySave");
  document.getElementById("startDictation").addEventListener("click", () => {
    setMode("dictation");
    input.focus();
  });
  check.addEventListener("click", () => {
    const lesson = recall.day;
    if (!lesson || !input.value.trim()) return;
    const original = lesson.paragraphs.map(p => p.sentence_indices.map(i => lesson.sentences[i].text).join(" ")).join("\n\n");
    const {matches, total, differences} = compareDictation(original, input.value);
    const summary = document.createElement("strong");
    summary.textContent = differences.length ? `原文 ${total} 个词，写对 ${matches} 个 · ${differences.length} 处差异` : `全段 ${total} 个词都写对了`;
    feedback.replaceChildren(summary);
    if (differences.length) {
      const list = document.createElement("ul");
      for (const diff of differences) {
        const item = document.createElement("li");
        if (diff.kind === "extra") {
          const place = diff.position === 0 ? "段首" : `原文第 ${diff.position} 个词后`;
          item.textContent = `${place}多写了 “${diff.actual}”`;
        } else if (diff.kind === "missing") {
          item.textContent = `第 ${diff.position} 个词漏写了 “${diff.expected}”`;
        } else {
          item.textContent = `第 ${diff.position} 个词写成了 “${diff.actual}”，原文是 “${diff.expected}”`;
        }
        list.append(item);
      }
      feedback.append(list);
    }
    const heading = document.createElement("strong");
    heading.textContent = "原文对照";
    const quote = document.createElement("blockquote");
    quote.lang = "en";
    quote.textContent = original;
    feedback.append(heading, quote);
    summary.scrollIntoView({block:"nearest"});
  });


  function exportDrafts(days) {
    return {dictation_drafts: recall.exportDrafts(days), copy_drafts: copy.exportDrafts(days)};
  }
  function importDrafts(dictationDrafts, copyDrafts, days) {
    const ids = new Set(days.filter(day => day.type === "learn").map(day => day.audio_id));
    for (const drafts of [dictationDrafts, copyDrafts]) {
      if (drafts === undefined) continue;
      if (!drafts || typeof drafts !== "object" || Array.isArray(drafts) ||
          !Object.entries(drafts).every(([id, value]) => ids.has(id) && typeof value === "string" && value.length <= input.maxLength)) {
        throw new Error("无效的练习草稿");
      }
    }
    recall.restore(dictationDrafts, ids);
    copy.restore(copyDrafts, ids);
  }
  return {recall, copy, exportDrafts, importDrafts};
})();
