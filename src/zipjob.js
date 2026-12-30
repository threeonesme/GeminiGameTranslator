// ZIP32, stored entries. All names and string contents use UTF-8.
function makeZip(files) {
  const max = 0xffffffff;
  if (!Array.isArray(files) || files.length >= 65535) {
    throw new RangeError("ZIP 文件条目数量超出限制。");
  }
  const utf8 = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
    crcTable[n] = c;
  }
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = (Math.min(127, Math.max(0, now.getFullYear() - 1980)) << 9)
    | ((now.getMonth() + 1) << 5) | now.getDate();
  let localSize = 0, centralSize = 0;
  const seen = new Set();
  const entries = files.map(({ name, data }) => {
    if (typeof name !== "string" || !name || name.startsWith("/") || /[\\:\x00]/.test(name)
        || name.split("/").some(part => part === "." || part === "..") || seen.has(name)) {
      throw new Error("ZIP 条目路径无效或重复。");
    }
    seen.add(name);
    const directory = name.endsWith("/");
    const path = utf8.encode(name);
    const body = typeof data === "string" ? utf8.encode(data) : data;
    if (!(body instanceof Uint8Array) || (directory && body.length)) {
      throw new TypeError("ZIP 条目内容类型不正确，目录须为空。");
    }
    const offset = localSize;
    localSize += 30 + path.length + body.length;
    centralSize += 46 + path.length;
    if (path.length > 65535 || localSize + centralSize + 22 >= max) {
      throw new RangeError("文件名或 ZIP 大小超出限制，请分批导出。");
    }
    let crc = max;
    for (let i = 0; i < body.length; i++) crc = crcTable[(crc ^ body[i]) & 255] ^ (crc >>> 8);
    return { path, body, offset, directory, crc: (crc ^ max) >>> 0 };
  });
  const result = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(result.buffer);
  let pos = 0;
  const word = n => { view.setUint16(pos, n, true); pos += 2; };
  const dword = n => { view.setUint32(pos, n, true); pos += 4; };
  const bytes = b => { result.set(b, pos); pos += b.length; };
  function header(entry, central) {
    dword(central ? 0x02014b50 : 0x04034b50);
    if (central) word(20); // Made on DOS, version 2.0.
    word(20); word(0x0800); word(0); // UTF-8, no compression.
    word(time); word(date); dword(entry.crc);
    dword(entry.body.length); dword(entry.body.length);
    word(entry.path.length); word(0);
    if (central) {
      word(0); word(0); word(0);
      dword(entry.directory ? 0x10 : 0x20);
      dword(entry.offset);
    }
    bytes(entry.path);
  }
  for (const entry of entries) { header(entry, false); bytes(entry.body); }
  for (const entry of entries) header(entry, true);
  dword(0x06054b50); word(0); word(0);
  word(entries.length); word(entries.length);
  dword(centralSize); dword(localSize); word(0);
  return result;
}
