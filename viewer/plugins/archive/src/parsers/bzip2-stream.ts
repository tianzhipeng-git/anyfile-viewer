import { ViewerError, abortError } from "@anyfile/viewer-protocol";

const MAX_GROUPS = 6;
const MAX_ALPHA_SIZE = 258;
const MAX_CODE_LEN = 20;
const MAX_SELECTORS = 32_767;
const GROUP_SIZE = 50;
const OUTPUT_CHUNK_BYTES = 64 * 1024;

// Standard bzip2 MSB-first CRC-32 table (polynomial 0x04C11DB7).
const BZ2_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = (i << 24) >>> 0;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x80000000) !== 0 ? (((crc << 1) ^ 0x04c11db7) >>> 0) : ((crc << 1) >>> 0);
    }
    table[i] = crc;
  }
  return table;
})();

class AsyncBitReader {
  private chunk: Uint8Array = new Uint8Array(0);
  private offset = 0;
  private bitBuffer = 0;
  private bitCount = 0;
  private eof = false;

  constructor(
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>,
    private readonly signal: AbortSignal,
  ) {}

  private async nextByte(): Promise<number> {
    while (this.offset >= this.chunk.length) {
      if (this.eof) return -1;
      if (this.signal.aborted) throw abortError();
      const { done, value } = await this.reader.read();
      if (this.signal.aborted) throw abortError();
      if (done) {
        this.eof = true;
        return -1;
      }
      if (value.byteLength > 0) {
        this.chunk = value;
        this.offset = 0;
      }
    }
    return this.chunk[this.offset++];
  }

  async readBits(count: number): Promise<number> {
    let result = 0;
    let remaining = count;
    while (remaining > 0) {
      if (this.bitCount === 0) {
        const byte = await this.nextByte();
        if (byte === -1) throw new ViewerError("invalid-file", "bzip2 数据流已截断。");
        this.bitBuffer = byte;
        this.bitCount = 8;
      }
      const take = Math.min(remaining, this.bitCount);
      this.bitCount -= take;
      const bits = (this.bitBuffer >>> this.bitCount) & ((1 << take) - 1);
      result = (result * (1 << take)) + bits;
      remaining -= take;
    }
    return result;
  }

  async readBit(): Promise<number> {
    if (this.bitCount === 0) {
      const byte = await this.nextByte();
      if (byte === -1) throw new ViewerError("invalid-file", "bzip2 数据流已截断。");
      this.bitBuffer = byte;
      this.bitCount = 8;
    }
    this.bitCount -= 1;
    return (this.bitBuffer >>> this.bitCount) & 1;
  }

  alignToByte(): void {
    this.bitCount = 0;
    this.bitBuffer = 0;
  }

  async peekHasMore(): Promise<boolean> {
    if (this.bitCount > 0 || this.offset < this.chunk.length) return true;
    if (this.eof) return false;
    const byte = await this.nextByte();
    if (byte === -1) return false;
    this.offset -= 1;
    return true;
  }

  async close(): Promise<void> {
    await this.reader.cancel().catch(() => undefined);
  }
}

interface HuffmanTable {
  readonly minLen: number;
  readonly maxLen: number;
  readonly limit: Int32Array;
  readonly base: Int32Array;
  readonly perm: Uint16Array;
}

function buildHuffmanTable(lengths: Uint8Array, alphaSize: number): HuffmanTable {
  let minLen = MAX_CODE_LEN;
  let maxLen = 0;
  for (let i = 0; i < alphaSize; i += 1) {
    const len = lengths[i];
    if (len < minLen) minLen = len;
    if (len > maxLen) maxLen = len;
  }
  const perm = new Uint16Array(alphaSize);
  let pp = 0;
  for (let len = minLen; len <= maxLen; len += 1) {
    for (let sym = 0; sym < alphaSize; sym += 1) {
      if (lengths[sym] === len) perm[pp++] = sym;
    }
  }
  const base = new Int32Array(MAX_CODE_LEN + 2);
  const limit = new Int32Array(MAX_CODE_LEN + 2);
  for (let i = 0; i < alphaSize; i += 1) base[lengths[i] + 1] += 1;
  for (let i = 1; i <= MAX_CODE_LEN + 1; i += 1) base[i] += base[i - 1];

  let vec = 0;
  for (let len = minLen; len <= maxLen; len += 1) {
    vec += base[len + 1] - base[len];
    limit[len] = vec - 1;
    vec <<= 1;
  }
  for (let len = minLen + 1; len <= maxLen; len += 1) {
    base[len] = ((limit[len - 1] + 1) << 1) - base[len];
  }
  return { minLen, maxLen, limit, base, perm };
}

async function decodeHuffmanSymbol(bits: AsyncBitReader, table: HuffmanTable): Promise<number> {
  let zn = table.minLen;
  let zvec = await bits.readBits(zn);
  while (zvec > table.limit[zn]) {
    zn += 1;
    if (zn > table.maxLen) throw new ViewerError("invalid-file", "bzip2 Huffman 编码无效。");
    zvec = (zvec << 1) | (await bits.readBit());
  }
  const index = zvec - table.base[zn];
  if (index < 0 || index >= table.perm.length) {
    throw new ViewerError("invalid-file", "bzip2 Huffman 符号越界。");
  }
  return table.perm[index];
}

async function* decodeBzip2Chunks(
  bits: AsyncBitReader,
  maximumBytes: number,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  let totalProduced = 0;
  let streamsDecoded = 0;

  while (streamsDecoded === 0 || await bits.peekHasMore()) {
    if (signal.aborted) throw abortError();
    const b0 = await bits.readBits(8);
    const b1 = await bits.readBits(8);
    const b2 = await bits.readBits(8);
    const levelByte = await bits.readBits(8);
    if (b0 !== 0x42 || b1 !== 0x5a || b2 !== 0x68 || levelByte < 0x31 || levelByte > 0x39) {
      if (streamsDecoded > 0) break;
      throw new ViewerError("invalid-file", "文件不是有效的 bzip2 数据流。");
    }
    streamsDecoded += 1;
    const blockSize = (levelByte - 0x30) * 100_000;
    let combinedCrc = 0;

    while (true) {
      if (signal.aborted) throw abortError();
      const magicHi = await bits.readBits(24);
      const magicLo = await bits.readBits(24);

      if (magicHi === 0x177245 && magicLo === 0x385090) {
        const expectedStreamCrc = (await bits.readBits(32)) >>> 0;
        if (expectedStreamCrc !== (combinedCrc >>> 0)) {
          throw new ViewerError("invalid-file", "bzip2 流 CRC 校验失败。");
        }
        bits.alignToByte();
        break;
      }
      if (magicHi !== 0x314159 || magicLo !== 0x265359) {
        throw new ViewerError("invalid-file", "bzip2 块标识无效。");
      }

      const expectedBlockCrc = (await bits.readBits(32)) >>> 0;
      const randomized = await bits.readBit();
      if (randomized !== 0) {
        throw new ViewerError("invalid-file", "不支持已废弃的随机化 bzip2 块。");
      }
      const origPtr = await bits.readBits(24);

      const inUse16 = await bits.readBits(16);
      const seqToUnseq = new Uint8Array(256);
      let nInUse = 0;
      for (let i = 0; i < 16; i += 1) {
        if ((inUse16 & (1 << (15 - i))) === 0) continue;
        const groupBits = await bits.readBits(16);
        for (let j = 0; j < 16; j += 1) {
          if ((groupBits & (1 << (15 - j))) !== 0) {
            seqToUnseq[nInUse++] = i * 16 + j;
          }
        }
      }
      if (nInUse === 0) throw new ViewerError("invalid-file", "bzip2 符号表为空。");
      const alphaSize = nInUse + 2;
      const eob = nInUse + 1;

      const nGroups = await bits.readBits(3);
      const nSelectors = await bits.readBits(15);
      if (nGroups < 2 || nGroups > MAX_GROUPS || nSelectors < 1 || nSelectors > MAX_SELECTORS) {
        throw new ViewerError("invalid-file", "bzip2 Huffman 分组或选择器数量无效。");
      }

      const selectorMtf = new Uint8Array(nSelectors);
      for (let i = 0; i < nSelectors; i += 1) {
        let count = 0;
        while (await bits.readBit() === 1) {
          count += 1;
          if (count >= nGroups) throw new ViewerError("invalid-file", "bzip2 选择器编码无效。");
        }
        selectorMtf[i] = count;
      }
      const pos = new Uint8Array(nGroups);
      for (let i = 0; i < nGroups; i += 1) pos[i] = i;
      const selectors = new Uint8Array(nSelectors);
      for (let i = 0; i < nSelectors; i += 1) {
        let v = selectorMtf[i];
        const tmp = pos[v];
        while (v > 0) {
          pos[v] = pos[v - 1];
          v -= 1;
        }
        pos[0] = tmp;
        selectors[i] = tmp;
      }

      const tables: HuffmanTable[] = [];
      const lengths = new Uint8Array(MAX_ALPHA_SIZE);
      for (let t = 0; t < nGroups; t += 1) {
        let curr = await bits.readBits(5);
        for (let i = 0; i < alphaSize; i += 1) {
          while (await bits.readBit() === 1) {
            curr += (await bits.readBit()) === 0 ? 1 : -1;
            if (curr < 1 || curr > MAX_CODE_LEN) {
              throw new ViewerError("invalid-file", "bzip2 Huffman 码长超出范围。");
            }
          }
          lengths[i] = curr;
        }
        tables.push(buildHuffmanTable(lengths, alphaSize));
      }

      const mtf = new Uint8Array(256);
      for (let i = 0; i < 256; i += 1) mtf[i] = i;
      const unzftab = new Int32Array(256);
      const tt = new Uint32Array(blockSize);
      let nblock = 0;
      let groupNo = -1;
      let groupPos = 0;
      let currentTable = tables[0];

      const nextSym = async (): Promise<number> => {
        if (groupPos === 0) {
          groupNo += 1;
          if (groupNo >= nSelectors) throw new ViewerError("invalid-file", "bzip2 选择器耗尽。");
          currentTable = tables[selectors[groupNo]];
          groupPos = GROUP_SIZE;
        }
        groupPos -= 1;
        return decodeHuffmanSymbol(bits, currentTable);
      };

      let sym = await nextSym();
      while (sym !== eob) {
        if (sym === 0 || sym === 1) {
          let run = 0;
          let shift = 0;
          while (sym === 0 || sym === 1) {
            if (shift > 24) throw new ViewerError("invalid-file", "bzip2 RLE2 游程长度溢出。");
            run += (sym + 1) << shift;
            shift += 1;
            sym = await nextSym();
          }
          if (nblock + run > blockSize) {
            throw new ViewerError("invalid-file", "bzip2 块解压数据超过块大小上限。");
          }
          const ch = seqToUnseq[mtf[0]];
          unzftab[ch] += run;
          for (let i = 0; i < run; i += 1) tt[nblock++] = ch;
        } else {
          if (nblock >= blockSize) {
            throw new ViewerError("invalid-file", "bzip2 块解压数据超过块大小上限。");
          }
          const mtfIndex = sym - 1;
          const uc = mtf[mtfIndex];
          mtf.copyWithin(1, 0, mtfIndex);
          mtf[0] = uc;
          const ch = seqToUnseq[uc];
          unzftab[ch] += 1;
          tt[nblock++] = ch;
          sym = await nextSym();
        }
      }

      if (origPtr >= nblock) throw new ViewerError("invalid-file", "bzip2 BWT 起始指针越界。");

      const cftab = new Int32Array(256);
      let sum = 0;
      for (let i = 0; i < 256; i += 1) {
        cftab[i] = sum;
        sum += unzftab[i];
      }
      for (let i = 0; i < nblock; i += 1) {
        const ch = tt[i] & 0xff;
        tt[cftab[ch]++] |= (i << 8);
      }

      // Inverse BWT + RLE1 + block CRC32, streaming output in bounded chunks.
      let tPos = tt[origPtr];
      let outBuf = new Uint8Array(OUTPUT_CHUNK_BYTES);
      let outLen = 0;
      let blockCrc = 0xffffffff;
      let prevByte = -1;
      let runCount = 0;

      for (let i = 0; i < nblock; i += 1) {
        tPos = tt[tPos >>> 8];
        const byte = tPos & 0xff;

        if (runCount === 4) {
          runCount = 0;
          for (let r = 0; r < byte; r += 1) {
            blockCrc = ((blockCrc << 8) ^ BZ2_CRC_TABLE[((blockCrc >>> 24) ^ prevByte) & 0xff]) >>> 0;
            outBuf[outLen++] = prevByte;
            totalProduced += 1;
            if (totalProduced > maximumBytes) {
              throw new ViewerError("resource-limit", "压缩 TAR 的实际解压输出超过安全上限。");
            }
            if (outLen === OUTPUT_CHUNK_BYTES) {
              yield outBuf;
              outBuf = new Uint8Array(OUTPUT_CHUNK_BYTES);
              outLen = 0;
            }
          }
          prevByte = -1;
          continue;
        }

        if (byte === prevByte) {
          runCount += 1;
        } else {
          prevByte = byte;
          runCount = 1;
        }
        blockCrc = ((blockCrc << 8) ^ BZ2_CRC_TABLE[((blockCrc >>> 24) ^ byte) & 0xff]) >>> 0;
        outBuf[outLen++] = byte;
        totalProduced += 1;
        if (totalProduced > maximumBytes) {
          throw new ViewerError("resource-limit", "压缩 TAR 的实际解压输出超过安全上限。");
        }
        if (outLen === OUTPUT_CHUNK_BYTES) {
          yield outBuf;
          outBuf = new Uint8Array(OUTPUT_CHUNK_BYTES);
          outLen = 0;
        }
      }

      if (outLen > 0) yield outBuf.subarray(0, outLen);

      const finalBlockCrc = (~blockCrc) >>> 0;
      if (finalBlockCrc !== expectedBlockCrc) {
        throw new ViewerError("invalid-file", "bzip2 块 CRC 校验失败。");
      }
      combinedCrc = ((((combinedCrc << 1) | (combinedCrc >>> 31)) ^ finalBlockCrc) >>> 0);
    }
  }
}

export function createBzip2Stream(
  file: File,
  maximumBytes: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  let bits: AsyncBitReader | undefined;
  let generator: AsyncGenerator<Uint8Array> | undefined;

  return new ReadableStream<Uint8Array>({
    start() {
      bits = new AsyncBitReader(file.stream().getReader(), signal);
      generator = decodeBzip2Chunks(bits, maximumBytes, signal);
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
        await bits?.close();
        controller.error(error);
      }
    },
    async cancel() {
      await generator?.return(undefined).catch(() => undefined);
      await bits?.close();
    },
  });
}
