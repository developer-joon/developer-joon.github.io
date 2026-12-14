"""Generate a 1600x900 banner for every post in _posts/ without featured_image.

Writes images/posts/<post file name>.png and adds featured_image to the post's
front matter. Posts that already have featured_image are left alone, so it is
safe to rerun after adding new posts.

Requires Pillow and the Noto Sans KR variable font (SIL OFL), for example:
  curl -L -o /tmp/NotoSansKR.ttf \
    'https://github.com/google/fonts/raw/main/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf'

usage: python3 scripts/generate-post-banners.py <font_path> [--dry-run]
  --dry-run  list the posts that would get a banner without writing anything
"""
import hashlib, random, re, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

repo = Path(__file__).resolve().parent.parent
font_path = sys.argv[1]
dry_run = '--dry-run' in sys.argv
W, H = 1600, 900

GROUPS = [
    (('AI 에이전트',), 'AI AGENT', (46, 196, 166)),
    (('개발/인프라', '개발/도구', '백엔드 개발'), 'DEV · INFRA', (79, 157, 255)),
    (('보안', 'AI 보안'), 'SECURITY', (255, 107, 107)),
    (('기업 복지', '채용', '사회/노동', '개발자 커리어'), 'WORK · CAREER', (246, 185, 59)),
    (('수익실험', '회고/운영기'), 'REVENUE LAB', (240, 214, 90)),
    (('AI 뉴스/시장분석', 'AI'), 'AI NEWS', (167, 139, 250)),
]
DEFAULT = ('BLOG', (148, 163, 184))


def font(size, weight):
    f = ImageFont.truetype(font_path, size)
    f.set_variation_by_name(weight)
    return f


def front_matter(text):
    m = re.match(r'^---\n(.*?)\n---\n', text, re.S)
    return m.group(1) if m else ''


def field(fm, key):
    m = re.search(rf'^{key}:\s*(.+)$', fm, re.M)
    if not m:
        return ''
    v = m.group(1).strip()
    if v[:1] in '\'"' and v[-1:] == v[:1]:
        v = v[1:-1].replace("''", "'")
    return v


def listfield(fm, key):
    v = field(fm, key)
    v = v.strip('[]')
    return [x.strip().strip('\'"') for x in v.split(',') if x.strip()]


HINTS = [  # fallback for posts without categories: (keywords in tags/filename, group label)
    (('ai-agent', 'mcp'), 'AI AGENT'),
    ('수익실험 회고 trading-bot'.split(), 'REVENUE LAB'),
    ('kubernetes k8s devops nextjs frontend typescript edge-stack gleam'.split(), 'DEV · INFRA'),
    ('ai ai-news llm openai chatbot'.split(), 'AI NEWS'),
]


def group_for(cats, tags, stem):
    for names, label, color in GROUPS:
        if any(c in names for c in cats):
            return label, color
    words = [t.lower() for t in tags] + [stem.lower()]
    for keys, label in HINTS:
        if any(k in words for k in keys) or any(k in stem.lower() for k in keys if len(k) > 3):
            return next((l, c) for _, l, c in GROUPS if l == label)
    return DEFAULT


def wrap(draw, text, f, max_w):
    words, lines, cur = text.split(' '), [], ''
    for w in words:
        cand = (cur + ' ' + w).strip()
        if draw.textlength(cand, font=f) <= max_w:
            cur = cand
            continue
        if cur:
            lines.append(cur)
        cur = ''
        for ch in w:  # break a token that is wider than the line
            if draw.textlength(cur + ch, font=f) > max_w and cur:
                lines.append(cur)
                cur = ''
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def mix(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def render(title, label, color, year, tags, seed):
    rnd = random.Random(seed)
    top, bottom = (10, 14, 24), mix((10, 14, 24), color, 0.10)
    img = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        d.line([(0, y), (W, y)], fill=mix(top, bottom, y / H))
    for x in range(0, W, 80):
        d.line([(x, 0), (x, H)], fill=mix(top, color, 0.04))
    for y in range(0, H, 80):
        d.line([(0, y), (W, y)], fill=mix(top, color, 0.04))
    d.rectangle([W - 90, 0, W, 16], fill=color)

    # left column
    d.text((110, 96), label, font=font(24, b'SemiBold'), fill=color)
    d.line([(110, 146), (720, 146)], fill=(51, 65, 85), width=2)
    for size in (68, 60, 52, 46):
        tf = font(size, b'Bold')
        lines = wrap(d, title, tf, 610)
        if len(lines) <= 4:
            break
    lines = lines[:4]
    y = 200
    for ln in lines:
        d.text((110, y), ln, font=tf, fill=(255, 255, 255))
        y += int(size * 1.35)
    d.line([(110, 746), (720, 746)], fill=(51, 65, 85), width=2)
    d.text((110, 786), f'breadlab.ai  ·  {year}', font=font(24, b'SemiBold'), fill=(226, 232, 240))
    if tags:
        d.text((110, 826), ' · '.join(t.upper() for t in tags[:3]), font=font(19, b'Medium'), fill=(100, 116, 139))

    # right panel: seeded node graph, distinct per post
    px0, py0, px1, py1 = 840, 105, 1490, 755
    d.rounded_rectangle([px0, py0, px1, py1], radius=32, fill=(13, 19, 32), outline=(40, 52, 70), width=2)
    cols, rows = 5, 5
    pts = [(px0 + 95 + c * 115, py0 + 95 + r * 115) for r in range(rows) for c in range(cols)]
    active = rnd.sample(range(len(pts)), rnd.randint(7, 11))
    edges = set()
    for i in active:
        for j in active:
            if i < j:
                (x1, y1), (x2, y2) = pts[i], pts[j]
                if abs(x1 - x2) <= 115 and abs(y1 - y2) <= 115 and rnd.random() < 0.7:
                    edges.add((i, j))
    for i, j in edges:
        d.line([pts[i], pts[j]], fill=mix((13, 19, 32), color, 0.55), width=4)
    hub = rnd.choice(active)
    for k, (x, y) in enumerate(pts):
        if k == hub:
            d.ellipse([x - 34, y - 34, x + 34, y + 34], fill=color, outline=(255, 255, 255), width=3)
        elif k in active:
            d.ellipse([x - 16, y - 16, x + 16, y + 16], fill=(13, 19, 32), outline=color, width=4)
        else:
            d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(51, 65, 85))
    return img


for p in sorted((repo / '_posts').glob('[!.]*.md')):
    text = p.read_text(encoding='utf-8')
    fm = front_matter(text)
    if re.search(r'^featured_image:', fm, re.M):
        continue
    title = field(fm, 'title')
    cats = listfield(fm, 'categories')
    tags = listfield(fm, 'tags')
    label, color = group_for(cats, tags, p.stem)
    year = p.name[:4]
    print(label, '|', title)
    if dry_run:
        continue
    img = render(title, label, color, year, tags, hashlib.sha256(p.stem.encode()).hexdigest())
    meta = PngImagePlugin.PngInfo()
    meta.add_text('Title', title)
    name = p.stem + '.png'
    img.save(repo / 'images' / 'posts' / name, optimize=True, pnginfo=meta)
    p.write_text(text.replace(fm, fm + f"\nfeatured_image: '/images/posts/{name}'", 1), encoding='utf-8')
