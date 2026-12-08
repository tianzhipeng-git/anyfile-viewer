import { describe, expect, it } from "vitest";
import { parseAddressList, parseDate, readMessage } from "./parse";
import type { MessageRange } from "./types";

function messageSource(text: string) {
  const bytes = new TextEncoder().encode(text);
  return {
    size: bytes.byteLength,
    async read(offset: number, length: number) {
      return bytes.slice(offset, offset + length);
    },
  };
}

const range: MessageRange = { start: 0, end: Number.MAX_SAFE_INTEGER, line: 1 };

describe("readMessage", () => {
  it("decodes an 8bit UTF-8 multipart alternative without corrupting non-ASCII", async () => {
    const raw = [
      "From sender@example.com Mon Dec 09 08:00:00 2024",
      "From: Sender <sender@example.com>",
      "To: Récipient <recipient@example.com>",
      "Subject: Café meeting",
      "Content-Type: multipart/alternative; boundary=\"b1\"",
      "",
      "--b1",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      "Bonjour à tous — café à 10h",
      "--b1--",
      "",
    ].join("\r\n");
    const message = await readMessage(messageSource(raw), range, new AbortController().signal);
    expect(message.summary.subject).toBe("Café meeting");
    expect(message.body).toContain("Bonjour à tous — café à 10h");
  });

  it("parses RFC 2047 encoded subject and address lists", async () => {
    const raw = [
      "From sender@example.com Mon Dec 09 08:00:00 2024",
      "From: =?utf-8?B?Q2Fmw6k=?= <sender@example.com>",
      "Subject: =?utf-8?Q?R=C3=A9union?=",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "body",
    ].join("\r\n");
    const message = await readMessage(messageSource(raw), range, new AbortController().signal);
    expect(message.summary.subject).toBe("Réunion");
    expect(parseAddressList(message.summary.from)[0]).toEqual({ name: "Café", address: "sender@example.com" });
  });

  it("parses common mail date formats", () => {
    expect(parseDate("Mon, 09 Dec 2024 08:15:00 +0000")?.toISOString()).toBe("2024-12-09T08:15:00.000Z");
    expect(parseDate("not a date")).toBeUndefined();
  });
});
