interface Utf8TextDecoder {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}

interface Utf8TextDecoderConstructor {
  new (label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean }): Utf8TextDecoder;
}

function createUtf8Decoder(): Utf8TextDecoder {
  const Ctor = (globalThis as unknown as { TextDecoder?: Utf8TextDecoderConstructor }).TextDecoder;
  if (!Ctor) {
    throw new Error("TextDecoder is not available in this runtime");
  }
  return new Ctor("utf-8", { fatal: false });
}

function normalizeLine(line: string, isFirstLine: boolean): string {
  let out = line;
  if (isFirstLine && out.startsWith("\uFEFF")) {
    out = out.slice(1);
  }
  if (out.endsWith("\r")) {
    out = out.slice(0, -1);
  }
  return out;
}

export function* splitLinesFromString(content: string): Iterable<string> {
  if (content.length === 0) {
    return;
  }

  let start = 0;
  let isFirstLine = true;

  while (start < content.length) {
    const nlIndex = content.indexOf("\n", start);
    if (nlIndex === -1) {
      yield normalizeLine(content.slice(start), isFirstLine);
      return;
    }
    yield normalizeLine(content.slice(start, nlIndex), isFirstLine);
    isFirstLine = false;
    start = nlIndex + 1;
  }
}

export async function* splitLinesFromChunks(
  chunks: AsyncIterable<Uint8Array>,
): AsyncIterable<string> {
  const decoder = createUtf8Decoder();
  let carry = "";
  let isFirstLine = true;

  for await (const chunk of chunks) {
    carry += decoder.decode(chunk, { stream: true });

    let nlIndex = carry.indexOf("\n");
    while (nlIndex !== -1) {
      yield normalizeLine(carry.slice(0, nlIndex), isFirstLine);
      isFirstLine = false;
      carry = carry.slice(nlIndex + 1);
      nlIndex = carry.indexOf("\n");
    }
  }

  carry += decoder.decode();
  if (carry.length > 0) {
    let start = 0;
    while (start < carry.length) {
      const nlIndex = carry.indexOf("\n", start);
      if (nlIndex === -1) {
        yield normalizeLine(carry.slice(start), isFirstLine);
        break;
      }
      yield normalizeLine(carry.slice(start, nlIndex), isFirstLine);
      isFirstLine = false;
      start = nlIndex + 1;
    }
  }
}

export interface PeekedStream {
  sampleLines: string[];
  fullTextSample: string;
  replay: AsyncIterable<string>;
}

export async function peekStreamLines(
  lines: AsyncIterable<string>,
  maxNonEmptyLines = 20,
  maxSampleChars = 65536,
): Promise<PeekedStream> {
  const iterator = lines[Symbol.asyncIterator]();
  const buffered: string[] = [];
  const sampleLines: string[] = [];
  let sampleChars = 0;
  let done = false;

  while (sampleLines.length < maxNonEmptyLines && sampleChars < maxSampleChars) {
    const next = await iterator.next();
    if (next.done) {
      done = true;
      break;
    }
    const line = next.value;
    buffered.push(line);
    if (line.trim().length > 0) {
      sampleLines.push(line);
    }
    sampleChars += line.length + 1;
  }

  const replay: AsyncIterable<string> = {
    async *[Symbol.asyncIterator]() {
      for (const line of buffered) {
        yield line;
      }
      if (done) {
        return;
      }
      while (true) {
        const next = await iterator.next();
        if (next.done) {
          break;
        }
        yield next.value;
      }
    },
  };

  return {
    sampleLines,
    fullTextSample: buffered.join("\n"),
    replay,
  };
}
