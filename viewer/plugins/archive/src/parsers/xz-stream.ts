import { ViewerError, abortError } from "@anyfile/viewer-protocol";

import { crc32 } from "../binary";
import { Lzma2Decoder, createBcjX86Filter, createDeltaFilter, type XzPostFilter } from "./lzma2";

const MAX_XZ_DICT_SIZE = 64 * 1024 * 1024;
const XZ_HEADER_MAGIC = Uint8Array.of(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00);

// Standard ECMA-182 / XZ reflected CRC-64 table.
const CRC64_TABLE = (() => {
  const poly = 0xc96c5795d7870f42n;
  const table = new BigUint64Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = BigInt(i);
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1n) !== 0n ? (crc >> 1n) ^ poly : crc >> 1n;
    }
    table[i] = crc;
  }
  return table;
})();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function updateCrc32(crc: number, bytes: Uint8Array): number {
  let c = crc >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  }
  return c;
}

function updateCrc64(crc: bigint, bytes: Uint8Array): bigint {
  let c = crc;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC64_TABLE[Number((c ^ BigInt(bytes[i])) & 0xffn)] ^ (c >> 8n);
  }
  return c;
}

class AsyncByteReader {
  private chunk: Uint8Array = new Uint8Array(0);
  private offset = 0;
  private eof = false;
  bytesRead = 0;

  constructor(
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>,
    private readonly signal: AbortSignal,
  ) {}

  private async ensureChunk(): Promise<boolean> {
    while (this.offset >= this.chunk.length) {
      if (this.eof) return false;
      if (this.signal.aborted) throw abortError();
      const { done, value } = await this.reader.read();
      if (this.signal.aborted) throw abortError();
      if (done) {
        this.eof = true;
        return false;
      }
      if (value.byteLength > 0) {
        this.chunk = value;
        this.offset = 0;
      }
    }
    return true;
  }

  async readByte(): Promise<number> {
    if (!(await this.ensureChunk())) throw new ViewerError("invalid-file", "XZ 数据流已截断。");
    this.bytesRead += 1;
    return this.chunk[this.offset++];
  }

  async peekByte(): Promise<number> {
    if (!(await this.ensureChunk())) return -1;
    return this.chunk[this.offset];
  }

  async readExact(length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    let written = 0;
    while (written < length) {
      if (!(await this.ensureChunk())) throw new ViewerError("invalid-file", "XZ 数据流已截断。");
      const count = Math.min(length - written, this.chunk.length - this.offset);
      out.set(this.chunk.subarray(this.offset, this.offset + count), written);
      this.offset += count;
      written += count;
      this.bytesRead += count;
    }
    return out;
  }

  async close(): Promise<void> {
    await this.reader.cancel().catch(() => undefined);
  }
}

function readVarintFromBuffer(buf: Uint8Array, state: { offset: number }): number {
  let result = 0;
  let shift = 0;
  while (true) {
    if (state.offset >= buf.length) throw new ViewerError("invalid-file", "XZ 变长整数已截断。");
    const byte = buf[state.offset++];
    result += (byte & 0x7f) * (2 ** shift);
    if (!Number.isSafeInteger(result)) throw new ViewerError("resource-limit", "XZ 变长整数超出安全范围。");
    if ((byte & 0x80) === 0) return result;
    shift += 7;
    if (shift > 56) throw new ViewerError("invalid-file", "XZ 变长整数超过 9 字节。");
  }
}

async function readStreamVarint(reader: AsyncByteReader): Promise<number> {
  let result = 0;
  let shift = 0;
  while (true) {
    const byte = await reader.readByte();
    result += (byte & 0x7f) * (2 ** shift);
    if (!Number.isSafeInteger(result)) throw new ViewerError("resource-limit", "XZ 变长整数超出安全范围。");
    if ((byte & 0x80) === 0) return result;
    shift += 7;
    if (shift > 56) throw new ViewerError("invalid-file", "XZ 变长整数超过 9 字节。");
  }
}

function decodeLzma2DictSize(prop: number): number {
  if (prop > 40) throw new ViewerError("invalid-file", "XZ LZMA2 字典属性无效。");
  if (prop === 40) return 0xffffffff;
  return (2 | (prop & 1)) * (2 ** (Math.floor(prop / 2) + 11));
}

function checkSizeFor(checkType: number): number {
  if (checkType === 0) return 0;
  if (checkType === 1) return 4;
  if (checkType === 4) return 8;
  if (checkType === 10) return 32;
  throw new ViewerError("invalid-file", `不支持的 XZ 校验类型 (${checkType})。`);
}

async function* decodeXzChunks(
  reader: AsyncByteReader,
  maximumBytes: number,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  let totalProduced = 0;
  let streamsDecoded = 0;

  while (streamsDecoded === 0 || (await reader.peekByte()) !== -1) {
    if (signal.aborted) throw abortError();
    if (streamsDecoded > 0) {
      // Skip 4-byte stream padding (zero bytes) between concatenated XZ streams.
      let padCount = 0;
      while ((await reader.peekByte()) === 0) {
        await reader.readByte();
        padCount += 1;
      }
      if (padCount % 4 !== 0) throw new ViewerError("invalid-file", "XZ 流填充不是 4 字节对齐。");
      if ((await reader.peekByte()) === -1) break;
    }

    const header = await reader.readExact(12);
    for (let i = 0; i < 6; i += 1) {
      if (header[i] !== XZ_HEADER_MAGIC[i]) throw new ViewerError("invalid-file", "文件不是有效的 XZ stream。");
    }
    const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (crc32(header.subarray(6, 8)) !== headerView.getUint32(8, true) || header[6] !== 0 || (header[7] & 0xf0) !== 0) {
      throw new ViewerError("invalid-file", "XZ stream header 校验失败。");
    }
    const checkType = header[7] & 0x0f;
    const checkLen = checkSizeFor(checkType);
    streamsDecoded += 1;

    while (true) {
      if (signal.aborted) throw abortError();
      const firstByte = await reader.readByte();
      if (firstByte === 0) {
        // Index starts here; consume index + 12-byte stream footer.
        const indexStart = reader.bytesRead - 1;
        const recordCount = await readStreamVarint(reader);
        if (recordCount > 100_000) throw new ViewerError("resource-limit", "XZ block 数量超过 10 万条上限。");
        for (let i = 0; i < recordCount; i += 1) {
          await readStreamVarint(reader);
          await readStreamVarint(reader);
        }
        const indexBodyLen = reader.bytesRead - indexStart;
        const pad = (4 - (indexBodyLen % 4)) % 4;
        if (pad > 0) {
          const padding = await reader.readExact(pad);
          if (padding.some((byte) => byte !== 0)) throw new ViewerError("invalid-file", "XZ index padding 无效。");
        }
        await reader.readExact(4); // Index CRC32
        const footer = await reader.readExact(12);
        const footerView = new DataView(footer.buffer, footer.byteOffset, footer.byteLength);
        if (
          footer[10] !== 0x59 || footer[11] !== 0x5a ||
          footer[8] !== header[6] || footer[9] !== header[7] ||
          crc32(footer.subarray(4, 10)) !== footerView.getUint32(0, true)
        ) {
          throw new ViewerError("invalid-file", "XZ stream footer 校验失败。");
        }
        break;
      }

      const blockHeaderSize = (firstByte + 1) * 4;
      const blockHeader = new Uint8Array(blockHeaderSize);
      blockHeader[0] = firstByte;
      blockHeader.set(await reader.readExact(blockHeaderSize - 1), 1);
      const bhView = new DataView(blockHeader.buffer, blockHeader.byteOffset, blockHeader.byteLength);
      if (crc32(blockHeader.subarray(0, blockHeaderSize - 4)) !== bhView.getUint32(blockHeaderSize - 4, true)) {
        throw new ViewerError("invalid-file", "XZ block header CRC 校验失败。");
      }

      const blockFlags = blockHeader[1];
      if ((blockFlags & 0x3c) !== 0) throw new ViewerError("invalid-file", "XZ block header 包含保留标志位。");
      const filterCount = (blockFlags & 0x03) + 1;
      const state = { offset: 2 };
      const expectedCompressed = (blockFlags & 0x40) !== 0 ? readVarintFromBuffer(blockHeader, state) : undefined;
      const expectedUncompressed = (blockFlags & 0x80) !== 0 ? readVarintFromBuffer(blockHeader, state) : undefined;
      if (expectedUncompressed !== undefined && totalProduced + expectedUncompressed > maximumBytes) {
        throw new ViewerError("resource-limit", "压缩 TAR 的解压输出超过安全上限。");
      }

      const filters: Array<{ id: number; props: Uint8Array }> = [];
      for (let i = 0; i < filterCount; i += 1) {
        const id = readVarintFromBuffer(blockHeader, state);
        const propsSize = readVarintFromBuffer(blockHeader, state);
        if (state.offset + propsSize > blockHeaderSize - 4) {
          throw new ViewerError("invalid-file", "XZ filter 属性越界。");
        }
        filters.push({ id, props: blockHeader.subarray(state.offset, state.offset + propsSize) });
        state.offset += propsSize;
      }
      for (let i = state.offset; i < blockHeaderSize - 4; i += 1) {
        if (blockHeader[i] !== 0) throw new ViewerError("invalid-file", "XZ block header 填充无效。");
      }

      const lastFilter = filters[filters.length - 1];
      if (lastFilter.id !== 0x21 || lastFilter.props.length !== 1) {
        throw new ViewerError("invalid-file", "XZ 块末端过滤器不是有效的 LZMA2。");
      }
      const dictSize = decodeLzma2DictSize(lastFilter.props[0]);
      if (dictSize > MAX_XZ_DICT_SIZE) {
        throw new ViewerError("resource-limit", "XZ LZMA2 字典大小超过 64 MiB 安全上限。");
      }

      const postFilters: XzPostFilter[] = [];
      for (let i = filters.length - 2; i >= 0; i -= 1) {
        const filter = filters[i];
        if (filter.id === 0x03 && filter.props.length === 1) {
          postFilters.push(createDeltaFilter(filter.props[0] + 1));
        } else if (filter.id === 0x04 && (filter.props.length === 0 || filter.props.length === 4)) {
          const startOffset = filter.props.length === 4
            ? new DataView(filter.props.buffer, filter.props.byteOffset, 4).getUint32(0, true)
            : 0;
          postFilters.push(createBcjX86Filter(startOffset));
        } else {
          throw new ViewerError("invalid-file", `不支持的 XZ 过滤器 (0x${filter.id.toString(16)})。`);
        }
      }

      const lzma2 = new Lzma2Decoder(dictSize);
      const dataStart = reader.bytesRead;
      let blockUncompressed = 0;
      let blockCrc32 = 0xffffffff;
      let blockCrc64 = 0xffffffffffffffffn;

      const emitChunk = (raw: Uint8Array, isFinal: boolean): Uint8Array => {
        let processed = raw;
        for (const filter of postFilters) {
          processed = filter.apply(processed, isFinal);
        }
        if (processed.byteLength > 0) {
          blockUncompressed += processed.byteLength;
          totalProduced += processed.byteLength;
          if (totalProduced > maximumBytes) {
            throw new ViewerError("resource-limit", "压缩 TAR 的实际解压输出超过安全上限。");
          }
          if (checkType === 1) blockCrc32 = updateCrc32(blockCrc32, processed);
          else if (checkType === 4) blockCrc64 = updateCrc64(blockCrc64, processed);
        }
        return processed;
      };

      while (true) {
        if (signal.aborted) throw abortError();
        const ctrl = await reader.readByte();
        if (ctrl === 0x00) {
          if (postFilters.length > 0) {
            const flushed = emitChunk(new Uint8Array(0), true);
            if (flushed.byteLength > 0) yield flushed;
          }
          break;
        }
        let rawChunk: Uint8Array;
        if (ctrl === 0x01 || ctrl === 0x02) {
          const sizeBytes = await reader.readExact(2);
          const size = ((sizeBytes[0] << 8) | sizeBytes[1]) + 1;
          const payload = await reader.readExact(size);
          rawChunk = lzma2.decodeUncompressed(payload, ctrl === 0x01);
        } else if (ctrl >= 0x80) {
          const resetMode = (ctrl >>> 5) & 3;
          const h = await reader.readExact(4);
          const uncompressedSize = (((ctrl & 0x1f) << 16) | (h[0] << 8) | h[1]) + 1;
          const compressedSize = ((h[2] << 8) | h[3]) + 1;
          const propsByte = resetMode >= 2 ? await reader.readByte() : undefined;
          const payload = await reader.readExact(compressedSize);
          rawChunk = lzma2.decodeLzmaChunk(payload, uncompressedSize, resetMode, propsByte);
        } else {
          throw new ViewerError("invalid-file", `LZMA2 控制字节无效 (0x${ctrl.toString(16)})。`);
        }
        const out = emitChunk(rawChunk, false);
        if (out.byteLength > 0) yield out;
      }

      const blockCompressed = reader.bytesRead - dataStart;
      if (expectedCompressed !== undefined && blockCompressed !== expectedCompressed) {
        throw new ViewerError("invalid-file", "XZ 块压缩大小与头部声明不一致。");
      }
      if (expectedUncompressed !== undefined && blockUncompressed !== expectedUncompressed) {
        throw new ViewerError("invalid-file", "XZ 块未压缩大小与头部声明不一致。");
      }

      const blockPad = (4 - (blockCompressed % 4)) % 4;
      if (blockPad > 0) {
        const padding = await reader.readExact(blockPad);
        if (padding.some((byte) => byte !== 0)) throw new ViewerError("invalid-file", "XZ 块填充字节非零。");
      }

      if (checkLen > 0) {
        const checkBytes = await reader.readExact(checkLen);
        const checkView = new DataView(checkBytes.buffer, checkBytes.byteOffset, checkBytes.byteLength);
        if (checkType === 1) {
          const expected = checkView.getUint32(0, true);
          if (((~blockCrc32) >>> 0) !== expected) {
            throw new ViewerError("invalid-file", "XZ 块 CRC32 校验失败。");
          }
        } else if (checkType === 4) {
          const expected = checkView.getBigUint64(0, true);
          if ((blockCrc64 ^ 0xffffffffffffffffn) !== expected) {
            throw new ViewerError("invalid-file", "XZ 块 CRC64 校验失败。");
          }
        }
      }
    }
  }
}

export function createXzStream(
  file: File,
  maximumBytes: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  let byteReader: AsyncByteReader | undefined;
  let generator: AsyncGenerator<Uint8Array> | undefined;

  return new ReadableStream<Uint8Array>({
    start() {
      byteReader = new AsyncByteReader(file.stream().getReader(), signal);
      generator = decodeXzChunks(byteReader, maximumBytes, signal);
    },
    async pull(controller) {
      try {
        const result = await generator!.next();
        if (result.done) {
          controller.close();
          return;
        }
        controller.enqueue(result.value);
      } catch (error) {
        await byteReader?.close();
        controller.error(error);
      }
    },
    async cancel() {
      await generator?.return(undefined).catch(() => undefined);
      await byteReader?.close();
    },
  });
}
