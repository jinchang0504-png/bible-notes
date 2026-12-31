"""Turns bible.sqlite (github.com/crizin/bible-db, release v1.1.0) into the files the app reads, and checks them.

python -X utf8 build_data.py <bible.sqlite> <folder with the downloaded fonts>

LAYOUT is the page layout version. Handwriting sits on the lines computed here, so once there are notes on the
tablet, never change anything that moves a line.
"""
import json, re, sqlite3, sys, unicodedata
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
import context

LAYOUT = 1
SIZE, WIDTH = 22, 520            # text size and line width, in page units (a page is 900 x 1380)
ROWS, HALF = 30, 15              # 46 units each; landscape shows half a page
SHORT = ('창 출 레 민 신 수 삿 룻 삼상 삼하 왕상 왕하 대상 대하 스 느 에 욥 시 잠 전 아 사 렘 애 겔 단 호 욜 암 옵 욘 미 나 합 습 학 슥 말 '
         '마 막 눅 요 행 롬 고전 고후 갈 엡 빌 골 살전 살후 딤전 딤후 딛 몬 히 약 벧전 벧후 요일 요이 요삼 유 계').split()
# Original-language verses without a Korean verse of the same number: where their words belong.
STRAY = {(45, 14, 24): (16, 25), (45, 14, 25): (16, 26), (45, 14, 26): (16, 27), (19, 72, 20): (72, 19), (47, 13, 12): (13, 11), (9, 30, 31): (30, 30)}

here = Path(__file__).parent
out = here / 'data'
src, fonts = sys.argv[1], Path(sys.argv[2])
out.mkdir(exist_ok=True)
db = sqlite3.connect(src)


def dump(name, data):
    (out / name).write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8', newline='\n')


# ---------- Korean text ----------
rows = db.execute("select book, chapter, verse, canon_chapter, canon_verse, text from verses where source='krv' order by 1, 2, 3").fetchall()
names = dict(db.execute('select book, name_kr from books'))
books = [{'n': names[b], 's': SHORT[b - 1], 'ch': []} for b in range(1, 67)]
index, canon = {}, {}
for i, (b, c, v, cc, cv, t) in enumerate(rows):
    ch = books[b - 1]['ch']
    if v == 1:
        ch.append([])
    assert len(ch) == c and len(ch[-1]) == v - 1, (b, c, v)
    ch[-1].append(t)
    index[b, c, v] = i
    canon.setdefault((b, cc, cv), (c, v))

# ---------- lines and pages ----------
font = TTFont(fonts / 'ibmplexsanskr-IBMPlexSansKR-Regular.ttf')
cmap, adv, em = font.getBestCmap(), font['hmtx'], font['head'].unitsPerEm
wide = lambda s: sum(adv[cmap[ord(ch)]][0] for ch in s) * SIZE / em


def lines(t):
    """Breaks only at spaces. Returns [(start, end)]; the space at a break belongs to neither line."""
    res, start, end = [], 0, 0
    for m in re.finditer(r'\S+', t):
        if end and wide(t[start:m.end()]) > WIDTH:
            res.append((start, end))
            start = m.start()
        end = m.end()
    return res + [(start, end)]


def paginate(chapters):
    """A page is a flat list [row, chapter, verse, start, end, ...]; verse 0 is a chapter heading (two rows high).
    Row 0 and the last row stay empty. A heading keeps two lines of text with it and never sits across the fold."""
    pages, row = [[]], 1
    for c, verses in enumerate(chapters, 1):
        top = row in (1, HALF)
        need = (0 if top else 1) + 2
        end = HALF if row < HALF else ROWS - 1
        if row + need + 2 > end:
            if row < HALF:
                row = HALF
            else:
                pages.append([])
                row = 1
            need = 2
        pages[-1] += [row + need - 2, c, 0, 0, 0]
        row += need
        for v, t in enumerate(verses, 1):
            for a, b in lines(t):
                if row > ROWS - 2:
                    pages.append([])
                    row = 1
                pages[-1] += [row, c, v, a, b]
                row += 1
    return pages


for b in books:
    b['p'] = paginate(b['ch'])
dump('text.json', {'layout': LAYOUT, 'books': books})

# ---------- original words ----------
plain = lambda s: ''.join(ch for ch in unicodedata.normalize('NFD', s) if ch.isalpha()).lower().replace('ς', 'σ')
accented = {}  # the word list has bare Greek letters; the running text has the accents
for b, c, v, t in db.execute("select book, chapter, verse, text from verses where source='byz'"):
    accented[b, c, v] = [re.sub(r'^[^\w]+|[^\w᾽’\']+$', '', x) for x in re.split(r'[\s—]+', t) if plain(x)]
# Eleven words lost their oversized, small or raised letters in the database. Letters from openscriptures/morphhb.
WHOLE = {(3, 11, 42, 4): 'גָּח֜וֹן', (4, 27, 5, 4): 'מִשְׁפָּטָ֖ן', (5, 6, 4, 1): 'שְׁמַ֖ע', (5, 6, 4, 6): 'אֶחָֽד', (7, 18, 30, 11): 'מְנַשֶּׁ֜ה', (18, 38, 13, 5): 'רְשָׁעִ֣ים',
         (18, 38, 15, 2): 'מֵרְשָׁעִ֣ים', (19, 80, 14, 3): 'מִיָּ֑עַר', (20, 16, 28, 5): 'וְ֝נִרְגָּ֗ן', (23, 44, 14, 12): 'אֹ֖רֶן', (24, 39, 13, 5): 'וּנְבֽוּשַׁזְבָּן֙'}
rows_by_verse, meant = {}, {}
for b, c, v, w, surface, strong in db.execute('select w.book, w.chapter, w.verse, w.w, w.surface, s.strong from words w left join word_strong s on s.word_id = w.id order by w.book, w.chapter, w.verse, w.w'):
    rows_by_verse.setdefault((b, c, v), []).append((w, surface, strong or ''))
step = context.load()
for ref, ws in rows_by_verse.items():
    for (w, *_), got in zip(ws, context.match(ref[0], [q[1:] for q in ws], step.get(ref, []))):
        meant[(*ref, w)] = got[2] if got else ''
words = [{} for _ in range(66)]
occ = {}
total = 0
for b, c, v, cc, cv, w, source, surface, morph, strong in db.execute(
        'select w.book, w.chapter, w.verse, w.canon_chapter, w.canon_verse, w.w, w.source, w.surface, w.morph, s.strong '
        'from words w left join word_strong s on s.word_id = w.id order by w.book, w.chapter, w.verse, w.w'):
    if source == 'byz':
        assert plain(accented[b, c, v][w - 1]) == plain(surface), (b, c, v, w)
        surface = accented[b, c, v][w - 1]
    elif (b, c, v, w) in WHOLE:
        nfd = lambda s: unicodedata.normalize('NFD', s)  # the two sources order the vowel marks differently
        whole = WHOLE[b, c, v, w]
        assert nfd(whole).startswith(nfd(surface)), (b, c, v, w)
        surface += whole[len(surface):]
    kc, kv = (cc, 0) if cv == 0 else canon.get((b, cc, cv)) or STRAY[b, cc, cv]
    words[b - 1].setdefault(f'{kc}:{kv}', []).append([surface, strong or '', morph])
    entry = words[b - 1][f'{kc}:{kv}'][-1]
    entry[0] = surface.replace('\u034f', '')  # an invisible joiner the font does not have
    entry.append(meant[b, c, v, w])  # the English meaning in this verse, '' when STEPBible has no matching word
    if strong in ('H5973', 'H854') and 'R/R' in morph and context.bare[True](surface).startswith('מ'):
        entry.append('~에게서')  # "from" and "with" in one word: the dictionary knows only the second half
    total += 1
    if strong:
        occ.setdefault(strong, set()).add(index[b, kc, kv or 1])
for b in range(66):
    dump(f'w{b + 1}.json', words[b])

gloss, side = {}, ''
for line in (here / 'glosses.txt').read_text(encoding='utf-8').splitlines():
    if line in ('H', 'G'):
        side = line
    elif not line.startswith('#'):
        for item in line.split('|'):
            n, ko = item.split('=')
            assert gloss.get(side + n, ko) == ko, (side, item)
            gloss[side + n] = ko
for side in 'HG':
    lex, where = {}, {}
    for strong, lemma, tr, sdef, kjv in db.execute('select strong, lemma, translit, strongs_def, kjv_def from strongs where strong like ?', (side + '%',)):
        if strong not in occ:
            continue
        lex[strong[1:]] = [lemma, tr or '', re.sub(r'[{}]', '', sdef or kjv or '').strip(), gloss.get(strong, '')]
        seen, last = [], 0
        for i in sorted(occ[strong]):
            seen.append(i - last)
            last = i
        where[strong[1:]] = seen
    dump(f'lex{side}.json', lex)
    dump(f'occ{side}.json', where)

# ---------- fonts ----------
ui = ''.join((here / f).read_text(encoding='utf-8') for f in ('index.html', 'app.js', 'psalms.js', 'grammar.js', 'reading.js', 'sermons.js') if (here / f).exists())
ascii_ = ''.join(map(chr, range(32, 127))) + ' ·…‹›▾×~“”‘’—–'
letters = set(ascii_ + ui + ''.join(gloss.values()) + ''.join(t for *_, t in rows))
vend = here / 'vendor'
vend.mkdir(exist_ok=True)


def save(f, chars, name):
    opt = subset.Options(flavor='woff2', layout_features=['*'], notdef_outline=True)
    s = subset.Subsetter(opt)
    s.populate(unicodes=[ord(ch) for ch in chars])
    s.subset(f)
    f.flavor = 'woff2'
    f.save(vend / name)


for weight in ('Regular', 'SemiBold'):
    # every KS X 1001 syllable too, so that later wording and search text need no new font
    ks = {bytes([a, z]).decode('euc-kr') for a in range(0xB0, 0xC9) for z in range(0xA1, 0xFF)}
    f = TTFont(fonts / f'ibmplexsanskr-IBMPlexSansKR-{weight}.ttf')
    save(f, {ch for ch in letters | ks if ord(ch) in cmap}, f'plex-{weight.lower()}.woff2')
f = TTFont(fonts / 'Gaegu-Bold.ttf')  # the app's own words only; a letter it lacks falls back to Plex
save(f, {ch for ch in ascii_ + ui + ''.join(bk['n'] for bk in books) if ord(ch) in f.getBestCmap()}, 'gaegu.woff2')
(vend / 'Gaegu-OFL.txt').write_bytes((fonts / 'Gaegu-OFL.txt').read_bytes())
orig = {ch for bk in words for ws in bk.values() for w in ws for ch in w[0]} | {ch for (l,) in db.execute('select lemma from strongs') for ch in l}
for name, ok in (('notoserifhebrew-NotoSerifHebrew', lambda ch: 0x590 <= ord(ch) < 0x600 or ch in '\u034f'), ('notoserif-NotoSerif', lambda ch: 0x300 <= ord(ch) < 0x400 or 0x1F00 <= ord(ch) < 0x2000 or ch in '᾽’')):
    f = TTFont(fonts / f'{name}.ttf')
    f = instancer.instantiateVariableFont(f, {'wght': 600, 'wdth': 100})
    chars = {ch for ch in orig if ok(ch)}
    miss = [hex(ord(ch)) for ch in chars if ord(ch) not in f.getBestCmap()]
    print(name, len(chars), 'letters, missing', miss)
    save(f, chars, ('hebrew' if 'hebrew' in name else 'greek') + '.woff2')
(vend / 'IBMPlex-OFL.txt').write_bytes((fonts / 'ibmplexsanskr-OFL.txt').read_bytes())

# ---------- checks ----------
data = json.loads((out / 'text.json').read_text(encoding='utf-8'))
flat = [t for b in data['books'] for ch in b['ch'] for t in ch]
assert len(data['books']) == 66 and flat == [r[5] for r in rows] and len(flat) == 31101
worst = 0
for b in data['books']:
    got = {}
    for page in b['p']:
        used = []
        for k in range(0, len(page), 5):
            row, c, v, a, z = page[k:k + 5]
            used += [row] if v else [row, row + 1]
            assert v or not row < HALF <= row + 1
            if v:
                got.setdefault((c, v), []).append(b['ch'][c - 1][v - 1][a:z])
                worst = max(worst, wide(got[c, v][-1]))
        assert used == sorted(set(used)) and used[0] >= 1 and used[-1] <= ROWS - 2, used
    for c, ch in enumerate(b['ch'], 1):
        for v, t in enumerate(ch, 1):
            assert ' '.join(got[c, v]) == re.sub(r'\s+', ' ', t.strip()), (b['n'], c, v)
assert worst <= WIDTH
assert total == db.execute('select count(*) from words').fetchone()[0] == sum(len(w) for bk in words for w in bk.values())
assert words[18]['3:1'][0][1] == 'H3068' and '3:0' in words[18]  # the Hebrew heading is verse 1 there
assert len(occ['H835']) == 42
prayed = words[1]['8:30']
assert [w[3] for w in prayed] == ['and he went out', 'Moses', 'from with', 'Pharaoh', 'and he prayed', 'to', 'Yahweh'] and prayed[2][4] == '~에게서'
assert gloss['H6279'].startswith('기도하다')
for lang, least, part in (('Hebrew', 0.998, words[:39]), ('Greek', 0.97, words[39:])):
    every = [w for bk in part for ws in bk.values() for w in ws]
    share = sum(1 for w in every if w[3]) / len(every)
    # words such as the Hebrew object marker have a match but no English meaning
    print(lang, 'words with a meaning in their verse', round(share, 4), '- with a Korean meaning', round(sum(1 for w in every if gloss.get(w[1])) / sum(1 for w in every if w[1]), 4))
print('ok:', len(flat), 'verses,', sum(len(b['p']) for b in books), 'pages, widest line', round(worst), 'of', WIDTH, '-', total, 'words,', len(gloss), 'glosses')
