/** Editor font presets, shared by Settings → Appearance and the
 * Ctrl/Cmd +/- keyboard path. Ordered small → large. */
export const FONT_PRESETS: Array<{ label: string; scale: number }> = [
	{ label: '85%', scale: 0.85 },
	{ label: '100%', scale: 1.0 },
	{ label: '115%', scale: 1.15 },
	{ label: '130%', scale: 1.3 },
	{ label: '150%', scale: 1.5 }
];

/** Next preset in the given direction, clamped at the ends. */
export function stepFontScale(current: number, direction: 1 | -1): number {
	let index = FONT_PRESETS.findIndex((p) => Math.abs(p.scale - current) < 0.011);
	if (index === -1) {
		// Nearest preset when the store holds a non-preset value.
		index = FONT_PRESETS.reduce(
			(best, p, i) =>
				Math.abs(p.scale - current) < Math.abs(FONT_PRESETS[best].scale - current) ? i : best,
			0
		);
	}
	const next = Math.max(0, Math.min(FONT_PRESETS.length - 1, index + direction));
	return FONT_PRESETS[next].scale;
}
