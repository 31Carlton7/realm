// ubytes TARGET [--keep KEEP...]
// Walks every regular file's physical extents (F_LOG2PHYS_EXT) and prints, in bytes:
//   allocated  sum of st_blocks*512 over files (what du says)
//   physical   union of TARGET's extents (clones and hard links inside TARGET counted once)
//   unique     physical minus extents also used under any KEEP (what deleting TARGET frees)
// Files whose extents can't be read (compressed, dataless) count their allocation as unique.
#include <fcntl.h>
#include <fts.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

typedef struct { long long a, b; } iv;
typedef struct { iv *v; size_t n, cap; } ivs;

static void push(ivs *s, long long a, long long b) {
  if (s->n == s->cap) { s->cap = s->cap ? s->cap * 2 : 4096; s->v = realloc(s->v, s->cap * sizeof(iv)); }
  s->v[s->n++] = (iv){a, b};
}
static int cmp(const void *x, const void *y) {
  const iv *p = x, *q = y;
  return p->a < q->a ? -1 : p->a > q->a;
}
static void merge(ivs *s) {
  if (!s->n) return;
  qsort(s->v, s->n, sizeof(iv), cmp);
  size_t k = 0;
  for (size_t i = 1; i < s->n; i++) {
    if (s->v[i].a <= s->v[k].b) { if (s->v[i].b > s->v[k].b) s->v[k].b = s->v[i].b; }
    else s->v[++k] = s->v[i];
  }
  s->n = k + 1;
}
static long long total(ivs *s) { long long t = 0; for (size_t i = 0; i < s->n; i++) t += s->v[i].b - s->v[i].a; return t; }

static long long fallback;
static long long allocated;

static void walk(const char *root, ivs *out, int count) {
  char *paths[] = {(char *)root, NULL};
  FTS *f = fts_open(paths, FTS_PHYSICAL | FTS_NOCHDIR | FTS_XDEV, NULL);
  if (!f) return;
  FTSENT *e;
  while ((e = fts_read(f))) {
    if (e->fts_info != FTS_F) continue;
    struct stat *st = e->fts_statp;
    if (count) allocated += (long long)st->st_blocks * 512;
    if (st->st_size == 0) continue;
    int fd = open(e->fts_path, O_RDONLY);
    if (fd < 0) { if (count) fallback += (long long)st->st_blocks * 512; continue; }
    long long off = 0, got = 0;
    while (off < st->st_size) {
      struct log2phys l = {0};
      l.l2p_contigbytes = st->st_size - off;
      l.l2p_devoffset = off;
      if (fcntl(fd, F_LOG2PHYS_EXT, &l) < 0 || l.l2p_contigbytes <= 0) break;
      push(out, l.l2p_devoffset, l.l2p_devoffset + l.l2p_contigbytes);
      got += l.l2p_contigbytes;
      off += l.l2p_contigbytes;
    }
    if (got == 0 && count) fallback += (long long)st->st_blocks * 512;
    close(fd);
  }
  fts_close(f);
}

int main(int argc, char **argv) {
  ivs t = {0}, k = {0};
  int keep = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--keep")) { keep = 1; continue; }
    walk(argv[i], keep ? &k : &t, !keep);
  }
  merge(&t); merge(&k);
  long long phys = total(&t), shared = 0;
  size_t j = 0;
  for (size_t i = 0; i < t.n; i++) {
    while (j < k.n && k.v[j].b <= t.v[i].a) j++;
    for (size_t m = j; m < k.n && k.v[m].a < t.v[i].b; m++) {
      long long a = t.v[i].a > k.v[m].a ? t.v[i].a : k.v[m].a;
      long long b = t.v[i].b < k.v[m].b ? t.v[i].b : k.v[m].b;
      if (b > a) shared += b - a;
    }
  }
  printf("{\"allocated\":%lld,\"physical\":%lld,\"unique\":%lld}\n", allocated, phys + fallback, phys - shared + fallback);
  return 0;
}
