import { modify, applyEdits } from 'jsonc-parser';
export function configObject(text: string): Record<string, unknown> {
	const obj = JSON.parse(text);
	if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('Enter a JSON object.');
	return obj;
}
export function changeKey(text: string, key: (string | number)[], value: unknown) {
	const indent = text.match(/^\s*?([ \t]+)"/m)?.[1] ?? '  ';
	return applyEdits(
		text,
		modify(text, key, value, {
			formattingOptions: {
				insertSpaces: !indent.includes('\t'),
				tabSize: indent.length,
				eol: text.includes('\r\n') ? '\r\n' : '\n'
			}
		})
	);
}
// Retarget just a single direct path or its local variable definition. A complex
// manifest stays intact for explicit editing instead of flattening its arrays.
export function retarget(text: string, folder: string) {
	const config = configObject(text);
	const candidates: { key: (string | number)[]; raw: unknown }[] = [];
	for (const name of ['hpath', 'path'])
		if (name in config) candidates.push({ key: [name], raw: config[name] });
	const env = Array.isArray(config.env) ? config.env : [];
	env.forEach((row, i) => {
		if (!row || typeof row !== 'object') return;
		if ('HOUDINI_PATH' in row)
			candidates.push({ key: ['env', i, 'HOUDINI_PATH'], raw: row.HOUDINI_PATH });
		if (row.var === 'HOUDINI_PATH') candidates.push({ key: ['env', i, 'value'], raw: row.value });
	});
	if (candidates.length !== 1) return text;
	let { key, raw } = candidates[0];
	if (Array.isArray(raw) && raw.length === 1) {
		raw = raw[0];
		key.push(0);
	}
	if (typeof raw !== 'string') return text;
	const variable = raw.match(/^\$(?:\{(\w+)\}|(\w+))$/);
	if (variable) {
		const name = variable[1] ?? variable[2];
		const definitions = env.flatMap((row, i) =>
			row && typeof row === 'object' && typeof row[name] === 'string'
				? [['env', i, name]]
				: row?.var === name && typeof row.value === 'string'
					? [['env', i, 'value']]
					: []
		);
		if (definitions.length !== 1) return text;
		key = definitions[0];
	} else if (raw.includes('$') || raw.includes(';')) return text;
	return changeKey(text, key, folder.replaceAll('\\', '/'));
}
