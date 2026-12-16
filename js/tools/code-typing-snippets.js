// Short original practice snippets. Spaces only (no tabs), no trailing spaces, ASCII only.
export const SNIPPETS = [
	{ lang: 'JavaScript', code: `function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}` },
	{ lang: 'JavaScript', code: `const total = cart.items
  .filter((item) => item.inStock)
  .reduce((sum, item) => sum + item.price * item.qty, 0);` },
	{ lang: 'JavaScript', code: `async function loadUser(id) {
  const res = await fetch(\`/api/users/\${id}\`);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}` },
	{ lang: 'JavaScript', code: `const debounce = (fn, wait = 200) => {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
};` },
	{ lang: 'JavaScript', code: `for (const [key, value] of Object.entries(config)) {
  console.log(\`\${key} = \${value}\`);
}` },
	{ lang: 'TypeScript', code: `interface Bread {
  name: string;
  bakedAt: Date;
  tags?: string[];
}` },
	{ lang: 'TypeScript', code: `export function groupBy<T>(list: T[], key: (x: T) => string) {
  const out: Record<string, T[]> = {};
  for (const item of list) (out[key(item)] ??= []).push(item);
  return out;
}` },
	{ lang: 'Python', code: `def chunks(items, size):
    for i in range(0, len(items), size):
        yield items[i:i + size]` },
	{ lang: 'Python', code: `with open("access.log") as f:
    errors = [line for line in f if " 500 " in line]
print(len(errors), "errors")` },
	{ lang: 'Python', code: `from collections import Counter

words = text.lower().split()
for word, count in Counter(words).most_common(3):
    print(f"{word}: {count}")` },
	{ lang: 'Python', code: `class Oven:
    def __init__(self, temp=180):
        self.temp = temp

    def preheat(self, delta):
        self.temp += delta
        return self.temp` },
	{ lang: 'Python', code: `try:
    port = int(os.environ.get("PORT", "8080"))
except ValueError:
    port = 8080` },
	{ lang: 'SQL', code: `SELECT user_id, COUNT(*) AS orders
FROM orders
WHERE created_at >= '2026-01-01'
GROUP BY user_id
HAVING COUNT(*) > 3;` },
	{ lang: 'SQL', code: `UPDATE products
SET stock = stock - 1
WHERE id = 42 AND stock > 0;` },
	{ lang: 'SQL', code: `SELECT p.name, c.title
FROM posts p
LEFT JOIN categories c ON c.id = p.category_id
ORDER BY p.published_at DESC
LIMIT 10;` },
	{ lang: 'SQL', code: `CREATE INDEX idx_events_user_time
  ON events (user_id, created_at);` },
	{ lang: 'Shell', code: `for f in *.log; do
  gzip -9 "$f"
done` },
	{ lang: 'Shell', code: `grep -rn "TODO" src/ | wc -l` },
	{ lang: 'Shell', code: `if [ -z "$API_KEY" ]; then
  echo "API_KEY is not set" >&2
  exit 1
fi` },
	{ lang: 'Shell', code: `find . -name "*.tmp" -mtime +7 -delete` },
	{ lang: 'Shell', code: `docker run --rm -p 8080:80 -v "$PWD":/usr/share/nginx/html nginx:alpine` },
	{ lang: 'Go', code: `func sum(nums []int) int {
    total := 0
    for _, n := range nums {
        total += n
    }
    return total
}` },
	{ lang: 'Go', code: `if err := db.Ping(); err != nil {
    log.Fatalf("db not ready: %v", err)
}` },
	{ lang: 'Go', code: `type Point struct {
    X, Y float64
}

func (p Point) Len() float64 {
    return math.Hypot(p.X, p.Y)
}` },
	{ lang: 'Rust', code: `fn first_word(s: &str) -> &str {
    s.split_whitespace().next().unwrap_or("")
}` },
	{ lang: 'Rust', code: `let evens: Vec<i32> = (1..=10)
    .filter(|n| n % 2 == 0)
    .collect();` },
	{ lang: 'Java', code: `public static boolean isBlank(String s) {
    return s == null || s.trim().isEmpty();
}` },
	{ lang: 'Java', code: `List<String> names = users.stream()
    .map(User::getName)
    .sorted()
    .toList();` },
	{ lang: 'CSS', code: `.card {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
}` },
	{ lang: 'HTML', code: `<button type="button" class="btn" aria-label="Close">
  <span aria-hidden="true">&times;</span>
</button>` },
	{ lang: 'YAML', code: `services:
  web:
    image: nginx:alpine
    ports:
      - "8080:80"` }
];
