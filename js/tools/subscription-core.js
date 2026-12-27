// 구독료 계산 순수 함수. DOM에 의존하지 않는다.

export const CYCLES = { month: '월', year: '연', week: '주' };

export const CATEGORIES = ['영상', '음악', '쇼핑·배달', 'AI·업무', '클라우드·저장', '독서·교육', '게임', '기타'];

export const USAGE = { often: '자주 씀', sometimes: '가끔 씀', rarely: '거의 안 씀' };

const WEEKS_PER_MONTH = 365 / 7 / 12;

// 결제 금액을 1인 월 부담액으로 바꾼다.
export function monthlyCost(item) {
	const price = Number(item.price) > 0 ? Number(item.price) : 0;
	const people = Number(item.people) >= 1 ? Math.floor(Number(item.people)) : 1;
	let monthly = price;
	if (item.cycle === 'year') monthly = price / 12;
	else if (item.cycle === 'week') monthly = price * WEEKS_PER_MONTH;
	return monthly / people;
}

export function summarize(items) {
	const rows = items.map((item) => ({ ...item, monthly: monthlyCost(item) }));
	const monthly = rows.reduce((sum, r) => sum + r.monthly, 0);
	const byCategory = new Map();
	rows.forEach((r) => byCategory.set(r.category, (byCategory.get(r.category) || 0) + r.monthly));
	const rarely = rows.filter((r) => r.usage === 'rarely');
	const rarelyMonthly = rarely.reduce((sum, r) => sum + r.monthly, 0);
	return {
		count: rows.length,
		monthly,
		yearly: monthly * 12,
		daily: monthly * 12 / 365,
		sorted: [...rows].sort((a, b) => b.monthly - a.monthly),
		byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]),
		rarely,
		rarelyYearly: rarelyMonthly * 12
	};
}
