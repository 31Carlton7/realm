# Temporary: B's PaneHost.tsx with the rim's measure off (s) or reading both rects before writing (f).
import sys
p = "apps/desktop/src/renderer/src/components/PaneHost.tsx"
s = open(p).read()
old = '''      const end = mainEl.getBoundingClientRect().right;
      for (const b of boxes) b.style.setProperty("--rim-end", `${Math.max(0, b.getBoundingClientRect().right - end)}px`);
'''
assert old in s, "measure() not found"
new = {
    "s": "      return;\n",
    "f": '''      const end = mainEl.getBoundingClientRect().right;
      const rights = boxes.map((b) => b.getBoundingClientRect().right);
      boxes.forEach((b, i) => b.style.setProperty("--rim-end", `${Math.max(0, rights[i] - end)}px`));
''',
}[sys.argv[1]]
open(p, "w").write(s.replace(old, new))
