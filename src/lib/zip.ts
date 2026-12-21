/**
 * BAGIAN 2 (v4.0.9): penulis ZIP minimal (metode "store", tanpa kompresi).
 * Cukup untuk backup hasil juri (CSV/JSON berukuran kecil). Tanpa dependensi
 * eksternal supaya bundle tetap kecil. Format mengikuti PKZIP APPNOTE:
 * local file header + central directory + end of central directory.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function strToU8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export interface ZipEntry {
  /** Nama file di dalam ZIP (boleh berisi folder: "kategori/X.csv"). */
  name: string;
  data: Uint8Array;
}

function dosTime(d: Date): { time: number; date: number } {
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((Math.floor(d.getSeconds() / 2)) & 31);
  const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, date };
}

/** Rakit ZIP dari daftar entri. Semua file disimpan tanpa kompresi (level 0). */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  const now = dosTime(new Date());
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const w16 = (v: number) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
  const w32 = (v: number) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);

  for (const e of entries) {
    const name = strToU8(e.name);
    const crc = crc32(e.data);
    // Local file header
    const lh = [
      w32(0x04034b50), w16(20), w16(0x0800), w16(0), w16(now.time), w16(now.date),
      w32(crc), w32(e.data.length), w32(e.data.length), w16(name.length), w16(0),
    ];
    chunks.push(...lh, name, e.data);
    // Central directory entry
    const cd = [
      w32(0x02014b50), w16(20), w16(20), w16(0x0800), w16(0), w16(now.time), w16(now.date),
      w32(crc), w32(e.data.length), w32(e.data.length), w16(name.length), w16(0), w16(0),
      w16(0), w16(0), w32(0), w32(offset),
    ];
    central.push(...cd, name);
    offset += lh.reduce((a, b) => a + b.length, 0) + name.length + e.data.length;
  }

  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const eocd = [
    w32(0x06054b50), w16(0), w16(0), w16(entries.length), w16(entries.length),
    w32(cdSize), w32(offset), w16(0),
  ];
  const parts: Uint8Array[] = [...chunks, ...central, ...eocd];
  const total = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

/** Unduh Blob (dipakai untuk ZIP; CSV/Excel punya jalur sendiri di csv.ts). */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
