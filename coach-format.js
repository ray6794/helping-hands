// Shared by the main app and the phone view: turns Claude's coaching text into HTML.

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function inline(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>");
}

export function parseCoach(text) {
  const out = { say: "", points: [], heads: "", other: [] };
  let section = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if ((m = line.match(/^\**SAY:?\**:?\s*(.*)$/i))) { section = "say"; out.say += m[1]; continue; }
    if (/^\**POINTS:?\**:?\s*$/i.test(line)) { section = "points"; continue; }
    if ((m = line.match(/^\**HEADS[- ]?UP:?\**:?\s*(.*)$/i))) { section = "heads"; out.heads += m[1]; continue; }
    if (/^[-*•]\s+/.test(line)) { out.points.push(line.replace(/^[-*•]\s+/, "")); section = "points"; continue; }
    if (section === "say") out.say += ` ${line}`;
    else if (section === "heads") out.heads += ` ${line}`;
    else out.other.push(line);
  }
  return out;
}

export function coachHtml(text, question) {
  const c = parseCoach(text);
  let html = "";
  if (question) html += `<div class="q">You asked: ${esc(question)}</div>`;
  if (c.say) html += `<div class="say">${inline(c.say)}</div>`;
  if (c.points.length) html += `<ul class="points">${c.points.map((p) => `<li>${inline(p)}</li>`).join("")}</ul>`;
  if (c.heads) html += `<div class="heads">${inline(c.heads)}</div>`;
  if (c.other.length) html += `<div class="other">${c.other.map(inline).join("<br>")}</div>`;
  return html || `<div class="other">${esc(text)}</div>`;
}
