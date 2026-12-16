// Original quiz items. `bug` is the 0-based index of the buggy line in `code`.
export const QUESTIONS = [
	{ lang: 'JavaScript', goal: '배열의 평균을 구한다', code: [
		'function average(nums) {',
		'  let sum = 0;',
		'  for (let i = 0; i <= nums.length; i++) {',
		'    sum += nums[i];',
		'  }',
		'  return sum / nums.length;',
		'}'
	], bug: 2, explain: 'i <= nums.length 이면 마지막에 nums[nums.length](undefined)를 더해 결과가 NaN이 됩니다. i < nums.length 여야 합니다.' },
	{ lang: 'JavaScript', goal: '숫자 배열을 오름차순으로 정렬한다', code: [
		'const scores = [100, 25, 3, 42];',
		'scores.sort();',
		'console.log(scores);'
	], bug: 1, explain: 'sort()는 기본적으로 문자열 비교를 해서 [100, 25, 3, 42]가 됩니다. scores.sort((a, b) => a - b)처럼 비교 함수를 넘겨야 합니다.' },
	{ lang: 'JavaScript', goal: '1초 간격으로 0, 1, 2를 출력한다', code: [
		'for (var i = 0; i < 3; i++) {',
		'  setTimeout(() => {',
		'    console.log(i);',
		'  }, i * 1000);',
		'}'
	], bug: 0, explain: 'var는 함수 스코프라 콜백이 실행될 때 모두 같은 i(3)를 봅니다. let i로 바꾸면 반복마다 새 바인딩이 생깁니다.' },
	{ lang: 'JavaScript', goal: '객체를 복사한 뒤 복사본만 수정한다', code: [
		'const original = { name: "bread", tags: ["soft"] };',
		'const copy = { ...original };',
		'copy.tags.push("sweet");',
		'console.log(original.tags.length); // 1 기대'
	], bug: 1, explain: '스프레드 복사는 얕은 복사라 tags 배열은 원본과 공유됩니다. structuredClone(original)처럼 깊은 복사가 필요합니다.' },
	{ lang: 'JavaScript', goal: '사용자 목록을 받아 이름을 출력한다', code: [
		'async function printNames() {',
		'  const res = fetch("/api/users");',
		'  const users = await res.json();',
		'  users.forEach((u) => console.log(u.name));',
		'}'
	], bug: 1, explain: 'fetch는 Promise를 돌려주므로 await가 빠지면 res.json이 함수가 아니라는 오류가 납니다. const res = await fetch(...)여야 합니다.' },
	{ lang: 'JavaScript', goal: '값이 비어 있는지(null 또는 undefined) 확인한다', code: [
		'function isMissing(value) {',
		'  return value === null && value === undefined;',
		'}'
	], bug: 1, explain: '한 값이 동시에 null이면서 undefined일 수는 없어서 항상 false입니다. || 를 쓰거나 value == null 로 써야 합니다.' },
	{ lang: 'TypeScript', goal: '설정값이 0이어도 그대로 쓰고, 없을 때만 기본값 10을 쓴다', code: [
		'function getRetries(config: { retries?: number }) {',
		'  const retries = config.retries || 10;',
		'  return retries;',
		'}'
	], bug: 1, explain: '|| 는 0도 거짓으로 보고 10으로 바꿉니다. null/undefined일 때만 기본값을 쓰려면 ?? 를 써야 합니다.' },
	{ lang: 'Python', goal: '호출할 때마다 새 리스트에 항목을 담는다', code: [
		'def add_item(item, bucket=[]):',
		'    bucket.append(item)',
		'    return bucket',
		'',
		'print(add_item("a"))',
		'print(add_item("b"))  # ["b"] 기대'
	], bug: 0, explain: '기본 인자 리스트는 함수 정의 시 한 번만 만들어져 호출 사이에 공유됩니다. bucket=None으로 두고 함수 안에서 새 리스트를 만드세요.' },
	{ lang: 'Python', goal: '리스트에서 짝수를 모두 제거한다', code: [
		'nums = [2, 4, 5, 6, 7]',
		'for n in nums:',
		'    if n % 2 == 0:',
		'        nums.remove(n)',
		'print(nums)  # [5, 7] 기대'
	], bug: 1, explain: '순회 중인 리스트를 수정하면 원소를 건너뜁니다. 결과는 [4, 5, 7]이 됩니다. for n in nums[:] 처럼 복사본을 돌거나 컴프리헨션으로 새 리스트를 만드세요.' },
	{ lang: 'Python', goal: '0.1 + 0.2 가 0.3인지 확인한다', code: [
		'import math',
		'total = 0.1 + 0.2',
		'if total == 0.3:',
		'    print("same")'
	], bug: 2, explain: '부동소수점 오차 때문에 0.1 + 0.2는 0.30000000000000004입니다. math.isclose(total, 0.3)로 비교해야 합니다.' },
	{ lang: 'Python', goal: '3x3 격자를 0으로 초기화한 뒤 한 칸만 바꾼다', code: [
		'grid = [[0] * 3] * 3',
		'grid[0][0] = 1',
		'print(grid)  # 첫 줄만 바뀌기를 기대'
	], bug: 0, explain: '바깥 * 3은 같은 리스트 객체를 세 번 참조합니다. 세 줄이 모두 바뀝니다. [[0] * 3 for _ in range(3)]로 만들어야 합니다.' },
	{ lang: 'Python', goal: '파일의 줄 수를 센다', code: [
		'def count_lines(path):',
		'    f = open(path)',
		'    count = len(f.readlines())',
		'    return count',
		'    f.close()'
	], bug: 4, explain: 'return 뒤의 f.close()는 절대 실행되지 않아 파일이 열린 채로 남습니다. with open(path) as f: 를 쓰는 것이 안전합니다.' },
	{ lang: 'SQL', goal: '이메일이 비어 있는(NULL) 회원을 찾는다', code: [
		'SELECT id, name',
		'FROM members',
		'WHERE email = NULL;'
	], bug: 2, explain: 'NULL과의 = 비교는 항상 UNKNOWN이라 아무 행도 나오지 않습니다. WHERE email IS NULL 이어야 합니다.' },
	{ lang: 'SQL', goal: '주문이 5건 이상인 고객을 찾는다', code: [
		'SELECT customer_id, COUNT(*) AS cnt',
		'FROM orders',
		'WHERE COUNT(*) >= 5',
		'GROUP BY customer_id;'
	], bug: 2, explain: 'WHERE는 그룹핑 전에 행 단위로 평가되어 집계 함수를 쓸 수 없습니다. GROUP BY 뒤에 HAVING COUNT(*) >= 5 를 써야 합니다.' },
	{ lang: 'SQL', goal: '비활성 회원 한 명(id = 7)만 삭제한다', code: [
		'BEGIN;',
		'DELETE FROM members;',
		'WHERE id = 7;',
		'COMMIT;'
	], bug: 1, explain: 'DELETE 문 끝에 세미콜론이 먼저 붙어 WHERE 없이 전체 행을 지우는 문장이 됩니다. 다음 줄의 WHERE는 따로 떨어져 문법 오류가 납니다.' },
	{ lang: 'SQL', goal: '이름으로 회원을 검색한다 (사용자 입력 name)', code: [
		'name = request.args["name"]',
		'sql = "SELECT * FROM members WHERE name = \'" + name + "\'"',
		'rows = db.execute(sql)'
	], bug: 1, explain: '사용자 입력을 문자열로 이어 붙이면 SQL 인젝션에 그대로 노출됩니다. db.execute("... WHERE name = ?", (name,)) 같은 파라미터 바인딩을 써야 합니다.' },
	{ lang: 'Shell', goal: '공백이 들어간 파일 이름도 안전하게 삭제한다', code: [
		'#!/bin/sh',
		'target="my notes.txt"',
		'rm $target'
	], bug: 2, explain: '따옴표 없는 $target은 공백에서 쪼개져 "my"와 "notes.txt"를 지우려 합니다. rm "$target" 처럼 감싸야 합니다.' },
	{ lang: 'Shell', goal: '빌드 디렉터리로 이동해 안의 파일만 지운다', code: [
		'#!/bin/sh',
		'cd "$BUILD_DIR"',
		'rm -rf ./*'
	], bug: 1, explain: 'BUILD_DIR이 비었거나 cd가 실패해도 다음 줄이 현재 디렉터리에서 실행됩니다. cd "$BUILD_DIR" || exit 1 로 실패 시 멈춰야 합니다.' },
	{ lang: 'Shell', goal: 'count가 5보다 크면 경고를 출력한다', code: [
		'count=3',
		'if [ $count > 5 ]; then',
		'  echo "too many"',
		'fi'
	], bug: 1, explain: '[ ] 안의 > 는 비교가 아니라 리다이렉션이라 "5"라는 빈 파일을 만들고, 조건은 항상 참이 됩니다. 숫자 비교는 [ "$count" -gt 5 ] 로 씁니다.' },
	{ lang: 'Go', goal: '파일을 열고 함수가 끝날 때 닫는다', code: [
		'func readConfig(path string) ([]byte, error) {',
		'    f, err := os.Open(path)',
		'    defer f.Close()',
		'    if err != nil {',
		'        return nil, err',
		'    }',
		'    return io.ReadAll(f)',
		'}'
	], bug: 2, explain: '에러 확인 전에 defer f.Close()를 걸면 Open이 실패했을 때 nil 파일을 닫으려 합니다. defer는 err 검사 뒤로 옮겨야 합니다.' },
	{ lang: 'Go', goal: '맵에 사용자 점수를 기록한다', code: [
		'var scores map[string]int',
		'scores["joon"] = 10',
		'fmt.Println(scores)'
	], bug: 0, explain: '선언만 한 맵은 nil이라 값을 넣는 순간 panic이 납니다. scores := make(map[string]int) 로 초기화해야 합니다.' },
	{ lang: 'Go', goal: '고루틴 세 개가 모두 끝날 때까지 기다린다', code: [
		'var wg sync.WaitGroup',
		'for i := 0; i < 3; i++ {',
		'    go func(n int) {',
		'        wg.Add(1)',
		'        defer wg.Done()',
		'        work(n)',
		'    }(i)',
		'}',
		'wg.Wait()'
	], bug: 3, explain: 'wg.Add를 고루틴 안에서 부르면 Wait가 먼저 실행되어 기다리지 않고 지나갈 수 있습니다. go 키워드 앞, 루프 안에서 wg.Add(1)을 호출해야 합니다.' },
	{ lang: 'Java', goal: '두 문자열이 같은 내용인지 비교한다', code: [
		'String a = new String("bread");',
		'String b = "bread";',
		'if (a == b) {',
		'    System.out.println("same");',
		'}'
	], bug: 2, explain: '== 는 참조가 같은지를 봅니다. 내용 비교는 a.equals(b)로 해야 합니다.' },
	{ lang: 'Java', goal: '리스트에서 빈 문자열을 제거한다', code: [
		'List<String> items = new ArrayList<>(List.of("a", "", "b"));',
		'for (String s : items) {',
		'    if (s.isEmpty()) items.remove(s);',
		'}'
	], bug: 2, explain: '향상된 for 문으로 순회하는 도중 리스트를 수정하면 ConcurrentModificationException이 납니다. items.removeIf(String::isEmpty)를 쓰세요.' },
	{ lang: 'CSS', goal: '박스 전체 너비를 정확히 200px로 맞춘다 (패딩 포함)', code: [
		'.box {',
		'  width: 200px;',
		'  padding: 20px;',
		'  box-sizing: content-box;',
		'}'
	], bug: 3, explain: 'content-box에서는 width에 패딩이 더해져 실제 너비가 240px이 됩니다. box-sizing: border-box 여야 200px 안에 패딩이 들어갑니다.' },
	{ lang: 'JavaScript', goal: '문자열 숫자 배열을 정수로 바꾼다', code: [
		'const input = ["10", "10", "10"];',
		'const nums = input.map(parseInt);',
		'console.log(nums); // [10, 10, 10] 기대'
	], bug: 1, explain: 'map은 (값, 인덱스)를 넘기므로 parseInt("10", 1), parseInt("10", 2)처럼 인덱스가 진법으로 들어가 [10, NaN, 2]가 됩니다. input.map(Number)나 (s) => parseInt(s, 10)을 쓰세요.' }
];
