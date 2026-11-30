// diskusage — what deleting a set of folders would really give back, on APFS.
//
// `du` counts every clone in full, so worktrees and node_modules copied with `cp -c` (or by pnpm)
// read many times bigger than the disk they hold. This walks each file's physical extents
// (F_LOG2PHYS_EXT) and answers, for each query's targets:
//   allocated   what du would say
//   physical    the blocks they occupy, each counted once
//   freed       the physical blocks no KEEP path also uses: what deleting the targets returns,
//               assuming nothing outside the targets and the keep paths shares their blocks
//   unreadable  allocation of files whose extents could not be read (counted as unshared)
//
// The same walk as realm-scratch/scripts/unique-bytes.py, so the two agree: one device per root,
// hard links once, iCloud Drive and File Provider folders skipped whole, and no dataless file ever
// opened (opening one downloads it). The process also tells the kernel not to materialize any.
// Unlike the script, a root that is a file is measured as that file.
//
// stdin:  {"queries":[{"targets":["/a","/b"],"keep":["/c"]}]}
// stdout: {"results":[{"allocated":0,"physical":0,"freed":0,"unreadable":0}]}
// Each path is walked once however many queries name it. Exit 2 on unreadable input.

import Darwin
import Foundation

let SF_DATALESS_FLAG: UInt32 = 0x40000000

// setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_PROCESS, IOPOL_MATERIALIZE_DATALESS_FILES_OFF)
if setiopolicy_np(3, 0, 1) != 0 {
  FileHandle.standardError.write("could not turn off materializing dataless files; refusing to open anything\n".data(using: .utf8)!)
  exit(2)
}

struct FileRecord { let dev: Int32; let ino: UInt64; let alloc: Int64; let spans: [(Int64, Int64)]? }

func extents(_ path: String, size: Int64) -> [(Int64, Int64)]? {
  let fd = open(path, O_RDONLY | O_NOFOLLOW)
  if fd < 0 { return nil }
  defer { close(fd) }
  var out: [(Int64, Int64)] = []
  var off: Int64 = 0
  while off < size {
    var l = log2phys()
    l.l2p_flags = 0
    l.l2p_contigbytes = size - off
    l.l2p_devoffset = off
    if fcntl(fd, F_LOG2PHYS_EXT, &l) == -1 { return nil }
    let run = l.l2p_contigbytes
    if run <= 0 { break }
    out.append((l.l2p_devoffset, l.l2p_devoffset + run))
    off += run
  }
  return out
}

func isCloud(parent: String, name: String, flags: UInt32) -> Bool {
  ((name == "Mobile Documents" || name == "CloudStorage") && parent.hasSuffix("/Library")) || flags & SF_DATALESS_FLAG != 0
}

func record(_ path: String, _ st: stat) -> FileRecord? {
  guard st.st_mode & S_IFMT == S_IFREG, st.st_size > 0, st.st_flags & SF_DATALESS_FLAG == 0 else { return nil }
  let alloc = Int64(st.st_blocks) * 512
  let spans = extents(path, size: Int64(st.st_size))
  return FileRecord(dev: st.st_dev, ino: st.st_ino, alloc: alloc, spans: (spans?.isEmpty ?? true) ? nil : spans)
}

/// Every regular file under `root`, staying on root's device and out of cloud folders.
func walk(_ root: String) -> [FileRecord] {
  var st = stat()
  if lstat(root, &st) != 0 { return [] }
  if st.st_mode & S_IFMT == S_IFREG { return record(root, st).map { [$0] } ?? [] }
  if st.st_mode & S_IFMT != S_IFDIR { return [] }
  let dev0 = st.st_dev
  var out: [FileRecord] = []
  var stack = [root]
  while let dir = stack.popLast() {
    guard let d = opendir(dir) else { continue }
    while let ent = readdir(d) {
      let name = withUnsafeBytes(of: ent.pointee.d_name) { raw in
        String(decoding: raw.prefix(Int(ent.pointee.d_namlen)), as: UTF8.self)
      }
      if name == "." || name == ".." { continue }
      let path = dir.hasSuffix("/") ? dir + name : dir + "/" + name
      var cst = stat()
      if lstat(path, &cst) != 0 { continue }
      switch cst.st_mode & S_IFMT {
      case S_IFDIR:
        if cst.st_dev == dev0 && !isCloud(parent: dir, name: name, flags: cst.st_flags) { stack.append(path) }
      case S_IFREG:
        if let r = record(path, cst) { out.append(r) }
      default: break
      }
    }
    closedir(d)
  }
  return out
}

func merge(_ spans: [(Int64, Int64)]) -> [(Int64, Int64)] {
  var out: [(Int64, Int64)] = []
  for (a, b) in spans.sorted(by: { $0.0 < $1.0 || ($0.0 == $1.0 && $0.1 < $1.1) }) {
    if let last = out.last, a <= last.1 {
      if b > last.1 { out[out.count - 1].1 = b }
    } else {
      out.append((a, b))
    }
  }
  return out
}

/// Total length of xs not covered by ys (both merged and sorted).
func minus(_ xs: [(Int64, Int64)], _ ys: [(Int64, Int64)]) -> Int64 {
  var total: Int64 = 0
  var j = 0
  for (a, b) in xs {
    var cur = a
    while j < ys.count && ys[j].1 <= cur { j += 1 }
    var k = j
    while k < ys.count && ys[k].0 < b {
      if ys[k].0 > cur { total += ys[k].0 - cur }
      cur = max(cur, ys[k].1)
      k += 1
    }
    if cur < b { total += b - cur }
  }
  return total
}

var cache: [String: [FileRecord]] = [:]
func files(_ root: String) -> [FileRecord] {
  if let hit = cache[root] { return hit }
  let got = walk(root)
  cache[root] = got
  return got
}

/// The spans, allocation and unreadable allocation of a set of roots, a hard link counted once.
func gather(_ roots: [String]) -> (spans: [(Int64, Int64)], allocated: Int64, unreadable: Int64) {
  var seen = Set<String>()
  var spans: [(Int64, Int64)] = []
  var allocated: Int64 = 0, unreadable: Int64 = 0
  for root in roots {
    for f in files(root) {
      if !seen.insert("\(f.dev):\(f.ino)").inserted { continue }
      allocated += f.alloc
      if let s = f.spans { spans.append(contentsOf: s) } else { unreadable += f.alloc }
    }
  }
  return (merge(spans), allocated, unreadable)
}

struct Query: Decodable { let targets: [String]; let keep: [String] }
struct Input: Decodable { let queries: [Query] }

let data = FileHandle.standardInput.readDataToEndOfFile()
guard let input = try? JSONDecoder().decode(Input.self, from: data) else {
  FileHandle.standardError.write("usage: echo '{\"queries\":[{\"targets\":[...],\"keep\":[...]}]}' | diskusage\n".data(using: .utf8)!)
  exit(2)
}

var results: [String] = []
for q in input.queries {
  let t = gather(q.targets)
  let keep = q.keep.isEmpty ? [] : gather(q.keep).spans
  let physical = t.spans.reduce(Int64(0)) { $0 + ($1.1 - $1.0) } + t.unreadable
  let freed = minus(t.spans, keep) + t.unreadable
  results.append("{\"allocated\":\(t.allocated),\"physical\":\(physical),\"freed\":\(freed),\"unreadable\":\(t.unreadable)}")
}
print("{\"results\":[\(results.joined(separator: ","))]}")
