# Temporary: #1372's PaneHost.tsx with the rim's measure off (s).
p = "apps/desktop/src/renderer/src/components/PaneHost.tsx"
s = open(p).read()
old = "    const measure = () => {\n      const end = mainEl.getBoundingClientRect().right;\n"
assert s.count(old) == 1, "measure() not found"
open(p, "w").write(s.replace(old, "    const measure = () => {\n      if (Date.now() > 0) return;\n      const end = mainEl.getBoundingClientRect().right;\n"))
