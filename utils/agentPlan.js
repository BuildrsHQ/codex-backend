const FILE_MARKER_RE = /^\s*(?:#{1,6}\s*)?(?:file|path|filename|filepath|target)\s*[:=]/im;
const PLAN_HEADING_RE = /(?:^|\n)\s*(?:#{1,4}\s*)?(?:implementation\s+plan|plan)\b\s*:?\s*/i;

function extractPlanText(content) {
  const text = String(content || '').trim();
  if (!text) return '';

  const fileMarker = FILE_MARKER_RE.exec(text);
  const beforeFiles = (fileMarker ? text.slice(0, fileMarker.index) : text).trim();
  const fenceIndex = beforeFiles.indexOf('```');
  const planCandidate = (fenceIndex >= 0 ? beforeFiles.slice(0, fenceIndex) : beforeFiles).trim();
  const heading = PLAN_HEADING_RE.exec(planCandidate);
  if (!heading) return '';

  return planCandidate
    .slice(heading.index + heading[0].length)
    .trim()
    .slice(0, 2000);
}

module.exports = { extractPlanText };
