"""Meaning of each original word in its own verse, from STEPBible's TAHOT and TAGNT (CC BY 4.0), files source/step/t1..t6.txt."""
import collections, difflib, re, unicodedata
from pathlib import Path

HERE = Path(__file__).parent / 'source' / 'step'
nfd = lambda s: unicodedata.normalize('NFD', s)
bare = {True: lambda s: ''.join(c for c in nfd(s) if '\u05d0' <= c <= '\u05ea'),
        False: lambda s: ''.join(c for c in nfd(s).lower().replace('ς', 'σ') if '\u03b1' <= c <= '\u03c9')}
num = lambda s: (m := re.search(r'\{?([HG])0*(\d+)', s)) and m[1] + m[2] or ''


def clean(s):
    s = s.split('\\')[0].replace('<obj.>', '').replace('/', ' ')
    s = re.sub(r'<([^>]*)>', r'\1', s)
    return re.sub(r'\s+', ' ', s).strip(' ,.;:·')


def load():
    """(book, chapter, verse) in Hebrew or Greek numbering -> [bare letters, strong, meaning here, dictionary meaning]"""
    out, order = collections.defaultdict(list), []
    for i in range(1, 7):
        for line in open(HERE / f't{i}.txt', encoding='utf-8-sig'):
            m = re.match(r'([A-Z0-9][A-Za-z0-9]{2})\.(\d+)\.(\d+)(\S*?)#\d+\S*\t', line)
            if not m:
                continue
            p = line.rstrip('\n').split('\t')
            if m[1] not in order:
                order.append(m[1])
            b = order.index(m[1]) + 1
            heb = b < 40
            alt = heb and re.search(r'\((\d+)\.(\d+)\)', m[4])
            ref = (b, *map(int, alt.groups() if alt else (m[2], m[3])))
            if heb:
                root = re.search(r'\{([^}]*)\}', p[4])
                tail = re.search(r'\{[^}=]*=[^=}]*=([^}]*)\}', '\t'.join(p[5:]))
                out[ref].append((bare[True](p[1].split('\\')[0]), num(root[1] if root else p[4]), clean(p[3]), tail[1].split('»')[0].lstrip(': ') if tail else ''))
            else:
                out[ref].append((bare[False](p[1].split('(')[0]), num(p[3]), clean(p[2]), p[4].split('=', 1)[-1]))
    assert len(order) == 66
    return out


def match(book, ours, theirs):
    """ours: [(surface, strong)]. The same letters in the same order, then the same dictionary number in the gaps. Anything else stays None."""
    f, got = bare[book < 40], [None] * len(ours)
    a, t = [f(s) for s, _ in ours], [x[0] for x in theirs]
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, t, autojunk=False).get_opcodes():
        if op == 'equal':
            got[i1:i2] = theirs[j1:j2]
        elif op == 'replace':
            j = j1
            for i in range(i1, i2):
                k = next((k for k in range(j, j2) if ours[i][1] and theirs[k][1] == ours[i][1]), None)
                if k is not None:
                    got[i], j = theirs[k], k + 1
    return got
