// Only fold a recognizable trailing history. Keep inline answers and
// quote-only messages visible when there is no clear top reply.
export function splitReply(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const quoted = line => /^\s*>/.test(line);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const wrote = /^On .{1,500} wrote:$/i.test(line) ||
      (/^On .{1,500}$/i.test(line) && /^.{0,500}\bwrote:$/i.test(lines[i + 1] || ""));
    const outlook = /^From:\s+\S/i.test(line) &&
      lines.slice(i + 1, i + 7).some(value => /^\s*(Sent|Date):\s+\S/i.test(value)) &&
      lines.slice(i + 1, i + 9).some(value => /^\s*Subject:\s+\S/i.test(value));
    if (!quoted(line) && !wrote && !outlook && !/^-+\s*Original Message\s*-+$/i.test(line)) continue;

    const reply = lines.slice(0, i).join("\n").trim();
    if (!reply) break;
    const history = lines.slice(i);
    const firstQuote = history.findIndex(quoted);
    if (firstQuote >= 0 && history.slice(firstQuote).some(value => value.trim() && !quoted(value))) break;
    return { reply, history: history.join("\n").trim() };
  }
  return { reply: text, history: "" };
}

export function hasDifferentSender(item) {
  const sender = item.senderEmail?.trim().toLowerCase();
  return Boolean(item.kind === "parent" && item.scheduleId && item.familyId && sender &&
    sender !== item.savedEmail?.trim().toLowerCase());
}
