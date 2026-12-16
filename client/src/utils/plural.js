// Count wording used across the app. House style: 0 and 1 take the singular
// ("0 family", "1 family", "2 families").
export function pluralWord(count, singular, plural = `${singular}s`) {
  return Math.abs(Number(count) || 0) <= 1 ? singular : plural;
}

export function countLabel(count, singular, plural) {
  return `${count ?? 0} ${pluralWord(count, singular, plural)}`;
}
