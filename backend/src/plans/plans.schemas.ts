import { z } from "zod";
import { daysBetween, todayUtc } from "../utils/dates.js";

export const MAX_PERIOD_DAYS = 31;

const dateField = (label: string) =>
	z.iso.date({ error: `${label} mora biti datum u formatu GGGG-MM-DD.` });

const availabilityItem = z.strictObject({
	date: dateField("Datum"),
	minutes: z
		.number({ error: "Minuti su obavezni." })
		.int("Minuti moraju biti ceo broj.")
		.min(0, "Minuti ne mogu biti negativni.")
		.max(960, "Dan ne može imati više od 960 minuta (16 h)."),
}, { error: "Svaki dan mora biti objekat { date, minutes }." });

export const planCreateSchema = z
	.strictObject({
		name: z
			.string({ error: "Naziv mora biti tekst." })
			.trim()
			.min(1, "Naziv ne sme biti prazan.")
			.max(150, "Naziv ne sme biti duži od 150 karaktera.")
			.optional(),
		periodStart: dateField("Početak perioda"),
		periodEnd: dateField("Kraj perioda"),
		availability: z
			.array(availabilityItem, { error: "Raspoloživo vreme je obavezno." })
			.max(MAX_PERIOD_DAYS, `Najviše ${MAX_PERIOD_DAYS} dana.`),
	})
	.superRefine((data, ctx) => {
		const { periodStart, periodEnd, availability } = data;

		if (periodStart > periodEnd) {
			ctx.addIssue({ code: "custom", path: ["periodEnd"], message: "Kraj perioda ne sme biti pre početka." });
			return;
		}
		if (daysBetween(periodStart, periodEnd) + 1 > MAX_PERIOD_DAYS) {
			ctx.addIssue({ code: "custom", path: ["periodEnd"], message: `Period ne sme biti duži od ${MAX_PERIOD_DAYS} dana.` });
		}
		if (periodEnd < todayUtc()) {
			ctx.addIssue({ code: "custom", path: ["periodEnd"], message: "Period ne sme biti ceo u prošlosti." });
		}

		const seen = new Set<string>();
		availability.forEach((item, i) => {
			if (item.date < periodStart || item.date > periodEnd) {
				ctx.addIssue({ code: "custom", path: ["availability", i, "date"], message: "Datum mora biti unutar perioda." });
			}
			if (seen.has(item.date)) {
				ctx.addIssue({ code: "custom", path: ["availability", i, "date"], message: "Datum se ponavlja." });
			}
			seen.add(item.date);
		});

		if (!availability.some((item) => item.minutes > 0)) {
			ctx.addIssue({ code: "custom", path: ["availability"], message: "Bar jedan dan mora imati slobodnog vremena." });
		}
	});

export type PlanCreateInput = z.infer<typeof planCreateSchema>;
