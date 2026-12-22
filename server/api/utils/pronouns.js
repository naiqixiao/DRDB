// Fills the ${{he/she}}, ${{him/her}} and ${{his/her}} template placeholders.
// Siblings reminded together, or a child with no recorded sex, get "they".
const FORMS = {
  F: { "he/she": "she", "him/her": "her", "his/her": "her" },
  M: { "he/she": "he", "him/her": "him", "his/her": "his" },
  other: { "he/she": "they", "him/her": "them", "his/her": "their" },
};

// True when nothing but markup precedes, or the previous sentence has ended.
function startsSentence(before) {
  const text = before.replace(/<\/?(p|div|br|li|h\d)[^>]*>/gi, ".").replace(/<[^>]*>|&nbsp;/g, "").trim();
  return !text || /[.!?]$/.test(text);
}

function fillPronouns(template, children) {
  const forms = (children.length === 1 && FORMS[children[0]?.Sex]) || FORMS.other;
  return template.replace(/\$\{\{(he\/she|him\/her|his\/her)\}\}/g, (match, key, offset, whole) => {
    const word = forms[key];
    return startsSentence(whole.slice(0, offset)) ? word[0].toUpperCase() + word.slice(1) : word;
  });
}

module.exports = { fillPronouns };
