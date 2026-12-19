jest.mock("googleapis", () => ({ google: { gmail: jest.fn() } }));
jest.mock("../api/utils/emailUtil", () => ({ getLabOAuth2Client: jest.fn() }));
const { google } = require("googleapis");
const { replySenders } = require("../api/services/familyReplyPreview");

test("uses the incoming From header, skips other accounts and keeps missing messages out of the result", async () => {
  const row = { id: 1, messageId: "m1", account: "lab@example.org", threadId: "t1" };
  const get = jest.fn().mockResolvedValueOnce({ data: {
    id: "m1", threadId: "t1", payload: { headers: [
      { name: "Reply-To", value: "other@example.org" },
      { name: "From", value: '"Parent, Two" <parent2@example.org>' },
    ] },
  } }).mockRejectedValueOnce({ code: 404 });
  google.gmail.mockReturnValue({ users: {
    getProfile: async () => ({ data: { emailAddress: "Lab@example.org" } }), messages: { get },
  } });
  const result = await replySenders(2, [row, { ...row, id: 2, account: "other@example.org" }, { ...row, id: 3, messageId: "gone" }]);
  expect([...result]).toEqual([[1, "parent2@example.org"]]);
  expect(get).toHaveBeenCalledWith(expect.objectContaining({ format: "metadata", metadataHeaders: ["From"] }), expect.anything());
  expect((await replySenders(2, [row])).get(1)).toBe("parent2@example.org");
  expect(get).toHaveBeenCalledTimes(2);
});
