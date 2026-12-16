// Count wording, matching client/src/utils/plural.js: 0 and 1 take the singular.
function countLabel(count, singular, plural = `${singular}s`) {
  return `${count ?? 0} ${Math.abs(Number(count) || 0) <= 1 ? singular : plural}`;
}

module.exports = { countLabel };
