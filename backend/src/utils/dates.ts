// Datumi su stringovi "YYYY-MM-DD" (kalendarski dan, bez vremenske zone), računamo u UTC

const DAY_MS = 24 * 60 * 60 * 1000;

const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function todayUtc() {
	return new Date().toISOString().slice(0, 10);
}

export function addDays(date: string, days: number) {
	return new Date(toTime(date) + days * DAY_MS).toISOString().slice(0, 10);
}

// Broj dana od a do b (b - a); isti dan = 0
export function daysBetween(a: string, b: string) {
	return Math.round((toTime(b) - toTime(a)) / DAY_MS);
}

// Svi dani od start do end, uključujući oba
export function eachDay(start: string, end: string) {
	const days: string[] = [];
	for (let day = start; day <= end; day = addDays(day, 1)) {
		days.push(day);
	}
	return days;
}
