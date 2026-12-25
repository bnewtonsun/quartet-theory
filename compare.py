import zipfile, re
def look(p):
    z = zipfile.ZipFile(p); b = z.read("AppxBlockMap.xml").decode()
    return b, dict((n, (s, l, k)) for n, s, l, k in re.findall(r'<File Name="([^"]*)" Size="(\d+)" LfhSize="(\d+)"\s*(/>|>)', b)), [i.filename for i in z.infolist()], z.read("[Content_Types].xml").decode()
a, fa, na, ta = look("C:/ours.msix"); b, fb, nb, tb = look("C:/theirs.msix")
print("COMPARE sizes", len(a), len(b), len(fa), len(fb)); print("COMPARE", b[:400])
d = [(n, fa.get(n), fb.get(n)) for n in sorted(set(fa) | set(fb)) if fa.get(n) != fb.get(n)]
print("COMPARE differing", len(d), d[:15])
print("COMPARE names", [n for n in na if n not in set(nb)][:15], [n for n in nb if n not in set(na)][:15])
print("COMPARE types", tb[:3000])
