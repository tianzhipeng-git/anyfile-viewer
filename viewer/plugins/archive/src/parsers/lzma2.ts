import { ViewerError } from "@anyfile/viewer-protocol";

const PROB_INIT = 1024;
const NUM_STATES = 12;
const NUM_POS_STATES_MAX = 16;
const NUM_LEN_TO_POS_STATES = 4;
const ALIGN_BITS = 4;
const START_POS_MODEL_INDEX = 4;
const END_POS_MODEL_INDEX = 14;
const MATCH_MIN_LEN = 2;

class RangeDecoder {
  private buf: Uint8Array = new Uint8Array(0);
  private pos = 0;
  private end = 0;
  range = 0xffffffff;
  code = 0;

  init(buf: Uint8Array, offset: number, end: number): void {
    if (end - offset < 5 || buf[offset] !== 0) {
      throw new ViewerError("invalid-file", "LZMA 区间编码器头无效。");
    }
    this.buf = buf;
    this.pos = offset + 5;
    this.end = end;
    this.range = 0xffffffff;
    this.code = ((buf[offset + 1] << 24) | (buf[offset + 2] << 16) | (buf[offset + 3] << 8) | buf[offset + 4]) >>> 0;
  }

  private normalize(): void {
    if (this.pos >= this.end) throw new ViewerError("invalid-file", "LZMA 压缩块已截断。");
    this.code = ((this.code << 8) | this.buf[this.pos++]) >>> 0;
    this.range = (this.range << 8) >>> 0;
  }

  decodeBit(probs: Uint16Array, index: number): number {
    const prob = probs[index];
    const bound = ((this.range >>> 11) * prob) >>> 0;
    if (this.code < bound) {
      this.range = bound;
      probs[index] = prob + ((2048 - prob) >>> 5);
      if (this.range < 0x01000000) this.normalize();
      return 0;
    }
    this.range = (this.range - bound) >>> 0;
    this.code = (this.code - bound) >>> 0;
    probs[index] = prob - (prob >>> 5);
    if (this.range < 0x01000000) this.normalize();
    return 1;
  }

  decodeDirectBits(numBits: number): number {
    let result = 0;
    for (let i = 0; i < numBits; i += 1) {
      this.range >>>= 1;
      if (this.code >= this.range) {
        this.code = (this.code - this.range) >>> 0;
        result = (result << 1) | 1;
      } else {
        result <<= 1;
      }
      if (this.range < 0x01000000) this.normalize();
    }
    return result;
  }

  decodeBitTree(probs: Uint16Array, offset: number, numBits: number): number {
    let m = 1;
    for (let i = 0; i < numBits; i += 1) {
      m = (m << 1) | this.decodeBit(probs, offset + m);
    }
    return m - (1 << numBits);
  }

  decodeReverseBitTree(probs: Uint16Array, offset: number, numBits: number): number {
    let m = 1;
    let symbol = 0;
    for (let i = 0; i < numBits; i += 1) {
      const bit = this.decodeBit(probs, offset + m);
      m = (m << 1) | bit;
      symbol |= bit << i;
    }
    return symbol;
  }

  verifyFinished(): void {
    if (this.code !== 0 || this.pos !== this.end) {
      throw new ViewerError("invalid-file", "LZMA 区间编码器未正常结束。");
    }
  }
}

class LenDecoder {
  private readonly choice = new Uint16Array(2);
  private readonly low = new Uint16Array(NUM_POS_STATES_MAX * 8);
  private readonly mid = new Uint16Array(NUM_POS_STATES_MAX * 8);
  private readonly high = new Uint16Array(256);

  reset(): void {
    this.choice.fill(PROB_INIT);
    this.low.fill(PROB_INIT);
    this.mid.fill(PROB_INIT);
    this.high.fill(PROB_INIT);
  }

  decode(rc: RangeDecoder, posState: number): number {
    if (rc.decodeBit(this.choice, 0) === 0) {
      return rc.decodeBitTree(this.low, posState << 3, 3);
    }
    if (rc.decodeBit(this.choice, 1) === 0) {
      return 8 + rc.decodeBitTree(this.mid, posState << 3, 3);
    }
    return 16 + rc.decodeBitTree(this.high, 0, 8);
  }
}

export class Lzma2Decoder {
  private readonly dict: Uint8Array;
  private readonly dictSize: number;
  private dictPos = 0;
  private totalOut = 0;
  private dictHasData = false;

  private lc = 0;
  private lpMask = 0;
  private pbMask = 0;
  private propsInitialized = false;
  private stateInitialized = false;

  private state = 0;
  private rep0 = 0;
  private rep1 = 0;
  private rep2 = 0;
  private rep3 = 0;

  private readonly rc = new RangeDecoder();
  private readonly isMatch = new Uint16Array(NUM_STATES * NUM_POS_STATES_MAX);
  private readonly isRep = new Uint16Array(NUM_STATES);
  private readonly isRepG0 = new Uint16Array(NUM_STATES);
  private readonly isRepG1 = new Uint16Array(NUM_STATES);
  private readonly isRepG2 = new Uint16Array(NUM_STATES);
  private readonly isRep0Long = new Uint16Array(NUM_STATES * NUM_POS_STATES_MAX);
  private readonly posSlot = new Uint16Array(NUM_LEN_TO_POS_STATES * 64);
  private readonly posDecoders = new Uint16Array(128);
  private readonly posAlign = new Uint16Array(1 << ALIGN_BITS);
  private readonly matchLen = new LenDecoder();
  private readonly repLen = new LenDecoder();
  private literalProbs = new Uint16Array(0);

  constructor(dictSize: number) {
    this.dictSize = Math.max(4096, dictSize);
    this.dict = new Uint8Array(this.dictSize);
  }

  resetDictionary(): void {
    this.dictPos = 0;
    this.totalOut = 0;
    this.dictHasData = false;
  }

  private resetState(): void {
    this.state = 0;
    this.rep0 = 0;
    this.rep1 = 0;
    this.rep2 = 0;
    this.rep3 = 0;
    this.isMatch.fill(PROB_INIT);
    this.isRep.fill(PROB_INIT);
    this.isRepG0.fill(PROB_INIT);
    this.isRepG1.fill(PROB_INIT);
    this.isRepG2.fill(PROB_INIT);
    this.isRep0Long.fill(PROB_INIT);
    this.posSlot.fill(PROB_INIT);
    this.posDecoders.fill(PROB_INIT);
    this.posAlign.fill(PROB_INIT);
    this.matchLen.reset();
    this.repLen.reset();
    this.literalProbs.fill(PROB_INIT);
    this.stateInitialized = true;
  }

  setProps(propsByte: number): void {
    if (propsByte >= 225) throw new ViewerError("invalid-file", "LZMA 属性字节无效。");
    const lc = propsByte % 9;
    const rem = Math.floor(propsByte / 9);
    const lp = rem % 5;
    const pb = Math.floor(rem / 5);
    if (lc + lp > 4 || pb > 4) throw new ViewerError("invalid-file", "LZMA lc/lp/pb 参数超出限制。");
    this.lc = lc;
    this.lpMask = (1 << lp) - 1;
    this.pbMask = (1 << pb) - 1;
    const litSize = 0x300 << (lc + lp);
    if (this.literalProbs.length !== litSize) {
      this.literalProbs = new Uint16Array(litSize);
    }
    this.propsInitialized = true;
  }

  decodeUncompressed(data: Uint8Array, resetDict: boolean): Uint8Array {
    if (resetDict) this.resetDictionary();
    for (let i = 0; i < data.length; i += 1) {
      this.dict[this.dictPos++] = data[i];
      if (this.dictPos === this.dictSize) this.dictPos = 0;
    }
    this.totalOut += data.length;
    if (data.length > 0) this.dictHasData = true;
    return data;
  }

  decodeLzmaChunk(
    compressed: Uint8Array,
    uncompressedSize: number,
    resetMode: number,
    propsByte?: number,
  ): Uint8Array {
    if (resetMode === 3) this.resetDictionary();
    if (resetMode >= 2) {
      if (propsByte === undefined) throw new ViewerError("invalid-file", "LZMA2 缺少属性字节。");
      this.setProps(propsByte);
    } else if (!this.propsInitialized) {
      throw new ViewerError("invalid-file", "LZMA2 未初始化属性字节。");
    }
    if (resetMode >= 1) {
      this.resetState();
    } else if (!this.stateInitialized) {
      throw new ViewerError("invalid-file", "LZMA2 未初始化解码状态。");
    }

    const rc = this.rc;
    rc.init(compressed, 0, compressed.length);
    const output = new Uint8Array(uncompressedSize);
    let outPos = 0;

    while (outPos < uncompressedSize) {
      const posState = this.totalOut & this.pbMask;
      if (rc.decodeBit(this.isMatch, (this.state << 4) + posState) === 0) {
        const prevByte = this.dictHasData
          ? this.dict[this.dictPos === 0 ? this.dictSize - 1 : this.dictPos - 1]
          : 0;
        const litOffset = (((this.totalOut & this.lpMask) << this.lc) + (prevByte >>> (8 - this.lc))) * 0x300;
        let symbol = 1;
        if (this.state < 7) {
          while (symbol < 0x100) {
            symbol = (symbol << 1) | rc.decodeBit(this.literalProbs, litOffset + symbol);
          }
        } else {
          let matchByte = this.getDictByte(this.rep0);
          while (symbol < 0x100) {
            const matchBit = (matchByte >>> 7) & 1;
            matchByte = (matchByte << 1) & 0xff;
            const bit = rc.decodeBit(this.literalProbs, litOffset + ((1 + matchBit) << 8) + symbol);
            symbol = (symbol << 1) | bit;
            if (matchBit !== bit) {
              while (symbol < 0x100) {
                symbol = (symbol << 1) | rc.decodeBit(this.literalProbs, litOffset + symbol);
              }
              break;
            }
          }
        }
        const byte = symbol & 0xff;
        output[outPos++] = byte;
        this.putDictByte(byte);
        this.state = this.state < 4 ? 0 : this.state < 10 ? this.state - 3 : this.state - 6;
      } else {
        let len: number;
        if (rc.decodeBit(this.isRep, this.state) === 0) {
          this.rep3 = this.rep2;
          this.rep2 = this.rep1;
          this.rep1 = this.rep0;
          len = MATCH_MIN_LEN + this.matchLen.decode(rc, posState);
          this.state = this.state < 7 ? 7 : 10;
          const lenState = len - MATCH_MIN_LEN < NUM_LEN_TO_POS_STATES
            ? len - MATCH_MIN_LEN
            : NUM_LEN_TO_POS_STATES - 1;
          const posSlot = rc.decodeBitTree(this.posSlot, lenState << 6, 6);
          if (posSlot < START_POS_MODEL_INDEX) {
            this.rep0 = posSlot;
          } else {
            const numDirectBits = (posSlot >>> 1) - 1;
            let dist = (2 | (posSlot & 1)) << numDirectBits;
            if (posSlot < END_POS_MODEL_INDEX) {
              dist += rc.decodeReverseBitTree(this.posDecoders, dist - posSlot, numDirectBits);
            } else {
              dist += rc.decodeDirectBits(numDirectBits - ALIGN_BITS) << ALIGN_BITS;
              dist += rc.decodeReverseBitTree(this.posAlign, 0, ALIGN_BITS);
            }
            this.rep0 = dist >>> 0;
          }
        } else {
          if (rc.decodeBit(this.isRepG0, this.state) === 0) {
            if (rc.decodeBit(this.isRep0Long, (this.state << 4) + posState) === 0) {
              this.state = this.state < 7 ? 9 : 11;
              const byte = this.getDictByte(this.rep0);
              output[outPos++] = byte;
              this.putDictByte(byte);
              continue;
            }
          } else {
            let dist: number;
            if (rc.decodeBit(this.isRepG1, this.state) === 0) {
              dist = this.rep1;
            } else {
              if (rc.decodeBit(this.isRepG2, this.state) === 0) {
                dist = this.rep2;
              } else {
                dist = this.rep3;
                this.rep3 = this.rep2;
              }
              this.rep2 = this.rep1;
            }
            this.rep1 = this.rep0;
            this.rep0 = dist;
          }
          len = MATCH_MIN_LEN + this.repLen.decode(rc, posState);
          this.state = this.state < 7 ? 8 : 11;
        }

        if (this.rep0 >= this.dictSize || this.rep0 >= this.totalOut) {
          throw new ViewerError("invalid-file", "LZMA 匹配距离超出字典范围。");
        }
        if (outPos + len > uncompressedSize) {
          throw new ViewerError("invalid-file", "LZMA 匹配长度超出块未压缩大小。");
        }
        for (let i = 0; i < len; i += 1) {
          const byte = this.getDictByte(this.rep0);
          output[outPos++] = byte;
          this.putDictByte(byte);
        }
      }
    }

    rc.verifyFinished();
    return output;
  }

  private putDictByte(byte: number): void {
    this.dict[this.dictPos++] = byte;
    if (this.dictPos === this.dictSize) this.dictPos = 0;
    this.totalOut += 1;
    this.dictHasData = true;
  }

  private getDictByte(dist: number): number {
    let idx = this.dictPos - dist - 1;
    if (idx < 0) idx += this.dictSize;
    return this.dict[idx];
  }
}

export interface XzPostFilter {
  apply(chunk: Uint8Array, isFinal: boolean): Uint8Array;
}

export function createDeltaFilter(distance: number): XzPostFilter {
  const history = new Uint8Array(256);
  let pos = 0;
  return {
    apply(chunk: Uint8Array): Uint8Array {
      const out = new Uint8Array(chunk.length);
      for (let i = 0; i < chunk.length; i += 1) {
        const value = (chunk[i] + history[(pos + distance) & 0xff]) & 0xff;
        pos = (pos - 1) & 0xff;
        history[pos] = value;
        out[i] = value;
      }
      return out;
    },
  };
}

export function createBcjX86Filter(startOffset = 0): XzPostFilter {
  let prevMask = 0;
  let pos = startOffset;
  let carry: Uint8Array = new Uint8Array(0);
  const maskToAllowed = [true, true, true, false, true, false, false, false];
  const maskToBitNum = [0, 1, 2, 2, 3, 3, 3, 3];

  return {
    apply(chunk: Uint8Array, isFinal: boolean): Uint8Array {
      let buf: Uint8Array;
      if (carry.length > 0) {
        buf = new Uint8Array(carry.length + chunk.length);
        buf.set(carry);
        buf.set(chunk, carry.length);
        carry = new Uint8Array(0);
      } else {
        buf = chunk.slice();
      }
      const limit = isFinal ? buf.length : buf.length - 4;
      let prevPos = -1;
      let i = 0;
      while (i + 5 <= buf.length && i < limit) {
        if ((buf[i] & 0xfe) !== 0xe8) {
          i += 1;
          continue;
        }
        const distance = i - prevPos;
        if (distance > 3) {
          prevMask = 0;
        } else {
          prevMask = (prevMask << (distance - 1)) & 7;
          if (prevMask !== 0) {
            const checkByte = buf[i + 4 - maskToBitNum[prevMask]];
            if (!maskToAllowed[prevMask] || checkByte === 0x00 || checkByte === 0xff) {
              prevPos = i;
              prevMask = (prevMask << 1) | 1;
              i += 1;
              continue;
            }
          }
        }
        prevPos = i;
        const b4 = buf[i + 4];
        if (b4 === 0x00 || b4 === 0xff) {
          let src = (buf[i + 1] | (buf[i + 2] << 8) | (buf[i + 3] << 16) | (b4 << 24)) >>> 0;
          let dest: number;
          while (true) {
            dest = (src - (pos + i + 5)) >>> 0;
            if (prevMask === 0) break;
            const shift = maskToBitNum[prevMask] * 8;
            const b = (dest >>> (24 - shift)) & 0xff;
            if (b !== 0x00 && b !== 0xff) break;
            src = (dest ^ ((1 << (32 - shift)) - 1)) >>> 0;
          }
          buf[i + 1] = dest & 0xff;
          buf[i + 2] = (dest >>> 8) & 0xff;
          buf[i + 3] = (dest >>> 16) & 0xff;
          buf[i + 4] = (dest >>> 24) & 1 ? 0xff : 0x00;
          i += 5;
          prevMask = 0;
        } else {
          prevMask = (prevMask << 1) | 1;
          i += 1;
        }
      }
      const processed = isFinal ? buf.length : Math.min(i, limit);
      pos = (pos + processed) >>> 0;
      if (!isFinal && processed < buf.length) {
        carry = buf.subarray(processed);
        return buf.subarray(0, processed);
      }
      return buf;
    },
  };
}
