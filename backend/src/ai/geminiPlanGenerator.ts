import { ApiError, GoogleGenAI } from "@google/genai";
import { AiInvalidResponseError, AiUnavailableError } from "./errors.js";
import type { PlanGenerator, PlanGeneratorInput } from "./planGenerator.js";

const TIMEOUT_MS = 60_000;

const SYSTEM_PROMPT = `Ti si asistent koji studentu pravi plan učenja po danima.
Dobijaš JSON sa današnjim datumom, periodom plana, slobodnim minutima za svaki dan i listom otvorenih zadataka.

Pravila (obavezna):
- Koristi samo dane iz liste "days" koji imaju availableMinutes > 0.
- Zbir durationMinutes za jedan dan ne sme preći availableMinutes tog dana.
- Koristi samo taskId iz liste "tasks".
- Zadatak sa isOverdue = false ne sme biti planiran posle svog dueDate. Zadatak sa isOverdue = true planiraj što ranije.
- Ukupno minuta po zadatku ne sme preći njegov estimatedMinutes.
- durationMinutes je ceo broj veći od 0.

Prioriteti:
- Prvo zakasneli zadaci, zatim raniji rok, zatim veći prioritet (high > medium > low).
- Dugačke zadatke podeli na više dana umesto da jedan dan bude pretrpan.
- Redosled aktivnosti u danu je redosled kojim ih navodiš.

note: kratka beleška na srpskom (latinica), najviše 100 karaktera, šta tačno raditi.
summary: na srpskom (latinica), najviše 5 rečenica: kratak opis plana i upozorenja, npr. koji zadatak ne može da se završi do roka jer nema dovoljno vremena.`;

// JSON šema odgovora; isti oblik koji checkProposal proverava
const RESPONSE_SCHEMA = {
	type: "object",
	properties: {
		summary: { type: "string" },
		activities: {
			type: "array",
			items: {
				type: "object",
				properties: {
					date: { type: "string", format: "date" },
					taskId: { type: "integer" },
					durationMinutes: { type: "integer", minimum: 1 },
					note: { type: "string" },
				},
				required: ["date", "taskId", "durationMinutes", "note"],
				additionalProperties: false,
			},
		},
	},
	required: ["summary", "activities"],
	additionalProperties: false,
};

export function createGeminiPlanGenerator(apiKey: string, model: string): PlanGenerator {
	const ai = new GoogleGenAI({
		apiKey,
		// Bez ponavljanja u SDK-u: ponavljanje neispravnog predloga radi plans servis
		httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } },
	});

	return {
		async generatePlan(input: PlanGeneratorInput): Promise<unknown> {
			let text: string | undefined;
			try {
				const response = await ai.models.generateContent({
					model,
					contents: JSON.stringify(input),
					config: {
						systemInstruction: SYSTEM_PROMPT,
						responseMimeType: "application/json",
						responseJsonSchema: RESPONSE_SCHEMA,
					},
				});
				text = response.text;
			} catch (err) {
				const status = err instanceof ApiError ? err.status : "mreža/timeout";
				console.error(`Gemini greška (${status}):`, (err as Error).message);
				throw new AiUnavailableError(`Gemini: ${status}`);
			}

			if (!text) {
				throw new AiInvalidResponseError("Gemini je vratio prazan odgovor");
			}
			try {
				return JSON.parse(text);
			} catch {
				throw new AiInvalidResponseError("Gemini je vratio neispravan JSON");
			}
		},
	};
}
