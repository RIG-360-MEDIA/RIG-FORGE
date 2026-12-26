/* The words of an AutoCAD drawing (2000, 2004, 2010, 2013, 2018 formats), without drawing it.

   Build once on the computer that reads: cc -O2 -shared -fPIC -o dwgtext.so dwgtext.c
   Written from the published description of the format. Every read is checked against the end of its buffer: the files come from anywhere.
   It runs in a process of its own (child.py) with a limit on memory and time. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct { const uint8_t *p; size_t n, at; int bad; } In;
static int next(In *in) { if (in->at >= in->n) { in->bad = 1; return 0; } return in->p[in->at++]; }
static uint32_t u32(const uint8_t *p) { return p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24; }
static uint64_t u64(const uint8_t *p) { return u32(p) | (uint64_t)u32(p + 4) << 32; }

static size_t literal(In *in, int *op) {
  int b = next(in); size_t total = 0x0F;
  *op = 0;
  if (b >= 1 && b <= 0x0F) return b + 3;
  if (b == 0) { while ((b = next(in)) == 0 && !in->bad) total += 0xFF; return total + b + 3; }
  *op = b;
  return 0;
}
static size_t longer(In *in) { size_t total = 0; int b = next(in); if (b == 0) { total = 0xFF; while ((b = next(in)) == 0 && !in->bad) total += 0xFF; } return total + b; }
static size_t two(In *in, size_t *lit) { int a = next(in), b = next(in); *lit = a & 3; return (size_t)(a >> 2) | (size_t)b << 6; }

/* Returns how much was written, never more than room. */
static size_t unpack(const uint8_t *src, size_t n, uint8_t *out, size_t room) {
  In in = {src, n, 0, 0}; int op = 0; size_t done = 0, lit = literal(&in, &op), len, off;
  for (;;) {
    if (lit > in.n - in.at || lit > room - done) return done;
    memcpy(out + done, src + in.at, lit); in.at += lit; done += lit;
    if (!op) op = next(&in);
    if (in.bad || op == 0x11) return done;
    if (op >= 0x40) {
      int b = next(&in);
      len = (op >> 4) - 1; off = (size_t)b << 2 | (op & 0x0C) >> 2;
      if (op & 3) { lit = op & 3; op = 0; } else lit = literal(&in, &op);
    } else {
      if (op >= 0x21) { len = op - 0x1E; off = two(&in, &lit); }
      else if (op == 0x20) { len = longer(&in) + 0x21; off = two(&in, &lit); }
      else if (op >= 0x12) { len = (op & 0x0F) + 2; off = two(&in, &lit) + 0x3FFF; }
      else if (op == 0x10) { len = longer(&in) + 9; off = two(&in, &lit) + 0x3FFF; }
      else return done;
      if (lit) op = 0; else lit = literal(&in, &op);
    }
    if (in.bad || off + 1 > done || len > room - done) return done;
    for (size_t i = 0; i < len; i++, done++) out[done] = out[done - off - 1];
  }
}

static uint32_t bits(const uint8_t *p, size_t at, int n) {
  uint32_t v = 0;
  for (int i = 0; i < n; i++, at++) v = v << 1 | (p[at >> 3] >> (7 - (at & 7)) & 1);
  return v;
}
static inline uint8_t byte_at(const uint8_t *p, size_t at) { int s = at & 7; return s ? (uint8_t)(p[at >> 3] << s | p[(at >> 3) + 1] >> (8 - s)) : p[at >> 3]; }

typedef struct { char *p; size_t n, room; } Out;
static void put(Out *o, unsigned c) {
  if (o->n + 4 > o->room) return;
  if (c < 0x80) o->p[o->n++] = c;
  else if (c < 0x800) { o->p[o->n++] = 0xC0 | c >> 6; o->p[o->n++] = 0x80 | (c & 63); }
  else { o->p[o->n++] = 0xE0 | c >> 12; o->p[o->n++] = 0x80 | (c >> 6 & 63); o->p[o->n++] = 0x80 | (c & 63); }
}
static int shown(unsigned c) { return (c >= 32 && c < 127) || (c >= 0xA0 && c < 0x180) || (c >= 0x900 && c < 0x980) || (c >= 0x2010 && c < 0x2040) || c == 0x20B9; }

/* A text is stored as its length (2 bits, then 8 or 16) and its letters, at any bit of the stream. So every bit is tried, and only what fits whole is a text. */
static void texts(const uint8_t *p, size_t n, int wide, Out *o) {
  size_t end = n > 8 ? (n - 8) * 8 : 0, at = 0, step = wide ? 16 : 8, least = wide ? 2 : 5;
  while (at < end) {
    uint32_t code = bits(p, at, 2), len = 0; size_t from = 0;
    if (code == 1) { len = byte_at(p, at + 2); from = at + 10; }
    else if (code == 0) { len = byte_at(p, at + 2) | byte_at(p, at + 10) << 8; from = at + 18; if (len < 256 || len > 8000) len = 0; }
    if (len >= least && from + len * step < end) {
      uint32_t i = 0; int letters = 0;
      for (; i < len; i++) {
        unsigned c = wide ? byte_at(p, from + i * 16) | byte_at(p, from + i * 16 + 8) << 8 : byte_at(p, from + i * 8);
        if (!wide && i + 1 == len && c == 0) break;
        if (!wide && c >= 127) break;
        if (!shown(c)) { i = len + 1; break; }
        letters += (c | 32) >= 'a' && (c | 32) <= 'z' ? 1 : c >= 0x900 && c < 0x980;
      }
      if ((i == len || (!wide && i + 1 == len)) && letters * 2 >= (int)len) {
        for (uint32_t k = 0; k < i; k++) put(o, wide ? byte_at(p, from + k * 16) | byte_at(p, from + k * 16 + 8) << 8 : byte_at(p, from + k * 8));
        put(o, '\n');
        at = from + i * step;
        continue;
      }
    }
    at++;
  }
}

typedef struct { int32_t id; uint64_t at; uint32_t size; } Page;

/* Texts, one on each line, as UTF-8. Returns their length, or below 0: -1 not a drawing we know, -2 broken, -3 no memory. */
long dwg_texts(const uint8_t *f, size_t n, char *into, size_t room, size_t most) {
  Out o = {into, 0, room}; uint8_t head[0x6C], *map = 0, *info = 0; Page *pages = 0; long answer = -2; size_t count = 0;
  if (n < 0x200 || memcmp(f, "AC10", 4)) return -1;
  int version = atoi((const char[]){f[4], f[5], 0});
  if (version == 15) { texts(f, n, 0, &o); return (long)o.n; }
  if (version != 18 && version != 24 && version != 27 && version != 32) return -1;
  uint32_t seed = 1;
  for (int i = 0; i < 0x6C; i++) { seed = seed * 0x343fd + 0x269ec3; head[i] = f[0x80 + i] ^ (uint8_t)(seed >> 16); }
  uint64_t where = u64(head + 0x54) + 0x100; int32_t info_id = (int32_t)u32(head + 0x5C);
  if (where > n - 20 || u32(f + where) != 0x41630E3B) return -2;
  size_t size = u32(f + where + 4), packed = u32(f + where + 8);
  if (size > 64u << 20 || packed > n - where - 20) return -2;
  if (!(map = malloc(size + 8))) return -3;
  size = unpack(f + where + 20, packed, map, size);
  if (!(pages = malloc((size / 8 + 1) * sizeof *pages))) { answer = -3; goto done; }
  uint64_t at = 0x100;
  for (size_t i = 0; i + 8 <= size;) {
    int32_t id = (int32_t)u32(map + i); uint32_t length = u32(map + i + 4);
    pages[count++] = (Page){id, at, length}; at += length; i += id < 0 ? 24 : 8;
  }
  for (size_t i = 0; i < count; i++) if (pages[i].id == info_id && pages[i].at <= n - 20 && u32(f + pages[i].at) == 0x4163003B) {
    const uint8_t *p = f + pages[i].at; size = u32(p + 4); packed = u32(p + 8);
    if (size > 64u << 20 || packed > n - pages[i].at - 20 || !(info = malloc(size + 8))) goto done;
    size = unpack(p + 20, packed, info, size); break;
  }
  if (!info || size < 20) goto done;
  answer = 0;
  uint32_t kinds = u32(info);
  for (size_t i = 20, k = 0; k < kinds && i + 96 <= size; k++) {
    uint64_t total = u64(info + i); uint32_t parts = u32(info + i + 8), each = u32(info + i + 12), way = u32(info + i + 20), locked = u32(info + i + 28);
    char name[65] = {0}; memcpy(name, info + i + 32, 64); i += 96;
    int wanted = !strcmp(name, "AcDb:AcDbObjects") && total && total <= most && each && each <= 1u << 24 && locked != 1;
    uint8_t *data = wanted ? calloc(1, total + each + 16) : 0;
    for (uint32_t j = 0; j < parts && i + 16 <= size; j++, i += 16) {
      int32_t id = (int32_t)u32(info + i); uint64_t off = u64(info + i + 8);
      if (!data || off > total) continue;
      for (size_t q = 0; q < count; q++) if (pages[q].id == id && pages[q].at <= n - 32) {
        const uint8_t *p = f + pages[q].at; uint32_t mask = 0x4164536b ^ (uint32_t)pages[q].at, length = u32(p + 8) ^ mask;
        if ((u32(p) ^ mask) != 0x4163043B || length > n - pages[q].at - 32) break;
        if (way == 2) unpack(p + 32, length, data + off, total + each - off); else memcpy(data + off, p + 32, length < each ? length : each);
        break;
      }
    }
    if (data) { texts(data, total, version > 18, &o); free(data); }
    else if (wanted) answer = -3;
  }
  if (answer == 0) answer = (long)o.n;
done:
  free(map); free(info); free(pages);
  return answer;
}
