import path from 'node:path';
import { createHash } from 'node:crypto';
import type { HoudiniDiscoveryResponse, HoudiniInstall } from '../../houdini/types.js';
import type {
	PackageDraft,
	PackageReview,
	FileChange,
	StoredVersion
} from '../../houdini/workspace.js';
import { packageDependencies } from '../../houdini/package-evaluation.js';
import { changeKey, configObject } from '../../houdini/config-text.js';
import {
	evaluateEnable,
	excludeScopes,
	fullVersion,
	intersectEnable,
	activationRule,
	matchesScope,
	scopeExpression
} from '../../houdini/activation.js';
import { writableUserPackageDirectory, safeDeveloperPackageFile } from './plugin-actions.js';
import { resolvePackagePaths } from './discovery.js';
import { key, optionalText, validateRevision, within } from './storage.js';

type Target = HoudiniDiscoveryResponse['targets'][number];
export function buildVariables(i: HoudiniInstall) {
	return { ...i.variables, houdini_version: fullVersion(i), houdini_os: i.platform?.toLowerCase() };
}
function sameRepository(a: string, b: string) {
	return a.toLowerCase().replace(/\.git$/, '') === b.toLowerCase().replace(/\.git$/, '');
}
export async function reviewPackages(
	current: HoudiniDiscoveryResponse,
	drafts: PackageDraft[],
	versions: StoredVersion[] = [],
	auto = false,
	allowInvalidText = false
): Promise<PackageReview> {
	if (!drafts.length) throw Error('Choose at least one draft.');
	const files = new Map<string, FileChange>(),
		checkouts = new Set<string>(),
		warnings = new Set<string>(),
		evaluated: string[] = [];
	const targets = current.targets.filter(
		(t): t is Target & { packagePath: string } => !!t.packagePath
	);
	const original = new Map<string, string>();
	const packagesByInstall = new Map(current.installs.map((i) => [i.id, new Set<string>()]));
	for (const t of targets) {
		packagesByInstall.get(t.installId)?.add(key(t.packagePath));
		if (original.has(key(t.packagePath))) continue;
		const raw = await optionalText(t.packagePath);
		if (raw === null) throw Error('A config was moved or deleted. Rescan the Library.');
		original.set(key(t.packagePath), raw);
	}
	const claims = new Set<string>(),
		explicit = new Set<string>();
	const pending = new Map<
		string,
		{ target: Target & { packagePath: string }; scopes: Set<string> }
	>();
	const requested = new Set<string>();
	function writable(t: Target) {
		if (t.origin !== 'user')
			throw Error(
				'This change touches a shared or system package. Review it outside HPM: ' + t.packagePath
			);
	}
	function add(change: FileChange) {
		const id = key(change.path);
		if (explicit.has(id))
			throw Error('Two drafts would write ' + change.path + '. Choose distinct filenames.');
		explicit.add(id);
		files.set(id, change);
	}
	const plugins = new Map(current.plugins.map((p) => [p.id, p]));
	const prepared = await Promise.all(
		current.installs.map(async (i) => ({ i, dir: await writableUserPackageDirectory(i) }))
	);
	for (const draft of drafts) {
		const revision = draft.revision;
		if (draft.removeVersion) requested.add(key(draft.removeVersion));
		if (revision) {
			validateRevision(revision);
			checkouts.add(revision.directory);
			if (versions.some((v) => key(v.directory) === key(revision.directory) && !v.clean))
				warnings.add(
					'Review local changes in the existing checkout before using it. ' + revision.directory
				);
		}
		if (draft.downloadOnly) {
			if (!revision) throw Error('Select a version to download.');
			continue;
		}
		if (draft.needsChoice && !draft.starter)
			throw Error('Choose an upstream or local starting config for ' + draft.name);
		const source = targets.find((t) => t.packagePath === draft.source);
		if (draft.source) {
			if (!source) throw Error('Rescan to find the original config.');
			writable(source);
			if (draft.sourceText !== original.get(key(source.packagePath)))
				throw Error('File changed outside HPM. Reopen ' + source.packageFile);
		}
		if (draft.remove) {
			if (source) add({ path: source.packagePath, before: draft.sourceText!, after: null });
			else if (!draft.removeVersion) throw Error('Choose a config or version to remove.');
			continue;
		}
		let config;
		try {
			config = configObject(draft.text);
		} catch (error) {
			// This is a literal edit of one existing user file. Treat it as unavailable
			// when checking dependents. Never attempt scope or checkout changes here.
			if (
				!allowInvalidText ||
				!source ||
				drafts.length !== 1 ||
				draft.activation ||
				draft.scopes.length ||
				revision ||
				draft.removeVersion ||
				draft.file !== source.packageFile ||
				!draft.text.trim()
			)
				throw error;
			warnings.add(
				'Houdini may skip this invalid config. Undo last change restores the previous file until the next write.'
			);
			add({ path: source.packagePath, before: draft.sourceText!, after: draft.text });
			continue;
		}
		if (!source && 'hpm' in config) throw Error('Remove HPM metadata from the new file.');
		const filename = safeDeveloperPackageFile(draft.file);
		const destinations = new Map<string, { file: string; installs: HoudiniInstall[] }>();
		if (source) {
			if (filename !== source.packageFile)
				throw Error('Duplicate this config to change its filename.');
			destinations.set(key(source.packagePath), {
				file: source.packagePath,
				installs: current.installs.filter((i) =>
					targets.some((t) => t.installId === i.id && t.packagePath === source.packagePath)
				)
			});
		} else {
			scopeExpression(draft.scopes);
			for (const scope of draft.scopes)
				if (!prepared.some(({ i }) => matchesScope(i, scope)))
					throw Error('Unknown target ' + scope);
			for (const { i, dir } of prepared) {
				if (!draft.scopes.some((scope) => matchesScope(i, scope))) continue;
				const file = path.join(dir, filename);
				destinations.set(key(file), {
					file,
					installs: prepared.filter((a) => key(a.dir) === key(dir)).map((a) => a.i)
				});
			}
		}
		if (!destinations.size) throw Error('Select a Houdini target.');
		for (const [id, { file, installs }] of destinations) {
			if (!source && (await optionalText(file)) !== null)
				throw Error('A file already exists at ' + file + '. Edit it or choose another name.');
			let text = draft.text;
			if (source && draft.activation) {
				if (!draft.scopes.every((s) => installs.some((i) => matchesScope(i, s))))
					throw Error('Select a build which reads this file.');
				const updated = activationRule(config.enable, draft.activation, draft.scopes);
				if (updated !== config.enable) text = changeKey(text, ['enable'], updated);
				if (draft.activation === 'enable' && typeof config.enable === 'string')
					warnings.add(
						'Activation overrides the existing enable rule for the selected builds of ' +
							filename +
							'.'
					);
			} else if (!source && config.enable !== false) {
				text = changeKey(text, ['enable'], intersectEnable(config.enable, draft.scopes));
			}
			const value = configObject(text);
			const repo =
				revision?.repository ?? (source ? plugins.get(source.pluginId)?.repositoryUrl : null);
			const affected = installs.filter(
				(i) => (source && !draft.activation) || draft.scopes.some((s) => matchesScope(i, s))
			);
			for (const install of installs) {
				packagesByInstall.get(install.id)?.add(id);
				const vars = buildVariables(install);
				const active = evaluateEnable(value.enable, vars);
				const paths = resolvePackagePaths(value, vars, path.dirname(file));
				if (
					revision &&
					affected.includes(install) &&
					active !== false &&
					!paths.some((p) => within(revision.directory, p))
				)
					throw Error(
						'Set the load path to this checkout or one of its plugin folders: ' + revision.directory
					);
				evaluated.push(
					fullVersion(install) +
						' · ' +
						filename +
						' · ' +
						(active === undefined ? 'Conditional' : active ? 'Enabled' : 'Disabled') +
						' · ' +
						(paths.join(' · ') || 'No load paths')
				);
				if (active === undefined)
					warnings.add('Unresolved expression in ' + filename + '. Verify this rule with Houdini.');
				if (active === false) {
					if (revision && affected.includes(install))
						warnings.add(
							filename + ' is disabled on ' + fullVersion(install) + ' by its enable rule.'
						);
					continue;
				}
				const inferred = targets.find(
					(t) =>
						t.installId === install.id &&
						t.sourcePaths?.some((p) => paths.some((x) => key(x) === key(p)))
				);
				const checkout = versions.find((v) => paths.some((p) => within(v.directory, p)));
				const identity =
					revision?.repository ??
					checkout?.repository ??
					(inferred ? plugins.get(inferred.pluginId)?.repositoryUrl : null) ??
					repo;
				if (!identity) continue;
				const claim = identity.toLowerCase().replace(/\.git$/, '') + '|' + install.id;
				if (claims.has(claim))
					throw Error(
						'These drafts would activate the same plugin twice on ' + fullVersion(install)
					);
				claims.add(claim);
				for (const other of targets) {
					if (other.installId !== install.id || id === key(other.packagePath)) continue;
					const url = plugins.get(other.pluginId)?.repositoryUrl;
					if (!url || !sameRepository(url, identity)) continue;
					const otherValue = configObject(original.get(key(other.packagePath))!);
					if (otherValue.enable === false) continue;
					const switching =
						affected.includes(install) && (revision || draft.activation === 'enable');
					if (!switching) {
						if (
							evaluateEnable(otherValue.enable, vars) !== false &&
							!drafts.some(
								(d) =>
									d.source === other.packagePath &&
									(d.remove || evaluateEnable(configObject(d.text).enable, vars) === false)
							)
						)
							throw Error(
								'Another config can activate this plugin on ' +
									fullVersion(install) +
									'. Disable it in the same review or select Activate on selected builds.'
							);
						continue;
					}
					if (active === undefined)
						throw Error('Cannot safely switch versions until the new enable rule is resolved.');
					const overlapping = draft.scopes.filter((s) => matchesScope(install, s));
					if (
						overlapping.some((s) =>
							installs.some(
								(i) =>
									matchesScope(i, s) && evaluateEnable(value.enable, buildVariables(i)) !== true
							)
						)
					)
						throw Error(
							'The enable rule covers only part of this series. Select specific builds to keep the other version active.'
						);
					if (
						overlapping.every((s) => s.split('.').length === 3) &&
						evaluateEnable(otherValue.enable, vars) === false
					)
						continue;
					writable(other);
					const entry = pending.get(key(other.packagePath)) ?? {
						target: other,
						scopes: new Set<string>()
					};
					for (const scope of overlapping) entry.scopes.add(scope);
					pending.set(key(other.packagePath), entry);
				}
			}
			add({ path: file, before: original.get(id) ?? null, after: text });
		}
	}
	for (const [id, { target, scopes }] of pending) {
		if (files.get(id)?.after === null) continue;
		const before = original.get(id)!;
		const enable = configObject(before).enable;
		const prior = files.get(id)?.after;
		if (
			prior &&
			current.installs.every(
				(i) =>
					![...scopes].some((s) => matchesScope(i, s)) ||
					evaluateEnable(configObject(prior).enable, buildVariables(i)) === false
			)
		)
			continue;
		const after = changeKey(before, ['enable'], excludeScopes(enable, [...scopes]));
		add({ path: target.packagePath, before, after });
		const rule = configObject(after).enable;
		for (const i of current.installs) {
			if (!targets.some((t) => t.installId === i.id && key(t.packagePath) === id)) continue;
			const state = evaluateEnable(rule, buildVariables(i));
			evaluated.push(
				fullVersion(i) +
					' · ' +
					target.packageFile +
					' · ' +
					(state === undefined ? 'Conditional' : state ? 'Enabled' : 'Disabled')
			);
		}
		warnings.add(
			'Preserve ' +
				target.packageFile +
				' and exclude ' +
				[...scopes].join(', ') +
				' from its activation.'
		);
	}
	// Check only builds that lose an active package. Shared files can have
	// different enable and dependency rules for every build in that folder.
	for (const install of current.installs) {
		const ids = packagesByInstall.get(install.id)!;
		const vars = buildVariables(install);
		const lost = new Set<string>();
		for (const [id, change] of files) {
			if (!ids.has(id) || !change.before) continue;
			let after = null;
			if (change.after !== null) {
				try {
					after = configObject(change.after);
				} catch (error) {
					if (!allowInvalidText) throw error;
				}
			}
			if (after && evaluateEnable(after.enable, vars) === true) continue;
			try {
				const before = configObject(change.before);
				if (
					evaluateEnable(before.enable, vars) === false ||
					(after && JSON.stringify(before.enable) === JSON.stringify(after.enable))
				)
					continue;
			} catch {
				continue;
			}
			lost.add(path.parse(id).name.toLowerCase());
		}
		if (!lost.size) continue;
		const remaining = new Map<string, Record<string, unknown>>();
		for (const id of ids) {
			const raw = files.has(id) ? files.get(id)!.after : original.get(id);
			if (!raw) continue;
			let config;
			try {
				config = configObject(raw);
			} catch {
				continue;
			}
			const enabled = evaluateEnable(config.enable, vars);
			if (enabled === false) continue;
			if (enabled === true) lost.delete(path.parse(id).name.toLowerCase());
			remaining.set(id, config);
		}
		for (const [id, config] of remaining) {
			for (const field of ['requires', 'recommends'] as const) {
				for (const dependency of packageDependencies(config[field], vars)) {
					if (!lost.has(dependency.name.toLowerCase())) continue;
					const describe =
						path.basename(id) +
						(dependency.conditional ? ' may depend on ' : ' ' + field + ' ') +
						dependency.name +
						' on Houdini ' +
						fullVersion(install) +
						'.';
					if (field === 'requires') throw Error(describe + ' Review that dependency first.');
					warnings.add(describe);
				}
			}
		}
	}
	const removals: string[] = [];
	for (const version of versions) {
		const chosen = requested.delete(key(version.directory));
		const released =
			version.references.length > 0 &&
			version.references.every((p) => files.get(key(p))?.after === null);
		if (!chosen && !(auto && released && version.clean)) continue;
		const used =
			version.references.some((p) => files.get(key(p))?.after !== null) ||
			[...checkouts].some((p) => key(p) === key(version.directory)) ||
			[...files.values()].some(
				(f) =>
					f.after &&
					current.installs.some((i) =>
						resolvePackagePaths(
							configObject(f.after!),
							buildVariables(i),
							path.dirname(f.path)
						).some((p) => within(version.directory, p))
					)
			);
		if (used || !version.clean) {
			if (chosen)
				throw Error('This version is referenced or contains local changes. Keep its files.');
			continue;
		}
		removals.push(version.directory);
	}
	if (requested.size)
		throw Error('The requested version is outside managed storage or has changed.');
	const result = {
		files: [...files.values()],
		warnings: [...warnings],
		evaluated,
		checkouts: [...checkouts],
		removals
	};
	return {
		...result,
		digest: createHash('sha256')
			.update(JSON.stringify([result, drafts]))
			.digest('hex')
	};
}
