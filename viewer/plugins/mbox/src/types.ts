/** Byte-range reader that both the Web `File` and the Agent host can satisfy. */
export interface MessageSource {
  readonly size: number;
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
}

/** Offsets of one raw message inside the archive, in bytes. */
export interface MessageRange {
  /** Offset of the `From ` separator line (inclusive). */
  readonly start: number;
  /** Offset just past this message (the next separator line, or EOF). */
  readonly end: number;
  /** Line number of the separator line (1-based, for display). */
  readonly line: number;
  /** The `From ` separator line without its trailing newline, when present. */
  readonly separator?: string;
}

export interface MailAddress {
  readonly name?: string;
  readonly address: string;
}

export interface MailAttachment {
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly bytes: number;
}

export interface MailMessageHeaders {
  readonly date?: string;
  readonly from?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly subject?: string;
  readonly messageId?: string;
  readonly contentType?: string;
  readonly inReplyTo?: string;
  readonly replyTo?: string;
  readonly listId?: string;
}

export interface MailMessage {
  /** Raw header lines in source order (unfolded `Name: value`). */
  readonly headers: readonly [string, string][];
  readonly summary: MailMessageHeaders;
  /** Decoded plain text body (HTML-only messages fall back to a stripped text form). */
  readonly body: string;
  readonly attachments: readonly MailAttachment[];
  readonly truncated: boolean;
}

export interface MboxStats {
  readonly messageCount: number;
  readonly firstDate?: string;
  readonly lastDate?: string;
  readonly fromAddresses: readonly { readonly address: string; readonly count: number }[];
  readonly subjectCount: number;
  readonly withAttachments: number;
}
