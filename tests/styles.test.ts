import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// 1.9.1 shipped a styles.css without the dashboard rules: the calendar, charts and dialogs fell back to bare text.
// Every jws- class the code creates must be styled, apart from a few hooks that only exist for selectors or tests.
const root = process.cwd();
const css = readFileSync(path.join(root, 'styles.css'), 'utf8');
const hooksOnly = new Set(['jws-body', 'jws-income-card', 'jws-peak-card', 'jws-peak-check', 'jws-week-chart', 'jws-week-col']);

function classesInSource(): string[] {
	const found = new Set<string>();
	for (const file of readdirSync(path.join(root, 'src'))) {
		if (!file.endsWith('.ts')) continue;
		const text = readFileSync(path.join(root, 'src', file), 'utf8');
		for (const m of text.matchAll(/cls: ['`]([^'`]*)/g)) {
			for (const name of m[1].split(/\s+/)) if (/^jws-[a-z0-9-]+$/.test(name)) found.add(name);
		}
	}
	return [...found].sort();
}

test('every jws- class created in src has a rule in styles.css', () => {
	const classes = classesInSource();
	assert.ok(classes.length > 50, `expected many classes, found ${classes.length}`);
	const missing = classes.filter(name => !hooksOnly.has(name) && !new RegExp(`\\.${name}(?![a-z0-9-])`).test(css));
	assert.deepEqual(missing, []);
});

test('the dashboard calendar, bars and dialogs are styled', () => {
	for (const selector of ['.jws-day-bars', '.jws-day-bar-fill', '.jws-cal', '.jws-modal']) {
		assert.ok(css.includes(selector), `${selector} missing from styles.css`);
	}
});
